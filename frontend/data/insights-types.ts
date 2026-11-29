import type { MonthComparison } from "./types";

export type Goal = "no_purchase" | "lower_frequency";
export type Strategy = "rfm" | "recency";
export type PrioritySort = "id" | "pause" | "frequency" | "spend" | "categories";
export type Cohort = "all" | "matched";

export type InsightsFilters = {
  store: string;
  category: string;
  cohort: Cohort;
  goal: Goal;
  strategy: Strategy;
  q: string;
  sort: PrioritySort;
};

export type StrategyResult = {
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

export type OverviewReport = {
  comparison: MonthComparison;
  groups: Record<Cohort, RevenueSummary>;
  stores: FilterOption[];
  categories: FilterOption[];
  movements: { stores: Movement[]; categories: Movement[] };
  buyers: Movement[];
};

export type PriorityRow = {
  id: string;
  reason: string;
  pause: number;
  baselineFrequency: number;
  currentFrequency: number;
  baselineSpend: number;
  currentSpend: number;
  droppedCategories: string[];
};

export type InsightsHref = (patch: Record<string, string | null>) => string;
