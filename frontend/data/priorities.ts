import type { InsightsFilters, PriorityRow } from "./insights-types";
import type { Slice } from "./types";

const idCompare = (a: string, b: string) => {
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const left = BigInt(a),
      right = BigInt(b);
    if (left !== right) return left < right ? -1 : 1;
  }
  return a.localeCompare(b, "en");
};

/** The same selection and ordering is used by the screen and exports. */
export function priorityRows(
  snapshot: Slice,
  filters: InsightsFilters,
  matchingIds?: ReadonlySet<string>
): { rows: PriorityRow[]; total: number } {
  const recency = new Set(snapshot.validation?.recency_ids ?? []);
  const rows = snapshot.people
    .filter((person) => {
      const selected =
        filters.strategy === "recency" ? recency.has(person.id) : person.segment === "VIP в зоне риска";
      return selected && (matchingIds === undefined || matchingIds.has(person.id));
    })
    .map((person) => {
      const baselineSpend = person.baseline_spend ?? 0;
      return {
        id: person.id,
        reason: filters.strategy === "recency" ? `${person.pause} дней с последней покупки` : person.reason,
        pause: person.pause,
        baselineFrequency: person.base,
        currentFrequency: person.now,
        baselineSpend,
        baselineAverageCheck: person.base > 0 && person.baseline_spend != null
          ? person.baseline_spend / person.base
          : null,
        currentSpend: person.current_spend ?? person.total - baselineSpend,
        droppedCategories: [
          ...new Set(
            (snapshot.details[person.id]?.categories ?? [])
              .filter((category) => Boolean(category.missing_last_two))
              .map((category) => category.category)
          ),
        ].sort((a, b) => a.localeCompare(b, "ru")),
      } satisfies PriorityRow;
    });
  const total = rows.length;
  const query = filters.q.trim();
  const filtered = query ? rows.filter((row) => row.id.includes(query)) : rows;
  filtered.sort((a, b) => {
    let order = 0;
    switch (filters.sort) {
      case "average_check":
        if (a.baselineAverageCheck == null && b.baselineAverageCheck != null) return 1;
        if (b.baselineAverageCheck == null && a.baselineAverageCheck != null) return -1;
        order = (b.baselineAverageCheck ?? 0) - (a.baselineAverageCheck ?? 0) || b.baselineSpend - a.baselineSpend;
        break;
      case "pause":
        order = b.pause - a.pause;
        break;
      case "frequency":
        order = a.currentFrequency - a.baselineFrequency - (b.currentFrequency - b.baselineFrequency);
        break;
      case "spend":
        order = a.currentSpend - a.baselineSpend - (b.currentSpend - b.baselineSpend);
        break;
      case "categories":
        order = b.droppedCategories.length - a.droppedCategories.length;
        break;
    }
    return order || idCompare(a.id, b.id);
  });
  return { rows: filtered, total };
}
