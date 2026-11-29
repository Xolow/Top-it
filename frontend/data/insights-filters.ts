import type { InsightsFilters, PrioritySort } from "./insights-types";

const sorts = new Set<string>(["id", "pause", "frequency", "spend", "categories"]);

export function readInsightsFilters(search: Pick<URLSearchParams, "get">): InsightsFilters {
  const store = search.get("store") ?? "";
  const category = search.get("category")?.trim() ?? "";
  const sort = search.get("sort") ?? "";
  return {
    store: /^\d{1,20}$/.test(store) ? store : "",
    category: category.length <= 150 ? category : "",
    cohort: search.get("cohort") === "matched" ? "matched" : "all",
    goal: search.get("goal") === "no_purchase" ? "no_purchase" : "lower_frequency",
    strategy: search.get("strategy") === "recency" ? "recency" : "rfm",
    q: (search.get("q") ?? "").trim().replace(/^#\s*/, "").slice(0, 24),
    sort: sorts.has(sort) ? sort as PrioritySort : "pause",
  };
}
