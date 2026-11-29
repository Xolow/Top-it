import { Dashboard } from "../components/dashboard";
import { AnalyticsUnavailable, buyerEvidence, overviewReport, scopedPriorityIds } from "../data/analytics";
import { readInsightsFilters } from "../data/insights-filters";
import { priorityRows } from "../data/priorities";
import { defaultHousehold, readSnapshots } from "../data/snapshots";
import type { ValidationRow } from "../data/insights-types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Filters = Record<string, string | string[] | undefined>;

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
        <button className="rounded bg-[#181923] px-4 py-2 text-white" type="submit">Повторить</button>
      </form>
    </main>
  );

  const { details, ...data } = snapshot;
  const filters = readInsightsFilters(params);
  const compatible = slices.filter(slice => slice.source === snapshot.source && slice.analysis_unit === snapshot.analysis_unit);
  const requestedId = params.get("client") || undefined;
  const selected = requestedId ? data.people.find(({ id }) => id === requestedId) : defaultHousehold(data.people);
  const isScoped = Boolean(filters.store || filters.category || filters.cohort === "matched");
  const evidenceId = requestedId ?? selected?.id;
  const shouldReadEvidence = evidenceId && (section === "clients" || section === "baskets")
    && (isScoped || params.get("drill") === "1" || params.has("receipt"));
  const validationRows: ValidationRow[] = section === "validation" ? compatible.slice().reverse().flatMap(slice => {
    if (!slice.validation || slice.run_id !== snapshot.run_id) return [];
    const { from, through, available, reason, rfm, recency } = slice.validation;
    return [{ day: slice.day, from, through, available, reason, rfm, recency }];
  }) : [];

  const [overview, evidence, priorities] = await Promise.all([
    section === "overview" ? overviewReport(snapshot, snapshotPath, filters) : undefined,
    shouldReadEvidence ? buyerEvidence(snapshot, snapshotPath, filters, evidenceId, params.get("receipt") ?? undefined) : undefined,
    section === "priorities" && snapshot.validation
      ? scopedPriorityIds(snapshot, snapshotPath, filters)
        .then(ids => priorityRows(snapshot, filters, ids))
        .catch(error => { if (!(error instanceof AnalyticsUnavailable)) throw error; return undefined; })
      : undefined,
  ]);

  return (
    <Dashboard data={data} detail={selected ? details[selected.id] : undefined}
      selectedId={evidence?.id ?? selected?.id} unavailableClient={requestedId && !selected && !evidence ? requestedId : undefined}
      dates={compatible.map(({ day }) => day)}
      comparisons={Object.fromEntries(compatible.flatMap(slice => slice.comparison ? [[slice.day, slice.comparison]] : []))}
      initialSection={section} filters={filters} overview={overview} evidence={evidence}
      validationRows={validationRows} priorities={priorities} />
  );
}
