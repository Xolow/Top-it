import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import december from "./2017-12-31.json";
import november from "./2017-11-05.json";
import categoryNames from "../../analysis/category_names_ru.json";
import exchangeRate from "../../analysis/ruble_display.json";
import type { BasketTotals, ExchangeRate, Person, Slice } from "./types";

const categoriesRu: Record<string, string> = categoryNames;
const decimals = (exchangeRate.rate.split(".")[1] ?? "").length;
const rateScale = BigInt(10) ** BigInt(decimals);
const rate = BigInt(exchangeRate.rate.replace(".", ""));
const two = BigInt(2);
const embedded: Slice[] = [december, november].map(localizeSlice);
const riskSegment = "VIP в зоне риска";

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
    && (slice.currency === undefined || slice.currency === "USD"
      || (slice.currency === "RUB" && (isExchangeRate(slice.exchange_rate)
        || (slice.source_currency === "RUB" && slice.exchange_rate == null))))
    && (slice.analysis_unit === undefined || slice.analysis_unit === "client" || slice.analysis_unit === "household")
    && Array.isArray(slice.people)
    && slice.people.every((person) => isRecord(person) && typeof person.id === "string"
      && typeof person.segment === "string" && typeof person.total === "number")
    && Array.isArray(slice.trend)
    && Array.isArray(slice.actions)
    && isRecord(slice.evidence)
    && isRecord(slice.details);
}

function legacyRubles(value: number | null | undefined) {
  if (value == null) return value;
  // Legacy exports store money at two decimal places. Round the converted kopecks half up.
  const cents = BigInt(Math.round(Math.abs(value) * 100));
  const kopecks = (two * cents * rate + rateScale) / (two * rateScale);
  return Math.sign(value) * Number(kopecks) / 100;
}

function localizeBasketTotals(totals: BasketTotals) {
  const last = legacyRubles(totals.last_sales);
  const prior = legacyRubles(totals.prior_average_sales);
  return {
    ...totals,
    last_sales: last,
    prior_average_sales: prior,
    last_sales_delta: last == null || prior == null ? null : Math.round((last - prior) * 100) / 100,
  };
}

function russianCategory(name: string) {
  const label = name.trim();
  if (Object.hasOwn(categoriesRu, label)) return categoriesRu[label];
  if (/[а-яё]/i.test(label)) return label;
  return "Неизвестная категория";
}

function localizeSlice(slice: Slice): Slice {
  if (slice.currency === "RUB") return slice;
  return {
    ...slice,
    currency: "RUB",
    exchange_rate: exchangeRate,
    people: slice.people.map(person => ({
      ...person,
      total: legacyRubles(person.total),
      avg: legacyRubles(person.avg),
      baseline_spend: legacyRubles(person.baseline_spend),
    })),
    segments: slice.segments?.map(segment => ({
      ...segment,
      monetary: legacyRubles(segment.monetary),
      average_check: legacyRubles(segment.average_check),
      baseline_spend: legacyRubles(segment.baseline_spend),
    })),
    details: Object.fromEntries(Object.entries(slice.details).map(([id, detail]) => [id, {
      ...detail,
      visits: detail.visits.map(visit => ({ ...visit, value: legacyRubles(visit.value) })),
      categories: detail.categories.map(category => ({
        ...category,
        category: russianCategory(category.category),
        last: legacyRubles(category.last),
        prior: legacyRubles(category.prior),
      })),
      totals: detail.totals && localizeBasketTotals(detail.totals),
      lines: detail.lines?.map(line => ({
        ...line,
        category: russianCategory(line.category),
        sales_value: legacyRubles(line.sales_value),
      })),
    }])),
  };
}

export async function readSnapshots() {
  const path = process.env.RFM_SNAPSHOT_PATH ?? join(process.cwd(), "..", "output", "frontend.json");
  try {
    const file = await stat(path, { bigint: true });
    const version = `${file.ino}:${file.size}:${file.mtimeNs}`;
    if (cached?.path === path && cached.version === version) {
      return { slices: cached.slices, published: true };
    }
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    const slices = isRecord(parsed) ? Object.values(parsed) : [];
    if (!slices.length || !slices.every(isSlice)) throw new Error("Invalid RFM snapshot");
    const localized = slices.map(localizeSlice).sort((a, b) => b.day.localeCompare(a.day));
    cached = { path, version, slices: localized };
    return { slices: localized, published: true };
  } catch (error) {
    const snapshotError = (error as NodeJS.ErrnoException).code === "ENOENT"
      ? undefined : "Не удалось прочитать публикацию. Показаны встроенные данные.";
    return { slices: embedded, published: false, snapshotError };
  }
}

export function defaultHousehold(people: Person[], analysisUnit?: Slice["analysis_unit"]) {
  return (analysisUnit !== "client" ? people.find(({ id, segment }) => id === "387" && segment === riskSegment) : undefined)
    ?? people.reduce<Person | undefined>((largest, person) => {
      if (person.segment !== riskSegment) return largest;
      return largest === undefined || person.total > largest.total
        || (person.total === largest.total && person.id.localeCompare(largest.id, "en", { numeric: true }) < 0)
        ? person : largest;
    }, undefined)
    ?? people[0];
}
