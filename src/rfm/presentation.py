"""Russian labels and ruble conversions for the presentation of source amounts."""

import json
import re
from decimal import Decimal, ROUND_HALF_UP
from functools import lru_cache
from pathlib import Path

ANALYSIS = Path(__file__).resolve().parents[2] / "analysis"
RUBLE_DISPLAY = json.loads((ANALYSIS / "ruble_display.json").read_text(encoding="utf-8"))
FX_RATE = Decimal(RUBLE_DISPLAY["rate"])
FX_DATE = RUBLE_DISPLAY["as_of"]
FX_SOURCE = RUBLE_DISPLAY["source"]
KOPECK = Decimal("0.01")


def source_currency(quality: dict) -> str:
    source = quality.get("source")
    currency = (source.get("currency") if isinstance(source, dict) else None) or quality.get("currency") or "USD"
    if currency not in ("USD", "RUB"):
        raise ValueError(f"Неподдерживаемая валюта источника: {currency}")
    return currency


def analysis_unit(quality: dict) -> str:
    source = quality.get("source")
    return (source.get("analysis_unit") if isinstance(source, dict) else None) or quality.get("analysis_unit") or "household"


def money_rub(value: Decimal | float | int | str | None, currency: str = "USD") -> Decimal | None:
    if value is None:
        return None
    if currency not in ("USD", "RUB"):
        raise ValueError(f"Неподдерживаемая валюта источника: {currency}")
    return (Decimal(str(value)) * (FX_RATE if currency == "USD" else Decimal(1))).quantize(KOPECK, rounding=ROUND_HALF_UP)


def convert_money(row: dict, *fields: str, currency: str = "USD") -> dict:
    return {**row, **{field: money_rub(row[field], currency) for field in fields if field in row}}


def basket_totals_rub(row: dict, currency: str = "USD") -> dict:
    totals = convert_money(row, "last_sales", "prior_average_sales", currency=currency)
    last = totals["last_sales"]
    prior = totals["prior_average_sales"]
    totals["last_sales_delta"] = last - prior if last is not None and prior is not None else None
    return totals


def display_receipt_line(row: dict, currency: str) -> dict:
    line = convert_money(row, "sales_value", currency=currency)
    quantity = row.get("quantity")
    value = line.get("sales_value")
    unit_price = (
        (value / Decimal(str(quantity))).quantize(KOPECK, rounding=ROUND_HALF_UP)
        if quantity and value is not None else None
    )
    return {**line, "category": category_ru(row.get("category")),
            "quantity": quantity, "unit_price": unit_price}


@lru_cache(maxsize=1)
def category_names() -> dict[str, str]:
    return json.loads((ANALYSIS / "category_names_ru.json").read_text(encoding="utf-8"))


def category_ru(value: str | None) -> str:
    label = (value or "").strip()
    translated = category_names().get(label)
    if translated is not None:
        return translated
    if re.search(r"[а-яё]", label, flags=re.IGNORECASE):
        return label
    return "Неизвестная категория"
