import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { ExchangeRate, Person, Slice } from "./types";

const riskSegment = "VIP в зоне риска";
const decompress = promisify(gunzip);

let cached: { path: string; version: string; slices: Slice[] } | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isExchangeRate(value: unknown): value is ExchangeRate {
  return isRecord(value) && typeof value.rate === "string"
    && Number.isFinite(Number(value.rate)) && Number(value.rate) > 0
    && typeof value.as_of === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.as_of)
    && typeof value.source === "string" && value.source.startsWith("https://");
}

function isSlice(value: unknown): value is Slice {
  if (!isRecord(value)) return false;
  const slice = value;
  return typeof slice.day === "string"
    && /^\d{4}-\d{2}-\d{2}$/.test(slice.day)
    && typeof slice.source === "string"
    && (slice.currency === "RUB" && (isExchangeRate(slice.exchange_rate)
        || (slice.source_currency === "RUB" && slice.exchange_rate == null)))
    && (slice.analysis_unit === undefined || slice.analysis_unit === "client" || slice.analysis_unit === "household")
    && Array.isArray(slice.people)
    && slice.people.every((person) => isRecord(person) && typeof person.id === "string"
      && typeof person.segment === "string" && typeof person.total === "number")
    && Array.isArray(slice.trend)
    && Array.isArray(slice.actions)
    && isRecord(slice.evidence)
    && isRecord(slice.details);
}

async function locateSnapshot() {
  const override = process.env.RFM_SNAPSHOT_PATH;
  const path = override ?? join(process.cwd(), "..", "output", "frontend.json");
  const file = await stat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (override !== undefined || error.code !== "ENOENT") throw error;
    return null;
  });
  if (file) return { path, file, compressed: false };

  const bundled = join(process.cwd(), "data", "published.json.gz");
  return { path: bundled, file: await stat(bundled, { bigint: true }), compressed: true };
}

export async function readSnapshots() {
  try {
    const { path, file, compressed } = await locateSnapshot();
    const version = `${file.ino}:${file.size}:${file.mtimeNs}`;
    if (cached?.path === path && cached.version === version) {
      return { slices: cached.slices, snapshotPath: path };
    }
    const json = compressed
      ? (await decompress(await readFile(path))).toString("utf8")
      : await readFile(path, "utf8");
    const parsed: unknown = JSON.parse(json);
    const slices = isRecord(parsed) ? Object.values(parsed) : [];
    if (!slices.length || !slices.every(isSlice)) throw new Error("Invalid RFM snapshot");
    slices.sort((a, b) => b.day.localeCompare(a.day));
    cached = { path, version, slices };
    return { slices, snapshotPath: path };
  } catch (error) {
    const snapshotError = (error as NodeJS.ErrnoException).code === "ENOENT"
      ? "Публикация пока не создана. Для подготовки данных выполните make demo."
      : "Не удалось прочитать публикацию. Обновите данные командой make web-data.";
    return { slices: [] as Slice[], snapshotError };
  }
}

export function defaultHousehold(people: Person[]) {
  return people.reduce<Person | undefined>((largest, person) => {
      if (person.segment !== riskSegment) return largest;
      return largest === undefined || person.total > largest.total
        || (person.total === largest.total && person.id.localeCompare(largest.id, "en", { numeric: true }) < 0)
        ? person : largest;
    }, undefined)
    ?? people[0];
}
