"""Initialize local Superset, import the RFM bundle and verify it through Chart Data."""

import argparse
import json
import os
import subprocess
import sys
from collections import Counter
from datetime import date
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile

import clickhouse_connect
import requests
import yaml

from assets.dashboard import CHARTS, COLUMNS, DATABASE_FILE, DATABASE_NAME, DETAIL_CHARTS, RISK_SEGMENT, SLUG, TABS, stable_id
from bundle import DATABASE_UUID, DASHBOARD_UUID, chart_query, dashboard_config, dataset_config, export_bundle, form_data

IMPORTS = [
    ("Database", "database"),
    ("SqlaTable", "dataset"),
    ("Slice", "chart"),
    ("Dashboard", "dashboard"),
]
CENT = Decimal("0.01")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def initialize():
    from superset import security_manager
    from superset.app import create_app

    executable = Path(sys.executable).with_name("superset")
    for args in (["db", "upgrade"], ["init"]):
        subprocess.run([executable, *args], check=True)
    username = os.environ.get("SUPERSET_ADMIN_USERNAME", "admin")
    with create_app().app_context():
        if not security_manager.find_user(username=username):
            user = security_manager.add_user(
                username, "RFM", "Admin", "rfm-admin@localhost.localdomain",
                security_manager.find_role("Admin"),
                password=os.environ["SUPERSET_ADMIN_PASSWORD"],
            )
            require(user, "Не удалось создать локального администратора Superset")
    print("Метаданные Superset и учётная запись готовы.")


class ClickHouse:
    def __init__(self):
        self.host = os.environ.get("CLICKHOUSE_HOST", "clickhouse")
        self.port = int(os.environ.get("CLICKHOUSE_HTTP_PORT", "8123"))
        self.database = os.environ.get("CLICKHOUSE_DATABASE", "rfm")
        self.user = os.environ.get("CLICKHOUSE_READER_USER", "rfm_reader")
        self.password = os.environ["CLICKHOUSE_READER_PASSWORD"]
        self.client = clickhouse_connect.get_client(
            host=self.host, port=self.port, database=self.database,
            username=self.user, password=self.password,
        )

    def check_views(self):
        for name in COLUMNS:
            self.client.query(f"SELECT as_of, {', '.join(COLUMNS[name])} FROM {name} LIMIT 0")
        dates = [row[0] for row in self.client.query(
            "SELECT DISTINCT as_of FROM segment_summary ORDER BY as_of DESC"
        ).result_rows]
        require(dates, "В ClickHouse нет опубликованного среза. Выполните make data.")
        return dates

    def sample_household(self, as_of):
        rows = self.client.query(
            """
            SELECT rf.household_id
            FROM household_rfm AS rf
            LEFT JOIN (
                SELECT household_id, max(missing_last_two) AS dropout
                FROM basket_comparison WHERE as_of = {as_of:Date}
                GROUP BY household_id
            ) AS basket ON rf.household_id = basket.household_id
            WHERE rf.as_of = {as_of:Date}
              AND rf.household_id IN (
                  SELECT household_id FROM household_visits WHERE as_of = {as_of:Date}
              )
            ORDER BY (rf.segment = {risk:String}) DESC, basket.dropout DESC,
                     rf.risk_frequency DESC, rf.risk_pause DESC, rf.household_id ASC
            LIMIT 1
            """,
            parameters={"as_of": as_of, "risk": RISK_SEGMENT},
        ).result_rows
        return rows[0][0] if rows else None

    def bundle(self, kind, as_of, household):
        return export_bundle(kind, self.database, self.host, self.port, self.user, as_of, household)


