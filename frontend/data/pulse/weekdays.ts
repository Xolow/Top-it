import { divRoundHalfUp } from "./contract.ts";
import { calendarMarks, type CalendarMark } from "./calendar-ru.ts";
import {
  WEEKDAY_NAMES,
  type Availability,
  type Bounds,
  eachDay,
  weekdayIndex,
} from "./contract.ts";

export const WEEKDAY_METHOD = "weekday-calendar/1";

export type DaySale = {
  day: string;
  salesKopecks: number;
  receipts: number;
  covered: boolean;
  closure?: "confirmed" | null;
  extract?: "incomplete" | null;
};

export type WeekdayDateRow = {
  day: string;
  weekday: number;
  salesKopecks: number;
  receipts: number;
  status: "used" | "absent" | "closed" | "incomplete" | "weekday_not_comparable";
  reason: string;
  mark?: CalendarMark;
};

export type WeekdayRow = {
  weekday: number;
  label: string;
  baselineDates: number;
  currentDates: number;
  baselineSalesKopecks: number;
  currentSalesKopecks: number;
  baselineReceipts: number;
  currentReceipts: number;
  baselineMeanKopecks: number;
  currentMeanKopecks: number;
};

export type WeekdayReport = {
  methodVersion: string;
  runId: string;
  bounds: Bounds;
  availability: Availability;
  explanation: string;
  referenceCalendar: boolean;
  rows: WeekdayRow[];
  dates: WeekdayDateRow[];
  fullBaselineKopecks: number;
  fullCurrentKopecks: number;
  baseComparableKopecks: number;
  currentExpectedKopecks: number;
  currentComparableKopecks: number;
  calendarDifferenceKopecks: number;
  remainingDifferenceKopecks: number;
  totalDifferenceKopecks: number;
  relativeToExpected: number | null;
  comparableReceipts: number;
  averageCheckKopecks: number | null;
  usedDates: number;
  excludedDates: number;
  fullScopeDiffers: boolean;
};

function statusFor(day: DaySale | undefined): { status: WeekdayDateRow["status"]; reason: string; sales: number; receipts: number } {
  if (day?.closure === "confirmed") return { status: "closed", reason: "Подтверждённое закрытие точки", sales: 0, receipts: 0 };
  if (day?.extract === "incomplete") return { status: "incomplete", reason: "Неполная выгрузка", sales: 0, receipts: 0 };
  if (!day?.covered) return { status: "absent", reason: "Нет строк на эту дату до фильтра категории", sales: 0, receipts: 0 };
  return { status: "used", reason: "Дата участвует в сопоставлении", sales: day.salesKopecks, receipts: day.receipts };
}

