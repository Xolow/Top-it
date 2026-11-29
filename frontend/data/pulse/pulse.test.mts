import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, pickExample, weekdayIndex } from "./contract.ts";
import { storeFlow } from "./flow.ts";
import { detectOutages, type CategoryEvent, type StoreVisitEvent } from "./outage.ts";
import { PAYBACK_EXAMPLE, calculatePayback, kopecksNumber, rationalNumber } from "./payback.ts";
import { weekdayComparison, type DaySale } from "./weekdays.ts";

const bounds = { baselineStart: "2017-03-01", currentStart: "2017-04-01", cutoff: "2017-05-01" };

test("пример чека выбирается по дате и номеру", () => {
  const picked = pickExample([
    { day: "2017-04-02", id: "20" },
    { day: "2017-04-01", id: "9" },
    { day: "2017-04-01", id: "10" },
  ]);
  assert.equal(picked.available, 3);
  assert.equal(picked.picked?.id, "9");
});

test("переток: один вернулся, двое в других точках, один без покупок", () => {
  const visits = [
    { householdId: "1", period: 0 as const, storeId: "S", receipts: 1, cents: 100 },
    { householdId: "1", period: 1 as const, storeId: "S", receipts: 1, cents: 50 },
    { householdId: "1", period: 1 as const, storeId: "T", receipts: 1, cents: 20 },
    { householdId: "2", period: 0 as const, storeId: "S", receipts: 1, cents: 100 },
    { householdId: "2", period: 1 as const, storeId: "T", receipts: 1, cents: 40 },
    { householdId: "2", period: 1 as const, storeId: "U", receipts: 1, cents: 10 },
    { householdId: "3", period: 0 as const, storeId: "S", receipts: 1, cents: 100 },
    { householdId: "3", period: 1 as const, storeId: "T", receipts: 3, cents: 30 },
    { householdId: "4", period: 0 as const, storeId: "S", receipts: 1, cents: 100 },
  ];
  const report = storeFlow({ runId: "fixture", bounds, storeId: "S", visits, networkReceipts: { baseline: 4, current: 5 } });
  assert.equal(report.base, 4);
  assert.equal(report.returned, 1);
  assert.equal(report.flowed, 2);
  assert.equal(report.absent, 1);
  assert.deepEqual(report.members.returned, ["1"]);
  const targetT = report.destinations.find((row) => row.storeId === "T");
  const targetU = report.destinations.find((row) => row.storeId === "U");
  assert.equal(targetT?.buyers, 2);
  assert.equal(targetT?.share, 1);
  assert.equal(targetU?.buyers, 1);
  assert.equal(targetU?.share, 0.5);
  assert.equal(report.primaryTotals, report.flowed);
  assert.equal(report.metrics[1].denominator, 3);
  assert.equal(report.metrics[0].denominator, 4);
});

test("пустой магазин и несопоставимое покрытие перетока", () => {
  const empty = storeFlow({ runId: "fixture", bounds, storeId: "S", visits: [] });
  assert.equal(empty.availability, "no_observations");
  const gap = storeFlow({
    runId: "fixture",
    bounds,
    storeId: "S",
    visits: [{ householdId: "1", period: 0, storeId: "S", receipts: 1, cents: 10 }],
    networkReceipts: { baseline: 1, current: 0 },
  });
  assert.equal(gap.availability, "incomplete_coverage");
});

test("калькулятор окупаемости даёт порог 38 покупок", () => {
  const result = calculatePayback(PAYBACK_EXAMPLE);
  assert.equal(result.status, "ok");
  assert.equal(kopecksNumber(result.contactCost), 1_000_000);
  assert.equal(kopecksNumber(result.organicDiscountCost), 200_000);
  assert.equal(kopecksNumber(result.incrementalMargin), 32_000);
  assert.equal(result.threshold, 38n);
  assert.equal(kopecksNumber(result.profitBelow ?? 0n), -16_000);
  assert.equal(kopecksNumber(result.profitAtThreshold ?? 0n), 16_000);
  assert.equal(rationalNumber(result.organicOrdersNumerator, result.organicOrdersDenominator), 50);
  assert.equal(rationalNumber(result.totalOrdersNumerator ?? 0n, result.totalOrdersDenominator), 88);
  assert.equal(result.liftPp, 7.6);
  assert.equal(result.scenario, true);
});

