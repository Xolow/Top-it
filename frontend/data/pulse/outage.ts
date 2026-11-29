import { addDays, compareText, weekStart, type Availability } from "./contract.ts";

export const OUTAGE_METHOD = "local-outage/1";

export type OutageParams = {
  historyWeeks: number;
  minDistinctWeeks: number;
  minGroup: number;
  minHistoryWindows: number;
  minControlStores: number;
  madFloor: number;
  kMad: number;
  minAbsolute: number;
  controlGap: number;
  minStoreReceiptsForZero: number;
  controlLimit: number;
};

export const OUTAGE_PARAMS: OutageParams = {
  historyWeeks: 6,
  minDistinctWeeks: 2,
  minGroup: 15,
  minHistoryWindows: 4,
  minControlStores: 3,
  madFloor: 0.05,
  kMad: 3,
  minAbsolute: 0.15,
  controlGap: 0.10,
  minStoreReceiptsForZero: 20,
  controlLimit: 8,
};

export type CategoryEvent = { storeId: string; householdId: string; day: string; category: string };
export type StoreVisitEvent = { storeId: string; householdId: string; day: string };
export type StoreReceiptDay = { storeId: string; day: string; receipts: number };

export type OutageSignal = {
  storeId: string;
  category: string;
  windowStart: string;
  windowEnd: string;
  availability: Availability;
  numerator: number | null;
  denominator: number | null;
  currentShare: number | null;
  historicalMedian: number | null;
  mad: number | null;
  deviationPp: number | null;
  thresholdPp: number | null;
  historyWindows: number;
  controlStores: number;
  controlShare: number | null;
  controlMedian: number | null;
  localSignal: boolean;
  observedZero: boolean;
  storeObserved: boolean;
  explanation: string;
};

export type OutageReport = {
  methodVersion: string;
  runId: string;
  params: OutageParams;
  asOf: string;
  windowStart: string | null;
  windowEnd: string | null;
  availability: Availability;
  networkContext: boolean;
  signals: OutageSignal[];
  explanation: string;
};

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function completeWeeks(firstDay: string, asOf: string) {
  const weeks: string[] = [];
  for (let day = weekStart(firstDay); addDays(day, 7) <= asOf; day = addDays(day, 7)) weeks.push(day);
  return weeks;
}

type PairSeries = Map<string, Map<string, Set<string>>>;
type Index = {
  pairs: PairSeries;
  visits: Map<string, Map<string, Set<string>>>;
  storeWeekReceipts: Map<string, Map<string, number>>;
  categoryPresent: Set<string>;
};

function buildIndex(categories: CategoryEvent[], visits: StoreVisitEvent[], storeDays: StoreReceiptDay[], asOf: string): Index {
  const pairs: PairSeries = new Map();
  const visitWeeks: Index["visits"] = new Map();
  const storeWeekReceipts: Index["storeWeekReceipts"] = new Map();
  const categoryPresent = new Set<string>();
  for (const event of categories) {
    if (event.day >= asOf) continue;
    const week = weekStart(event.day);
    const key = `${event.storeId}\u0000${event.category}`;
    const households = pairs.get(key) ?? new Map();
    const weeks = households.get(event.householdId) ?? new Set<string>();
    weeks.add(week);
    households.set(event.householdId, weeks);
    pairs.set(key, households);
  }
  for (const event of visits) {
    if (event.day >= asOf) continue;
    const week = weekStart(event.day);
    const households = visitWeeks.get(event.storeId) ?? new Map();
    const weeks = households.get(event.householdId) ?? new Set<string>();
    weeks.add(week);
    households.set(event.householdId, weeks);
    visitWeeks.set(event.storeId, households);
  }
  for (const day of storeDays) {
    if (day.day >= asOf || day.receipts <= 0) continue;
    const week = weekStart(day.day);
    if (day.receipts > 0) categoryPresent.add(`${day.storeId}\u0000${week}`);
    const stores = storeWeekReceipts.get(day.storeId) ?? new Map();
    stores.set(week, (stores.get(week) ?? 0) + day.receipts);
    storeWeekReceipts.set(day.storeId, stores);
  }
  return { pairs, visits: visitWeeks, storeWeekReceipts, categoryPresent };
}

function historyWeeks(window: string, params: OutageParams) {
  const weeks: string[] = [];
  for (let back = params.historyWeeks; back >= 1; back -= 1) weeks.push(addDays(window, -7 * back));
  return weeks;
}

function absence(index: Index, storeId: string, category: string, window: string, params: OutageParams) {
  const history = new Set(historyWeeks(window, params));
  const households = index.pairs.get(`${storeId}\u0000${category}`);
  const storeVisits = index.visits.get(storeId);
  let numerator = 0;
  let denominator = 0;
  let historyHouseholds = 0;
  for (const [household, weeks] of households ?? []) {
    let count = 0;
    for (const week of weeks) if (history.has(week)) count += 1;
    if (count > 0) historyHouseholds += 1;
    if (count < params.minDistinctWeeks) continue;
    if (!storeVisits?.get(household)?.has(window)) continue;
    denominator += 1;
    if (!weeks.has(window)) numerator += 1;
  }
  return {
    numerator,
    denominator,
    share: denominator ? numerator / denominator : null,
    historyHouseholds,
  };
}

