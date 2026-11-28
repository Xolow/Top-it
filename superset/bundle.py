"""Render the source template as an official Superset bundle ZIP."""

import json
from io import BytesIO
from urllib.parse import quote
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import yaml

from assets.dashboard import (
    CHARTS, COLUMNS, DASHBOARD_CSS, DATABASE_FILE, DATABASE_NAME, DETAIL_CHARTS,
    SLUG, TABS, TITLE, stable_id,
)

ASSET_VERSION = "1.0.0"
CHART_IDS = {key: index for index, key in enumerate(CHARTS, 1)}
DATABASE_UUID = stable_id("database", "clickhouse")
DASHBOARD_UUID = stable_id("dashboard", SLUG)


def dataset_config(name, database):
    column_specs = {
        "as_of": ("Date", "Дата среза"),
        "slice_date": ("String", "Дата среза"),
        **COLUMNS[name],
    }
    expressions = {"slice_date": "toString(as_of)"}
    if "household_id" in column_specs:
        column_specs["household_filter_id"] = ("String", "Домохозяйство")
        expressions["household_filter_id"] = "toString(household_id)"
    return {
        "table_name": name,
        "schema": database,
        "main_dttm_col": "purchase_day" if "purchase_day" in column_specs else "as_of",
        "uuid": stable_id("dataset", name),
        "version": ASSET_VERSION,
        "database_uuid": DATABASE_UUID,
        "filter_select_enabled": True,
        "columns": [
            {
                "column_name": column,
                "verbose_name": label,
                "type": dtype,
                "is_dttm": dtype == "Date",
                "groupby": True,
                "filterable": True,
                **({"expression": expressions[column]} if column in expressions else {}),
            }
            for column, (dtype, label) in column_specs.items()
        ],
        "metrics": [{"metric_name": "count", "expression": "count(*)", "metric_type": "count"}],
    }


def filter_value(column, value):
    return {"col": column, "op": "IN", "val": [str(value)]}


def form_data(key):
    chart = CHARTS[key]
    params = dict(chart["params"])
    sort_options = params.get("order_by_cols")
    if sort_options:
        params["order_by_cols"] = [json.dumps(option) for option in sort_options]
    return {
        "viz_type": chart["viz"],
        "dashboards": [],
        "time_range": "No filter",
        "adhoc_filters": [
            {
                "expressionType": "SIMPLE",
                "clause": "WHERE",
                "subject": column,
                "operator": "IN",
                "comparator": [value],
            }
            for column, value in chart["filters"]
        ],
        **params,
    }


def chart_query(key, datasource_id, as_of=None, household=None):
    """Create the API query used for installation and data verification."""
    chart = CHARTS[key]
    params = chart["params"]
    filters = [filter_value(column, value) for column, value in chart["filters"]]
    if as_of is not None:
        filters.append(filter_value("slice_date", as_of))
    if household is not None and key in DETAIL_CHARTS:
        filters.append(filter_value("household_filter_id", household))

    columns = params.get("all_columns", [])
    metrics = params.get("metrics", [params["metric"]] if "metric" in params else None)
    orderby = params.get("order_by_cols", [])
    if "x_axis" in params:
        axis = params["x_axis"]
        columns = [axis]
        orderby = [[axis, True]]
    return {
        "datasource": {"id": datasource_id, "type": "table"},
        "force": True,
        "queries": [{
            "time_range": "No filter",
            "filters": filters,
            "extras": {"where": "", "having": ""},
            "columns": columns,
            "metrics": metrics,
            "orderby": orderby,
            "row_limit": params.get("row_limit", 5000),
            "is_timeseries": False,
            "post_processing": [],
        }],
        "form_data": {**form_data(key), "datasource": f"{datasource_id}__table"},
        "result_format": "json",
        "result_type": "full",
    }


def chart_config(key):
    chart = CHARTS[key]
    return {
        "slice_name": chart["title"],
        "viz_type": chart["viz"],
        "params": form_data(key),
        "query_context": json.dumps(chart_query(key, 0), ensure_ascii=False),
        "uuid": stable_id("chart", key),
        "version": ASSET_VERSION,
        "dataset_uuid": stable_id("dataset", chart["dataset"]),
    }


