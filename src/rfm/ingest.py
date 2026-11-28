from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from itertools import islice

import numpy as np
import pandas as pd

TRANSACTION_COLUMNS = (
    "household_id", "basket_id", "store_id", "product_id", "quantity", "sales_value",
    "transaction_timestamp",
)
INSERT_COLUMNS = (
    "run_id", "source_row", "household_id", "basket_id", "purchase_day",
    "store_id", "product_id", "quantity", "sales_value", "purchase_datetime",
)
ID_COLUMNS = ("household_id", "basket_id", "store_id", "product_id")
UNKNOWN_CATEGORY = "Неизвестно"


@dataclass
class ValidatedData:
    lines: pd.DataFrame
    products: pd.DataFrame
    rejected: pd.DataFrame
    quality: dict


def money(cents: int) -> Decimal:
    return Decimal(int(cents)).scaleb(-2)


def _require_columns(frame: pd.DataFrame, columns: tuple[str, ...], name: str) -> None:
    missing = set(columns).difference(frame.columns)
    if missing:
        raise ValueError(f"{name}: отсутствуют столбцы {', '.join(sorted(missing))}")


def _integers(column: pd.Series, low: int) -> tuple[pd.Series, pd.Series]:
    numbers = pd.to_numeric(column, errors="coerce")
    # R doubles do not preserve integer identifiers above this limit.
    valid = numbers.notna() & numbers.between(low, 2**53 - 1) & (numbers % 1 == 0)
    return numbers.where(valid, 0).astype("int64"), valid


def _monetary(column: pd.Series) -> tuple[pd.Series, pd.Series]:
    amounts = pd.to_numeric(column, errors="coerce").astype("float64") * 100
    rounded = amounts.round()
    valid = amounts.notna() & (amounts.abs() <= 10**12) & np.isclose(amounts, rounded, atol=1e-6, rtol=0)
    return rounded.where(valid, 0).astype("int64"), valid


