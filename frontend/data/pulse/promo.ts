import { addDays, daysBetween, isDay, weekStart, type Availability } from "./contract.ts";
import { weekdayComparison, type DaySale } from "./weekdays.ts";

export const PROMO_METHOD = "promo-windows/1";

export type PromoEvent = {
  eventId: string;
  name: string;
  type: string;
  source: string;
  start: string;
  end: string;
  precision: "day" | "week";
  scopeLabel: string;
};

export type DailyPurchase = {
  day: string;
  salesKopecks: number;
  receipts: number;
  buyers: number;
  units: number;
  covered: boolean;
};

export type BasketPurchase = {
  basketId: string;
  day: string;
  householdId: string;
  salesKopecks: number;
  units: number;
};

export type PromoWindow = {
  key: "before" | "during" | "after";
  label: string;
  start: string;
  end: string;
  requestedDays: number;
  observedDays: number;
  coveredDays: number;
  salesKopecks: number;
  receipts: number;
  buyers: number;
  units: number;
  salesPerDayKopecks: number | null;
  clipped: boolean;
};

export type PromoReport = {
  methodVersion: string;
  runId: string;
  availability: Availability;
  manual: boolean;
  event: PromoEvent | null;
  explanation: string;
  windows: PromoWindow[];
  duringDeltaKopecks: number | null;
  afterDeltaKopecks: number | null;
  combinedDeltaKopecks: number | null;
  duringDid: number | null;
  afterDid: number | null;
  controlStore: string | null;
  controlReason: string | null;
  overlaps: string[];
  skuDuringDeltaKopecks: number | null;
  categoryDuringDeltaKopecks: number | null;
  warnings: string[];
  chart: { day: string; salesKopecks: number }[];
};

export function differenceInDifferences(treatedBefore: number, treatedAfter: number, controlBefore: number, controlAfter: number) {
  return (treatedAfter - treatedBefore) - (controlAfter - controlBefore);
}

