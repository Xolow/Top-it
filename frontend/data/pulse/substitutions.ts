import {
  UNKNOWN_CATEGORY,
  type Availability,
  type Bounds,
  type Metric,
  type Scope,
  compareText,
  metric,
} from "./contract.ts";

export const SUBSTITUTION_METHOD = "basket-substitution/1";
export const SUBSTITUTION_COMPARE_MIN = 30;

export type CategoryPresence = {
  householdId: string;
  period: 0 | 1;
  category: string;
  days: number;
};

export type PurchaseActivity = {
  householdId: string;
  period: 0 | 1;
  receipts: number;
};

export type SubstitutionGroups = {
  kept: string[];
  switched: string[];
  absent: string[];
};

export type SubstitutionCandidate = {
  category: string;
  starters: number;
  continuers: number;
  starterDenominator: number;
  starterShare: number | null;
  keptStarters: number;
  keptDenominator: number;
  keptShare: number | null;
  deltaPp: number | null;
  comparison: Availability;
  activeWithoutA: number;
  starterIds: string[];
  continuerIds: string[];
};

export type SubstitutionReport = {
  methodVersion: string;
  runId: string;
  bounds: Bounds;
  scope: Scope;
  category: string;
  habitDays: number;
  availability: Availability;
  explanation: string;
  base: number;
  groups: { kept: number; switched: number; absent: number };
  members: SubstitutionGroups;
  habit: Record<string, number>;
  candidates: SubstitutionCandidate[];
  excludedUnknownStarters: number;
  metrics: Metric[];
};

function share(numerator: number, denominator: number) {
  return denominator > 0 ? numerator / denominator : null;
}

