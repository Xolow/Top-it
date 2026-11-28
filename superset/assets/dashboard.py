"""Source template for the Superset 6.1 export bundle."""

from uuid import UUID, uuid5

NAMESPACE = UUID("1ba95ee2-41fc-405c-93b0-8d1e750bd0a8")
SLUG = "rfm-retail"
DATABASE_FILE = "databases/ClickHouse_RFM.yaml"
DATABASE_NAME = "ClickHouse RFM"
TITLE = "Покупатели и удержание · RFM"
RISK_SEGMENT = "VIP в зоне риска"
DETAIL_CHARTS = {"visits", "visit_list", "basket_totals", "baskets", "last_receipt"}

# Columns and types match the published ClickHouse views. Calculated fields
# supply a stable ISO string for the date selector and text IDs for its lists.
COLUMNS = {
    "segment_summary": {
        "segment": ("String", "Сегмент"),
        "households": ("UInt64", "Домохозяйств"),
        "purchases": ("UInt64", "Чеков покупок"),
        "monetary": ("Decimal(38, 2)", "Траты M, USD"),
        "average_check": ("Decimal(38, 2)", "Средний чек, USD"),
        "baseline_spend": ("Decimal(38, 2)", "Исторические траты, USD"),
        "vip_households": ("UInt64", "VIP-домохозяйств"),
        "share_of_vip_pct": ("Float64", "Доля всех VIP, %"),
    },
    "household_rfm": {
        "household_id": ("UInt64", "ID"),
        "recency_days": ("Int32", "R, дней"),
        "frequency": ("UInt64", "F, чеков"),
        "monetary": ("Decimal(38, 2)", "M, USD"),
        "average_check": ("Decimal(38, 2)", "Средний чек, USD"),
        "baseline_frequency": ("UInt64", "Чеков в базовом окне"),
        "current_frequency": ("UInt64", "Чеков в текущем окне"),
        "baseline_spend": ("Decimal(38, 2)", "Исторические траты, USD"),
        "typical_interval_days": ("Float64", "Обычный интервал, дней"),
        "last_purchase_day": ("Date", "Последняя покупка"),
        "segment": ("String", "Сегмент"),
        "risk_reasons": ("String", "Сигналы риска"),
    },
    "household_visits": {
        "household_id": ("UInt64", "ID"),
        "basket_id": ("UInt64", "Чек"),
        "purchase_day": ("Date", "Дата покупки"),
        "store_id": ("UInt64", "Магазин"),
        "sales_value": ("Decimal(38, 2)", "Сумма чека, USD"),
        "gap_days": ("Int32", "Интервал, дней"),
        "typical_interval_days": ("Float64", "Обычный интервал, дней"),
    },
    "basket_comparison": {
        "household_id": ("UInt64", "ID"),
        "category": ("String", "Категория"),
        "last_sales": ("Decimal(38, 2)", "Последняя корзина, USD"),
        "prior_average_sales": ("Decimal(38, 2)", "Историческая корзина, USD"),
        "last_sales_delta": ("Decimal(38, 2)", "Разница, USD"),
        "last_quantity": ("Int64", "Исходное количество в последней корзине"),
        "prior_average_quantity": ("Float64", "Среднее исходное количество раньше"),
        "prior_baskets": ("UInt64", "Исторических корзин"),
    },
    "basket_totals": {
        "household_id": ("UInt64", "ID"),
        "basket_id": ("UInt64", "Последний чек"),
        "purchase_day": ("Date", "Дата покупки"),
        "last_quantity": ("Int64", "Исходное количество в последней корзине"),
        "last_sales": ("Decimal(38, 2)", "Последняя корзина, USD"),
        "prior_baskets": ("UInt64", "Исторических корзин"),
        "prior_average_quantity": ("Float64", "Среднее исходное количество раньше"),
        "prior_average_sales": ("Decimal(38, 2)", "Средняя предыдущая, USD"),
        "last_sales_delta": ("Decimal(38, 2)", "Изменение, USD"),
    },
    "last_basket_lines": {
        "household_id": ("UInt64", "ID"),
        "basket_id": ("UInt64", "Чек"),
        "purchase_day": ("Date", "Дата покупки"),
        "store_id": ("UInt64", "Магазин"),
        "product_id": ("UInt64", "Код товара"),
        "category": ("String", "Категория"),
        "quantity": ("Int64", "Исходное количество"),
        "sales_value": ("Decimal(38, 2)", "Сумма позиции, USD"),
    },
    "hypothesis_evidence": {
        "hypothesis": ("String", "Сигнал в корзине"),
        "risk_positive": ("UInt64", "Сигнал у VIP в риске · n"),
        "risk_total": ("UInt64", "Сопоставимо · риск"),
        "active_positive": ("UInt64", "Сигнал у активных VIP · n"),
        "active_total": ("UInt64", "Сопоставимо · активные"),
        "risk_pct": ("Float64", "VIP в риске, %"),
        "active_pct": ("Float64", "Активные VIP, %"),
        "delta_pp": ("Float64", "Разница, п. п."),
        "risk_eligible": ("UInt64", "Подходящих · риск"),
        "active_eligible": ("UInt64", "Подходящих · активные"),
        "risk_coverage_pct": ("Float64", "Покрытие риска, %"),
        "active_coverage_pct": ("Float64", "Покрытие активных, %"),
        "small_sample": ("UInt8", "Малая выборка"),
    },
    "retention_actions": {
        "action_key": ("String", "Код"),
        "target_group": ("String", "Целевая группа"),
        "evidence_key": ("String", "Код сигнала"),
        "observed_result": ("String", "Наблюдение"),
        "intervention": ("String", "Предлагаемое действие"),
        "success_metric": ("String", "Метрика эффекта"),
        "measurement": ("String", "Как измерить"),
    },
}


