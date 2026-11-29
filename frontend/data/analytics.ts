import { createReadStream, createWriteStream, rmSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import type {
  BuyerContribution,
  FilterOption,
  InsightsFilters,
  LeadershipReport,
  Movement,
  OverviewReport,
  RevenuePeriod,
  RevenueSummary,
  StoreCategoryCell,
} from "./insights-types";
import type { BasketLine, MonthComparison, Slice } from "./types";

export type ScopedReceipt = { id: string; day: string; store: string; sales: number };
export type BuyerEvidence = {
  id: string;
  baseline: { purchases: number; sales: number };
  current: { purchases: number; sales: number };
  categories: Movement[];
  receipts: ScopedReceipt[];
  selected?: ScopedReceipt;
  lines: BasketLine[];
};

type BuyerTotals = { id: string; bp: number; bs: number; cp: number; cs: number };
type Change = { id: string; baseline: number; current: number };
type StoreCategoryTotals = Omit<StoreCategoryCell, "delta">;
type Db = {
  database: DatabaseSync;
  directory: string;
  stores: FilterOption[];
  categories: FilterOption[];
};
const opened = new Map<string, Promise<Db>>();
const archives = new Set<Db>();
const leadershipReports = new WeakMap<Db, WeakMap<Slice, Map<string, LeadershipReport>>>();
const order = new Intl.Collator("ru", { numeric: true });
const cacheLimit = 3;
const leadershipMapLimit = 6;
const leadershipScopeLimit = 12;

function closeArchive(archive: Db) {
  archives.delete(archive);
  archive.database.close();
  rmSync(archive.directory, { recursive: true, force: true });
}

process.once("exit", () => {
  for (const archive of archives) {
    try { closeArchive(archive); } catch { /* Best-effort cleanup during shutdown. */ }
  }
});

export class AnalyticsUnavailable extends Error {
  constructor() {
    super("Пересчитайте публикацию командой make web-data, чтобы открыть детализацию.");
  }
}

async function unpack(path: string, run: string): Promise<Db> {
  const directory = await mkdtemp(join(process.env.RFM_ANALYTICS_TMPDIR || tmpdir(), "top-it-analytics-"));
  const location = join(directory, "publication.sqlite");
  let database: DatabaseSync | undefined;
  try {
    await pipeline(createReadStream(path), createGunzip(), createWriteStream(location, { mode: 0o600 }));
    database = new DatabaseSync(location, { readOnly: true });
    const identity = database.prepare("SELECT run_id, schema_version FROM publication").get();
    if (identity?.run_id !== run || identity.schema_version !== 1) throw new AnalyticsUnavailable();
    const stores = database.prepare("SELECT DISTINCT store_id AS id FROM receipts").all()
      .map(item => String(item.id)).sort(order.compare)
      .map(id => ({ id, label: `Магазин №${id}` }));
    const categories = database.prepare("SELECT DISTINCT category AS id FROM receipt_categories").all()
      .map(item => String(item.id)).sort(order.compare)
      .map(id => ({ id, label: id }));
    const archive = { database, directory, stores, categories };
    archives.add(archive);
    return archive;
  } catch (error) {
    database?.close();
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export async function openPublishedAnalytics(snapshot: Slice, snapshotPath?: string) {
  return publishedAnalytics(snapshot, snapshotPath);
}

async function publishedAnalytics(snapshot: Slice, snapshotPath?: string): Promise<Db | undefined> {
  const run = snapshot.run_id;
  if (!snapshot.validation || !snapshotPath || !run || !/^[a-f\d]{64}$/.test(run)) return undefined;
  const bundled = join(process.cwd(), "data", "analytics.sqlite.gz");
  const candidates =
    basename(snapshotPath) === "published.json.gz"
      ? [bundled]
      : [join(dirname(snapshotPath), `analytics-${run}.sqlite.gz`), bundled];
  for (const candidate of candidates) {
    const file = await stat(candidate, { bigint: true }).catch(() => undefined);
    if (!file?.isFile()) continue;
    const key = `${candidate}:${file.ino}:${file.size}:${file.mtimeNs}:${run}`;
    let pending = opened.get(key);
    if (!pending) {
      pending = unpack(candidate, run);
      opened.set(key, pending);
      if (opened.size > cacheLimit) {
        const oldest = opened.keys().next().value;
        const stale = oldest && opened.get(oldest);
        if (oldest) opened.delete(oldest);
        // Let in-flight readers finish their synchronous queries before closing.
        void stale?.then(
          (value) => setImmediate(() => {
            try { closeArchive(value); } catch (error) { console.warn("Could not clean up the analytics archive", error); }
          }),
          () => {}
        );
      }
    }
    try {
      return await pending;
    } catch {
      if (opened.get(key) === pending) opened.delete(key);
      /* Try a matching bundled publication. */
    }
  }
  return undefined;
}

function scopedReceipts(comparison: MonthComparison, { store, category }: Partial<Pick<InsightsFilters, "store" | "category">> = {}) {
  const bindings = [comparison.current_start, comparison.baseline_start, comparison.cutoff];
  if (category) bindings.push(category);
  if (store) bindings.push(store);
  return {
    sql: `WITH scoped AS (
      SELECT r.basket_id, r.household_id, r.store_id, r.day,
        CASE WHEN r.day < ? THEN 0 ELSE 1 END AS period,
        ${category ? "rc.cents" : "r.cents"} AS cents
      FROM receipts AS r
      ${category ? "INNER JOIN receipt_categories AS rc ON rc.basket_id = r.basket_id" : ""}
      WHERE r.day >= ? AND r.day < ?${category ? " AND rc.category = ?" : ""}${store ? " AND r.store_id = ?" : ""}
    ), buyers AS (
      SELECT household_id AS id, count(*) FILTER (WHERE period = 0) AS bp,
        coalesce(sum(cents) FILTER (WHERE period = 0), 0) AS bs,
        count(*) FILTER (WHERE period = 1) AS cp,
        coalesce(sum(cents) FILTER (WHERE period = 1), 0) AS cs
      FROM scoped GROUP BY household_id
    )`,
    bindings,
  };
}

function rubles(snapshot: Slice) {
  const rate = snapshot.source_currency === "RUB" ? 1 : Number(snapshot.exchange_rate?.rate ?? 1);
  return (cents: number) => (cents * rate) / 100;
}

function dayCount(first: string, last: string) {
  return (Date.parse(last) - Date.parse(first)) / 86_400_000;
}

function revenuePeriod(days: number, purchases: number, sales: number): RevenuePeriod {
  return {
    days,
    purchases,
    sales,
    purchasesPerDay: purchases / days,
    salesPerDay: sales / days,
    averageCheck: purchases ? sales / purchases : null,
  };
}

function revenueSummary(baseline: RevenuePeriod, current: RevenuePeriod): RevenueSummary {
  const salesDelta = current.sales - baseline.sales;
  const days = (current.days - baseline.days) * baseline.purchasesPerDay * (baseline.averageCheck ?? 0);
  const frequency =
    current.days * (current.purchasesPerDay - baseline.purchasesPerDay) * (baseline.averageCheck ?? 0);
  const averageCheck =
    current.days * current.purchasesPerDay * ((current.averageCheck ?? 0) - (baseline.averageCheck ?? 0));
  return {
    baseline,
    current,
    salesDelta,
    salesPercent: baseline.sales === 0 ? null : (salesDelta / baseline.sales) * 100,
    salesPerDayPercent:
      baseline.salesPerDay === 0 ? null : (current.salesPerDay / baseline.salesPerDay - 1) * 100,
    contributions: { days, frequency, averageCheck },
  };
}

function movement(change: Change, label: string, money: (value: number) => number): Movement {
  return {
    id: change.id,
    label,
    baseline: money(change.baseline),
    current: money(change.current),
    delta: money(change.current - change.baseline),
  };
}

function strongest(rows: Movement[], limit: number) {
  return rows
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || order.compare(a.id, b.id))
    .slice(0, limit);
}

function compareBuyers(rows: BuyerTotals[], original: MonthComparison, money: (value: number) => number) {
  const { baseline_start, current_start, cutoff } = original;
  const baseline = revenuePeriod(
    dayCount(baseline_start, current_start),
    rows.reduce((sum, row) => sum + row.bp, 0),
    money(rows.reduce((sum, row) => sum + row.bs, 0))
  );
  const current = revenuePeriod(
    dayCount(current_start, cutoff),
    rows.reduce((sum, row) => sum + row.cp, 0),
    money(rows.reduce((sum, row) => sum + row.cs, 0))
  );
  const comparison: OverviewReport["comparison"] = {
    baseline_start,
    current_start,
    cutoff,
    baseline: {
      ...baseline,
      households: rows.filter((row) => row.bp > 0).length,
      average_check: baseline.averageCheck,
    },
    current: {
      ...current,
      households: rows.filter((row) => row.cp > 0).length,
      average_check: current.averageCheck,
    },
  };
  return { summary: revenueSummary(baseline, current), comparison };
}

export async function overviewReport(
  snapshot: Slice,
  path: string | undefined
): Promise<OverviewReport | undefined> {
  if (!snapshot.comparison) return undefined;
  const db = await publishedAnalytics(snapshot, path);
  if (!db) return undefined;
  const money = rubles(snapshot);
  const { sql, bindings } = scopedReceipts(snapshot.comparison);
  const rows = db.database.prepare(`${sql} SELECT * FROM buyers`).all(...bindings) as BuyerTotals[];
  const { comparison, summary } = compareBuyers(rows, snapshot.comparison, money);
  return {
    comparison,
    summary,
    buyers: buyerMovements(rows, money),
  };
}

function buyerMovements(rows: BuyerTotals[], money: (value: number) => number) {
  return strongest(rows.map(row =>
    movement({ id: row.id, baseline: row.bs, current: row.cs }, `#${row.id}`, money)
  ), 8);
}

function buyerContributions(
  rows: BuyerTotals[],
  money: (value: number) => number,
  summary: RevenueSummary
): BuyerContribution[] {
  const totals: Record<BuyerContribution["id"], Omit<BuyerContribution, "delta">> = {
    decreased: { id: "decreased", buyers: 0, baseline: 0, current: 0 },
    increased: { id: "increased", buyers: 0, baseline: 0, current: 0 },
    unchanged: { id: "unchanged", buyers: 0, baseline: 0, current: 0 },
  };
  for (const row of rows) {
    const group = totals[row.cs < row.bs ? "decreased" : row.cs > row.bs ? "increased" : "unchanged"];
    group.buyers += 1;
    group.baseline += row.bs;
    group.current += row.cs;
  }
  const groups = Object.values(totals).map(group => ({
    ...group,
    baseline: displayCents(money(group.baseline)),
    current: displayCents(money(group.current)),
  }));
  // Absorb the conversion rounding in the largest amount so each column matches the KPI.
  for (const period of ["baseline", "current"] as const) {
    const roundedTotal = groups.reduce((sum, group) => sum + group[period], 0);
    const largestGroup = groups.reduce((largest, group) => Math.abs(group[period]) > Math.abs(largest[period]) ? group : largest);
    largestGroup[period] += displayCents(summary[period].sales) - roundedTotal;
  }
  return groups.map(group => ({
    ...group,
    baseline: group.baseline / 100,
    current: group.current / 100,
    delta: (group.current - group.baseline) / 100,
  }));
}

function mapAxis(scores: Map<string, number>, options: FilterOption[]) {
  return options
    .filter(({ id }) => scores.has(id))
    .sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) || order.compare(a.id, b.id))
    .slice(0, leadershipMapLimit);
}

