from __future__ import annotations

import json
from datetime import date
from decimal import Decimal
from pathlib import Path

from openpyxl import load_workbook

from .presentation import RUBLE_DISPLAY, money_rub, source_currency, analysis_unit


def _check_excel(path: Path, run_id: str, day: date, segments: list[tuple], currency: str = "USD", unit: str = "household") -> None:
    if not path.exists():
        raise ValueError("Отчёт не найден. Выполните make report для выбранного среза")
    workbook = load_workbook(path, read_only=True, data_only=True)
    try:
        sheet = workbook["Сегменты"]
        title = sheet.cell(1, 1).value
        if str(day) not in title or run_id not in title:
            raise ValueError(f"Excel относится к другому срезу или расчёту. Выполните make report AS_OF={day}")
        rows = sheet.values
        next(rows)
        next(rows)
        headers = next(rows)
        is_rubles = "Сумма, ₽" in headers
        money_unit = "₽" if is_rubles else "USD"
        expected = _ruble_segments(segments, currency) if is_rubles else segments
        count_label = "Клиенты" if unit == "client" else "Покупатели" if "Покупатели" in headers else "Домохозяйства"
        columns = [headers.index(label) for label in
                   ("Сегмент", count_label, "Покупки, шт.", f"Сумма, {money_unit}", f"Средний чек, {money_unit}")]
        spreadsheet = {}
        for row in rows:
            segment, households, purchases, sales, average = (row[col] for col in columns)
            spreadsheet[segment] = (households, purchases, Decimal(str(sales)), None if average is None else Decimal(str(average)))
        if spreadsheet != {row[0]: row[1:] for row in expected}:
            raise ValueError(f"Excel и SQL-витрина расходятся по сегментам за {day}")
    finally:
        workbook.close()


def _ruble_segments(segments: list[tuple], currency: str = "USD") -> list[tuple]:
    return [(segment, households, purchases, money_rub(sales, currency), money_rub(average, currency))
            for segment, households, purchases, sales, average in segments]


def verify_views(client, as_of: date | None = None, workbook: Path = Path("output/rfm-report.xlsx")) -> dict:
    publication = client.query("SELECT run_id, quality_json FROM active_publication").result_rows
    if len(publication) != 1:
        raise ValueError("Активный расчёт отсутствует. Выполните make data")
    run, metadata = publication[0]
    quality = json.loads(metadata)
    dates = [date.fromisoformat(value) for value in quality["slices"]]
    day = as_of or date.fromisoformat(quality["primary_as_of"])
    if day not in dates:
        raise ValueError(f"Срез {day} отсутствует, доступны {', '.join(map(str, dates))}")
    rows, sales = client.query("SELECT sum(line_count), sum(sales_value) FROM receipts").first_row
    if (rows, sales) != (quality["accepted_rows"], Decimal(quality["financial_sales"])):
        raise ValueError("Опубликованные финансовые итоги расходятся с журналом загрузки")
    position_rows, position_sales = client.query("SELECT count(), sum(sales_value) FROM sale_lines").first_row
    if (position_rows, position_sales) != (quality["accepted_rows"], Decimal(quality["accepted_sales"])):
        raise ValueError("Сумма товарных позиций расходится с журналом загрузки")
    mismatches, matched_receipts = client.query("""
        SELECT countIf(r.sales_value != p.position_total OR r.line_count != p.line_count), count()
        FROM receipts AS r
        INNER JOIN (SELECT basket_id, sum(sales_value) AS position_total, count() AS line_count
                    FROM sale_lines GROUP BY basket_id) AS p ON r.basket_id = p.basket_id
    """).first_row
    if mismatches or matched_receipts != quality["receipts"]:
        raise ValueError("Суммы отдельных чеков расходятся с суммами товарных позиций")
    segments = client.query(
        "SELECT segment, households, purchases, monetary, average_check FROM segment_summary "
        "WHERE as_of = {day:Date} AND run_id = {run:String}", parameters={"day": day, "run": run},
    ).result_rows
    if not segments:
        raise ValueError(f"Опубликованная сводка для {day} пуста")
    household_totals = client.query(
        "SELECT count(), sum(frequency), sum(monetary) FROM household_rfm "
        "WHERE as_of = {day:Date} AND run_id = {run:String}", parameters={"day": day, "run": run},
    ).first_row
    if household_totals != tuple(sum(row[col] for row in segments) for col in (1, 2, 3)):
        raise ValueError("Сводка сегментов не сходится с витриной домохозяйств")
    _check_excel(workbook, run, day, segments, source_currency(quality), analysis_unit(quality))
    return {"check": "ClickHouse и Excel", "run_id": run, "as_of": day, "currency": "RUB",
            "source_currency": source_currency(quality), "exchange_rate": RUBLE_DISPLAY if source_currency(quality) == "USD" else None, "segments": _ruble_segments(segments, source_currency(quality))}