def position():
    layout = {"DASHBOARD_VERSION_KEY": "v2"}

    def component(identifier, kind, parents, children=None, meta=None):
        layout[identifier] = {
            "id": identifier,
            "type": kind,
            "parents": parents,
            "children": children if children is not None else [],
            "meta": meta if meta is not None else {},
        }
        return layout[identifier]["children"]

    component("ROOT_ID", "ROOT", [], ["GRID_ID"])
    component("GRID_ID", "GRID", ["ROOT_ID"], ["TABS-RFM"])
    component("HEADER_ID", "HEADER", [], meta={"text": TITLE})
    top = ["ROOT_ID", "GRID_ID", "TABS-RFM"]
    tab_nodes = component("TABS-RFM", "TABS", top[:-1])
    for slug, title, rows in TABS:
        tab_id = f"TAB-{slug}"
        tab_nodes.append(tab_id)
        ancestors = [*top, tab_id]
        row_nodes = component(tab_id, "TAB", top, meta={"text": title, "defaultText": title})
        for index, row in enumerate(rows, 1):
            row_id = f"ROW-{slug}-{index}"
            row_nodes.append(row_id)
            nodes = component(row_id, "ROW", ancestors, meta={"background": "BACKGROUND_TRANSPARENT"})
            if isinstance(row, str):
                markdown_id = f"MARKDOWN-{slug}-{index}"
                nodes.append(markdown_id)
                component(
                    markdown_id, "MARKDOWN", [*ancestors, row_id],
                    meta={"code": row, "width": 12, "height": 13},
                )
                continue
            for key, width, height in row:
                chart_id = f"CHART-{key}"
                nodes.append(chart_id)
                component(
                    chart_id, "CHART", [*ancestors, row_id],
                    meta={"chartId": CHART_IDS[key], "uuid": stable_id("chart", key),
                          "sliceName": CHARTS[key]["title"], "width": width, "height": height},
                )
    return layout


def native_filter(key, name, dataset, column, value, excluded, parent=None):
    return {
        "id": f"NATIVE_FILTER-{key}",
        "name": name,
        "filterType": "filter_select",
        "type": "NATIVE_FILTER",
        "controlValues": {
            "defaultToFirstItem": False,
            "enableEmptyFilter": True,
            "inverseSelection": False,
            "multiSelect": False,
            "searchAllOptions": bool(parent),
            "sortAscending": key != "date",
        },
        "targets": [{"datasetUuid": stable_id("dataset", dataset), "column": {"name": column}}],
        "cascadeParentIds": [f"NATIVE_FILTER-{parent}"] if parent else [],
        "scope": {"rootPath": ["ROOT_ID"], "excluded": excluded},
        "defaultDataMask": {
            "extraFormData": {"filters": [filter_value(column, value)]} if value is not None else {},
            "filterState": {"value": [str(value)] if value is not None else None},
        },
    }


def dashboard_config(as_of, household):
    return {
        "dashboard_title": TITLE,
        "slug": SLUG,
        "uuid": DASHBOARD_UUID,
        "published": True,
        "position": position(),
        "css": DASHBOARD_CSS,
        "version": ASSET_VERSION,
        "metadata": {
            "native_filter_configuration": [
                native_filter("date", "Дата среза", "segment_summary", "slice_date", as_of, []),
                native_filter(
                    "household", "Домохозяйство", "household_visits", "household_filter_id", household,
                    [number for key, number in CHART_IDS.items() if key not in DETAIL_CHARTS], "date",
                ),
            ],
            "filter_bar_orientation": "VERTICAL",
            "color_scheme": "supersetColors",
            "cross_filters_enabled": False,
            "refresh_frequency": 0,
            "timed_refresh_immune_slices": [],
            "expanded_slices": {},
            "default_filters": "{}",
        },
    }


def export_bundle(kind, database, host, port, user, as_of, household):
    """Build the same file layout as dashboard, chart, dataset and DB exports."""
    configs = {
        "metadata.yaml": {"version": ASSET_VERSION, "type": kind},
        DATABASE_FILE: {
            "database_name": DATABASE_NAME,
            "sqlalchemy_uri": f"clickhousedb://{quote(user, safe='')}:XXXXXXXXXX@{host}:{port}/{quote(database, safe='')}",
            "uuid": DATABASE_UUID,
            "version": ASSET_VERSION,
            "extra": {},
            "allow_run_async": False,
            "expose_in_sqllab": False,
            "allow_ctas": False,
            "allow_cvas": False,
            "allow_dml": False,
        },
    }
    if kind in {"SqlaTable", "Slice", "Dashboard"}:
        configs.update({f"datasets/ClickHouse_RFM/{name}.yaml": dataset_config(name, database) for name in COLUMNS})
    if kind in {"Slice", "Dashboard"}:
        configs.update({f"charts/{key}.yaml": chart_config(key) for key in CHARTS})
    if kind == "Dashboard":
        configs[f"dashboards/{SLUG}.yaml"] = dashboard_config(as_of, household)

    blob = BytesIO()
    with ZipFile(blob, "w") as archive:
        for path, content in configs.items():
            entry = ZipInfo(f"rfm_export/{path}")
            archive.writestr(entry, yaml.safe_dump(content, allow_unicode=True, sort_keys=False), compress_type=ZIP_DEFLATED)
    return blob.getvalue()
