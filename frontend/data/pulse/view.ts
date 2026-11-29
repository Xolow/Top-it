import type { Availability, Bounds, Scope } from "./contract.ts";
import type { FlowReport } from "./flow.ts";
import type { OutageReport } from "./outage.ts";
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

type PulseBuyer = { id: string; habitDays: number | null; note: string };

export type PublicFlow = Omit<FlowReport, "members" | "destinations"> & {
  destinations: Omit<FlowReport["destinations"][number], "buyerIds">[];
  buyers: PulseBuyer[];
  buyerTotal: number;
  examples: PulseExample[];
};

export type PulseView =
  | { kind: "unavailable"; availability: Availability; explanation: string }
  | { kind: "preview"; weekday: WeekdayReport | null; outage: OutageReport | null }
  | { kind: "flow"; report: PublicFlow }
  | { kind: "outage"; report: OutageReport }
  | { kind: "payback"; groupSize: number | null };

export type PulseQuery = {
  buyer: string;
  destination: string;
  signalStore: string;
  signalCategory: string;
  groupSize: string;
  referenceCalendar: boolean;
};

export function readPulseQuery(search: Pick<URLSearchParams, "get">): PulseQuery {
  const text = (value: string | null, limit = 150) => (value ?? "").trim().slice(0, limit);
  return {
    buyer: text(search.get("buyer"), 24),
    destination: /^\d{1,20}$/.test(search.get("destination") ?? "") ? search.get("destination") ?? "" : "",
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