export function aggregateBaskets(rows: BasketPurchase[]): DailyPurchase[] {
  const byDay = new Map<string, { sales: number; baskets: Set<string>; buyers: Set<string>; units: number }>();
  const seen = new Set<string>();
  for (const row of rows) {
    const key = `${row.day}\u0000${row.basketId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const current = byDay.get(row.day) ?? { sales: 0, baskets: new Set<string>(), buyers: new Set<string>(), units: 0 };
    current.sales += row.salesKopecks;
    current.units += row.units;
    current.baskets.add(row.basketId);
    current.buyers.add(row.householdId);
    byDay.set(row.day, current);
  }
  return [...byDay].map(([day, value]) => ({
    day,
    salesKopecks: value.sales,
    receipts: value.baskets.size,
    buyers: value.buyers.size,
    units: value.units,
    covered: true,
  }));
}

function snapEvent(event: PromoEvent): PromoEvent {
  if (event.precision !== "week") return event;
  const start = weekStart(event.start);
  const end = addDays(weekStart(addDays(event.end, -1)), 7);
  return { ...event, start, end };
}

function windowMetrics(key: PromoWindow["key"], label: string, start: string, end: string, requestedDays: number, rows: DailyPurchase[], coverageStart: string, coverageEnd: string): PromoWindow {
  const clippedStart = start < coverageStart ? coverageStart : start;
  const clippedEnd = end > coverageEnd ? coverageEnd : end;
  const inWindow = rows.filter((row) => row.day >= clippedStart && row.day < clippedEnd);
  const sales = inWindow.reduce((sum, row) => sum + row.salesKopecks, 0);
  const coveredDays = inWindow.filter((row) => row.covered).length;
  return {
    key,
    label,
    start: clippedStart,
    end: clippedEnd,
    requestedDays,
    observedDays: Math.max(0, daysBetween(clippedStart, clippedEnd)),
    coveredDays,
    salesKopecks: sales,
    receipts: inWindow.reduce((sum, row) => sum + row.receipts, 0),
    buyers: inWindow.reduce((sum, row) => sum + row.buyers, 0),
    units: inWindow.reduce((sum, row) => sum + row.units, 0),
    salesPerDayKopecks: coveredDays ? Math.round(sales / coveredDays) : null,
    clipped: clippedStart !== start || clippedEnd !== end,
  };
}

function adjustedDelta(runId: string, before: PromoWindow, target: PromoWindow, rows: DailyPurchase[]) {
  if (before.observedDays === 0 || target.observedDays === 0) return null;
  const inPair = (day: string) => (day >= before.start && day < before.end) || (day >= target.start && day < target.end);
  const report = weekdayComparison({
    runId,
    bounds: { baselineStart: before.start, currentStart: target.start, cutoff: target.end },
    omit: (day) => !inPair(day),
    days: rows.filter((row) => inPair(row.day)).map((row): DaySale => ({
      day: row.day,
      salesKopecks: row.salesKopecks,
      receipts: row.receipts,
      covered: row.covered,
    })),
  });
  if (!report.rows.length) {
    if (!before.observedDays) return null;
    const expected = Math.round(before.salesKopecks / before.observedDays * target.observedDays);
    return target.salesKopecks - expected;
  }
  return report.remainingDifferenceKopecks;
}

export function suggestControl(candidates: { id: string; preSalesKopecks: number }[], treatedId: string, treatedPreSales: number) {
  const options = candidates.filter((item) => item.id !== treatedId);
  options.sort((a, b) => Math.abs(a.preSalesKopecks - treatedPreSales) - Math.abs(b.preSalesKopecks - treatedPreSales) || a.id.localeCompare(b.id, "ru", { numeric: true }));
  const chosen = options[0];
  if (!chosen) return null;
  return {
    id: chosen.id,
    reason: `Контроль выбран до окна после акции: ближайший уровень продаж до старта, ${chosen.id}.`,
  };
}

export function promoAnalysis(input: {
  runId: string;
  event: PromoEvent | null;
  manual?: boolean;
  coverageStart: string;
  coverageEnd: string;
  series: DailyPurchase[];
  controlSeries?: DailyPurchase[] | null;
  controlStore?: string | null;
  controlReason?: string | null;
  parallel?: Pick<PromoEvent, "eventId" | "start" | "end">[];
  skuSeries?: DailyPurchase[] | null;
  categorySeries?: DailyPurchase[] | null;
  buyerCounts?: Partial<Record<PromoWindow["key"], number>>;
}): PromoReport {
  const manual = input.manual === true;
  const warnings: string[] = [];
  if (!input.event) {
    return {
      methodVersion: PROMO_METHOD,
      runId: input.runId,
      availability: "needs_metadata",
      manual: false,
      event: null,
      explanation: "Для подтверждённой акции нужны event_id, название, тип, источник, начало, окончание, точность дат и область. Без этих метаданных доступен сценарий с указанными датами.",
      windows: [],
      duringDeltaKopecks: null,
      afterDeltaKopecks: null,
      combinedDeltaKopecks: null,
      duringDid: null,
      afterDid: null,
      controlStore: null,
      controlReason: null,
      overlaps: [],
      skuDuringDeltaKopecks: null,
      categoryDuringDeltaKopecks: null,
      warnings: ["Остатки, график работы и подтверждённые промо в текущей публикации не переданы."],
      chart: [],
    };
  }
  const event = snapEvent(input.event);
  if (!isDay(event.start) || !isDay(event.end) || event.start >= event.end) {
    warnings.push("Интервал акции задан некорректно.");
  }
  if (event.precision === "week" && (event.start !== input.event.start || event.end !== input.event.end)) {
    warnings.push(`Недельная точность выровняла интервал по календарным неделям с понедельника: ${event.start} — ${event.end}.`);
  }
  const overlaps = (input.parallel ?? []).filter((item) => item.eventId !== event.eventId && item.start < event.end && item.end > event.start).map((item) => item.eventId);
  if (overlaps.length) warnings.push("Интервал пересекается с другими известными акциями.");
  const beforeStart = addDays(event.start, -28);
  const afterEnd = addDays(event.end, 28);
  const windows = [
    windowMetrics("before", "До акции", beforeStart, event.start, 28, input.series, input.coverageStart, input.coverageEnd),
    windowMetrics("during", "Во время акции", event.start, event.end, daysBetween(event.start, event.end), input.series, input.coverageStart, input.coverageEnd),
    windowMetrics("after", "После акции", event.end, afterEnd, 28, input.series, input.coverageStart, input.coverageEnd),
  ];
  const before = windows[0];
  const during = windows[1];
  const after = windows[2];
  for (const window of windows) {
    const buyers = input.buyerCounts?.[window.key];
    if (buyers != null) window.buyers = buyers;
  }
  const duringDelta = adjustedDelta(input.runId, before, during, input.series);
  const afterDelta = adjustedDelta(input.runId, before, after, input.series);
  const rate = (window: PromoWindow) => window.salesPerDayKopecks;
  const duringDid = input.controlSeries && rate(before) != null && rate(during) != null
    ? differenceInDifferences(rate(before) ?? 0, rate(during) ?? 0, dailyRate(input.controlSeries, before), dailyRate(input.controlSeries, during))
    : null;
  const afterDid = input.controlSeries && rate(before) != null && rate(after) != null
    ? differenceInDifferences(rate(before) ?? 0, rate(after) ?? 0, dailyRate(input.controlSeries, before), dailyRate(input.controlSeries, after))
    : null;
  if (!input.controlSeries) warnings.push("Подходящий контроль не задан. Показана описательная динамика без разности изменений.");
  if (during.salesKopecks === 0 && before.salesKopecks === 0) warnings.push("Базовое окно без выручки: относительное изменение недоступно, показаны абсолютные суммы.");
  const skuDelta = input.skuSeries ? adjustedDelta(input.runId, before, during, input.skuSeries) : null;
  const categoryDelta = input.categorySeries ? adjustedDelta(input.runId, before, during, input.categorySeries) : null;
  if (skuDelta != null && categoryDelta != null && skuDelta > 0 && categoryDelta < skuDelta) {
    warnings.push("Рост акционных товаров рядом со более слабой динамикой категории — повод проверить переключение внутри категории.");
  }
  if (duringDelta != null && afterDelta != null && duringDelta > 0 && afterDelta < 0) {
    warnings.push("Пик во время акции и просадка после — повод проверить перенос покупок на более ранний срок.");
  }
  const clipped = windows.some((window) => window.clipped);
  return {
    methodVersion: PROMO_METHOD,
    runId: input.runId,
    availability: event.start >= event.end ? "needs_metadata" : clipped ? "incomplete_coverage" : windows.every((window) => window.salesKopecks === 0 && window.receipts === 0) ? "no_observations" : "data",
    manual,
    event: manual ? { ...event, name: "Сценарий с указанными датами", source: event.source || "Указанные даты" } : event,
    explanation: manual
      ? "Сценарий с указанными датами исследует продажи вокруг интервала. Это не подтверждённая акция. Окна: 28 дней до начала, период действия и 28 дней после. Сравнение дней недели использует ту же календарную методику. Маржа и окупаемость акции не считаются без фактической маржи и расходов."
      : "Подтверждённое событие связано с публикацией через источник. Окна и состав метрик одинаковы: выручка, чеки, покупатели и единицы. Совокупное отклонение складывается из отклонений окон «во время» и «после» от их собственных ожидаемых итогов.",
    windows,
    duringDeltaKopecks: duringDelta,
    afterDeltaKopecks: afterDelta,
    combinedDeltaKopecks: duringDelta == null || afterDelta == null ? null : duringDelta + afterDelta,
    duringDid,
    afterDid,
    controlStore: input.controlStore ?? null,
    controlReason: input.controlReason ?? null,
    overlaps,
    skuDuringDeltaKopecks: skuDelta,
    categoryDuringDeltaKopecks: categoryDelta,
    chart: input.series
      .filter((row) => row.day >= before.start && row.day < after.end)
      .map((row) => ({ day: row.day, salesKopecks: row.salesKopecks })),
    warnings,
  };
}

function dailyRate(rows: DailyPurchase[], window: PromoWindow) {
  const inWindow = rows.filter((row) => row.day >= window.start && row.day < window.end && row.covered);
  if (!inWindow.length) return 0;
  return Math.round(inWindow.reduce((sum, row) => sum + row.salesKopecks, 0) / inWindow.length);
}
