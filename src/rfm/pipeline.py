from __future__ import annotations

import csv
import fcntl
import hashlib
import json
import os
import re
import tempfile
import tomllib
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import clickhouse_connect
import yaml

from .ingest import insert_batches, validate
from .source import describe_source, read_source

SQL_PATH = Path("sql")
CONFIG_PATH = Path("analysis/monthly.toml")
ACTIONS_PATH = Path("analysis/retention_actions.yaml")
METHOD_VERSION = "rfm-v1"
MATERIALIZATION = ("10_receipts.sql", "20_rfm.sql", "30_baskets.sql", "40_hypotheses.sql")
CALC_TABLES = (
    "raw_sale_lines", "raw_products", "run_actions", "calc_sale_lines", "calc_receipts",
    "calc_household_rfm", "calc_household_visits", "calc_basket_categories", "calc_stock_up",
    "calc_basket_comparison", "calc_hypothesis_evidence", "etl_rejected_rows",
)
ACTION_FIELDS = ("action_key", "target_group", "evidence_key", "intervention", "success_metric", "measurement")
HYPOTHESIS_KEYS = {"category_dropout", "lower_last_basket", "stock_up_pause"}


def connect(reader: bool = False):
    account = "READER" if reader else "LOADER"
    return clickhouse_connect.get_client(
        host=os.environ.get("CLICKHOUSE_HOST", "clickhouse"),
        port=int(os.environ.get("CLICKHOUSE_HTTP_PORT", "8123")),
        username=os.environ.get(f"CLICKHOUSE_{account}_USER", f"rfm_{account.lower()}"),
        password=os.environ[f"CLICKHOUSE_{account}_PASSWORD"],
        database=os.environ.get("CLICKHOUSE_DATABASE", "rfm"),
        connect_timeout=10,
        send_receive_timeout=180,
    )


def _execute_sql(client, filename: str, params: dict | None = None) -> None:
    # Repository SQL files contain plain SQL statements delimited by semicolons.
    params = {"calendar_months": 0, **(params or {})}
    script = re.sub(r"(?m)^\s*--[^\n]*", "", (SQL_PATH / filename).read_text(encoding="utf-8"))
    for number, statement in enumerate(script.split(";"), 1):
        statement = statement.strip()
        if statement:
            bind = {name: params[name] for name in set(re.findall(r"{(\w+):", statement))} if params else {}
            try:
                client.command(statement, parameters=bind)
            except Exception as exc:
                raise RuntimeError(f"{filename}, запрос {number}: {exc}") from exc


def _settings(config: Path) -> dict:
    result = tomllib.loads(config.read_text(encoding="utf-8"))["analysis"]
    if {"calendar_months", "window_days", "rfm_days", "comparison_offset_days", "comparison_as_of"} & result.keys():
        raise ValueError(f"{config}: параметры скользящих окон больше не поддерживаются")
    # Short synthetic fixtures retain their historical day-based calculation.
    result.update(calendar_months=True, window_days=56, rfm_days=112, comparison_offset_days=56)
    for key in (
        "window_days", "rfm_days", "comparison_offset_days", "minimum_baseline_purchases",
        "minimum_prior_days", "basket_history", "category_repeat", "minimum_stock_up_history",
        "minimum_hypothesis_sample",
    ):
        if type(result.get(key)) is not int or not 0 < result[key] < 65_536:
            raise ValueError(f"{config}: {key} должен быть целым числом от 1 до 65535")
    if (
        result["rfm_days"] < 2 * result["window_days"]
        or result["minimum_prior_days"] < 3
        or result["basket_history"] < result["category_repeat"] + 1
        or result["category_repeat"] < 2
        or result["minimum_stock_up_history"] > result["basket_history"]
    ):
        raise ValueError(f"{config}: требуется история для двух окон, трёх дней и повторов категории")
    for key in ("vip_quantile", "frequency_ratio"):
        if not 0 < result[key] < 1:
            raise ValueError(f"{config}: {key} должен быть между 0 и 1")
    for key in ("pause_multiplier", "stock_up_multiplier"):
        if not 1 < result[key] <= 100:
            raise ValueError(f"{config}: {key} должен быть больше 1 и не превышать 100")
    return result


