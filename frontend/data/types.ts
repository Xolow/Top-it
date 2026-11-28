export type Person = {
  id: string;
  base: number;
  now: number;
  pause: number;
  interval: number | null;
  segment: string;
  total: number;
  avg: number | null;
  reason: string;
  frequency?: number;
  baseline_spend?: number;
};

export type Visit = {
  day: string;
  receipt: string;
  value: number;
  gap_days?: number | null;
};

export type Category = {
  category: string;
  last: number;
  prior: number | null;
  last_quantity?: number;
  prior_average_quantity?: number | null;
  missing_last_two?: boolean | number;
  stock_up?: boolean | number;
};

export type BasketTotals = {
  basket_id: string;
  purchase_day: string;
  last_quantity: number;
  last_sales: number;
  prior_baskets: number;
  prior_average_quantity: number | null;
  prior_average_sales: number | null;
  last_sales_delta: number | null;
};

export type BasketLine = {
  product_id?: string;
  product_name?: string | null;
  basket_id?: string;
  purchase_datetime?: string | null;
  store_id?: string;
  unit_price?: number | null;
  category: string;
  quantity: number;
  sales_value: number;
  source_row: number;
};

export type Detail = {
  visits: Visit[];
  categories: Category[];
  totals?: BasketTotals | null;
  lines?: BasketLine[];
};

export type SegmentSummary = {
  segment: string;
  households: number;
  purchases: number;
  monetary: number;
  average_check: number | null;
  baseline_spend: number;
  vip_households: number;
  share_of_vip_pct: number | null;
};

export type Hypothesis = {
  hypothesis_key: string;
  hypothesis: string;
  risk_positive: number;
  risk_total: number;
  active_positive: number;
  active_total: number;
  risk_pct: number | null;
  active_pct: number | null;
  delta_pp: number | null;
  risk_eligible: number;
  active_eligible: number;
  risk_coverage_pct: number | null;
  active_coverage_pct: number | null;
  small_sample: boolean | number;
  method?: string;
  interpretation?: string;
};

export type Action = {
  action_key: string;
  target_group: string;
  evidence_key: string;
  intervention: string;
  success_metric: string;
  measurement: string;
};

export type ExchangeRate = {
  rate: string;
  as_of: string;
  source: string;
};

export type MonthComparison = {
  baseline_start: string;
  current_start: string;
  cutoff: string;
  matched_households: number;
  baseline: { households: number; purchases: number; sales: number; average_check: number | null };
  current: { households: number; purchases: number; sales: number; average_check: number | null };
  matched_baseline: { purchases: number; sales: number };
  matched_current: { purchases: number; sales: number };
};

export type Slice = {
  day: string;
  source: string;
  currency?: "RUB" | "USD";
  source_currency?: "RUB" | "USD";
  analysis_unit?: "client" | "household";
  currency_basis?: string | null;
  receipt_amount_source?: string | null;
  category_field?: string | null;
  source_kind?: string | null;
  exchange_rate?: ExchangeRate | null;
  run_id?: string;
  comparison?: MonthComparison | null;
  people: Person[];
  details: Record<string, Detail>;
  trend: { day: string; risk: number | null; active: number | null }[];
  actions: Action[];
  evidence: Record<string, string>;
  segments?: SegmentSummary[];
  hypotheses?: Hypothesis[];
};

export type DashboardSlice = Omit<Slice, "details">;
