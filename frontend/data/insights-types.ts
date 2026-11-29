import type { MonthComparison } from "./types";

type Goal = "no_purchase" | "lower_frequency";
type Strategy = "rfm" | "recency";
export type PrioritySort = "id" | "pause" | "frequency" | "spend" | "categories" | "average_check";

export type InsightsFilters = {
  store: string;
  category: string;
  goal: Goal;
  strategy: Strategy;
  q: string;
  sort: PrioritySort;
};

type StrategyResult = {
  selected: number;
  no_purchase: number | null;
  lower_frequency: number | null;
};

export type Validation = {
  from: string;
  through: string;
  available: boolean;
  reason: string | null;
  rfm: StrategyResult;
  recency: StrategyResult;
  recency_ids: string[];
};

export type ValidationRow = Omit<Validation, "recency_ids"> & { day: string };

export type RevenuePeriod = {
  days: number;
  purchases: number;
  sales: number;
  salesPerDay: number;
  purchasesPerDay: number;
  averageCheck: number | null;
};

export type RevenueSummary = {
  baseline: RevenuePeriod;
  current: RevenuePeriod;
  salesDelta: number;
  salesPercent: number | null;
  salesPerDayPercent: number | null;
  contributions: { days: number; frequency: number; averageCheck: number };
};

export type Movement = {
  id: string;
  label: string;
  baseline: number;
  current: number;
  delta: number;
};


export type FilterOption = { id: string; label: string };

export type BuyerContribution = {
  id: "decreased" | "increased" | "unchanged";
  buyers: number;
  baseline: number;
  current: number;
  delta: number;
};

export type StoreCategoryCell = {
  store: string;
  category: string;
  baseline: number;
  current: number;
  delta: number;
  baselineReceipts: number;
  currentReceipts: number;
};

export type LeadershipReport = {
  comparison: Pick<MonthComparison, "baseline_start" | "current_start">;
  summary: RevenueSummary;
  baselineBuyers: number;
  currentBuyers: number;
  stores: FilterOption[];
  categories: FilterOption[];
  groups: BuyerContribution[];
  buyers: Movement[];
  largestDecline: StoreCategoryCell | null;
  map: {
    stores: FilterOption[];
    categories: FilterOption[];
    cells: StoreCategoryCell[];
    totalStores: number;
    totalCategories: number;
  };
};

export type OverviewReport = {
  comparison: Pick<MonthComparison, "baseline_start" | "current_start" | "cutoff" | "baseline" | "current">;
  summary: RevenueSummary;
  buyers: Movement[];
};

export type PriorityRow = {
  id: string;
  reason: string;
  pause: number;
  baselineFrequency: number;
  currentFrequency: number;
  baselineSpend: number;
  baselineAverageCheck: number | null;
  currentSpend: number;
  droppedCategories: string[];
};

export type InsightsHref = (patch: Record<string, string | null>) => string;
