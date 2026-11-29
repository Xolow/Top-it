export type CalendarMark = {
  day: string;
  country: "RU";
  region: null;
  type: "holiday" | "transferred_day_off";
  source: string;
  label: string;
};

const LAW = "ТК РФ ст. 112";
const TRANSFER = "Постановление Правительства РФ от 04.08.2016 № 756";

/** Reference layer for 2017. It labels dates and does not close stores or change US-panel totals. */
export const RU_CALENDAR_2017: CalendarMark[] = [
  ...["2017-01-01", "2017-01-02", "2017-01-03", "2017-01-04", "2017-01-05", "2017-01-06", "2017-01-07", "2017-01-08"].map((day) => ({
    day, country: "RU" as const, region: null, type: "holiday" as const, source: LAW, label: "Новогодние каникулы",
  })),
  { day: "2017-02-23", country: "RU", region: null, type: "holiday", source: LAW, label: "День защитника Отечества" },
  { day: "2017-02-24", country: "RU", region: null, type: "transferred_day_off", source: TRANSFER, label: "Перенос выходного с 1 января" },
  { day: "2017-03-08", country: "RU", region: null, type: "holiday", source: LAW, label: "Международный женский день" },
  { day: "2017-05-01", country: "RU", region: null, type: "holiday", source: LAW, label: "Праздник Весны и Труда" },
  { day: "2017-05-08", country: "RU", region: null, type: "transferred_day_off", source: TRANSFER, label: "Перенос выходного с 7 января" },
  { day: "2017-05-09", country: "RU", region: null, type: "holiday", source: LAW, label: "День Победы" },
  { day: "2017-06-12", country: "RU", region: null, type: "holiday", source: LAW, label: "День России" },
  { day: "2017-11-04", country: "RU", region: null, type: "holiday", source: LAW, label: "День народного единства" },
  { day: "2017-11-06", country: "RU", region: null, type: "transferred_day_off", source: `${LAW}: выходной с субботы 4 ноября`, label: "Перенос выходного с 4 ноября" },
];

export function calendarMarks(days: string[], enabled: boolean) {
  if (!enabled) return new Map<string, CalendarMark>();
  const wanted = new Set(days);
  return new Map(RU_CALENDAR_2017.filter((mark) => wanted.has(mark.day)).map((mark) => [mark.day, mark]));
}