class SupersetApi:
    def __init__(self):
        self.url = os.environ.get("SUPERSET_INTERNAL_URL", "http://127.0.0.1:8088").rstrip("/")
        self.session = requests.Session()
        token = self.json("POST", "/api/v1/security/login", json={
            "provider": "db",
            "username": os.environ.get("SUPERSET_ADMIN_USERNAME", "admin"),
            "password": os.environ["SUPERSET_ADMIN_PASSWORD"],
            "refresh": False,
        })["access_token"]
        self.session.headers["Authorization"] = f"Bearer {token}"
        self.session.headers["X-CSRFToken"] = self.json("GET", "/api/v1/security/csrf_token/")["result"]
        self.session.headers["Referer"] = f"{self.url}/"

    def request(self, method, path, **kwargs):
        response = self.session.request(method, f"{self.url}{path}", timeout=120, **kwargs)
        if not response.ok:
            try:
                message = json.dumps(response.json(), ensure_ascii=False)
            except ValueError:
                message = response.reason
            raise RuntimeError(f"Superset {method} {path}: HTTP {response.status_code}: {message}")
        return response

    def json(self, method, path, **kwargs):
        return self.request(method, path, **kwargs).json()

    def install(self, source, as_of, household):
        for model, endpoint in IMPORTS:
            bundle = source.bundle(model, as_of, household)
            self.json("POST", f"/api/v1/{endpoint}/import/", files={
                "formData": ("rfm-retail.zip", bundle, "application/zip"),
            }, data={
                "overwrite": "true",
                "passwords": json.dumps({DATABASE_FILE: source.password}),
            })

    def chart_data(self, key, dataset_id, as_of, household):
        rows = self.json(
            "POST", "/api/v1/chart/data", json=chart_query(key, dataset_id, as_of, household)
        )["result"][0]
        require(rows.get("status") == "success", f"Ошибка запроса графика {key}: {rows.get('error')}")
        return rows["data"]

    def export(self, dashboard_id):
        blob = self.request("GET", "/api/v1/dashboard/export/", params={"q": f"!({dashboard_id})"}).content
        with ZipFile(BytesIO(blob)) as archive:
            configs = {}
            for filename in archive.namelist():
                if filename.endswith(".yaml"):
                    directory = filename.split("/")[1]
                    configs.setdefault(directory, []).append(yaml.safe_load(archive.read(filename)))
        for model, expected in (
            ("dashboards", {DASHBOARD_UUID}),
            ("databases", {DATABASE_UUID}),
            ("datasets", {stable_id("dataset", name) for name in COLUMNS}),
            ("charts", {stable_id("chart", key) for key in CHARTS}),
        ):
            actual = {config["uuid"] for config in configs.get(model, [])}
            require(actual == expected, f"Неверный состав официального экспорта: {model}")
        exported_db = configs["databases"][0]
        require(
            urlsplit(exported_db["sqlalchemy_uri"]).password == "XXXXXXXXXX" and "password" not in exported_db,
            "Официальный экспорт содержит неожиданный формат пароля",
        )
        return blob


def inspect_metadata(source, as_of=None, household=None, *, installed=True):
    """Read object identities and check what the official imports persisted."""
    from superset import db
    from superset.app import create_app

    with create_app().app_context():
        from superset.connectors.sqla.models import SqlaTable
        from superset.models.core import Database
        from superset.models.dashboard import Dashboard
        from superset.models.slice import Slice

        database_rows = db.session.query(Database).filter_by(database_name=DATABASE_NAME).all()
        dashboard_rows = db.session.query(Dashboard).filter_by(slug=SLUG).all()
        require(
            not database_rows or (len(database_rows) == 1 and str(database_rows[0].uuid) == DATABASE_UUID),
            f"Имя подключения {DATABASE_NAME} занято другим объектом",
        )
        require(
            not dashboard_rows or (len(dashboard_rows) == 1 and str(dashboard_rows[0].uuid) == DASHBOARD_UUID),
            f"Адрес /superset/dashboard/{SLUG}/ занят другим дашбордом",
        )
        if not installed:
            return
        require(database_rows and dashboard_rows, "Дашборд не установлен. Выполните make dashboard.")
        database = database_rows[0]
        dashboard = dashboard_rows[0]
        tables = db.session.query(SqlaTable).filter(
            SqlaTable.database_id == database.id, SqlaTable.table_name.in_(COLUMNS)
        ).all()
        require(Counter(table.table_name for table in tables) == Counter(COLUMNS.keys()), "Состав датасетов отличается от шаблона")
        for table in tables:
            expected = dataset_config(table.table_name, source.database)
            require(str(table.uuid) == expected["uuid"], f"Неверный UUID датасета {table.table_name}")
            expected_cols = {c["column_name"]: c for c in expected["columns"]}
            actual_cols = {c.column_name: c for c in table.columns}
            require(actual_cols.keys() == expected_cols.keys(), f"Неверные колонки датасета {table.table_name}")
            for column, spec in expected_cols.items():
                actual = actual_cols[column]
                require(
                    actual.verbose_name == spec["verbose_name"]
                    and (actual.expression or "") == spec.get("expression", ""),
                    f"Настройки колонки {table.table_name}.{column} не обновились",
                )

        uuid_to_chart = {stable_id("chart", name): name for name in CHARTS}
        slices = db.session.query(Slice).filter(Slice.uuid.in_(uuid_to_chart)).all()
        require(len(slices) == len(CHARTS), "Набор UUID графиков отличается от шаблона")
        require({s.id for s in slices} == {s.id for s in dashboard.slices}, "Набор графиков дашборда отличается от шаблона")
        dataset_ids = {item.table_name: item.id for item in tables}
        chart_ids = {}
        for chart in slices:
            key = uuid_to_chart[str(chart.uuid)]
            chart_ids[key] = chart.id
            require(chart.slice_name == CHARTS[key]["title"], f"Название графика {key} не обновилось")
            require(chart.datasource_id == dataset_ids[CHARTS[key]["dataset"]], f"Неверный датасет графика {key}")
            params = json.loads(chart.params)
            # The importer attaches datasource and annotation settings at runtime.
            require(
                all(params.get(p) == value for p, value in form_data(key).items()),
                f"Параметры графика {key} не обновились",
            )

        layout = json.loads(dashboard.position_json)
        actual_tabs = [layout[node]["meta"]["text"] for node in layout["TABS-RFM"]["children"]]
        require(actual_tabs == [title for _, title, _ in TABS], "Три вкладки отсутствуют или стоят в неверном порядке")
        filters = json.loads(dashboard.json_metadata)["native_filter_configuration"]
        require(len(filters) == 2, "Ожидалось два нативных фильтра")
        date_filter, household_filter = filters
        require(
            date_filter["scope"] == {"rootPath": ["ROOT_ID"], "excluded": []}
            and date_filter["targets"] == [{"column": {"name": "slice_date"}, "datasetId": dataset_ids["segment_summary"]}],
            "Фильтр даты должен применяться ко всем графикам",
        )
        require(
            household_filter["scope"]["rootPath"] == ["ROOT_ID"]
            and set(household_filter["scope"]["excluded"]) == {v for k, v in chart_ids.items() if k not in DETAIL_CHARTS}
            and household_filter["cascadeParentIds"] == [date_filter["id"]]
            and household_filter["targets"] == [{"column": {"name": "household_filter_id"}, "datasetId": dataset_ids["household_visits"]}],
            "Фильтр домохозяйства должен влиять только на детализацию",
        )
        if as_of is not None:
            expected = dashboard_config(as_of, household)["metadata"]["native_filter_configuration"]
            require(
                [f["defaultDataMask"] for f in filters] == [f["defaultDataMask"] for f in expected],
                "Значения фильтров по умолчанию не обновились",
            )
        return dataset_ids, chart_ids, dashboard.id


