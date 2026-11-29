import { DatabaseSync } from "node:sqlite";
import { addDays, divRoundHalfUp, pickExample } from "./contract.ts";
import { storeFlow } from "./flow.ts";
import { detectOutages, type CategoryEvent, type StoreVisitEvent } from "./outage.ts";
import { weekdayComparison, type DaySale } from "./weekdays.ts";
import type { PulseContext, PulseExample, PulseLine, PulseQuery, PulseView, PublicFlow } from "./view.ts";

type Row = Record<string, unknown>;
const outageCache = new WeakMap<DatabaseSync, Map<string, Extract<PulseView, { kind: "outage" }>["report"]>>();

function all(database: DatabaseSync, sql: string, args: Array<string | number> = []) {
  return database.prepare(sql).all(...args) as Row[];
}

function one(database: DatabaseSync, sql: string, args: Array<string | number> = []) {
  return database.prepare(sql).get(...args) as Row | undefined;
}

function text(value: unknown) {
  return value == null ? "" : String(value);
}

function num(value: unknown) {
  return Number(value ?? 0);
}

function kopecks(cents: number, context: PulseContext) {
  return Number(divRoundHalfUp(BigInt(Math.round(cents)) * context.rateNumerator, context.rateDenominator));
}

export function buildContext(snapshot: {
  run_id?: string;
  source_currency?: string;
  exchange_rate?: { rate: string } | null;
  comparison?: { baseline_start: string; current_start: string; cutoff: string } | null;
}, store: string, category: string): PulseContext | null {
  const comparison = snapshot.comparison;
  if (!comparison?.baseline_start || !comparison.current_start || !comparison.cutoff) return null;
  let rateNumerator = 1n;
  let rateDenominator = 1n;
  if (snapshot.source_currency !== "RUB" && snapshot.exchange_rate?.rate) {
    const [whole, fraction = ""] = snapshot.exchange_rate.rate.split(".");
    if (/^\d+$/.test(whole) && /^\d*$/.test(fraction)) {
      rateDenominator = 10n ** BigInt(fraction.length);
      rateNumerator = BigInt(whole + fraction);
    }
  }
  return {
    runId: snapshot.run_id || "unpublished",
    bounds: { baselineStart: comparison.baseline_start, currentStart: comparison.current_start, cutoff: comparison.cutoff },
    scope: {
      storeId: store || null,
      categoryId: category || null,
      label: `${store ? `Магазин №${store}` : "Вся сеть"} · ${category || "Все категории"}`,
    },
    rateNumerator,
    rateDenominator,
  };
}

export function topStore(database: DatabaseSync, baseline: string, current: string) {
  const row = one(database, `SELECT store_id AS id FROM receipts
    WHERE day >= ? AND day < ?
    GROUP BY store_id
    ORDER BY count(DISTINCT household_id) DESC, length(store_id), store_id
    LIMIT 1`, [baseline, current]);
  return row ? text(row.id) : "";
}

function linesFor(database: DatabaseSync, basketId: string, context: PulseContext): PulseLine[] {
  return all(database, `SELECT source_row, product_id, product_name, category, quantity, cents, purchase_datetime
    FROM lines WHERE basket_id = ? ORDER BY source_row`, [basketId]).map((line) => {
    const amount = kopecks(num(line.cents), context) / 100;
    const quantity = num(line.quantity);
    return {
      source_row: num(line.source_row),
      basket_id: basketId,
      purchase_datetime: line.purchase_datetime == null ? null : text(line.purchase_datetime),
      store_id: "",
      product_id: text(line.product_id),
      product_name: text(line.product_name),
      category: text(line.category),
      quantity,
      sales_value: amount,
      unit_price: quantity === 0 ? null : Number(divRoundHalfUp(BigInt(Math.round(amount * 100)), BigInt(quantity))) / 100,
    };
  });
}