def stable_id(kind, name):
    return str(uuid5(NAMESPACE, f"{kind}/{name}"))


def metric(label, expression):
    return {
        "expressionType": "SQL",
        "sqlExpression": expression,
        "label": label,
        "hasCustomLabel": True,
        "optionName": f"metric_{stable_id('metric', label)}",
    }


def table(dataset, title, columns, sort=None, limit=5000, page=9, filters=None):
    return {
        "dataset": dataset,
        "title": title,
        "viz": "table",
        "params": {
            "query_mode": "raw",
            "all_columns": columns.split(),
            "order_by_cols": [] if sort is None else [sort],
            "row_limit": limit,
            "table_timestamp_format": "%d.%m.%Y",
            "page_length": page,
            "include_search": limit > 100,
            "server_pagination": False,
            "show_cell_bars": False,
            "align_pn": False,
            "column_config": {
                column: {"d3NumberFormat": ",.2f"}
                for column in columns.split()
                if COLUMNS[dataset][column][0].startswith(("Decimal", "Float"))
            },
        },
        "filters": filters or [],
    }


def total(title, expression, caption, number_format=",.0f"):
    return {
        "dataset": "segment_summary",
        "title": title,
        "viz": "big_number_total",
        "params": {
            "metric": metric(title, expression),
            "subheader": caption,
            "y_axis_format": number_format,
            "header_font_size": 0.34,
            "subheader_font_size": 0.14,
        },
        "filters": [["segment", RISK_SEGMENT]],
    }


def graph(dataset, title, viz, axis, metrics, **params):
    return {
        "dataset": dataset,
        "title": title,
        "viz": viz,
        "params": {
            "x_axis": axis,
            "groupby": [],
            "metrics": [metric(label, expression) for label, expression in metrics],
            "row_limit": 500,
            "color_scheme": "supersetColors",
            "show_legend": len(metrics) > 1,
            "legendType": "scroll",
            "legendOrientation": "top",
            "show_value": False,
            "x_axis_time_format": "%d.%m",
            "y_axis_format": ",.0f",
            "x_axis_title_margin": 20,
            "y_axis_title_margin": 38,
            "rich_tooltip": True,
            **params,
        },
        "filters": [],
    }


