import {
  type Availability,
  type Bounds,
  type Metric,
  type Scope,
  compareText,
  metric,
} from "./contract.ts";

export const FLOW_METHOD = "store-flow/1";

export type StoreVisit = {
  householdId: string;
  period: 0 | 1;
  storeId: string;
  receipts: number;
  cents: number;
};

export type FlowDestination = {
  storeId: string;
  buyers: number;
  seenInBaseline: number;
  share: number | null;
  primaryBuyers: number;
  buyerIds: string[];
};

export type FlowReport = {
  methodVersion: string;
  runId: string;
  bounds: Bounds;
  scope: Scope;
  storeId: string;
  availability: Availability;
  explanation: string;
  base: number;
  returned: number;
  flowed: number;
  absent: number;
  members: { returned: string[]; flowed: string[]; absent: string[] };
  stayedInNetworkShare: number | null;
  stayedAmongLeaversShare: number | null;
  destinations: FlowDestination[];
  primaryTotals: number;
  revenueBaselineKopecks: number;
  revenueElsewhereKopecks: number;
  metrics: Metric[];
};

function share(numerator: number, denominator: number) {
  return denominator > 0 ? numerator / denominator : null;
}

export function storeFlow(input: {
  runId: string;
  bounds: Bounds;
  storeId: string;
  visits: StoreVisit[];
  networkReceipts?: { baseline: number; current: number };
  limit?: number;
}): FlowReport {
  const storeId = input.storeId;
  const byBuyer = new Map<string, StoreVisit[]>();
  for (const visit of input.visits) {
    if (visit.receipts <= 0) continue;
    const list = byBuyer.get(visit.householdId) ?? [];
    list.push(visit);
    byBuyer.set(visit.householdId, list);
  }
  const members = { returned: [] as string[], flowed: [] as string[], absent: [] as string[] };
  let revenueBaseline = 0;
  let revenueElsewhere = 0;
  for (const [id, visits] of byBuyer) {
    const baselineHere = visits.filter((visit) => visit.period === 0 && visit.storeId === storeId);
    if (!baselineHere.length) continue;
    revenueBaseline += baselineHere.reduce((sum, visit) => sum + visit.cents, 0);
    const current = visits.filter((visit) => visit.period === 1);
    revenueElsewhere += current.filter((visit) => visit.storeId !== storeId).reduce((sum, visit) => sum + visit.cents, 0);
    if (current.some((visit) => visit.storeId === storeId)) members.returned.push(id);
    else if (current.length) members.flowed.push(id);
    else members.absent.push(id);
  }
  for (const list of Object.values(members)) list.sort(compareText);
  const base = members.returned.length + members.flowed.length + members.absent.length;
  const scope: Scope = {
    storeId,
    categoryId: null,
    label: storeId ? `Магазин №${storeId}` : "Магазин не выбран",
  };
  const network = input.networkReceipts;
  const coverageGap = Boolean(network && network.current === 0 && base > 0);
  const availability: Availability = !storeId || base === 0
    ? "no_observations"
    : coverageGap
      ? "incomplete_coverage"
      : "data";

  const destinationIds = new Set<string>();
  for (const id of members.flowed) {
    for (const visit of byBuyer.get(id) ?? []) {
      if (visit.period === 1 && visit.storeId !== storeId) destinationIds.add(visit.storeId);
    }
  }
  const destinations: FlowDestination[] = [...destinationIds].map((destination) => {
    const buyers = members.flowed.filter((id) => (byBuyer.get(id) ?? []).some((visit) => visit.period === 1 && visit.storeId === destination));
    const seen = buyers.filter((id) => (byBuyer.get(id) ?? []).some((visit) => visit.period === 0 && visit.storeId === destination));
    return {
      storeId: destination,
      buyers: buyers.length,
      seenInBaseline: seen.length,
      share: share(buyers.length, members.flowed.length),
      primaryBuyers: 0,
      buyerIds: buyers,
    };
  });
  const primary = new Map<string, number>();
  for (const id of members.flowed) {
    const options = (byBuyer.get(id) ?? []).filter((visit) => visit.period === 1 && visit.storeId !== storeId);
    options.sort((a, b) => b.receipts - a.receipts || b.cents - a.cents || compareText(a.storeId, b.storeId));
    const chosen = options[0];
    if (chosen) primary.set(chosen.storeId, (primary.get(chosen.storeId) ?? 0) + 1);
  }
  for (const row of destinations) row.primaryBuyers = primary.get(row.storeId) ?? 0;
  destinations.sort((a, b) => b.buyers - a.buyers || compareText(a.storeId, b.storeId));
  const primaryTotals = [...primary.values()].reduce((sum, value) => sum + value, 0);

  const explanation = coverageGap
    ? "Во втором месяце нет чеков наблюдаемой сети, поэтому отсутствие покупок нельзя отличить от неполной выгрузки."
    : base === 0
      ? "В первом месяце у выбранного магазина нет подтверждённых покупок."
      : "База — уникальные покупатели с покупкой в исходном магазине в первом месяце. Вернувшийся мог покупать и в других точках. Переток — покупки только вне исходного магазина. Покупатель может войти в несколько точек назначения, поэтому доли по точкам читаются по отдельности. Режим «Основная точка в текущем месяце» выбирает одну точку: больше чеков, затем больше выручка, затем устойчивый номер.";

  return {
    methodVersion: FLOW_METHOD,
    runId: input.runId,
    bounds: input.bounds,
    scope,
    storeId,
    availability,
    explanation,
    base,
    returned: members.returned.length,
    flowed: members.flowed.length,
    absent: members.absent.length,
    members,
    stayedInNetworkShare: share(members.returned.length + members.flowed.length, base),
    stayedAmongLeaversShare: share(members.flowed.length, members.flowed.length + members.absent.length),
    destinations: destinations.slice(0, input.limit ?? destinations.length),
    primaryTotals,
    revenueBaselineKopecks: revenueBaseline,
    revenueElsewhereKopecks: revenueElsewhere,
    metrics: [
      metric({
        runId: input.runId,
        methodVersion: FLOW_METHOD,
        bounds: input.bounds,
        scope,
        numerator: members.returned.length,
        denominator: base,
        value: share(members.returned.length, base),
        availability,
        appliedThreshold: null,
        groupSize: base,
        explanation: "Доля вернувшихся в исходную точку. Знаменатель — вся база первого месяца.",
      }),
      metric({
        runId: input.runId,
        methodVersion: FLOW_METHOD,
        bounds: input.bounds,
        scope,
        numerator: members.flowed.length,
        denominator: members.flowed.length + members.absent.length,
        value: share(members.flowed.length, members.flowed.length + members.absent.length),
        availability: members.flowed.length + members.absent.length === 0 ? "no_observations" : availability,
        appliedThreshold: null,
        groupSize: members.flowed.length + members.absent.length,
        explanation: "Доля оставшихся в наблюдаемой сети среди покупателей, которые не вернулись в точку. Знаменатель — не вернувшиеся, а не вся база.",
      }),
    ],
  };
}
