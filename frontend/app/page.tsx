import { Dashboard } from "../components/dashboard";
import { defaultHousehold, readSnapshots } from "../data/snapshots";

export const dynamic = "force-dynamic";

type Filters = Record<string, string | string[] | undefined>;

export default async function Page({ searchParams }: { searchParams: Promise<Filters> }) {
  const [{ section, date, client }, { slices, snapshotError }] = await Promise.all([
    searchParams,
    readSnapshots(),
  ]);
  const snapshot = slices.find(({ day }) => day === date) ?? slices[0];
  if (!snapshot) return (
    <main className="mx-auto max-w-xl p-8" role="alert">
      <h1 className="text-2xl font-semibold">Публикация недоступна</h1>
      <p className="my-4">{snapshotError}</p>
      <form>
        {Object.entries({ section, date, client }).map(([name, value]) =>
          typeof value === "string" && <input key={name} name={name} type="hidden" value={value} />
        )}
        <button className="rounded bg-[#181923] px-4 py-2 text-white" type="submit">Повторить</button>
      </form>
    </main>
  );
  const { details, ...data } = snapshot;
  const requestedId = typeof client === "string" && client ? client : undefined;
  const selected = requestedId
    ? data.people.find(({ id }) => id === requestedId)
    : defaultHousehold(data.people);
  return (
    <Dashboard data={data} detail={selected ? details[selected.id] : undefined}
      selectedId={selected?.id} unavailableClient={requestedId && !selected ? requestedId : undefined}
      dates={slices.filter(slice => slice.source === snapshot.source && slice.analysis_unit === snapshot.analysis_unit).map(({ day }) => day)}
      comparisons={Object.fromEntries(slices.filter(slice => slice.source === snapshot.source && slice.analysis_unit === snapshot.analysis_unit && slice.comparison).map(slice => [slice.day, slice.comparison!]))}
      initialSection={typeof section === "string" ? section : undefined} />
  );
}
