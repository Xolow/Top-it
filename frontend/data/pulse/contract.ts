/** Shared contracts for the six retail readings. Money is integer kopecks until display. */

export const UNKNOWN_CATEGORY = "Неизвестная категория";

export const AVAILABILITY = [
  "data",
  "no_observations",
  "small_sample",
  "incomplete_coverage",
  "needs_metadata",
  "publication_unavailable",
] as const;

export type Availability = (typeof AVAILABILITY)[number];

export const availabilityLabel: Record<Availability, string> = {
  data: "Есть данные",
  no_observations: "Нет подходящих наблюдений",
  small_sample: "Малая выборка",
  incomplete_coverage: "Неполное покрытие",
  needs_metadata: "Требуются метаданные",
  publication_unavailable: "Публикация временно недоступна",
};

export type Bounds = {
  baselineStart: string;
  currentStart: string;
  cutoff: string;
};

export type Scope = {
  storeId: string | null;
  categoryId: string | null;
  label: string;
};

export type Metric = {
  runId: string;
  methodVersion: string;
  bounds: Bounds;
  scope: Scope;
  numerator: number | null;
  denominator: number | null;
  value: number | null;
  availability: Availability;
  appliedThreshold: number | null;
  groupSize: number | null;
  explanation: string;
};

export const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isDay(value: string) {
  if (!DAY.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** purchase_day is already the source wall-clock date. Weekday is taken in UTC so the calendar date does not shift. */
export function weekdayIndex(day: string) {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

export const WEEKDAY_NAMES = ["Воскресенье", "Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота"];

export function addDays(day: string, count: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(start: string, end: string) {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
}

export function eachDay(start: string, end: string) {
  const days: string[] = [];
  for (let day = start; day < end; day = addDays(day, 1)) days.push(day);
  return days;
}

export function weekStart(day: string) {
  return addDays(day, -((weekdayIndex(day) + 6) % 7));
}

/** Half-open months: P0 is [baseline, current), P1 is [current, cutoff). */
export function periodOf(day: string, bounds: Bounds): 0 | 1 | null {
  if (day >= bounds.baselineStart && day < bounds.currentStart) return 0;
  if (day >= bounds.currentStart && day < bounds.cutoff) return 1;
  return null;
}

export function divRoundHalfUp(numerator: bigint, denominator: bigint) {
  if (denominator === 0n) throw new Error("Деление на ноль");
  const negative = (numerator < 0n) !== (denominator < 0n);
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const rounded = (n + d / 2n) / d;
  return negative ? -rounded : rounded;
}

export function formatKopecks(kopecks: number) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(kopecks / 100);
}

export function formatCount(value: number) {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(value);
}

export function formatShare(numerator: number | null, denominator: number | null) {
  if (numerator == null || denominator == null || denominator === 0) return "—";
  return `${formatCount(numerator)} / ${formatCount(denominator)}`;
}

export function formatPp(value: number | null) {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${new Intl.NumberFormat("ru-RU", { signDisplay: "exceptZero", maximumFractionDigits: 1 }).format(value)} п. п.`;
}

export function metric(partial: Metric): Metric {
  return partial;
}

export function isPositiveCategoryLine(quantity: number, cents: number) {
  return quantity > 0 && cents > 0;
}

export function pickExample<T extends { day: string; id: string }>(rows: T[]) {
  const ordered = [...rows].sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id, "ru", { numeric: true }));
  return { picked: ordered[0] ?? null, available: ordered.length };
}

export function compareText(a: string, b: string) {
  return a.localeCompare(b, "ru", { numeric: true });
}

export const PULSE_SECTIONS = [
  { key: "substitutions", title: "Карта замен", description: "Какие категории появились у покупателей, которые перестали брать выбранную" },
  { key: "flow", title: "Переток покупателей", description: "Куда уходят покупатели точки, которых больше не видно в ней" },
  { key: "weekdays", title: "Одинаковые дни недели", description: "Изменение продаж с поправкой на состав понедельников, суббот и других дней" },
  { key: "outage", title: "Сбой в точке или категории", description: "Локальное выпадение категории на фоне истории точки и других магазинов" },
  { key: "payback", title: "Окупаемость удержания", description: "Сколько дополнительных покупок нужно, чтобы окупить контакты и скидки" },
  { key: "promo", title: "Динамика после акции", description: "Что произошло во время акции и сохранилось ли после её окончания" },
] as const;

export type PulseSection = (typeof PULSE_SECTIONS)[number]["key"];

export const PULSE_KEYS = new Set<string>(PULSE_SECTIONS.map((item) => item.key));

export function pulseSection(value: string | undefined) {
  return PULSE_SECTIONS.find((item) => item.key === value);
}