export function basketSubstitution(input: {
  runId: string;
  bounds: Bounds;
  scope: Scope;
  category: string;
  habitDays?: number;
  compareMin?: number;
  presence: CategoryPresence[];
  activity: PurchaseActivity[];
  limit?: number;
}): SubstitutionReport {
  const habitDays = input.habitDays ?? 1;
  const compareMin = input.compareMin ?? SUBSTITUTION_COMPARE_MIN;
  const category = input.category;
  const categories = new Map<string, { before: Set<string>; after: Set<string> }>();
  const habit = new Map<string, number>();
  for (const row of input.presence) {
    if (row.days <= 0) continue;
    const buyer = categories.get(row.householdId) ?? { before: new Set<string>(), after: new Set<string>() };
    if (row.period === 0) buyer.before.add(row.category);
    else buyer.after.add(row.category);
    categories.set(row.householdId, buyer);
    if (row.period === 0 && row.category === category) {
      habit.set(row.householdId, Math.max(habit.get(row.householdId) ?? 0, row.days));
    }
  }
  const active = new Map<string, { before: boolean; after: boolean }>();
  for (const row of input.activity) {
    if (row.receipts <= 0) continue;
    const current = active.get(row.householdId) ?? { before: false, after: false };
    if (row.period === 0) current.before = true;
    else current.after = true;
    active.set(row.householdId, current);
  }

  const members: SubstitutionGroups = { kept: [], switched: [], absent: [] };
  const habitRecord: Record<string, number> = {};
  for (const [id, days] of habit) {
    if (days < habitDays) continue;
    habitRecord[id] = days;
    const state = categories.get(id);
    const buying = active.get(id);
    if (state?.after.has(category)) members.kept.push(id);
    else if (buying?.after) members.switched.push(id);
    else members.absent.push(id);
  }
  for (const list of Object.values(members)) list.sort(compareText);
  const base = members.kept.length + members.switched.length + members.absent.length;
  const scope = input.scope;
  const emptyMetric = (explanation: string, availability: Availability): Metric => metric({
    runId: input.runId,
    methodVersion: SUBSTITUTION_METHOD,
    bounds: input.bounds,
    scope,
    numerator: base,
    denominator: base,
    value: null,
    availability,
    appliedThreshold: habitDays,
    groupSize: base,
    explanation,
  });

  if (!category || category === UNKNOWN_CATEGORY) {
    return {
      methodVersion: SUBSTITUTION_METHOD,
      runId: input.runId,
      bounds: input.bounds,
      scope,
      category,
      habitDays,
      availability: "no_observations",
      explanation: "Для карты замен нужна известная категория. Неизвестные категории в кандидаты не входят.",
      base: 0,
      groups: { kept: 0, switched: 0, absent: 0 },
      members: { kept: [], switched: [], absent: [] },
      habit: {},
      candidates: [],
      excludedUnknownStarters: 0,
      metrics: [emptyMetric("Категория не выбрана или неизвестна.", "no_observations")],
    };
  }

  if (base === 0) {
    return {
      methodVersion: SUBSTITUTION_METHOD,
      runId: input.runId,
      bounds: input.bounds,
      scope,
      category,
      habitDays,
      availability: "no_observations",
      explanation: habitDays > 1
        ? `В базовом месяце нет покупателей с категорией «${category}» минимум в ${habitDays} разных днях.`
        : `В базовом месяце нет подтверждённых покупок категории «${category}».`,
      base: 0,
      groups: { kept: 0, switched: 0, absent: 0 },
      members,
      habit: habitRecord,
      candidates: [],
      excludedUnknownStarters: 0,
      metrics: [emptyMetric("База пустая.", "no_observations")],
    };
  }

  const names = new Set<string>();
  for (const id of members.switched) {
    const state = categories.get(id);
    for (const name of state?.after ?? []) if (name !== category) names.add(name);
    for (const name of state?.before ?? []) if (name !== category) names.add(name);
  }
  let excludedUnknownStarters = 0;
  const candidates: SubstitutionCandidate[] = [];
  for (const name of names) {
    const switchedWithout = members.switched.filter((id) => !categories.get(id)?.before.has(name));
    const starters = switchedWithout.filter((id) => categories.get(id)?.after.has(name));
    const continuers = members.switched.filter((id) => categories.get(id)?.before.has(name) && categories.get(id)?.after.has(name));
    const keptWithout = members.kept.filter((id) => !categories.get(id)?.before.has(name));
    const keptStarters = keptWithout.filter((id) => categories.get(id)?.after.has(name));
    const starterShare = share(starters.length, switchedWithout.length);
    const keptShare = share(keptStarters.length, keptWithout.length);
    const comparable = switchedWithout.length >= compareMin && keptWithout.length >= compareMin && starterShare != null && keptShare != null;
    const row: SubstitutionCandidate = {
      category: name,
      starters: starters.length,
      continuers: continuers.length,
      starterDenominator: switchedWithout.length,
      starterShare,
      keptStarters: keptStarters.length,
      keptDenominator: keptWithout.length,
      keptShare,
      deltaPp: comparable ? (starterShare - keptShare) * 100 : null,
      comparison: comparable ? "data" : "small_sample",
      activeWithoutA: members.switched.length,
      starterIds: starters,
      continuerIds: continuers,
    };
    if (name === UNKNOWN_CATEGORY) {
      excludedUnknownStarters = starters.length;
      continue;
    }
    candidates.push(row);
  }
  candidates.sort((a, b) => b.starters - a.starters || compareText(a.category, b.category));
  const limited = candidates.slice(0, input.limit ?? candidates.length);
  const storeNote = scope.storeId
    ? "Присутствие категории и активность считаются внутри выбранного магазина."
    : "Область — вся сеть.";
  const habitNote = habitDays > 1
    ? ` В базу входят только покупатели с категорией минимум в ${habitDays} разных днях базового месяца. То же правило задаёт базу до деления на исходы.`
    : " Ограничение «хотя бы два разных дня» не применено.";

  return {
    methodVersion: SUBSTITUTION_METHOD,
    runId: input.runId,
    bounds: input.bounds,
    scope,
    category,
    habitDays,
    availability: "data",
    explanation: `${storeNote} База — уникальные покупатели с подтверждённой покупкой «${category}» в первом месяце.${habitNote} Исходы второго месяца взаимоисключающие. Категория появилась в корзине по сравнению с предыдущим месяцем, если её не было в первом и она есть во втором. Формулировка «после исчезновения ${category} в корзине появился другой раздел» — гипотеза о замене, а не подтверждение причины.`,
    base,
    groups: { kept: members.kept.length, switched: members.switched.length, absent: members.absent.length },
    members,
    habit: habitRecord,
    candidates: limited,
    excludedUnknownStarters,
    metrics: [
      metric({
        runId: input.runId,
        methodVersion: SUBSTITUTION_METHOD,
        bounds: input.bounds,
        scope,
        numerator: members.switched.length,
        denominator: base,
        value: members.switched.length / base,
        availability: "data",
        appliedThreshold: habitDays,
        groupSize: base,
        explanation: "Доля базовых покупателей, которые во втором месяце покупали в области без выбранной категории.",
      }),
    ],
  };
}
