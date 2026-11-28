from datetime import date, datetime, timezone
from decimal import Decimal
import os
from pathlib import Path
from uuid import uuid4

import clickhouse_connect
import pytest
import yaml

from rfm.pipeline import _execute_sql


ROOT = Path(__file__).resolve().parents[1]
AS_OF = date(2020, 6, 21)
PARAMETERS = {
    "as_of": AS_OF,
    "window_days": 7,
    "rfm_days": 14,
    "vip_quantile": 0.5,
    "minimum_baseline_purchases": 2,
    "frequency_ratio": 0.5,
    "minimum_prior_days": 3,
    "pause_multiplier": 2.0,
    "basket_history": 5,
    "category_repeat": 2,
    "stock_up_multiplier": 2.0,
    "minimum_stock_up_history": 3,
    "minimum_hypothesis_sample": 30,
}


@pytest.fixture(scope="module")
def calculated():
    database = os.environ.get("CLICKHOUSE_TEST_DATABASE")
    if not database:
        pytest.skip("Set CLICKHOUSE_TEST_DATABASE to run against a ClickHouse test database")
    client = clickhouse_connect.get_client(
        host=os.environ.get("CLICKHOUSE_HOST", "localhost"),
        port=int(os.environ.get("CLICKHOUSE_HTTP_PORT", "8123")),
        username=os.environ.get("CLICKHOUSE_LOADER_USER", "rfm_loader"),
        password=os.environ.get("CLICKHOUSE_LOADER_PASSWORD", ""),
        database=database,
    )
    run_id = uuid4().hex
    parameters = {**PARAMETERS, "run_id": run_id}
    # The explicitly provisioned test database is independent of the live publication.
    _execute_sql(client, "00_schema.sql")
    _execute_sql(client, "50_dashboard_views.sql")
    rows = []

    def basket(household, basket_id, day, *items):
        for product, units, sales in items:
            rows.append((run_id, len(rows) + 1, household, basket_id, date(2020, 6, day),
                         1, product, units, Decimal(sales)))

    basket(1, 10, 6, (1, 1, 5))
    basket(1, 11, 8, (1, 1, 15), (2, 1, 15))
    basket(1, 12, 11, (1, 1, 15), (2, 1, 15))
    basket(1, 13, 11, (1, 1, 40))
    basket(1, 14, 15, (1, 6, 18), (999, 1, 3), (999, -1, -2), (999, 0, 0))
    basket(1, 15, 22, (1, 1, 1000))
    basket(2, 20, 6, (1, 1, 5))
    basket(2, 21, 8, (1, 1, 15), (2, 1, 15))
    basket(2, 22, 11, (1, 1, 15), (2, 1, 15))
    basket(2, 23, 14, (1, 1, 40))
    basket(2, 24, 16, (1, 1, 40))
    basket(2, 25, 19, (1, 1, 40))
    basket(2, 26, 21, (1, 1, 50))
    basket(3, 30, 14, (1, 1, 30))
    basket(4, 40, 7, (1, 1, 20))
    basket(5, 50, 21, (2, -1, -8))
    basket(5, 51, 21, (2, 0, 3))
    basket(5, 52, 21, (2, 1, 0))
    basket(6, 60, 21, (2, 1, "1.00"))
    basket(6, 61, 21, (2, 1, "1.01"))
    client.insert("raw_sale_lines", rows, column_names=["run_id", "source_row", "household_id", "basket_id", "purchase_day", "store_id", "product_id", "quantity", "sales_value"])
    client.insert("raw_products", [(run_id, 1, "Молоко"), (run_id, 2, "Овощи")],
                  column_names=["run_id", "product_id", "category"])
    actions = yaml.safe_load((ROOT / "analysis" / "retention_actions.yaml").read_text())
    columns = ["action_key", "target_group", "evidence_key", "intervention", "success_metric", "measurement"]
    client.insert("run_actions", [(run_id, *(action[col] for col in columns)) for action in actions])
    _execute_sql(client, "10_receipts.sql", parameters)
    for slice_day in (date(2020, 6, 20), AS_OF):
        for file in ("20_rfm.sql", "30_baskets.sql", "40_hypotheses.sql"):
            _execute_sql(client, file, {**parameters, "as_of": slice_day})
    client.insert("publications", [(run_id, datetime.now(timezone.utc), "{}")])
    yield client, run_id
    client.close()


def select(client, columns, view, predicate="1"):
    return client.query(f"SELECT {columns} FROM {view} WHERE {predicate}", parameters={"as_of": AS_OF}).result_rows


