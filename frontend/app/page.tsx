import { Dashboard } from "../components/dashboard";
import { AnalyticsUnavailable, buyerEvidence, leadershipReport, openPublishedAnalytics, overviewReport, scopedPriorityIds } from "../data/analytics";
import { readInsightsFilters } from "../data/insights-filters";
import { priorityRows } from "../data/priorities";
import { PULSE_KEYS } from "../data/pulse/contract.ts";
import { buildContext, loadPulse, topCategory, topStore } from "../data/pulse/load.ts";
import { readPulseQuery, type PulseView } from "../data/pulse/view.ts";
import { defaultHousehold, readSnapshots } from "../data/snapshots";
import type { ValidationRow } from "../data/insights-types";
import type { Detail } from "../data/types";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Filters = Record<string, string | string[] | undefined>;
const reportSections = new Set(["leadership", "priorities", "retention", "validation", ...PULSE_KEYS]);

function legacyReceipt(detail: Detail | undefined, id: string, day: string) {
  const totals = detail?.totals?.basket_id === id ? detail.totals : undefined;
  const visit = detail?.visits.find(visit => visit.receipt === id);
  const purchaseDay = totals?.purchase_day ?? visit?.day;
  const sales = totals?.last_sales ?? visit?.value;
  if (!purchaseDay || purchaseDay > day || sales == null) return undefined;
  const lines = detail?.lines?.filter(line => line.basket_id === id || (totals && line.basket_id == null)) ?? [];
  if (!totals && !lines.length) return undefined;
  return { id, day: purchaseDay, store: lines.find(line => line.store_id)?.store_id ?? "", sales, lines };
}

export default async function Page({ searchParams }: { searchParams: Promise<Filters> }) {
  const [search, { slices, snapshotPath, snapshotError }] = await Promise.all([searchParams, readSnapshots()]);
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(search)) {
    if (typeof value === "string") params.set(name, value);
  }
  const section = params.get("section") ?? "overview";
  const snapshot = slices.find(({ day }) => day === params.get("date")) ?? slices[0];
  if (!snapshot) return (
    <main className="mx-auto max-w-xl p-8" role="alert">
      <h1 className="text-2xl font-semibold">Публикация недоступна</h1>
      <p className="my-4">{snapshotError}</p>
      <form>
        {[...params.entries()].map(([name, value]) => <input key={name} name={name} type="hidden" value={value} />)}
        <button className="pixel-edge bg-[var(--report-accent-text)] px-4 py-2 text-white" type="submit">Повторить</button>
      </form>
    </main>
  );

  const { details, people, ...metadata } = snapshot;
  const includesPeople = !reportSections.has(section);
  const filters = readInsightsFilters(params);
  if (section === "overview") {
    filters.store = "";
    filters.category = "";
  }
  if (snapshot.comparison && ((section === "substitutions" && !filters.category) || (section === "flow" && !filters.store))) {
    const opened = await openPublishedAnalytics(snapshot, snapshotPath);
    if (opened) {
      const { baseline_start, current_start } = snapshot.comparison;
      if (section === "substitutions" && !filters.category) {
        const category = topCategory(opened.database, baseline_start, current_start, filters.store);
        if (category) {
          params.set("category", category);
          redirect(`/?${params}`);
        }
      }
      if (section === "flow" && !filters.store) {
        const store = topStore(opened.database, baseline_start, current_start);
        if (store) {
          params.set("store", store);
          redirect(`/?${params}`);
        }
      }
    }
  }
  const compatible = slices.filter(slice => slice.source === snapshot.source && slice.analysis_unit === snapshot.analysis_unit);
  const requestedId = params.get("client") || undefined;
  const selected = includesPeople
    ? requestedId ? people.find(({ id }) => id === requestedId) : defaultHousehold(people)
    : undefined;
  const isScoped = Boolean(filters.store || filters.category);
  const evidenceId = requestedId ?? selected?.id;
  const requestedReceipt = section === "baskets" ? params.get("receipt") ?? undefined : undefined;
  const shouldReadEvidence = evidenceId && (section === "clients" || section === "baskets")
    && (isScoped || params.get("drill") === "1" || requestedReceipt !== undefined);
  const validationRows: ValidationRow[] = section === "validation" ? compatible.slice().reverse().flatMap(slice => {
    if (!slice.validation || slice.run_id !== snapshot.run_id) return [];
    const { from, through, available, reason, rfm, recency } = slice.validation;
    return [{ day: slice.day, from, through, available, reason, rfm, recency }];
  }) : [];

  const wantsLeadership = section === "leadership" || PULSE_KEYS.has(section);
  const wantsPulse = wantsLeadership;
  const [overview, leadership, evidence, priorities, pulse] = await Promise.all([
    section === "overview" ? overviewReport(snapshot, snapshotPath) : undefined,
    wantsLeadership ? leadershipReport(snapshot, snapshotPath, filters) : undefined,
    shouldReadEvidence ? buyerEvidence(snapshot, snapshotPath, filters, evidenceId, requestedReceipt) : undefined,
    section === "priorities" && snapshot.validation
      ? scopedPriorityIds(snapshot, snapshotPath, filters)
        .then(ids => priorityRows(snapshot, filters, ids))
        .catch(error => { if (!(error instanceof AnalyticsUnavailable)) throw error; return undefined; })
      : undefined,
    (async (): Promise<PulseView | undefined> => {
      if (!wantsPulse) return undefined;
      if (!snapshot.comparison) {
        return { kind: "unavailable", availability: "publication_unavailable", explanation: "Для разбора нужна публикация соседних месяцев." };
      }
      const opened = await openPublishedAnalytics(snapshot, snapshotPath);
      const context = buildContext(snapshot, filters.store, filters.category);
      if (!opened || !context) {
        return { kind: "unavailable", availability: "publication_unavailable", explanation: "Архив чеков этой публикации не открылся. Обновите снимок командой make web-data." };
      }
      return loadPulse(opened.database, context, PULSE_KEYS.has(section) ? section : "leadership", readPulseQuery(params));
    })(),
  ]);

  const detail = selected && !evidence ? details[selected.id] : undefined;
  const exactReceipt = requestedReceipt === undefined ? undefined : {
    id: requestedReceipt,
    buyerId: evidenceId,
    data: evidence?.selected ? { ...evidence.selected, lines: evidence.lines }
      : !evidence && !isScoped ? legacyReceipt(detail, requestedReceipt, snapshot.day) : undefined,
  };
  const displayedDetail = !exactReceipt && detail ? (section === "overview" ? { visits: [], categories: detail.categories }
    : section === "clients" ? { visits: detail.visits, categories: [] } : detail) : undefined;

  return (
    <Dashboard data={{ ...metadata, people: includesPeople ? people : [] }} detail={displayedDetail}
      selectedId={evidence?.id ?? selected?.id}
      unavailableClient={includesPeople && requestedId && !selected && !evidence ? requestedId : undefined}
      dates={compatible.map(({ day }) => day)}
      comparisons={Object.fromEntries(compatible.flatMap(slice => slice.comparison ? [[slice.day, slice.comparison]] : []))}
      initialSection={section} filters={filters} overview={overview} leadership={leadership}
      evidence={exactReceipt ? undefined : evidence} exactReceipt={exactReceipt}
      validationRows={validationRows} priorities={priorities} pulse={pulse} />
  );
}
