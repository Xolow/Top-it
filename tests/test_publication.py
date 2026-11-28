import json
import os
from pathlib import Path
from uuid import uuid4

import pytest

from rfm import pipeline


def _source(path: Path, last_amount: int) -> None:
    dates = ["2017-08-15", "2017-09-01", "2017-10-10", "2017-11-01", "2017-12-02", "2017-12-30"]
    rows = [
        {
            "household_id": 1, "basket_id": 100 + index, "store_id": 1,
            "product_id": 1, "quantity": 1, "sales_value": last_amount if index == 5 else 10,
            "transaction_timestamp": day,
        }
        for index, day in enumerate(dates)
    ]
    path.write_text(json.dumps({
        "transactions": rows, "products": [{"product_id": 1, "product_category": "Чай"}], "test_id": uuid4().hex,
    }))


def test_reuse_interrupted_attempt_and_retry(tmp_path, monkeypatch):
    database = os.environ.get("CLICKHOUSE_TEST_DATABASE")
    if not database:
        pytest.skip("CLICKHOUSE_TEST_DATABASE is required for integration test")
    assert database == "rfm_test"
    monkeypatch.setenv("CLICKHOUSE_DATABASE", database)
    raw, output, fixture = tmp_path / "raw", tmp_path / "output", tmp_path / "fixture.json"
    _source(fixture, 15)
    with pipeline.connect() as client:
        original = pipeline.prepare(client, raw, output, fixture=fixture)
        again = pipeline.prepare(client, raw, output, fixture=fixture)
        assert again == original
        assert client.query(
            "SELECT count() FROM publications WHERE run_id = {run:String}", parameters={"run": original["run_id"]},
        ).first_row == (1,)
        active = lambda: client.query("SELECT count(), any(run_id), sum(sales_value) FROM receipts").first_row
        before = active()
        assert before[0] == 6 and str(before[2]) == "65.00"

        run_sql = pipeline._execute_sql

        def fail_in_sql(client, filename, params=None):
            if filename == "40_hypotheses.sql":
                raise RuntimeError("simulated interruption")
            run_sql(client, filename, params)

        _source(fixture, 25)
        with monkeypatch.context() as failure:
            failure.setattr(pipeline, "_execute_sql", fail_in_sql)
            with pytest.raises(RuntimeError, match="interruption"):
                pipeline.prepare(client, raw, output, fixture=fixture)
        assert active() == before
        assert json.loads((output / "quality.json").read_text())["run_id"] == original["run_id"]
        recovered = pipeline.prepare(client, raw, output, fixture=fixture)
        assert recovered["run_id"] != original["run_id"]
        assert active()[:2] == (6, recovered["run_id"])
        assert str(active()[2]) == "75.00"