def compare_risk(source, data, as_of):
    values = source.client.query(
        """
        SELECT count(), sum(frequency), sum(monetary),
               round(divideDecimal(sum(monetary), toDecimal128(nullIf(sum(frequency), 0), 0), 8), 2)
        FROM household_rfm
        WHERE as_of = {as_of:Date} AND segment = {segment:String}
        """,
        parameters={"as_of": as_of, "segment": RISK_SEGMENT},
    ).result_rows[0]
    count, purchases, monetary, average = values
    risk_rows = [row for row in data if row["segment"] == RISK_SEGMENT]
    if not count and not risk_rows:
        return
    require(len(risk_rows) == 1, f"Срез {as_of}: Superset вернул не одну строку сегмента риска")
    risk = risk_rows[0]
    require((risk["households"], risk["purchases"]) == (count, purchases), f"Срез {as_of}: расходятся домохозяйства или чеки")
    require(Decimal(str(risk["monetary"])).quantize(CENT) == monetary, f"Срез {as_of}: расходятся денежные итоги")
    if average is not None:
        require(Decimal(str(risk["average_check"])).quantize(CENT) == Decimal(str(average)).quantize(CENT), f"Срез {as_of}: расходится средний чек")
    print(f"{as_of}: риск — {count} домохозяйств · {purchases} чеков · {monetary} USD · средний чек {average} USD")


def verify_data(source, api, dates, dataset_ids):
    for as_of in dates:
        household = source.sample_household(as_of)
        for key, spec in CHARTS.items():
            results = api.chart_data(key, dataset_ids[spec["dataset"]], as_of, household)
            if key == "segments":
                compare_risk(source, results, as_of)
            if key == "actions":
                require(len(results) == 3, f"Срез {as_of}: ожидалось три действия по удержанию")
        print(f"{as_of}: {len(CHARTS)} запросов Superset Chart Data выполнены (пример ID {household}).")


def dashboard_url():
    base = os.environ.get("SUPERSET_PUBLIC_URL", "http://127.0.0.1:8088").rstrip("/")
    return f"{base}/superset/dashboard/{SLUG}/"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["init", "install", "verify", "export"])
    parser.add_argument("--as-of", type=date.fromisoformat)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "init":
            initialize()
            return
        source = ClickHouse()
        dates = source.check_views()
        require(args.as_of is None or args.as_of in dates, f"Срез {args.as_of} не опубликован")
        as_of = args.as_of or dates[0]
        household = source.sample_household(as_of)
        api = SupersetApi()
        if args.command == "install":
            inspect_metadata(source, installed=False)
            api.install(source, as_of, household)
            _, _, dashboard_id = inspect_metadata(source, as_of, household)
        else:
            datasets, _, dashboard_id = inspect_metadata(source)
            bundle = api.export(dashboard_id)
            if args.command == "export":
                require(args.output, "Для export укажите --output")
                args.output.write_bytes(bundle)
                print(args.output)
                return
            verify_data(source, api, [as_of] if args.as_of else dates, datasets)
        print(f"{dashboard_url()} (ID {dashboard_id}, срез {as_of}, домохозяйство {household})")
    except (RuntimeError, KeyError, ValueError, subprocess.CalledProcessError,
            requests.RequestException, clickhouse_connect.driver.exceptions.ClickHouseError) as error:
        parser.exit(1, f"Ошибка: {error}\n")


if __name__ == "__main__":
    main()