export async function leadershipReport(
  snapshot: Slice,
  path: string | undefined,
  filters: InsightsFilters
): Promise<LeadershipReport | undefined> {
  const original = snapshot.comparison;
  if (
    !original ||
    !(dayCount(original.baseline_start, original.current_start) > 0) ||
    !(dayCount(original.current_start, original.cutoff) > 0)
  ) return undefined;
  const db = await publishedAnalytics(snapshot, path);
  if (!db) return undefined;

  // The opened archive and snapshot identities change when their files are replaced.
  const { store, category } = filters;
  const scope = JSON.stringify([store, category]);
  const reportsBySnapshot = leadershipReports.get(db) ?? new WeakMap();
  const reports = reportsBySnapshot.get(snapshot) ?? new Map<string, LeadershipReport>();
  const cached = reports.get(scope);
  if (cached) {
    reports.delete(scope);
    reports.set(scope, cached);
    return cached;
  }

  const money = rubles(snapshot);
  const { sql, bindings } = scopedReceipts(original, filters);
  const rows = db.database.prepare(`${sql} SELECT * FROM buyers`).all(...bindings) as BuyerTotals[];
  const { comparison, summary } = compareBuyers(rows, original, money);
  // A category filter already joins the one category row per basket into scoped.
  const cents = category ? "s.cents" : "c.cents";
  const totals = rows.length
    ? db.database
        .prepare(`${sql}
          SELECT s.store_id AS store, ${category ? "?" : "c.category"} AS category,
            coalesce(sum(${cents}) FILTER (WHERE s.period = 0), 0) AS baseline,
            coalesce(sum(${cents}) FILTER (WHERE s.period = 1), 0) AS current,
            count(*) FILTER (WHERE s.period = 0) AS baselineReceipts,
            count(*) FILTER (WHERE s.period = 1) AS currentReceipts
          FROM scoped AS s
          ${category ? "" : "INNER JOIN receipt_categories AS c ON c.basket_id = s.basket_id"}
          GROUP BY s.store_id, category
          ORDER BY s.store_id, category`)
        .all(...bindings, ...(category ? [category] : [])) as StoreCategoryTotals[]
    : [];
  const storeScores = new Map<string, number>();
  const categoryScores = new Map<string, number>();
  let largestDecline: StoreCategoryTotals | undefined;
  for (const row of totals) {
    const { store, category, baseline, current } = row;
    const delta = current - baseline;
    const score = Math.abs(delta);
    storeScores.set(store, (storeScores.get(store) ?? 0) + score);
    categoryScores.set(category, (categoryScores.get(category) ?? 0) + score);
    if (delta < 0 && (!largestDecline || delta < largestDecline.current - largestDecline.baseline)) {
      largestDecline = row;
    }
  }
  const stores = mapAxis(storeScores, db.stores);
  const categories = mapAxis(categoryScores, db.categories);
  const selectedStores = new Set(stores.map(({ id }) => id));
  const selectedCategories = new Set(categories.map(({ id }) => id));
  const toCell = (row: StoreCategoryTotals): StoreCategoryCell => ({
    ...row,
    baseline: money(row.baseline),
    current: money(row.current),
    delta: money(row.current - row.baseline),
  });
  const report: LeadershipReport = {
    comparison: { baseline_start: original.baseline_start, current_start: original.current_start },
    summary: { ...summary, salesDelta: (displayCents(summary.current.sales) - displayCents(summary.baseline.sales)) / 100 },
    baselineBuyers: comparison.baseline.households,
    currentBuyers: comparison.current.households,
    stores: db.stores,
    categories: db.categories,
    groups: buyerContributions(rows, money, summary),
    buyers: store || category ? buyerMovements(rows, money) : [],
    largestDecline: largestDecline ? toCell(largestDecline) : null,
    map: {
      stores,
      categories,
      cells: totals.filter((row) => selectedStores.has(row.store) && selectedCategories.has(row.category)).map(toCell),
      totalStores: storeScores.size,
      totalCategories: categoryScores.size,
    },
  };
  reports.set(scope, report);
  if (reports.size > leadershipScopeLimit) {
    const oldest = reports.keys().next().value;
    if (oldest !== undefined) reports.delete(oldest);
  }
  reportsBySnapshot.set(snapshot, reports);
  leadershipReports.set(db, reportsBySnapshot);
  return report;
}