def _actions(path: Path, client_unit: bool = False) -> list[tuple]:
    text = path.read_text(encoding="utf-8")
    if client_unit:
        text = text.replace("подходящие домохозяйства", "подходящих клиентов")
        text = text.replace("распределённое домохозяйство", "распределённого клиента")
        text = text.replace("домохозяйств", "клиентов")
    document = yaml.safe_load(text)
    actions = document["actions"] if isinstance(document, dict) else document
    values = [tuple(action[key] for key in ACTION_FIELDS) for action in actions]
    if (
        len(values) != 3
        or len({action[0] for action in values}) != 3
        or {action[2] for action in values} != HYPOTHESIS_KEYS
        or not all(isinstance(value, str) and value.strip() for action in values for value in action)
    ):
        raise ValueError(f"{path}: нужны три уникальных действия с ключами гипотез")
    return values


def _run_key(source: dict, settings: dict, actions: list[tuple]) -> str:
    digest = hashlib.sha256(json.dumps([METHOD_VERSION, source, settings, actions], sort_keys=True, default=str).encode())
    for path in sorted(SQL_PATH.glob("*.sql")):
        digest.update(path.name.encode())
        digest.update(path.read_bytes())
    for name in ("ingest.py", "source.py", "pipeline.py"):
        digest.update(Path(__file__).with_name(name).read_bytes())
    return digest.hexdigest()


def _one(client, query: str, **params) -> tuple:
    return client.query(query, parameters=params).first_row


def _next_month(day: date) -> date:
    return date(day.year + (day.month == 12), day.month % 12 + 1, 1)


def _month_windows(validated, settings: dict) -> list[date]:
    start = date.fromisoformat(validated.quality["coverage_start"])
    end = min(date.fromisoformat(validated.quality["coverage_end"]),
              date.fromisoformat(str(settings.get("as_of", validated.quality["coverage_end"]))))
    observed = set(validated.lines.purchase_day.dt.date)
    # A day without transactions is unknown, not evidence of a complete zero-sales day.
    month = date(start.year, start.month, 1)
    if month < start:
        month = _next_month(month)
    complete = []
    excluded = {}
    while _next_month(month) - timedelta(days=1) <= end:
        cutoff = _next_month(month)
        missing = [month + timedelta(days=i) for i in range((cutoff - month).days)
                   if month + timedelta(days=i) not in observed]
        if missing:
            excluded[month.isoformat()] = [day.isoformat() for day in missing]
        else:
            complete.append(month)
        month = cutoff
    available = set(complete)
    windows = {}
    for current in complete:
        baseline = date(current.year - (current.month == 1), (current.month - 2) % 12 + 1, 1)
        if baseline in available:
            cutoff = _next_month(current)
            day = cutoff - timedelta(days=1)
            windows[day.isoformat()] = {"baseline_start": baseline.isoformat(),
                                        "current_start": current.isoformat(), "cutoff": cutoff.isoformat()}
    if not windows:
        raise ValueError("Нет двух соседних полных календарных месяцев с наблюдениями за каждый день")
    validated.quality["calendar_excluded_months"] = excluded
    validated.quality["windows"] = windows
    return [date.fromisoformat(day) for day in windows]


def _slices(validated, settings: dict, fixture: bool, documented_gaps: set[date]) -> list[date]:
    if settings.get("calendar_months", False) and not fixture:
        return _month_windows(validated, settings)
    start = date.fromisoformat(validated.quality["coverage_start"])
    end = date.fromisoformat(validated.quality["coverage_end"])
    main = date.fromisoformat(str(settings.get("as_of", end)))
    earlier = date.fromisoformat(str(settings.get("comparison_as_of", main - timedelta(days=settings["comparison_offset_days"]))))
    if not start <= earlier < main <= end:
        raise ValueError(f"Даты срезов {earlier} и {main} не входят в покрытие {start} – {end}")
    if fixture:
        return [earlier, main]
    if (earlier - start).days + 1 < settings["rfm_days"]:
        raise ValueError("Для раннего среза недостаточно истории для выбранного горизонта")
    purchases_by_day = set(validated.lines.purchase_day.dt.date)
    validated.quality["unobserved_days"] = sorted(str(day) for day in documented_gaps - purchases_by_day)
    covered_days = purchases_by_day | documented_gaps
    for as_of in (earlier, main):
        missing_days = [as_of - timedelta(days=i) for i in range(settings["rfm_days"])
                        if as_of - timedelta(days=i) not in covered_days]
        if missing_days:
            raise ValueError(f"Нет строк за {len(missing_days)} дней горизонта среза {as_of}, первая дата {min(missing_days)}")
    return [earlier, main]


