import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Dashboard } from "../components/dashboard";
import type { Slice } from "../data/types";
import december from "../data/2017-12-31.json";
import november from "../data/2017-11-05.json";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ section?: string; date?: string; client?: string }> }) {
  const params = await searchParams;
  let snapshots: Slice[] = [december, november];
  let published = false;
  try {
    const path = process.env.RFM_SNAPSHOT_PATH ?? join(process.cwd(), "..", "output", "frontend.json");
    const exportData = JSON.parse(await readFile(path, "utf8")) as Record<string, Slice>;
    const sorted = Object.values(exportData).sort((a, b) => b.day.localeCompare(a.day));
    if (sorted.length) {
      snapshots = sorted;
      published = true;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const snapshot = snapshots.find(({ day }) => day === params.date) ?? snapshots[0];
  return <Dashboard key={`${snapshot.day}:${params.section ?? ""}:${params.client ?? ""}`} data={snapshot} dates={snapshots.map(({ day }) => day)}
    initialSection={params.section} initialClient={params.client} published={published} />;
}