def validate(transactions: pd.DataFrame, products: pd.DataFrame) -> ValidatedData:
    _require_columns(transactions, TRANSACTION_COLUMNS, "transactions")
    _require_columns(products, ("product_id", "product_category"), "products")
    transactions = transactions.reset_index(drop=True)
    products = products.reset_index(drop=True)
    product_ids, valid_products = _integers(products["product_id"], 1)
    if not valid_products.all() or product_ids.duplicated().any():
        raise ValueError("Справочник products содержит пустой, недопустимый или повторный product_id")
    categories = products["product_category"].astype("string").str.strip()
    names = products.get("product_name", pd.Series("", index=products.index)).astype("string").str.strip().fillna("")
    catalog = pd.DataFrame({"product_id": product_ids, "category": categories.mask(categories == "").fillna(UNKNOWN_CATEGORY),
                            "product_name": names})

    reasons = pd.Series("", index=transactions.index, dtype="object")
    source_rows = transactions.get("source_row", np.arange(1, len(transactions) + 1, dtype="int64"))
    lines = pd.DataFrame({"source_row": source_rows})

    def reject(mask: pd.Series, reason: str) -> None:
        reasons.loc[mask & reasons.eq("")] = reason

    for col in ID_COLUMNS:
        # The upstream store identifier can be zero; preserve it as a valid ID.
        lines[col], valid = _integers(transactions[col], 0 if col == "store_id" else 1)
        reject(~valid, f"invalid_{col}")
    lines["quantity"], valid_quantity = _integers(transactions["quantity"], -(2**31))
    reject(~valid_quantity | (lines["quantity"] > 2**31 - 1), "invalid_quantity")
    lines["cents"], valid_money = _monetary(transactions["sales_value"])
    reject(~valid_money, "invalid_sales_value")
    # rdata converts POSIXct timestamps to pandas. Keep the calendar date in
    # the source timestamp's own timezone instead of converting between zones.
    timestamps = pd.to_datetime(transactions["transaction_timestamp"], errors="coerce", format="mixed")
    days = timestamps.dt.normalize()
    if days.dt.tz is not None:
        days = days.dt.tz_localize(None)
    lines["purchase_day"] = days
    # Preserve the source wall clock, without inventing a time for date-only inputs.
    local_times = timestamps.dt.tz_localize(None) if timestamps.dt.tz is not None else timestamps
    raw_times = transactions["transaction_timestamp"]
    supplied_time = (pd.Series(True, index=raw_times.index) if pd.api.types.is_datetime64_any_dtype(raw_times)
                     else ~raw_times.astype("string").str.fullmatch(r"\s*\d{4}-\d{2}-\d{2}\s*", na=False))
    exact_seconds = local_times.dt.microsecond.eq(0) & local_times.dt.nanosecond.eq(0)
    lines["purchase_datetime"] = local_times.dt.strftime("%Y-%m-%d %H:%M:%S").where(
        supplied_time & exact_seconds & local_times.notna(), None
    )
    reject(days.isna() | ~days.between("1970-01-01", "2149-06-06"), "invalid_purchase_day")

    # A valid basket ID with a bad line may otherwise produce a partial check.
    bad_ids = lines.loc[reasons.ne("") & lines["basket_id"].gt(0), "basket_id"].unique()
    reject(lines["basket_id"].isin(bad_ids), "basket_has_invalid_line")
    clean = lines.loc[reasons.eq("")]
    receipt_keys = clean[["basket_id", "household_id", "store_id", "purchase_day"]].drop_duplicates()
    inconsistent_ids = receipt_keys.loc[receipt_keys["basket_id"].duplicated(keep=False), "basket_id"]
    reject(lines["basket_id"].isin(inconsistent_ids), "inconsistent_basket")

    accepted = lines.loc[reasons.eq("")].copy()
    if accepted.empty:
        raise ValueError("После проверки не осталось ни одной товарной позиции")
    known_category_ids = catalog.loc[catalog["category"].ne(UNKNOWN_CATEGORY), "product_id"]
    duplicate_extras = transactions.loc[accepted.index, list(TRANSACTION_COLUMNS)].duplicated(keep="first")
    positive_lines = accepted["cents"].gt(0) & accepted.quantity.gt(0)
    quality = {
        "input_rows": len(transactions),
        "accepted_rows": len(accepted),
        "excluded_rows": int(reasons.ne("").sum()),
        "rejection_reasons": {key: int(value) for key, value in reasons[reasons.ne("")].value_counts().items()},
        "invalid_money_rows": int((~valid_money).sum()),
        "input_valid_money": f"{money(lines.cents.sum()):.2f}",
        "accepted_sales": f"{money(accepted.cents.sum()):.2f}",
        "excluded_valid_money": f"{money(lines.loc[reasons.ne(''), 'cents'].sum()):.2f}",
        "catalog_rows": len(catalog),
        "unknown_sku_lines": int((~accepted.product_id.isin(catalog.product_id)).sum()),
        "unknown_category_lines": int((~accepted.product_id.isin(known_category_ids)).sum()),
        "duplicate_looking_extras": int(duplicate_extras.sum()),
        "positive_purchase_lines": int(positive_lines.sum()),
        "negative_money_lines": int(accepted.cents.lt(0).sum()),
        "negative_quantity_lines": int(accepted.quantity.lt(0).sum()),
        "zero_money_lines": int(accepted.cents.eq(0).sum()),
        "zero_quantity_lines": int(accepted.quantity.eq(0).sum()),
        "coverage_start": accepted.purchase_day.min().date().isoformat(),
        "coverage_end": accepted.purchase_day.max().date().isoformat(),
        "observed_days": int(accepted.purchase_day.nunique()),
    }
    rejected_mask = reasons.ne("")
    rejected = lines.loc[rejected_mask, ["source_row", "basket_id"]].assign(reason=reasons.loc[rejected_mask])
    return ValidatedData(accepted, catalog, rejected, quality)


def insert_batches(client, run_id: str, validated: ValidatedData, batch_size: int = 75_000) -> None:
    product_rows = [(run_id, *row) for row in validated.products.itertuples(index=False, name=None)]
    client.insert("raw_products", product_rows, column_names=["run_id", "product_id", "category", "product_name"])
    positions = validated.lines[
        ["source_row", "household_id", "basket_id", "purchase_day", "store_id", "product_id", "quantity", "cents", "purchase_datetime"]
    ].itertuples(index=False, name=None)
    while batch := list(islice(positions, batch_size)):
        client.insert(
            "raw_sale_lines",
            [(run_id, row, household, basket, day.date(), store, product, quantity, money(cents), timestamp)
             for row, household, basket, day, store, product, quantity, cents, timestamp in batch],
            column_names=list(INSERT_COLUMNS),
        )
