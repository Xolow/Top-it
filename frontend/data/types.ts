export type Person = {
  id: string; base: number; now: number; pause: number;
  interval: number | null; segment: string; total: number; avg: number | null; reason: string;
};
export type Visit = { day: string; receipt: string; value: number };
export type Category = { category: string; last: number; prior: number | null };
export type Detail = { visits: Visit[]; categories: Category[] };
export type Action = {
  action_key: string; target_group: string; evidence_key: string;
  intervention: string; success_metric: string; measurement: string;
};
export type Slice = {
  day: string; source: string; people: Person[]; details: Record<string, Detail>;
  trend: { day: string; risk: number | null; active: number | null }[];
  actions: Action[]; evidence: Record<string, string>;
};
