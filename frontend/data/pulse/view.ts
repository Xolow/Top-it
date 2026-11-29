import type { Availability, Bounds, Metric, Scope } from "./contract.ts";
import type { FlowReport } from "./flow.ts";
import type { OutageReport, OutageSignal } from "./outage.ts";
import type { PromoReport } from "./promo.ts";
import type { SubstitutionCandidate, SubstitutionReport } from "./substitutions.ts";
import type { WeekdayReport } from "./weekdays.ts";

export type PulseLine = {
  source_row: number;
  basket_id: string;
  purchase_datetime: string | null;
  store_id: string;
  product_name: string;
  product_id: string;
  category: string;
  quantity: number;
  unit_price: number | null;
  sales_value: number;
};

export type PulseExample = {
  role: string;
  basketId: string;
  day: string;
  storeId: string;
  available: number;
  lines: PulseLine[];
};

export type PulseBuyer = { id: string; habitDays: number | null; note: string };

export type PublicCandidate = Omit<SubstitutionCandidate, "starterIds" | "continuerIds">;

export type PublicSubstitution = Omit<SubstitutionReport, "members" | "habit" | "candidates"> & {
  candidates: PublicCandidate[];
  hiddenCandidates: number;
  buyers: PulseBuyer[];
  buyerTotal: number;
  examples: PulseExample[];
};

export type PublicFlow = Omit<FlowReport, "members" | "destinations"> & {
  destinations: Omit<FlowReport["destinations"][number], "buyerIds">[];
  buyers: PulseBuyer[];
  buyerTotal: number;
  examples: PulseExample[];
};

export type PulseView =
  | { kind: "unavailable"; availability: Availability; explanation: string }
  | { kind: "preview"; weekday: WeekdayReport | null; outage: OutageReport | null }
  | { kind: "substitutions"; report: PublicSubstitution }
  | { kind: "flow"; report: PublicFlow }
  | { kind: "weekdays"; report: WeekdayReport }
  | { kind: "outage"; report: OutageReport }
  | { kind: "payback"; groupSize: number | null }
  | { kind: "promo"; report: PromoReport };

export type PulseQuery = {
  habitDays: number;
  candidate: string;
  buyer: string;
  destination: string;
  weekday: string;
  scenario: string;
  from: string;
  to: string;
  control: string;
  signalStore: string;
  signalCategory: string;
  groupSize: string;
  referenceCalendar: boolean;
};

export function readPulseQuery(search: Pick<URLSearchParams, "get">): PulseQuery {
  const day = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
  const text = (value: string | null, limit = 150) => (value ?? "").trim().slice(0, limit);
  return {
    habitDays: search.get("habit") === "2" ? 2 : 1,
    candidate: text(search.get("candidate")),
    buyer: text(search.get("buyer"), 24),
    destination: /^\d{1,20}$/.test(search.get("destination") ?? "") ? search.get("destination") ?? "" : "",
    weekday: ["0", "1", "2", "3", "4", "5", "6"].includes(search.get("weekday") ?? "") ? search.get("weekday") ?? "" : "",
    scenario: search.get("scenario") === "manual" ? "manual" : "",
    from: day(search.get("from")),
    to: day(search.get("to")),
    control: search.get("control") === "off" ? "off" : /^\d{1,20}$/.test(search.get("control") ?? "") ? search.get("control") ?? "" : "",
    signalStore: /^\d{1,20}$/.test(search.get("signalStore") ?? "") ? search.get("signalStore") ?? "" : "",
    signalCategory: text(search.get("signalCategory")),
    groupSize: /^\d{1,7}$/.test(search.get("n") ?? "") ? search.get("n") ?? "" : "",
    referenceCalendar: search.get("ru") === "1",
  };
}

export type PulseContext = {
  runId: string;
  bounds: Bounds;
  scope: Scope;
  rateNumerator: bigint;
  rateDenominator: bigint;
};

export type { Metric, OutageSignal };
