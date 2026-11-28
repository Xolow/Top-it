from pathlib import Path

import pandas as pd
import pytest

from rfm.ingest import validate
from rfm.source import SOURCE_FILES, _posixct, describe_source


def sales():
    rows = [
        (1, 10, 1, 100, 2, 12.55, "2017-02-01 12:45:00"),
        (1, 10, 1, 101, 1, 7.10, "2017-02-01 12:45:00"),
        (1, 10, 1, 101, 1, 7.10, "2017-02-01 12:45:00"),
        (1, 11, 1, 100, -1, -2.00, "2017-02-01 13:00:00"),
        (1, 12, 1, 100, 0, 0, "2017-02-01 12:45:00"),
        (2, 13, 1, 100, 2, 2.00, "2017-02-01 12:45:00"),
        (2, 13, 2, 100, 2, 3.00, "2017-02-01 12:45:00"),
        (2, 14, 1, 100, 2, 4.00, "2017-02-01 12:45:00"),
        (2, 14, 1, 100, 2, "0.004", "2017-02-01 12:45:00"),
        (3, 15, 1, 100, 2, 1.00, "invalid"),
    ]
    return pd.DataFrame(rows, columns=[
        "household_id", "basket_id", "store_id", "product_id", "quantity",
        "sales_value", "transaction_timestamp",
    ])


def products():
    return pd.DataFrame({"product_id": [100, 102], "product_category": ["  Чай  ", None]})


def test_money_audit_and_unknown_sku_are_preserved():
    result = validate(sales(), products())
    assert result.lines.source_row.tolist() == [1, 2, 3, 4, 5]
    assert result.products.category.tolist() == ["Чай", "Неизвестно"]
    assert result.quality["accepted_sales"] == "24.75"
    assert result.quality["excluded_valid_money"] == "10.00"
    assert result.quality["input_valid_money"] == "34.75"
    assert result.quality["unknown_sku_lines"] == 2
    assert result.quality["duplicate_looking_extras"] == 1
    assert result.quality["negative_money_lines"] == 1
    assert result.quality["zero_quantity_lines"] == 1
    assert result.rejected.reason.tolist() == [
        "inconsistent_basket", "inconsistent_basket", "basket_has_invalid_line", "invalid_sales_value", "invalid_purchase_day",
    ]


def test_rejects_duplicate_catalog_keys():
    catalog = pd.concat([products(), products()])
    with pytest.raises(ValueError, match="product_id"):
        validate(sales(), catalog)


def test_offline_source_rejects_absent_or_changed_files(tmp_path: Path):
    filename = next(iter(SOURCE_FILES))
    with pytest.raises(ValueError, match="отсутствует"):
        describe_source(tmp_path, offline=True)
    (tmp_path / filename).write_text("not the source")
    with pytest.raises(ValueError, match="SHA-256"):
        describe_source(tmp_path, offline=True)


def test_no_rejection_records_when_every_row_is_valid():
    result = validate(sales().iloc[:5], products())
    assert result.quality["excluded_rows"] == 0
    assert result.rejected.empty


def test_posixct_uses_trading_time_zone_for_midnight():
    utc_midnight = pd.Timestamp("2018-01-01T04:01:20Z")
    timestamp = _posixct([utc_midnight.timestamp()], {"tzone": ["America/New_York"]})[0]
    assert timestamp.isoformat() == "2017-12-31T23:01:20-05:00"