test("границы калькулятора: ноль, округление, скидка и q_base", () => {
  const exact = calculatePayback({
    ...PAYBACK_EXAMPLE,
    groupSize: 1,
    contactKopecks: 32_000,
    organicRateBps: 0,
    organicDiscountRateBps: 0,
  });
  assert.equal(exact.threshold, 1n);
  assert.equal(exact.profitAtThreshold, 0n);
  assert.equal(exact.profitBelow, -32_000n);

  const zeroGroup = calculatePayback({ ...PAYBACK_EXAMPLE, groupSize: 0 });
  assert.equal(zeroGroup.status, "zero_cost");
  assert.equal(zeroGroup.threshold, 0n);

  const unreachable = calculatePayback({
    ...PAYBACK_EXAMPLE,
    discount: { kind: "absolute", kopecks: 60_000 },
  });
  assert.equal(unreachable.status, "unreachable");
  assert.equal(unreachable.threshold, null);

  const percent = calculatePayback({
    ...PAYBACK_EXAMPLE,
    discount: { kind: "percent", bps: 1_000 },
  });
  assert.equal(percent.discountKopecks, 20_000n);
  assert.equal(percent.threshold, 38n);

  const lowerOrganicDiscount = calculatePayback({ ...PAYBACK_EXAMPLE, organicDiscountRateBps: 0 });
  assert.notEqual(lowerOrganicDiscount.threshold, 38n);
  assert.equal(lowerOrganicDiscount.threshold, 32n);

  const tooSmall = calculatePayback({
    ...PAYBACK_EXAMPLE,
    groupSize: 1,
    contactKopecks: 40_000,
    organicRateBps: 0,
    organicDiscountRateBps: 0,
  });
  assert.equal(tooSmall.exceedsGroup, true);
  assert.equal(tooSmall.threshold, 2n);
});

function weeks(start: string, count: number) {
  return Array.from({ length: count }, (_, index) => addDays(start, index * 7));
}

function regular(storeId: string, householdId: string, category: string, days: string[], drop = new Set<string>()) {
  const categories: CategoryEvent[] = [];
  const visits: StoreVisitEvent[] = [];
  for (const day of days) {
    visits.push({ storeId, householdId, day });
    if (!drop.has(day)) categories.push({ storeId, householdId, day, category });
  }
  return { categories, visits };
}

