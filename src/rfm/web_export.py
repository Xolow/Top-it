"""Export the published VIP dashboard as one atomic, browser-ready snapshot."""
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from .pipeline import connect


def export_dashboard(client, destination=Path("output/frontend.json")):
    def rows(sql, **params):
        return list(client.query(sql, parameters=params).named_results())

    publication = rows("SELECT run_id, quality_json FROM active_publication")
    if not publication:
        raise ValueError("Сначала выполните make data")
    run = publication[0]["run_id"]
    quality = json.loads(publication[0]["quality_json"])
    source = quality.get("source", {})
    name = source.get("source") if isinstance(source, dict) else source
    dates = rows("SELECT DISTINCT as_of FROM household_rfm WHERE run_id={run:String} ORDER BY as_of", run=run)
    snapshots = {}
    for item in dates:
        day = item["as_of"]
        def select(sql):
            return rows(sql, run=run, day=day)

        scope = "run_id={run:String} AND as_of={day:Date}"
        vip = f"SELECT * FROM household_rfm WHERE {scope} AND is_vip"
        people = select(f"""SELECT toString(household_id) AS id, baseline_frequency AS base,
            current_frequency AS now, recency_days AS pause, typical_interval_days AS interval_days,
            segment, monetary AS total, average_check AS avg, risk_reasons AS reason FROM ({vip})""")
        details = {}
        for person in people:
            person["interval"] = person.pop("interval_days")
            details[person["id"]] = {"visits": [], "categories": []}
        owners = f"household_id IN (SELECT household_id FROM ({vip}))"
        visits = select(f"""SELECT toString(household_id) AS id, purchase_day AS day,
            toString(basket_id) AS receipt, sales_value AS value FROM household_visits
            WHERE {scope} AND {owners} AND purchase_rank <= 6 ORDER BY household_id, purchase_rank""")
        for visit in visits:
            details[visit.pop("id")]["visits"].append(visit)
        categories = select(f"""SELECT toString(household_id) AS id, category,
            last_sales AS last, prior_average_sales AS prior FROM basket_comparison
            WHERE {scope} AND {owners}""")
        for category in categories:
            details[category.pop("id")]["categories"].append(category)
        # Group from the start of the baseline, including weeks with zero visits.
        from datetime import timedelta
        bounds = select(f"SELECT minOrNull(baseline_start) AS start FROM household_rfm WHERE {scope}")
        start = bounds[0]["start"]
        trend = []
        if start:
            counts = select(f"""SELECT intDiv(dateDiff('day', h.baseline_start, v.purchase_day), 7) AS week,
                h.segment, count() AS visits FROM household_visits AS v INNER JOIN ({vip}) AS h
                ON v.household_id=h.household_id WHERE v.run_id={{run:String}} AND v.as_of={{day:Date}}
                AND v.purchase_day>=h.baseline_start GROUP BY week,h.segment""")
            totals = {(r["week"],r["segment"]):r["visits"] for r in counts}
            sizes = {s:sum(p["segment"] == s for p in people) for s in ("VIP в зоне риска","Активные VIP")}
            for week in range((day-start).days//7+1):
                point = {"day": start + timedelta(weeks=week)}
                for key, segment in (("risk","VIP в зоне риска"),("active","Активные VIP")):
                    point[key] = round(totals.get((week,segment),0)/sizes[segment],2) if sizes[segment] else None
                trend.append(point)
        actions = select(f"SELECT * FROM retention_actions WHERE {scope} ORDER BY action_key")
        snapshots[str(day)] = dict(day=day, source=name or "ClickHouse", people=people,
            details=details, trend=trend, actions=actions,
            evidence={a["evidence_key"]:a["observed_result"] for a in actions})
    if not snapshots or rows("SELECT run_id FROM active_publication") != [{"run_id":run}]:
        raise RuntimeError("Публикация изменилась или не содержит срезов. Повторите экспорт.")
    destination.parent.mkdir(parents=True, exist_ok=True)
    from datetime import date
    from decimal import Decimal
    def encode(value):
        if isinstance(value, Decimal):
            return float(value)
        if isinstance(value, date):
            return value.isoformat()
        raise TypeError(type(value).__name__)
    with NamedTemporaryFile(dir=destination.parent, mode="w", encoding="utf8", delete=False) as tmp:
        temp = Path(tmp.name)
        try:
            json.dump(snapshots, tmp, ensure_ascii=False, default=encode, allow_nan=False)
        except BaseException:
            tmp.close()
            temp.unlink(missing_ok=True)
            raise
    os.replace(temp, destination)


if __name__ == "__main__":
    with connect(reader=True) as reader:
        export_dashboard(reader)
