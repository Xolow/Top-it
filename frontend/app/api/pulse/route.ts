import { readInsightsFilters } from "../../../data/insights-filters";
import { openPublishedAnalytics } from "../../../data/analytics";
import { buildContext, loadPulse } from "../../../data/pulse/load.ts";
import { PULSE_KEYS } from "../../../data/pulse/contract.ts";
import { readPulseQuery } from "../../../data/pulse/view.ts";
import { readSnapshots } from "../../../data/snapshots";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const section = params.get("section") ?? "outage";
  if (!PULSE_KEYS.has(section)) return new Response("Неизвестный разбор", { status: 400 });
  const date = params.get("date");
  const { slices, snapshotPath } = await readSnapshots();
  const snapshot = slices.find((item) => item.day === date) ?? slices[0];
  if (!snapshot?.comparison) {
    return Response.json({ kind: "unavailable", availability: "publication_unavailable", explanation: "Для разбора нужна публикация соседних месяцев." });
  }
  const opened = await openPublishedAnalytics(snapshot, snapshotPath);
  const filters = readInsightsFilters(params);
  const context = buildContext(snapshot, filters.store, filters.category);
  if (!opened || !context) {
    return Response.json({ kind: "unavailable", availability: "publication_unavailable", explanation: "Архив чеков этой публикации не открылся." });
  }
  try {
    return Response.json(loadPulse(opened.database, context, section, readPulseQuery(params)));
  } catch (error) {
    console.error(error);
    return Response.json({
      kind: "unavailable",
      availability: "publication_unavailable",
      explanation: "Расчёт не завершился. Откройте раздел ещё раз.",
    });
  }
}