test("детектор отличает шум, локальный сбой, сеть, малую и неполную серию", () => {
  const history = weeks("2017-01-02", 16);
  const signalWeek = "2017-04-24";
  const asOf = "2017-05-01";
  assert.equal(addDays("2017-04-24", 7), asOf);
  const buyers = ["1", "2", "3", "4"];
  const local = buyers.flatMap((id) => regular("S", id, "Молоко", history, new Set([signalWeek])));
  const controls = ["C1", "C2"].flatMap((store) => buyers.flatMap((id) => regular(store, `${store}-${id}`, "Молоко", [...history, signalWeek])));
  const params = { minGroup: 4, minHistoryWindows: 4, minControlStores: 2, minStoreReceiptsForZero: 1 };
  const storeDays = [
    ...[...history, signalWeek].flatMap((day) => [
      { storeId: "S", day, receipts: 8 },
      { storeId: "C1", day, receipts: 8 },
      { storeId: "C2", day, receipts: 8 },
    ]),
  ];
  const strong = detectOutages({
    runId: "fixture",
    asOf,
    categories: [...local.flatMap((item) => item.categories), ...controls.flatMap((item) => item.categories)],
    visits: [...local.flatMap((item) => item.visits), ...controls.flatMap((item) => item.visits), ...buyers.map((id) => ({ storeId: "S", householdId: id, day: signalWeek }))],
    storeDays,
    focus: { storeId: "S", category: "Молоко" },
    params,
  });
  assert.equal(strong.signals[0].localSignal, true);
  assert.equal(strong.signals[0].denominator, 4);
  assert.equal(strong.signals[0].numerator, 4);

  const calmIds = ["1", "2", "3", "4", "5", "6", "7", "8"];
  const calmEvents = calmIds.flatMap((id) => regular("S", id, "Молоко", [...history, signalWeek], new Set(id === "1" ? [signalWeek] : [])));
  const calmCategories = [...calmEvents.flatMap((item) => item.categories), ...controls.flatMap((item) => item.categories)];
  const calmVisits = [...calmEvents.flatMap((item) => item.visits), ...controls.flatMap((item) => item.visits)];
  const calm = detectOutages({
    runId: "fixture",
    asOf,
    categories: calmCategories,
    visits: calmVisits,
    storeDays,
    focus: { storeId: "S", category: "Молоко" },
    params,
  });
  assert.equal(calm.signals[0].localSignal, false);
  assert.ok((calm.signals[0].currentShare ?? 1) < 0.5);

  const networkBuyers = ["S", "C1", "C2"].flatMap((store) => buyers.flatMap((id) => regular(store, `${store}-${id}`, "Молоко", history, new Set([signalWeek]))));
  const network = detectOutages({
    runId: "fixture",
    asOf,
    categories: networkBuyers.flatMap((item) => item.categories),
    visits: [
      ...networkBuyers.flatMap((item) => item.visits),
      ...["S", "C1", "C2"].flatMap((store) => buyers.map((id) => ({ storeId: store, householdId: `${store}-${id}`, day: signalWeek }))),
    ],
    storeDays,
    focus: { storeId: "S", category: "Молоко" },
    params,
  });
  assert.equal(network.signals[0].localSignal, false);
  assert.equal(network.networkContext, true);

  const small = detectOutages({
    runId: "fixture",
    asOf,
    categories: regular("S", "1", "Молоко", history, new Set([signalWeek])).categories,
    visits: [...regular("S", "1", "Молоко", history).visits, { storeId: "S", householdId: "1", day: signalWeek }],
    storeDays,
    focus: { storeId: "S", category: "Молоко" },
    params,
  });
  assert.equal(small.signals[0].availability, "small_sample");
  assert.equal(small.signals[0].localSignal, false);

  const partial = detectOutages({
    runId: "fixture",
    asOf: "2017-04-26",
    categories: local.flatMap((item) => item.categories),
    visits: [...local.flatMap((item) => item.visits), ...buyers.map((id) => ({ storeId: "S", householdId: id, day: "2017-04-24" }))],
    storeDays,
    focus: { storeId: "S", category: "Молоко" },
    params,
  });
  assert.notEqual(partial.windowStart, signalWeek);
  assert.equal(partial.signals[0].localSignal, false);

  const withLater = detectOutages({
    runId: "fixture",
    asOf,
    categories: [
      ...calmCategories,
      ...calmIds.map((id) => ({ storeId: "S", householdId: id, day: "2017-05-02", category: "Молоко" })),
    ],
    visits: calmVisits,
    storeDays,
    focus: { storeId: "S", category: "Молоко" },
    params,
  });
  assert.deepEqual(withLater.signals[0], calm.signals[0]);
});