function examplesFor(database: DatabaseSync, context: PulseContext, buyer: string, pairs: { role: string; start: string; end: string; store: string }[]): PulseExample[] {
  if (!buyer) return [];
  return pairs.flatMap((pair) => {
    const rows = all(database, `SELECT r.basket_id AS id, r.day AS day, r.store_id AS store
      FROM receipts AS r
      WHERE r.household_id = ? AND r.day >= ? AND r.day < ?
        ${pair.store ? "AND r.store_id = ?" : ""}
      GROUP BY r.basket_id, r.day, r.store_id`, [
      buyer, pair.start, pair.end, ...(pair.store ? [pair.store] : []),
    ]).map((row) => ({ id: text(row.id), day: text(row.day), store: text(row.store) }));
    const { picked, available } = pickExample(rows);
    if (!available || !picked) return [];
    return [{
      role: pair.role,
      basketId: picked.id,
      day: picked.day,
      storeId: picked.store,
      available,
      lines: linesFor(database, picked.id, context).map((line) => ({ ...line, store_id: picked.store })),
    }];
  });
}

function flow(database: DatabaseSync, context: PulseContext, query: PulseQuery, storeId: string): PublicFlow {
  const { bounds } = context;
  const visits = all(database, `SELECT household_id AS id, CASE WHEN day < ? THEN 0 ELSE 1 END AS period,
      store_id AS store, count(*) AS receipts, sum(cents) AS cents
    FROM receipts WHERE day >= ? AND day < ?
    GROUP BY id, period, store`, [bounds.currentStart, bounds.baselineStart, bounds.cutoff]);
  const network = all(database, `SELECT CASE WHEN day < ? THEN 0 ELSE 1 END AS period, count(*) AS receipts
    FROM receipts WHERE day >= ? AND day < ? GROUP BY period`, [bounds.currentStart, bounds.baselineStart, bounds.cutoff]);
  const report = storeFlow({
    runId: context.runId,
    bounds,
    storeId,
    visits: visits.map((row) => ({
      householdId: text(row.id),
      period: num(row.period) === 1 ? 1 : 0,
      storeId: text(row.store),
      receipts: num(row.receipts),
      cents: num(row.cents),
    })),
    networkReceipts: {
      baseline: num(network.find((row) => num(row.period) === 0)?.receipts),
      current: num(network.find((row) => num(row.period) === 1)?.receipts),
    },
  });
  const selected = report.destinations.find((item) => item.storeId === query.destination);
  const { members: _members, destinations: _destinations, ...rest } = report;
  return {
    ...rest,
    scope: { storeId, categoryId: null, label: `Магазин №${storeId}` },
    revenueBaselineKopecks: kopecks(report.revenueBaselineKopecks, context),
    revenueElsewhereKopecks: kopecks(report.revenueElsewhereKopecks, context),
    destinations: report.destinations.slice(0, 25).map(({ buyerIds: _ids, ...item }) => item),
    buyers: (selected?.buyerIds ?? []).slice(0, 80).map((id) => ({ id, habitDays: null, note: `Покупка в магазине №${query.destination}` })),
    buyerTotal: selected?.buyerIds.length ?? 0,
    examples: query.buyer ? examplesFor(database, context, query.buyer, [
      { role: "Покупка в исходном магазине в первом месяце", start: bounds.baselineStart, end: bounds.currentStart, store: storeId },
      ...(query.destination ? [{ role: "Покупка в точке назначения во втором месяце", start: bounds.currentStart, end: bounds.cutoff, store: query.destination }] : []),
    ]) : [],
  };
}

function weekday(database: DatabaseSync, context: PulseContext, query: PulseQuery) {
  const { bounds } = context;
  const store = context.scope.storeId ?? "";
  const category = context.scope.categoryId ?? "";
  const coverage = all(database, `SELECT day, count(*) AS receipts, sum(cents) AS cents
    FROM receipts WHERE day >= ? AND day < ? ${store ? "AND store_id = ?" : ""}
    GROUP BY day`, [bounds.baselineStart, bounds.cutoff, ...(store ? [store] : [])]);
  const sales = category
    ? all(database, `SELECT r.day AS day, count(DISTINCT r.basket_id) AS receipts, sum(rc.cents) AS cents
      FROM receipts AS r JOIN receipt_categories AS rc ON rc.basket_id = r.basket_id
      WHERE r.day >= ? AND r.day < ? AND rc.category = ? ${store ? "AND r.store_id = ?" : ""}
      GROUP BY r.day`, [bounds.baselineStart, bounds.cutoff, category, ...(store ? [store] : [])])
    : coverage;
  const salesByDay = new Map(sales.map((row) => [text(row.day), row]));
  const days: DaySale[] = coverage.map((row) => {
    const day = text(row.day);
    const money = salesByDay.get(day);
    return {
      day,
      covered: true,
      salesKopecks: kopecks(num(money?.cents), context),
      receipts: money ? num(money.receipts) : 0,
    };
  });
  return weekdayComparison({ runId: context.runId, bounds, days, referenceCalendar: query.referenceCalendar });
}

