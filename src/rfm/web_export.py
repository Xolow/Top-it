"""Export the published VIP dashboard as one atomic, browser-ready snapshot."""
import json
import os
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory

from .analytics_store import export_analytics_store
from .backtest import build_backtest
from .hypotheses import explain_hypothesis
from .pipeline import connect
from .monthly import monthly_comparison
from .presentation import RUBLE_DISPLAY, analysis_unit, basket_totals_rub, category_ru, convert_money, display_receipt_line, source_currency


def export_dashboard(client, destination=Path("output/frontend.json")):
    def rows(sql, **params):
        return list(client.query(sql, parameters=params).named_results())

    publication = rows("SELECT run_id, published_at, quality_json FROM active_publication")
    if not publication:
        raise ValueError("Сначала выполните make data")
    run = publication[0]["run_id"]
    identity = {"run_id": run, "published_at": publication[0]["published_at"]}
    quality = json.loads(publication[0]["quality_json"])
    source = quality.get("source", {})
    name = source.get("source") if isinstance(source, dict) else source
    currency = source_currency(quality)
    unit = analysis_unit(quality)
    dates = rows("SELECT DISTINCT as_of FROM household_rfm WHERE run_id={run:String} ORDER BY as_of", run=run)
    validation = build_backtest(client, quality, run, [item["as_of"] for item in dates]) if quality.get("windows") else {}
    snapshots = {}
    for item in dates:
        day = item["as_of"]
        def select(sql):
            return rows(sql, run=run, day=day)

        scope = "run_id={run:String} AND as_of={day:Date}"
        vip = f"SELECT * FROM household_rfm WHERE {scope} AND is_vip"
        people = select(f"""SELECT toString(household_id) AS id, baseline_frequency AS base,
            current_frequency AS now, recency_days AS pause, typical_interval_days AS interval_days,
            segment, monetary AS total, average_check AS avg, risk_reasons AS reason,
            frequency, baseline_spend, current_spend FROM ({vip})""")
        details = {}
        people = [convert_money(person, "total", "avg", "baseline_spend", "current_spend", currency=currency) for person in people]
        for person in people:
            person["interval"] = person.pop("interval_days")
            details[person["id"]] = {"visits": [], "categories": []}
        owners = f"household_id IN (SELECT household_id FROM ({vip}))"
        visits = select(f"""SELECT toString(household_id) AS id, purchase_day AS day,
            toString(basket_id) AS receipt, sales_value AS value, gap_days FROM household_visits
            WHERE {scope} AND {owners} AND purchase_rank <= 6 ORDER BY household_id, purchase_rank""")
        for visit in visits:
            details[visit.pop("id")]["visits"].append(convert_money(visit, "value", currency=currency))
        categories = select(f"""SELECT toString(household_id) AS id, category,
            last_sales AS last, prior_average_sales AS prior, last_quantity, prior_average_quantity,
            missing_last_two, stock_up FROM basket_comparison
            WHERE {scope} AND {owners}""")
        for category in categories:
            category["category"] = category_ru(category.get("category"))
            details[category.pop("id")]["categories"].append(convert_money(category, "last", "prior", currency=currency))
        basket_totals = select(f"""SELECT toString(household_id) AS id, toString(basket_id) AS basket_id,
            purchase_day, last_quantity, last_sales, prior_baskets, prior_average_quantity,
            prior_average_sales FROM basket_totals
            WHERE {scope} AND {owners}""")
        for total in basket_totals:
            details[total.pop("id")]["totals"] = basket_totals_rub(total, currency)
        lines = select(f"""SELECT toString(household_id) AS id, toString(product_id) AS product_id,
            toString(basket_id) AS basket_id, purchase_datetime, toString(store_id) AS store_id,
            category, product_name, quantity, sales_value, source_row FROM last_basket_lines
            WHERE {scope} AND {owners} ORDER BY household_id, source_row""")
        for line in lines:
            detail = details[line.pop("id")]
            detail.setdefault("lines", []).append(display_receipt_line(line, currency))
        segments = select(f"""SELECT segment, households, purchases, monetary, average_check,
            baseline_spend, vip_households, share_of_vip_pct FROM segment_summary
            WHERE {scope} ORDER BY segment""")
        segments = [convert_money(s, "monetary", "average_check", "baseline_spend", currency=currency) for s in segments]
        hypotheses = select(f"""SELECT hypothesis_key, hypothesis, risk_positive, risk_total,
            active_positive, active_total, risk_pct, active_pct, delta_pp, risk_eligible,
            active_eligible, risk_coverage_pct, active_coverage_pct, small_sample
            FROM hypothesis_evidence WHERE {scope} ORDER BY hypothesis_key""")
        for hypothesis in hypotheses:
            hypothesis.update(explain_hypothesis(hypothesis))
        # Group from the start of the baseline, including weeks with zero visits.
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
        snapshots[str(day)] = dict(day=day, run_id=str(run), source=name or "ClickHouse",
            currency="RUB", source_currency=currency, analysis_unit=unit,
            exchange_rate=RUBLE_DISPLAY if currency == "USD" else None, people=people,
            segments=segments, hypotheses=hypotheses,
            details=details, trend=trend, actions=actions,
            evidence={a["evidence_key"]:a["observed_result"] for a in actions},
            comparison=monthly_comparison(client, quality, day, str(run)),
            validation=validation.get(str(day)))
    if not snapshots or rows("SELECT run_id, published_at FROM active_publication") != [identity]:
        raise RuntimeError("Публикация изменилась или не содержит срезов. Повторите экспорт.")
    destination.parent.mkdir(parents=True, exist_ok=True)
    def encode(value):
        if isinstance(value, Decimal):
            return float(value)
        if isinstance(value, date):
            return value.isoformat()
        raise TypeError(type(value).__name__)
    with TemporaryDirectory(dir=destination.parent) as directory:
        staged_snapshot = Path(directory) / destination.name
        with staged_snapshot.open("w", encoding="utf8") as stream:
            json.dump(snapshots, stream, ensure_ascii=False, default=encode, allow_nan=False)
        if validation:
            store_name = f"analytics-{run}.sqlite.gz"
            staged_store = Path(directory) / store_name
            export_analytics_store(client, run, staged_store)
            if rows("SELECT run_id, published_at FROM active_publication") != [identity]:
                raise RuntimeError("Публикация изменилась во время экспорта аналитики. Повторите экспорт.")
            os.replace(staged_store, destination.parent / store_name)
        os.replace(staged_snapshot, destination)


if __name__ == "__main__":
    with connect(reader=True) as reader:
        export_dashboard(reader)