def _reset_failed_attempt(client, run_id: str) -> None:
    for table in CALC_TABLES:
        if _one(client, f"SELECT count() FROM {table} WHERE run_id = {{run:String}}", run=run_id)[0]:
            client.command(
                f"ALTER TABLE {table} DELETE WHERE run_id = {{run:String}}",
                parameters={"run": run_id}, settings={"mutations_sync": 2},
            )


def _check_run(client, run: str, slices: list[date], quality: dict) -> None:
    rejected = _one(
        client, "SELECT count(), uniqExact(source_row) FROM etl_rejected_rows WHERE run_id = {run:String}", run=run,
    )
    if rejected != (quality["excluded_rows"],) * 2:
        raise ValueError("Число исключённых позиций не сходится с журналом причин")
    rows, distinct_rows, financial_total, unknown_category_rows = _one(
        client,
        "SELECT count(), uniqExact(source_row), sum(sales_value), countIf(category = 'Неизвестно') "
        "FROM calc_sale_lines WHERE run_id = {run:String}", run=run,
    )
    if (rows != quality["accepted_rows"] or rows != distinct_rows or financial_total != Decimal(quality["accepted_sales"])
            or unknown_category_rows != quality["unknown_category_lines"]):
        raise ValueError("Позиции после соединения со справочником не сходятся с журналом загрузки")
    receipts, baskets, receipt_rows, receipt_total, purchases, purchase_total = _one(
        client,
        "SELECT count(), uniqExact(basket_id), sum(line_count), sum(sales_value), "
        "countIf(is_purchase = 1), sumIf(sales_value, is_purchase = 1) FROM calc_receipts WHERE run_id = {run:String}",
        run=run,
    )
    expected_receipt_total = financial_total
    if not receipts or receipts != baskets or receipt_rows != rows or receipt_total != expected_receipt_total:
        raise ValueError("Позиции и чеки не сошлись по строкам, ключам или сумме")
    quality.update(receipts=receipts, purchase_receipts=purchases, non_purchase_receipts=receipts - purchases,
                   financial_sales=str(receipt_total), purchase_sales=str(purchase_total),
                   non_purchase_sales=str(receipt_total - purchase_total))
    for day in slices:
        households, unique_households, checks, invalid_dates = _one(
            client, "SELECT count(), uniqExact(household_id), sum(frequency), countIf(last_purchase_day > {day:Date}) "
            "FROM calc_household_rfm WHERE run_id = {run:String} AND as_of = {day:Date}", run=run, day=day,
        )
        hypotheses = _one(
            client, "SELECT uniqExact(hypothesis_key) FROM calc_hypothesis_evidence "
            "WHERE run_id = {run:String} AND as_of = {day:Date}", run=run, day=day,
        )[0]
        if not households or households != unique_households or not checks or invalid_dates or hypotheses != 3:
            raise ValueError(f"Срез {day} не прошёл проверку домохозяйств, чеков, дат или гипотез")


def _write_quality(client, output_dir: Path, run_id: str, quality: dict) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    rejected = client.query(
        "SELECT source_row, basket_id, reason FROM etl_rejected_rows WHERE run_id = {run:String} ORDER BY source_row",
        parameters={"run": run_id},
    ).result_rows
    with tempfile.TemporaryDirectory(dir=output_dir) as directory:
        temp = Path(directory)
        (temp / "quality.json").write_text(json.dumps(quality, ensure_ascii=False, indent=2, default=str) + "\n", encoding="utf-8")
        with (temp / "rejected-rows.csv").open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(("source_row", "basket_id", "reason"))
            writer.writerows(rejected)
        (temp / "rejected-rows.csv").replace(output_dir / "rejected-rows.csv")
        (temp / "quality.json").replace(output_dir / "quality.json")