export async function scopedPriorityIds(
  snapshot: Slice,
  path: string | undefined,
  filters: InsightsFilters
): Promise<Set<string> | undefined> {
  if (!filters.store && !filters.category) return undefined;
  const db = await publishedAnalytics(snapshot, path);
  if (!db || !snapshot.comparison) throw new AnalyticsUnavailable();
  const { sql, bindings } = scopedReceipts(snapshot.comparison, filters);
  const rows = db.database.prepare(`${sql} SELECT id FROM buyers`).all(...bindings);
  return new Set(rows.map((row) => String(row.id)));
}

function displayCents(value: number) {
  return Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100);
}

function publishedReceipt(
  row: Record<string, SQLOutputValue>,
  money: ReturnType<typeof rubles>,
): ScopedReceipt {
  return {
    id: String(row.basket_id),
    day: String(row.day),
    store: String(row.store_id),
    sales: money(Number(row.cents)),
  };
}

export async function buyerEvidence(
  snapshot: Slice,
  path: string | undefined,
  filters: InsightsFilters,
  id: string,
  requestedReceipt?: string
): Promise<BuyerEvidence | undefined> {
  const db = await publishedAnalytics(snapshot, path);
  const { comparison } = snapshot;
  if (!db || !comparison) return undefined;
  const money = rubles(snapshot);
  const { sql, bindings } = scopedReceipts(comparison, filters);
  const totals = (requestedReceipt === undefined
    ? db.database.prepare(`${sql} SELECT * FROM buyers WHERE id = ?`).get(...bindings, id)
    : undefined) as
    | BuyerTotals
    | undefined;
  const result: BuyerEvidence = {
    id,
    baseline: { purchases: totals?.bp ?? 0, sales: money(totals?.bs ?? 0) },
    current: { purchases: totals?.cp ?? 0, sales: money(totals?.cs ?? 0) },
    categories: [],
    receipts: [],
    lines: [],
  };
  if (requestedReceipt !== undefined) {
    let row = db.database.prepare(`${sql}
      SELECT basket_id, day, store_id, cents FROM scoped WHERE household_id = ? AND basket_id = ? AND day <= ?
    `).get(...bindings, id, requestedReceipt, snapshot.day);
    if (!row && !filters.store && !filters.category) {
      // The unfiltered snapshot can include recent visits before the comparison window.
      const visit = snapshot.details[id]?.visits.find(({ receipt, day }) =>
        receipt === requestedReceipt && day < comparison.baseline_start && day <= snapshot.day);
      if (visit) {
        row = db.database.prepare(`SELECT basket_id, day, store_id, cents FROM receipts
          WHERE household_id = ? AND basket_id = ? AND day = ?`).get(id, requestedReceipt, visit.day);
      }
    }
    if (row) result.selected = publishedReceipt(row, money);
  } else if (totals) {
    const receiptRows = db.database
      .prepare(
        `${sql} SELECT basket_id, day, store_id, cents FROM scoped WHERE household_id = ?
      ORDER BY day DESC, length(basket_id) DESC, basket_id DESC`
      )
      .all(...bindings, id);
    result.receipts = receiptRows.map(row => publishedReceipt(row, money));
    const categoryRows = db.database
      .prepare(
        `${sql}
      SELECT rc.category AS id, coalesce(sum(rc.cents) FILTER (WHERE s.period = 0), 0) AS baseline,
        coalesce(sum(rc.cents) FILTER (WHERE s.period = 1), 0) AS current
      FROM scoped AS s INNER JOIN receipt_categories AS rc ON rc.basket_id = s.basket_id
      WHERE s.household_id = ?${filters.category ? " AND rc.category = ?" : ""} GROUP BY rc.category`
      )
      .all(...bindings, id, ...(filters.category ? [filters.category] : [])) as Change[];
    result.categories = strongest(
      categoryRows.map((row) => movement(row, row.id, money)),
      categoryRows.length
    );
    result.selected = result.receipts[0];
  }
  if (!result.selected) return result;
  const { selected } = result;
  const lines = db.database
    .prepare(
      `SELECT * FROM lines WHERE basket_id = ?${filters.category ? " AND category = ?" : ""} ORDER BY source_row`
    )
    .all(selected.id, ...(filters.category ? [filters.category] : []));
  result.lines = lines.map((line) => {
    const amount = displayCents(money(Number(line.cents))) / 100;
    const quantity = Number(line.quantity);
    return {
      product_id: String(line.product_id),
      product_name: String(line.product_name ?? ""),
      basket_id: selected.id,
      store_id: selected.store,
      purchase_datetime: line.purchase_datetime == null ? null : String(line.purchase_datetime),
      category: String(line.category),
      quantity,
      sales_value: amount,
      source_row: Number(line.source_row),
      unit_price: quantity === 0 ? null : displayCents(amount / quantity) / 100,
    };
  });
  return result;
}