export function weekdayComparison(input: {
  runId: string;
  bounds: Bounds;
  days: DaySale[];
  referenceCalendar?: boolean;
  omit?: (day: string) => boolean;
}): WeekdayReport {
  const referenceCalendar = input.referenceCalendar === true;
  const facts = new Map(input.days.map((day) => [day.day, day]));
  const marks = calendarMarks(
    [...eachDay(input.bounds.baselineStart, input.bounds.currentStart), ...eachDay(input.bounds.currentStart, input.bounds.cutoff)],
    referenceCalendar,
  );
  const draft: WeekdayDateRow[] = [];
  const pushRange = (start: string, end: string) => {
    for (const day of eachDay(start, end)) {
      if (input.omit?.(day)) continue;
      const fact = statusFor(facts.get(day));
      draft.push({
        day,
        weekday: weekdayIndex(day),
        salesKopecks: fact.sales,
        receipts: fact.receipts,
        status: fact.status,
        reason: fact.reason,
        mark: marks.get(day),
      });
    }
  };
  pushRange(input.bounds.baselineStart, input.bounds.currentStart);
  pushRange(input.bounds.currentStart, input.bounds.cutoff);

  const usable = new Set<number>();
  for (let weekday = 0; weekday < 7; weekday += 1) {
    const baseline = draft.some((row) => row.day < input.bounds.currentStart && row.weekday === weekday && row.status === "used");
    const current = draft.some((row) => row.day >= input.bounds.currentStart && row.weekday === weekday && row.status === "used");
    if (baseline && current) usable.add(weekday);
  }
  for (const row of draft) {
    if (row.status === "used" && !usable.has(row.weekday)) {
      row.status = "weekday_not_comparable";
      row.reason = "Для этого дня недели нет пригодных дат в обоих месяцах";
    }
  }

  const rows: WeekdayRow[] = [];
  for (const weekday of [...usable].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))) {
    const baseline = draft.filter((row) => row.weekday === weekday && row.day < input.bounds.currentStart && row.status === "used");
    const current = draft.filter((row) => row.weekday === weekday && row.day >= input.bounds.currentStart && row.status === "used");
    const baselineSales = baseline.reduce((sum, row) => sum + row.salesKopecks, 0);
    const currentSales = current.reduce((sum, row) => sum + row.salesKopecks, 0);
    rows.push({
      weekday,
      label: WEEKDAY_NAMES[weekday],
      baselineDates: baseline.length,
      currentDates: current.length,
      baselineSalesKopecks: baselineSales,
      currentSalesKopecks: currentSales,
      baselineReceipts: baseline.reduce((sum, row) => sum + row.receipts, 0),
      currentReceipts: current.reduce((sum, row) => sum + row.receipts, 0),
      baselineMeanKopecks: Number(divRoundHalfUp(BigInt(baselineSales), BigInt(baseline.length))),
      currentMeanKopecks: Number(divRoundHalfUp(BigInt(currentSales), BigInt(current.length))),
    });
  }

  let expected = 0n;
  let baseComparable = 0n;
  let currentComparable = 0n;
  for (const row of rows) {
    baseComparable += BigInt(row.baselineSalesKopecks);
    currentComparable += BigInt(row.currentSalesKopecks);
    expected += divRoundHalfUp(BigInt(row.currentDates) * BigInt(row.baselineSalesKopecks), BigInt(row.baselineDates));
  }
  const fullBaseline = draft.filter((row) => row.day < input.bounds.currentStart && row.status !== "closed" && row.status !== "incomplete" && facts.get(row.day)?.covered)
    .reduce((sum, row) => sum + row.salesKopecks, 0);
  const fullCurrent = draft.filter((row) => row.day >= input.bounds.currentStart && row.status !== "closed" && row.status !== "incomplete" && facts.get(row.day)?.covered)
    .reduce((sum, row) => sum + row.salesKopecks, 0);
  const comparableReceipts = rows.reduce((sum, row) => sum + row.currentReceipts, 0);
  const usedDates = draft.filter((row) => row.status === "used").length;
  const excludedDates = draft.length - usedDates;
  const availability: Availability = rows.length === 0 ? "no_observations" : excludedDates > 0 ? "incomplete_coverage" : "data";
  const currentExpected = Number(expected);
  const currentValue = Number(currentComparable);
  const baseValue = Number(baseComparable);

  return {
    methodVersion: WEEKDAY_METHOD,
    runId: input.runId,
    bounds: input.bounds,
    availability,
    referenceCalendar,
    explanation: "Сначала строится календарь всех дат полуоткрытых месяцев, затем покрытие на уровне магазина и даты до фильтра категории. В сопоставимую часть входят только дни недели, у которых есть пригодные даты в обоих месяцах. Ожидаемый итог — число таких дат текущего месяца, умноженное на среднюю выручку базового месяца в этот день недели. Справочный календарь РФ подписывает даты и не меняет расчёт американской панели. Праздник, перенос выходного и подтверждённое закрытие — разные признаки. Для 25 декабря в исходном наборе нет строк, пара ноябрь–декабрь в публикацию не входит.",
    rows,
    dates: draft,
    fullBaselineKopecks: fullBaseline,
    fullCurrentKopecks: fullCurrent,
    baseComparableKopecks: baseValue,
    currentExpectedKopecks: currentExpected,
    currentComparableKopecks: currentValue,
    calendarDifferenceKopecks: currentExpected - baseValue,
    remainingDifferenceKopecks: currentValue - currentExpected,
    totalDifferenceKopecks: currentValue - baseValue,
    relativeToExpected: currentExpected > 0 ? (currentValue - currentExpected) / currentExpected : null,
    comparableReceipts,
    averageCheckKopecks: comparableReceipts > 0 ? Number(divRoundHalfUp(currentComparable, BigInt(comparableReceipts))) : null,
    usedDates,
    excludedDates,
    fullScopeDiffers: fullBaseline !== baseValue || fullCurrent !== currentValue,
  };
}