test("нулевой разброс, пустая категория и пропавшая точка", () => {
  const history = weeks("2017-01-02", 16);
  const signalWeek = "2017-04-24";
  const asOf = "2017-05-01";
  const params = { minGroup: 4, minHistoryWindows: 4, minControlStores: 2, minStoreReceiptsForZero: 5, madFloor: 0.05 };
  const buyers = ["1", "2", "3", "4"];
  const flat = buyers.flatMap((id) => regular("S", id, "Хлеб", [...history, signalWeek]));
  const controls = ["C1", "C2"].flatMap((store) => buyers.flatMap((id) => regular(store, `${store}-${id}`, "Хлеб", [...history, signalWeek])));
  const zeroSpread = detectOutages({
    runId: "fixture",
    asOf,
    categories: [...flat.flatMap((item) => item.categories), ...controls.flatMap((item) => item.categories)],
    visits: [...flat.flatMap((item) => item.visits), ...controls.flatMap((item) => item.visits)],
    storeDays: [{ storeId: "S", day: signalWeek, receipts: 10 }],
    focus: { storeId: "S", category: "Хлеб" },
    params,
  });
  assert.equal(zeroSpread.signals[0].mad, 0);
  assert.equal(zeroSpread.signals[0].localSignal, false);

  const emptyCategory = detectOutages({
    runId: "fixture",
    asOf,
    categories: buyers.flatMap((id) => regular("S", id, "Хлеб", history).categories),
    visits: [
      ...buyers.flatMap((id) => regular("S", id, "Хлеб", history).visits),
      ...buyers.map((id) => ({ storeId: "S", householdId: id, day: signalWeek })),
    ],
    storeDays: [{ storeId: "S", day: signalWeek, receipts: 12 }],
    focus: { storeId: "S", category: "Хлеб" },
    params: { ...params, minControlStores: 0, controlGap: 0 },
  });
  assert.equal(emptyCategory.signals[0].observedZero, true);
  assert.equal(emptyCategory.signals[0].numerator, 4);

  const missingStore = detectOutages({
    runId: "fixture",
    asOf,
    categories: buyers.flatMap((id) => regular("S", id, "Хлеб", history).categories),
    visits: buyers.flatMap((id) => regular("S", id, "Хлеб", history).visits),
    storeDays: [],
    focus: { storeId: "S", category: "Хлеб" },
    params,
  });
  assert.equal(missingStore.signals[0].storeObserved, false);
  assert.equal(missingStore.signals[0].observedZero, false);
  assert.match(missingStore.signals[0].explanation, /нет строк магазина/);
});

test("одинаковые дни недели объясняют −100 ₽ и оставляют −170 ₽", () => {
  const baseDays = ["2017-01-02", "2017-01-09", "2017-01-16", "2017-01-23", "2017-01-07", "2017-01-14", "2017-01-21", "2017-01-28"];
  const currentMondays = ["2017-02-06", "2017-02-13", "2017-02-20", "2017-02-27", "2017-03-06"];
  const currentSaturdays = ["2017-02-04", "2017-02-11", "2017-02-18"];
  const days: DaySale[] = [
    ...baseDays.map((day) => ({ day, salesKopecks: weekdayIndex(day) === 1 ? 10_000 : 20_000, receipts: 1, covered: true })),
    ...currentMondays.map((day) => ({ day, salesKopecks: 9_000, receipts: 1, covered: true })),
    ...currentSaturdays.map((day) => ({ day, salesKopecks: 16_000, receipts: 1, covered: true })),
  ];
  const report = weekdayComparison({
    runId: "fixture",
    bounds: { baselineStart: "2017-01-02", currentStart: "2017-02-04", cutoff: "2017-03-07" },
    days,
  });
  assert.equal(report.baseComparableKopecks, 120_000);
  assert.equal(report.currentComparableKopecks, 93_000);
  assert.equal(report.currentExpectedKopecks, 110_000);
  assert.equal(report.calendarDifferenceKopecks, -10_000);
  assert.equal(report.remainingDifferenceKopecks, -17_000);
  assert.equal(report.totalDifferenceKopecks, -27_000);
  assert.equal(report.calendarDifferenceKopecks + report.remainingDifferenceKopecks, report.totalDifferenceKopecks);
  const withCalendar = weekdayComparison({
    runId: "fixture",
    bounds: report.bounds,
    days,
    referenceCalendar: true,
  });
  assert.equal(withCalendar.currentComparableKopecks, report.currentComparableKopecks);
  assert.equal(withCalendar.calendarDifferenceKopecks, report.calendarDifferenceKopecks);
  assert.equal(weekdayIndex("2017-03-06"), 1);
  assert.equal(weekdayIndex("2017-01-01"), 0);
});

