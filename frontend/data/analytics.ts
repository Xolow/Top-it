import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import type {
  InsightsFilters,
  Movement,
  OverviewReport,
  RevenuePeriod,
  RevenueSummary,
} from "./insights-types";
import type { BasketLine, MonthComparison, Slice } from "./types";

export type ScopedReceipt = { id: string; day: string; store: string; sales: number };
export type BuyerEvidence = {
  id: string;
  matched: boolean;
  baseline: { purchases: number; sales: number };
  current: { purchases: number; sales: number };
  categories: Movement[];
  receipts: ScopedReceipt[];
  selected?: ScopedReceipt;
  lines: BasketLine[];
};

type BuyerTotals = { id: string; bp: number; bs: number; cp: number; cs: number };
type Change = { id: string; baseline: number; current: number };
type Db = {
  database: DatabaseSync;
  stores: OverviewReport["stores"];
  categories: OverviewReport["categories"];
};
const opened = new Map<string, Promise<Db>>();
const order = new Intl.Collator("ru", { numeric: true });
const cacheLimit = 3;

export class AnalyticsUnavailable extends Error {
  constructor() {
    super("Пересчитайте публикацию командой make web-data, чтобы открыть детализацию.");
  }
}

async function unpack(path: string, run: string): Promise<Db> {
  const directory = await mkdtemp(join(tmpdir(), "top-it-analytics-"));
  const location = join(directory, "publication.sqlite");
  let database: DatabaseSync | undefined;
  try {
    await pipeline(createReadStream(path), createGunzip(), createWriteStream(location, { mode: 0o600 }));
    database = new DatabaseSync(location, { readOnly: true });
    const identity = database.prepare("SELECT run_id, schema_version FROM publication").get();
    if (identity?.run_id !== run || identity.schema_version !== 1) throw new AnalyticsUnavailable();
    const stores = database
      .prepare("SELECT DISTINCT store_id AS id FROM receipts")
      .all()
      .map((item) => String(item.id))
      .sort(order.compare)
      .map((id) => ({ id, label: `Магазин №${id}` }));
    const categories = database
      .prepare("SELECT DISTINCT category AS id FROM receipt_categories")
      .all()
      .map((item) => String(item.id))
      .sort(order.compare)
      .map((id) => ({ id, label: id }));
    return { database, stores, categories };
  } catch (error) {
    database?.close();
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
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
          (value) => setImmediate(() => value.database.close()),
          () => {}
        );
      }
    }
    try {
      return await pending;
    } catch {
      /* Try a matching bundled publication. */
    }
  }
  return undefined;
}