def _publish(client, run_id: str, quality: dict) -> None:
    client.insert(
        "publications", [(run_id, datetime.now(timezone.utc), json.dumps(quality, ensure_ascii=False, default=str))],
        column_names=["run_id", "published_at", "quality_json"],
    )


def prepare(client, data_dir: Path, output_dir: Path, config: Path = CONFIG_PATH,
            fixture: Path | None = None, offline: bool = False) -> dict:
    data_dir.mkdir(parents=True, exist_ok=True)
    with (data_dir / ".prepare.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        return _prepare_locked(client, data_dir, output_dir, config, fixture, offline)


def _prepare_locked(client, data_dir: Path, output_dir: Path,
                    config: Path, fixture: Path | None, offline: bool) -> dict:
    source = describe_source(data_dir, fixture, offline)
    settings = _settings(config)
    actions = _actions(ACTIONS_PATH, client_unit=source.get("analysis_unit") == "client")
    run_id = _run_key(source, settings, actions)
    _execute_sql(client, "00_schema.sql")
    client.command(
        "CREATE TABLE IF NOT EXISTS etl_rejected_rows (run_id String, source_row UInt64, basket_id UInt64, reason String) "
        "ENGINE = MergeTree ORDER BY (run_id, source_row)"
    )
    _execute_sql(client, "50_dashboard_views.sql")
    previous = client.query(
        "SELECT run_id, quality_json FROM publications ORDER BY published_at DESC, run_id DESC LIMIT 1"
    ).result_rows
    existing = client.query(
        "SELECT quality_json FROM publications WHERE run_id = {run:String} ORDER BY published_at DESC LIMIT 1",
        parameters={"run": run_id},
    ).result_rows
    if existing:
        quality = json.loads(existing[0][0])
        if not previous or previous[0][0] != run_id:
            _publish(client, run_id, quality)
        _write_quality(client, output_dir, run_id, quality)
        print(f"Переиспользован опубликованный расчёт {run_id[:12]}", flush=True)
        return quality

    _reset_failed_attempt(client, run_id)
    print("Проверка транзакций и справочника", flush=True)
    transactions, products = read_source(data_dir, fixture)
    source_audit = {}
    documented_gaps = {date(2017, 12, 25)}
    data = validate(transactions, products)
    slices = _slices(data, settings, fixture is not None, documented_gaps)
    quality = {**source, **source_audit, **data.quality, "run_id": run_id, "method_version": METHOD_VERSION,
               "slices": [day.isoformat() for day in slices], "primary_as_of": slices[-1].isoformat(),
               "parameters": settings}
    print(f"Загрузка {data.quality['accepted_rows']:,} товарных позиций", flush=True)
    insert_batches(client, run_id, data)
    if not data.rejected.empty:
        client.insert("etl_rejected_rows", [(run_id, *row) for row in data.rejected.itertuples(index=False, name=None)],
                      column_names=["run_id", "source_row", "basket_id", "reason"])
    client.insert("run_actions", [(run_id, *action) for action in actions], column_names=["run_id", *ACTION_FIELDS])
    _execute_sql(client, MATERIALIZATION[0], {"run_id": run_id})
    for as_of in slices:
        print(f"Расчёт среза {as_of}", flush=True)
        for filename in MATERIALIZATION[1:]:
            _execute_sql(client, filename, {**settings, "calendar_months": int(bool(settings.get("calendar_months")) and fixture is None), "run_id": run_id, "as_of": as_of})
    _check_run(client, run_id, slices, quality)
    _publish(client, run_id, quality)
    _write_quality(client, output_dir, run_id, quality)
    print(f"Опубликован расчёт {run_id[:12]}", flush=True)
    return quality