function evaluatePair(
  index: Index,
  storeId: string,
  category: string,
  window: string,
  weeks: string[],
  params: OutageParams,
  read: (storeId: string, category: string, week: string) => ReturnType<typeof absence>,
  storesByCategory: Map<string, string[]>,
): OutageSignal {
  const current = read(storeId, category, window);
  const priorWeeks = weeks.filter((item) => item < window).slice(-12);
  const historyShares = priorWeeks
    .map((item) => read(storeId, category, item))
    .filter((item) => item.denominator > 0)
    .map((item) => item.share ?? 0);
  const historicalMedian = median(historyShares);
  const deviations = historicalMedian == null ? [] : historyShares.map((value) => Math.abs(value - historicalMedian));
  const mad = median(deviations);
  const spread = Math.max(mad ?? 0, params.madFloor);
  const threshold = Math.max(params.minAbsolute, params.kMad * spread);
  const deviation = current.share != null && historicalMedian != null ? current.share - historicalMedian : null;
  const storeReceipts = index.storeWeekReceipts.get(storeId)?.get(window) ?? 0;
  const pairWeeks = index.pairs.get(`${storeId}\u0000${category}`);
  let categoryPresent = false;
  for (const item of pairWeeks?.values() ?? []) {
    if (item.has(window)) { categoryPresent = true; break; }
  }
  let visiting = 0;
  for (const item of index.visits.get(storeId)?.values() ?? []) if (item.has(window)) visiting += 1;
  const storeObserved = storeReceipts > 0 || visiting > 0;
  const observedZero = storeObserved && storeReceipts >= params.minStoreReceiptsForZero && !categoryPresent;

  const history = new Set(historyWeeks(window, params));
  const volumes = new Map<string, number>();
  const volume = (id: string) => {
    const saved = volumes.get(id);
    if (saved != null) return saved;
    const households = index.pairs.get(`${id}\u0000${category}`);
    let count = 0;
    for (const item of households?.values() ?? []) for (const week of item) if (history.has(week)) count += 1;
    volumes.set(id, count);
    return count;
  };
  const ownVolume = volume(storeId);
  const controls = (storesByCategory.get(category) ?? [])
    .filter((id) => id !== storeId && volume(id) > 0)
    .sort((a, b) => Math.abs(volume(a) - ownVolume) - Math.abs(volume(b) - ownVolume) || compareText(a, b))
    .slice(0, params.controlLimit);
  const controlCurrent = controls
    .map((id) => read(id, category, window))
    .filter((item) => item.denominator > 0)
    .map((item) => item.share ?? 0);
  const controlHistory = priorWeeks.flatMap((item) => controls
    .map((id) => read(id, category, item))
    .filter((row) => row.denominator > 0)
    .map((row) => row.share ?? 0));
  const controlShare = controlCurrent.length ? controlCurrent.reduce((sum, value) => sum + value, 0) / controlCurrent.length : null;
  const controlMedian = median(controlHistory);
  const controlRise = controlShare != null && controlMedian != null ? controlShare - controlMedian : null;
  const historyOk = historyShares.length >= params.minHistoryWindows && deviation != null && deviation >= threshold;
  const controlOk = controls.length >= params.minControlStores && controlRise != null && deviation != null && deviation - controlRise >= params.controlGap;
  const groupOk = current.denominator >= params.minGroup;

  let availability: Availability = "data";
  if (!storeObserved) availability = "incomplete_coverage";
  else if (current.denominator === 0) availability = observedZero ? "data" : "no_observations";
  else if (!groupOk) availability = "small_sample";
  else if (historyShares.length < params.minHistoryWindows || controls.length < params.minControlStores) availability = "incomplete_coverage";

  const localSignal = availability === "data" && groupOk && historyOk && controlOk;
  const explanation = !storeObserved
    ? "В проверяемом окне нет строк магазина. Это отдельный статус наблюдаемости, а не ноль по категории."
    : observedZero && current.denominator === 0
      ? "Категория выпала из покупок при наблюдаемом магазине. Регулярной базы в окне нет. Стоит проверить ассортимент и доступность: остатки в этой публикации не переданы."
      : localSignal
        ? "Доля активных регулярных покупателей без категории выше истории точки и динамики сопоставимых магазинов. Категория выпала из покупок группы, стоит проверить ассортимент и доступность."
        : availability === "small_sample"
          ? "Группа меньше порога методики, автоматический сигнал не ставится."
          : availability === "incomplete_coverage"
            ? "Не хватает истории или контрольных точек. Показано наблюдение без автоматического сигнала."
            : "Отклонение не подтверждено одновременно историей точки и контрольными магазинами.";

  return {
    storeId,
    category,
    windowStart: window,
    windowEnd: addDays(window, 7),
    availability: localSignal ? "data" : availability,
    numerator: current.denominator ? current.numerator : observedZero ? 0 : current.numerator,
    denominator: current.denominator || null,
    currentShare: current.share,
    historicalMedian,
    mad,
    deviationPp: deviation == null ? null : deviation * 100,
    thresholdPp: threshold * 100,
    historyWindows: historyShares.length,
    controlStores: controls.length,
    controlShare,
    controlMedian,
    localSignal,
    observedZero,
    storeObserved,
    explanation,
  };
}