function scopedReceipts(comparison: MonthComparison, filters: InsightsFilters) {
  const { store, category } = filters;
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

function comparisonGroups(rows: BuyerTotals[], original: MonthComparison, money: (value: number) => number) {
  const { baseline_start, current_start, cutoff } = original;
  const matched = rows.filter((row) => row.bp > 0 && row.cp > 0);
  const baseDays = dayCount(baseline_start, current_start);
  const currentDays = dayCount(current_start, cutoff);
  const build = (group: BuyerTotals[]) => {
    const bp = group.reduce((sum, row) => sum + row.bp, 0);
    const cp = group.reduce((sum, row) => sum + row.cp, 0);
    const bs = money(group.reduce((sum, row) => sum + row.bs, 0));
    const cs = money(group.reduce((sum, row) => sum + row.cs, 0));
    return revenueSummary(revenuePeriod(baseDays, bp, bs), revenuePeriod(currentDays, cp, cs));
  };
  const groups = { all: build(rows), matched: build(matched) };
  const comparison: MonthComparison = {
    baseline_start,
    current_start,
    cutoff,
    matched_households: matched.length,
    baseline: {
      ...groups.all.baseline,
      households: rows.filter((row) => row.bp > 0).length,
      average_check: groups.all.baseline.averageCheck,
    },
    current: {
      ...groups.all.current,
      households: rows.filter((row) => row.cp > 0).length,
      average_check: groups.all.current.averageCheck,
    },
    matched_baseline: { purchases: groups.matched.baseline.purchases, sales: groups.matched.baseline.sales },
    matched_current: { purchases: groups.matched.current.purchases, sales: groups.matched.current.sales },
  };
  return { groups, comparison, matched };
}

export async function overviewReport(
  snapshot: Slice,
  path: string | undefined,
  filters: InsightsFilters
): Promise<OverviewReport | undefined> {
  if (!snapshot.comparison) return undefined;
  const db = await publishedAnalytics(snapshot, path);
  if (!db) return undefined;
  const money = rubles(snapshot);
  const { sql, bindings } = scopedReceipts(snapshot.comparison, filters);
  const rows = db.database.prepare(`${sql} SELECT * FROM buyers`).all(...bindings) as BuyerTotals[];
  const { comparison, groups, matched } = comparisonGroups(rows, snapshot.comparison, money);
  const audience =
    filters.cohort === "matched"
      ? "INNER JOIN buyers AS b ON b.id = s.household_id AND b.bp > 0 AND b.cp > 0"
      : "";
  const totals = (id: string, amount: string, joinTable = "", extra: string[] = []) =>
    db.database
      .prepare(
        `
    ${sql} SELECT ${id} AS id, coalesce(sum(${amount}) FILTER (WHERE s.period = 0), 0) AS baseline,
      coalesce(sum(${amount}) FILTER (WHERE s.period = 1), 0) AS current
    FROM scoped AS s ${audience} ${joinTable} GROUP BY ${id}`
      )
      .all(...bindings, ...extra) as Change[];
  const storeTotals = totals("s.store_id", "s.cents");
  const categoryJoin =
    "INNER JOIN receipt_categories AS c ON c.basket_id = s.basket_id" +
    (filters.category ? " AND c.category = ?" : "");
  const categoryTotals = totals(
    "c.category",
    "c.cents",
    categoryJoin,
    filters.category ? [filters.category] : []
  );
  return {
    comparison,
    groups,
    stores: db.stores,
    categories: db.categories,
    movements: {
      stores: strongest(
        storeTotals.map((row) => movement(row, `Магазин №${row.id}`, money)),
        8
      ),
      categories: strongest(
        categoryTotals.map((row) => movement(row, row.id, money)),
        8
      ),
    },
    buyers: strongest(
      (filters.cohort === "matched" ? matched : rows).map((row) =>
        movement({ id: row.id, baseline: row.bs, current: row.cs }, `#${row.id}`, money)
      ),
      24
    ),
  };
}

export async function scopedPriorityIds(
  snapshot: Slice,
  path: string | undefined,
  filters: InsightsFilters
): Promise<Set<string> | undefined> {
  if (!filters.store && !filters.category && filters.cohort === "all") return undefined;
  const db = await publishedAnalytics(snapshot, path);
  if (!db || !snapshot.comparison) throw new AnalyticsUnavailable();
  const { sql, bindings } = scopedReceipts(snapshot.comparison, filters);
  const rows = db.database
    .prepare(`${sql} SELECT id FROM buyers ${filters.cohort === "matched" ? "WHERE bp > 0 AND cp > 0" : ""}`)
    .all(...bindings);
  return new Set(rows.map((row) => String(row.id)));
}

function roundedMoney(value: number) {
  return (Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100)) / 100;
}

export async function buyerEvidence(
  snapshot: Slice,
  path: string | undefined,
  filters: InsightsFilters,
  id: string,
  requestedReceipt?: string
): Promise<BuyerEvidence | undefined> {
  const db = await publishedAnalytics(snapshot, path);
  if (!db || !snapshot.comparison) return undefined;
  const money = rubles(snapshot);
  const { sql, bindings } = scopedReceipts(snapshot.comparison, filters);
  const totals = db.database.prepare(`${sql} SELECT * FROM buyers WHERE id = ?`).get(...bindings, id) as
    | BuyerTotals
    | undefined;
  const matched = Boolean(totals?.bp && totals.cp);
  const result: BuyerEvidence = {
    id,
    matched,
    baseline: { purchases: totals?.bp ?? 0, sales: money(totals?.bs ?? 0) },
    current: { purchases: totals?.cp ?? 0, sales: money(totals?.cs ?? 0) },
    categories: [],
    receipts: [],
    lines: [],
  };
  if (!totals || (filters.cohort === "matched" && !matched)) return result;
  const receiptRows = db.database
    .prepare(
      `${sql} SELECT basket_id, day, store_id, cents FROM scoped WHERE household_id = ?
    ORDER BY day DESC, length(basket_id) DESC, basket_id DESC`
    )
    .all(...bindings, id);
  const receipt = (row: (typeof receiptRows)[number]) => ({
    id: String(row.basket_id),
    day: String(row.day),
    store: String(row.store_id),
    sales: money(Number(row.cents)),
  });
  result.receipts = receiptRows.map(receipt);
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
  result.selected = result.receipts.find((item) => item.id === requestedReceipt) ?? result.receipts[0];
  if (!result.selected) return result;
  const { selected } = result;
  const lines = db.database
    .prepare(
      `SELECT * FROM lines WHERE basket_id = ?${filters.category ? " AND category = ?" : ""} ORDER BY source_row`
    )
    .all(selected.id, ...(filters.category ? [filters.category] : []));
  result.lines = lines.map((line) => {
    const amount = roundedMoney(money(Number(line.cents)));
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
      unit_price: quantity === 0 ? null : roundedMoney(amount / quantity),
    };
  });
  return result;
}