test("календарные края: нули, пропуск, закрытие и полный итог", () => {
  const bounds = { baselineStart: "2017-01-02", currentStart: "2017-01-16", cutoff: "2017-01-30" };
  const sameMean = weekdayComparison({
    runId: "fixture",
    bounds,
    days: [
      { day: "2017-01-02", salesKopecks: 10_000, receipts: 1, covered: true },
      { day: "2017-01-09", salesKopecks: 10_000, receipts: 1, covered: true },
      { day: "2017-01-16", salesKopecks: 10_000, receipts: 1, covered: true },
      { day: "2017-01-23", salesKopecks: 10_000, receipts: 1, covered: true },
    ],
  });
  assert.equal(sameMean.remainingDifferenceKopecks, 0);
  assert.equal(sameMean.calendarDifferenceKopecks, 0);

  const gap = weekdayComparison({
    runId: "fixture",
    bounds: { baselineStart: "2017-01-02", currentStart: "2017-02-06", cutoff: "2017-02-20" },
    days: [
      { day: "2017-01-09", salesKopecks: 10_000, receipts: 1, covered: true },
      { day: "2017-01-16", salesKopecks: 10_000, receipts: 1, covered: true },
      { day: "2017-02-06", salesKopecks: 10_000, receipts: 1, covered: true },
      { day: "2017-02-13", salesKopecks: 10_000, receipts: 1, covered: true },
    ],
  });
  assert.equal(gap.dates.find((row) => row.day === "2017-01-02")?.status, "absent");
  assert.equal(gap.rows.find((row) => row.weekday === 1)?.baselineDates, 2);

  const closed = weekdayComparison({
    runId: "fixture",
    bounds: { baselineStart: "2017-01-02", currentStart: "2017-01-09", cutoff: "2017-01-16" },
    days: [
      { day: "2017-01-02", salesKopecks: 10_000, receipts: 1, covered: true },
      { day: "2017-01-02", salesKopecks: 0, receipts: 0, covered: false, closure: "confirmed" },
      { day: "2017-01-09", salesKopecks: 10_000, receipts: 1, covered: true },
    ],
  });
  assert.equal(closed.dates.filter((row) => row.day === "2017-01-02").at(-1)?.status === "closed" || closed.dates.find((row) => row.day === "2017-01-02")?.status === "closed", true);

  const categoryZero = weekdayComparison({
    runId: "fixture",
    bounds: { baselineStart: "2017-01-02", currentStart: "2017-01-09", cutoff: "2017-01-23" },
    days: [
      { day: "2017-01-02", salesKopecks: 10_000, receipts: 1, covered: true },
      { day: "2017-01-09", salesKopecks: 0, receipts: 0, covered: true },
      { day: "2017-01-16", salesKopecks: 10_000, receipts: 1, covered: true },
    ],
  });
  assert.equal(categoryZero.dates.find((row) => row.day === "2017-01-09")?.status, "used");
  assert.equal(categoryZero.rows[0].currentDates, 2);

  const year = weekdayComparison({
    runId: "fixture",
    bounds: { baselineStart: "2016-12-26", currentStart: "2017-01-02", cutoff: "2017-01-09" },
    days: [
      { day: "2016-12-26", salesKopecks: 5_000, receipts: 1, covered: true },
      { day: "2017-01-02", salesKopecks: 5_000, receipts: 1, covered: true },
    ],
  });
  assert.equal(year.rows[0].weekday, 1);
  assert.equal(year.totalDifferenceKopecks, 0);
});