export function detectOutages(input: {
  runId: string;
  asOf: string;
  categories: CategoryEvent[];
  visits: StoreVisitEvent[];
  storeDays?: StoreReceiptDay[];
  focus?: { storeId: string; category: string };
  params?: Partial<OutageParams>;
  limit?: number;
}): OutageReport {
  const params = { ...OUTAGE_PARAMS, ...input.params };
  const index = buildIndex(input.categories, input.visits, input.storeDays ?? [], input.asOf);
  const first = [...input.categories, ...input.visits].map((event) => event.day).filter((day) => day < input.asOf).sort()[0];
  const weeks = first ? completeWeeks(first, input.asOf) : [];
  const window = weeks.at(-1) ?? null;
  if (!window) {
    return {
      methodVersion: OUTAGE_METHOD,
      runId: input.runId,
      params,
      asOf: input.asOf,
      windowStart: null,
      windowEnd: null,
      availability: "incomplete_coverage",
      networkContext: false,
      signals: [],
      explanation: "Нет ни одной полной недели до даты среза. Неполная последняя неделя в сигнал не входит.",
    };
  }

  const cache = new Map<string, ReturnType<typeof absence>>();
  const read = (storeId: string, category: string, week: string) => {
    const key = `${storeId}\u0000${category}\u0000${week}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const value = absence(index, storeId, category, week, params);
    cache.set(key, value);
    return value;
  };
  const storesByCategory = new Map<string, string[]>();
  for (const key of index.pairs.keys()) {
    const [storeId, category] = key.split("\u0000");
    const list = storesByCategory.get(category) ?? [];
    list.push(storeId);
    storesByCategory.set(category, list);
  }
  const evaluated = [...index.pairs.keys()].flatMap((key) => {
    const [storeId, category] = key.split("\u0000");
    const households = index.pairs.get(key);
    const focused = input.focus?.storeId === storeId && input.focus.category === category;
    if (!focused && (households?.size ?? 0) < params.minGroup) return [];
    return [evaluatePair(index, storeId, category, window, weeks, params, read, storesByCategory)];
  });
  const large = evaluated.filter((signal) => signal.denominator != null && signal.denominator >= params.minGroup && (signal.deviationPp ?? 0) >= params.minAbsolute * 100);
  const networkContext = large.length >= 3 && large.length / Math.max(1, evaluated.filter((signal) => (signal.denominator ?? 0) >= params.minGroup).length) >= 0.3;
  const focusSignal = input.focus
    ? evaluatePair(index, input.focus.storeId, input.focus.category, window, weeks, params, read, storesByCategory)
    : null;
  const ranked = evaluated
    .filter((signal) => !focusSignal || signal.storeId !== focusSignal.storeId || signal.category !== focusSignal.category)
    .sort((a, b) => Number(b.localSignal) - Number(a.localSignal)
      || Number((b.denominator ?? 0) >= params.minGroup) - Number((a.denominator ?? 0) >= params.minGroup)
      || (b.deviationPp ?? -1) - (a.deviationPp ?? -1)
      || compareText(a.storeId, b.storeId) || compareText(a.category, b.category));
  const substantial = ranked.filter((signal) => signal.localSignal || (signal.denominator ?? 0) >= params.minGroup);
  const pool = substantial.length ? substantial : ranked;
  const signals = focusSignal ? [focusSignal, ...pool].slice(0, input.limit ?? 5) : pool.slice(0, input.limit ?? 5);

  return {
    methodVersion: OUTAGE_METHOD,
    runId: input.runId,
    params,
    asOf: input.asOf,
    windowStart: window,
    windowEnd: addDays(window, 7),
    availability: signals.some((signal) => signal.localSignal) ? "data" : signals[0]?.availability ?? "no_observations",
    networkContext,
    signals,
    explanation: `Методика ${OUTAGE_METHOD}: регулярный покупатель брал категорию в магазине минимум в ${params.minDistinctWeeks} разных неделях из предыдущих ${params.historyWeeks} полных недель. Метрика — доля тех, кто в полной неделе всё ещё покупает в магазине, но без этой категории. История — медиана и MAD с нижней границей разброса ${params.madFloor}. Контрольные магазины выбираются по объёму категории до проверяемой недели. Автоматический локальный сигнал требует подтверждения обеими базами. Порог группы ${params.minGroup}, абсолютное отклонение ${params.minAbsolute * 100} п. п. Остатки не переданы.`,
  };
}