CHARTS = {
    "risk_count": total("Домохозяйства в зоне риска", "sum(households)", "VIP-домохозяйств"),
    "risk_share": total("Доля среди всех VIP", "max(share_of_vip_pct) / 100", "от всех VIP на дату среза", ".1%"),
    "risk_spend": total("Исторические траты группы", "sum(baseline_spend)", "USD · базовое окно", ",.2f"),
    "segments_bar": graph("segment_summary", "Размер сегментов", "echarts_timeseries_bar", "segment", [("Домохозяйств", "sum(households)")], y_axis_title="Домохозяйств", show_value=True),
    "segments": table("segment_summary", "Сводка по сегментам", "segment households purchases monetary average_check baseline_spend share_of_vip_pct", sort=("households", False), limit=20, page=5),
    "rfm": table(
        "household_rfm", "Домохозяйства VIP в зоне риска",
        "household_id recency_days frequency monetary average_check risk_reasons baseline_spend baseline_frequency current_frequency typical_interval_days",
        sort=("baseline_spend", False), filters=[["segment", RISK_SEGMENT]],
    ),
    "visits": graph(
        "household_visits", "Интервалы между визитами", "echarts_timeseries_line", "purchase_day",
        [("Между покупками", "max(gap_days)"), ("Обычный интервал", "max(typical_interval_days)")],
        time_grain_sqla=None, y_axis_title="Дней между покупками", markerEnabled=True, markerSize=4,
    ),
    "visit_list": table(
        "household_visits", "История покупок",
        "purchase_day basket_id store_id sales_value gap_days typical_interval_days",
        sort=("purchase_day", False), limit=500, page=6,
    ),
    "basket_totals": table(
        "basket_totals", "Размер последней корзины и изменение",
        "purchase_day basket_id last_quantity last_sales prior_baskets prior_average_quantity prior_average_sales last_sales_delta",
        limit=10, page=3,
    ),
    "baskets": graph(
        "basket_comparison", "Последняя и историческая корзины по категориям", "echarts_timeseries_bar", "category",
        [("Последняя корзина", "sum(last_sales)"), ("Средняя предыдущая корзина", "sum(prior_average_sales)")],
        y_axis_title="Траты, USD", orientation="horizontal", x_axis_sort_series="name", y_axis_format=",.2f", x_axis_label_rotation=0,
    ),
    "last_receipt": table(
        "last_basket_lines", "Позиции последнего чека",
        "purchase_day basket_id product_id category quantity sales_value",
        sort=("sales_value", False), limit=500, page=7,
    ),
    "hypotheses_bar": graph(
        "hypothesis_evidence", "Частота сигналов в сопоставимых группах", "echarts_timeseries_bar", "hypothesis",
        [("VIP в зоне риска", "max(risk_pct)"), ("Активные VIP", "max(active_pct)")],
        orientation="horizontal", y_axis_title="Сопоставимых домохозяйств, %", y_axis_format=",.1f",
    ),
    "hypotheses": table(
        "hypothesis_evidence", "Группы, покрытие и разница по сигналам",
        "hypothesis risk_positive risk_total risk_pct active_positive active_total active_pct delta_pp risk_eligible active_eligible risk_coverage_pct active_coverage_pct small_sample",
        sort=("hypothesis", True), limit=20, page=5,
    ),
    "actions": table(
        "retention_actions", "Три действия и измерение эффекта",
        "target_group observed_result intervention success_metric measurement evidence_key",
        sort=("action_key", True), limit=10, page=5,
    ),
}

TABS = [
    (
        "risk", "Кто в зоне риска",
        [
            "### Покупатели с высокими историческими тратами\n"
            "Источник Complete Journey · домохозяйства · USD · выберите дату среза в фильтре. "
            "Доля рассчитана от всех VIP выбранного среза, включая VIP с малой историей.",
            [("risk_count", 4, 23), ("risk_share", 4, 23), ("risk_spend", 4, 23)],
            [("segments_bar", 5, 34), ("segments", 7, 34)],
            [("rfm", 12, 57)],
        ],
    ),
    (
        "purchases", "Как изменились покупки",
        [
            "### История покупок домохозяйства\n"
            "Введите ID из вкладки «Кто в зоне риска» в фильтре «Домохозяйство». "
            "На графике показан максимальный интервал для каждого дня с покупкой. "
            "Таблица истории показывает каждый чек отдельно.",
            [("visits", 6, 48), ("visit_list", 6, 48)],
            "### Что изменилось в последней корзине\n"
            "Общий итог чека включает корректировки и возвраты. "
            "Исходное количество объединяет разные товарные единицы. "
            "Суммы по категориям учитывают позиции с положительными количеством и суммой.",
            [("basket_totals", 12, 28)],
            [("baskets", 12, 79)],
            [("last_receipt", 12, 48)],
            "### Сигналы в группах VIP\n"
            "Доли рассчитаны среди сопоставленных домохозяйств. Покрытие показывает, "
            "какую долю подходящих для проверки домохозяйств удалось сопоставить. Сравнение описательное. "
            "Значение 1 в столбце «Малая выборка» отмечает слабую наблюдательную поддержку.",
            [("hypotheses_bar", 12, 33)],
            [("hypotheses", 12, 41)],
        ],
    ),
    (
        "actions", "Что делать",
        [
            "### Эксперименты по удержанию\n"
            "В каждом тесте случайно распределите подходящие домохозяйства по группам "
            "и сравните результат с контрольной группой за одинаковый срок. "
            "При малой выборке или близких долях наблюдение служит гипотезой для эксперимента.",
            [("actions", 12, 63)],
        ],
    ),
]

DASHBOARD_CSS = """
.dashboard-component-chart-holder table th,
.dashboard-component-chart-holder table td {
  white-space: normal;
  overflow-wrap: anywhere;
}
.dashboard-component-chart-holder table td {
  line-height: 1.4;
}
.dashboard-markdown h3 {
  font-weight: 700;
}
"""