def test_receipts_keep_financial_reconciliation(calculated):
    client, _ = calculated
    assert select(client, "line_count, quantity, sales_value, is_purchase", "receipts", "basket_id = 14") == [
        (4, 6, Decimal("19.00"), 1)
    ]
    assert select(client, "count(), sum(sales_value)", "sale_lines", "category = 'Неизвестно'") == [(3, Decimal("1.00"))]
    assert select(client, "count(), sum(sales_value), sum(is_purchase)", "receipts", "household_id = 5") == [
        (3, Decimal("-5.00"), 0)
    ]
    assert select(client, "sum(sales_value)", "receipts") == select(client, "sum(sales_value)", "sale_lines")


def test_windows_receipts_and_gaps(calculated):
    client, _ = calculated
    columns = ("recency_days, frequency, monetary, average_check, baseline_frequency, current_frequency, "
               "baseline_spend, prior_purchase_days, typical_interval_days, vip_threshold, "
               "risk_frequency, risk_pause, insufficient_history, segment")
    on_slice = "as_of = {as_of:Date} AND household_id = "
    assert select(client, columns, "household_rfm", on_slice + "1") == [
        (6, 4, Decimal("119.00"), Decimal("29.75"), 3, 1, Decimal("100.00"), 3, 2.5,
         Decimal("100.00"), 1, 1, 0, "VIP в зоне риска")
    ]
    assert select(client, columns, "household_rfm", on_slice + "2") == [
        (0, 6, Decimal("230.00"), Decimal("38.33"), 3, 3, Decimal("100.00"), 4, 3.0,
         Decimal("100.00"), 0, 0, 0, "Активные VIP")
    ]
    assert select(client, "recency_days, frequency, monetary, average_check, typical_interval_days",
                  "household_rfm", on_slice + "3") == [(7, 1, Decimal("30.00"), Decimal("30.00"), None)]
    assert select(client, "recency_days, frequency, monetary, average_check", "household_rfm", on_slice + "4") == [
        (14, 0, Decimal("0.00"), None)
    ]
    assert select(client, "household_id", "household_rfm", on_slice + "5") == []
    assert select(client, "average_check", "household_rfm", on_slice + "6") == [(Decimal("1.01"),)]
    assert select(client, "count(), uniqExact(purchase_day)", "household_visits", "as_of = {as_of:Date} AND household_id = 1") == [(5, 4)]
    assert select(client, "purchase_rank, gap_days", "household_visits", "as_of = {as_of:Date} AND basket_id = 13") == [(2, 3)]


def test_baskets_and_matched_hypotheses(calculated):
    client, run_id = calculated
    on_slice = "as_of = {as_of:Date}"
    assert select(client, "last_quantity, prior_average_quantity, missing_last_two, stock_up", "basket_comparison",
                  on_slice + " AND household_id = 1 AND category = 'Овощи'") == [(0, 0.5, 1, 0)]
    assert select(client, "last_quantity, prior_average_quantity, missing_last_two, stock_up", "basket_comparison",
                  on_slice + " AND household_id = 1 AND category = 'Молоко'") == [(6, 1.0, 0, 1)]
    assert select(client, "last_sales, prior_average_sales, last_sales_delta, prior_baskets", "basket_totals",
                  on_slice + " AND household_id = 1") == [(Decimal("19.00"), Decimal("26.25"), Decimal("-7.25"), 4)]
    assert select(client, "uniqExact(basket_id), count(), sum(bought_position)", "last_basket_lines",
                  on_slice + " AND household_id = 1") == [(1, 4, 2)]
    expected_positive = {"category_dropout": (1, 1), "lower_last_basket": (1, 0), "stock_up_pause": (1, 0)}
    rows = select(client, "hypothesis_key, risk_positive, active_positive, risk_total, active_total, delta_pp, small_sample",
                  "hypothesis_evidence", on_slice)
    for key, risk, active, risk_total, active_total, delta, small in rows:
        assert (risk, active) == expected_positive[key]
        assert (risk_total, active_total, delta, small) == (1, 1, float(100 * (risk - active)), 1)
    assert len(rows) == 3
    assert select(client, "count(), uniqExact(run_id), any(run_id), uniqExact(as_of)", "retention_actions") == [(6, 1, run_id, 2)]


def test_unpublished_run_stays_hidden(calculated):
    client, run_id = calculated
    client.insert("calc_receipts", [(uuid4().hex, 999, 999, AS_OF, 1, 1, 1, Decimal("3.00"), 1)])
    assert select(client, "uniqExact(run_id), any(run_id)", "receipts") == [(1, run_id)]
    assert select(client, "count()", "receipts", "household_id = 999") == [(0,)]