function cachedOutage(database: DatabaseSync, context: PulseContext, focus?: { storeId: string; category: string }) {
  const key = `${context.runId}:${context.bounds.baselineStart}:${context.bounds.cutoff}:${focus?.storeId ?? ""}:${focus?.category ?? ""}`;
  const saved = outageCache.get(database) ?? new Map();
  const cached = saved.get(key);
  if (cached) return cached;
  const broadKey = `${context.runId}:${context.bounds.baselineStart}:${context.bounds.cutoff}::`;
  const broad = focus ? saved.get(broadKey) : undefined;
  const listed = broad?.signals.find((item) => item.storeId === focus?.storeId && item.category === focus?.category);
  if (broad && listed) {
    const report = { ...broad, signals: [listed, ...broad.signals.filter((item) => item !== listed)] };
    saved.set(key, report);
    outageCache.set(database, saved);
    return report;
  }
  const from = addDays(context.bounds.baselineStart, -84);
  const to = context.bounds.cutoff;
  const week = `date(day, '-' || ((CAST(strftime('%w', day) AS INTEGER) + 6) % 7) || ' days')`;
  const categories = all(database, `SELECT r.store_id AS store, r.household_id AS id,
      date(r.day, '-' || ((CAST(strftime('%w', r.day) AS INTEGER) + 6) % 7) || ' days') AS day,
      c.category AS category
    FROM receipts AS r
    JOIN line_facts AS l ON l.basket_id = r.basket_id
    JOIN products AS p ON p.product_key = l.product_key
    JOIN categories AS c ON c.category_id = p.category_id
    WHERE r.day >= ? AND r.day < ? AND l.quantity > 0 AND l.cents > 0
    GROUP BY 1, 2, 3, 4`, [from, to]).map((row): CategoryEvent => ({
    storeId: text(row.store), householdId: text(row.id), day: text(row.day), category: text(row.category),
  }));
  const visits = all(database, `SELECT store_id AS store, household_id AS id, ${week} AS day
    FROM receipts WHERE day >= ? AND day < ? GROUP BY 1, 2, 3`, [from, to]).map((row): StoreVisitEvent => ({
    storeId: text(row.store), householdId: text(row.id), day: text(row.day),
  }));
  const storeDays = all(database, `SELECT store_id AS store, day, count(*) AS receipts
    FROM receipts WHERE day >= ? AND day < ? GROUP BY store, day`, [from, to]).map((row) => ({
    storeId: text(row.store), day: text(row.day), receipts: num(row.receipts),
  }));
  const report = detectOutages({
    runId: context.runId,
    asOf: to,
    categories,
    visits,
    storeDays,
    focus,
    limit: focus ? 6 : 8,
  });
  saved.set(key, report);
  outageCache.set(database, saved);
  return report;
}

export function loadPulse(database: DatabaseSync, context: PulseContext, section: string, query: PulseQuery): PulseView {
  if (section === "payback") return { kind: "payback", groupSize: query.groupSize ? Number(query.groupSize) : null };
  if (section === "leadership") return { kind: "preview", weekday: weekday(database, context, query), outage: null };
  if (section === "flow") return { kind: "flow", report: flow(database, context, query, context.scope.storeId ?? "") };
  if (section === "outage") {
    const focusStore = query.signalStore || context.scope.storeId || "";
    const focusCategory = query.signalCategory || context.scope.categoryId || "";
    return {
      kind: "outage",
      report: cachedOutage(database, context, focusStore && focusCategory ? { storeId: focusStore, category: focusCategory } : undefined),
    };
  }
  return { kind: "unavailable", availability: "no_observations", explanation: "Этот разбор не подключён к публикации." };
}
