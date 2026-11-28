import json
from datetime import date
from types import SimpleNamespace

import pytest

from rfm.hypotheses import explain_hypothesis
from rfm.web_export import export_dashboard


class Reader:
    def __init__(self, changed=False):
        self.changed = changed
        self.publication_reads = 0
        self.scoped_queries = []

    def query(self, sql, parameters):
        if 'FROM active_publication' in sql:
            self.publication_reads += 1
            run = 'new' if self.changed == 'new-run' and self.publication_reads > 1 else 'run'
            published_at = 'second' if self.changed and self.publication_reads > 1 else 'first'
            entry = {'run_id': run, 'published_at': published_at}
            data = [{**entry, 'quality_json': '{}'}] if 'quality_json' in sql else [entry]
        elif 'SELECT DISTINCT as_of' in sql:
            data = [{'as_of': date(2020, 1, 1)}]
        else:
            self.scoped_queries.append((sql, parameters))
            if 'AS id, baseline_frequency' in sql:
                data = [{'id': '9007199254740993', 'interval_days': 4, 'segment': 'Активные VIP', 'frequency': 5, 'baseline_spend': 12}]
            elif 'FROM household_visits' in sql and 'purchase_rank <= 6' in sql:
                data = [{'id': '9007199254740993', 'receipt': '9007199254740994', 'gap_days': 3, 'value': 46.29}]
            elif 'FROM basket_comparison' in sql:
                data = [{'id': '9007199254740993', 'missing_last_two': 1, 'stock_up': 0, 'last_quantity': 2, 'prior_average_quantity': 1.5, 'category': 'SOUP', 'last': 25.0, 'prior': None}]
            elif 'FROM basket_totals' in sql:
                data = [{'id': '9007199254740993', 'basket_id': '9007199254740994', 'last_sales': 46.29, 'prior_average_sales': 16.02, 'last_sales_delta': 30.27}]
            elif 'FROM last_basket_lines' in sql:
                data = [{'id': '9007199254740993', 'product_id': '9007199254740995', 'category': 'SOUP', 'sales_value': 25.0}]
            elif 'FROM segment_summary' in sql:
                data = [{'segment': 'Активные VIP', 'households': 1, 'monetary': 119117.34, 'average_check': 37.6}]
            elif 'FROM hypothesis_evidence' in sql:
                data = [{'hypothesis_key': 'category_dropout', 'risk_total': 0}]
            elif 'minOrNull' in sql:
                data = [{'start': None}]
            elif 'FROM retention_actions' in sql:
                data = []
            else:
                raise AssertionError(sql)
        return SimpleNamespace(named_results=lambda: iter(data))


def test_snapshot_contains_scoped_details_and_preserves_string_ids(tmp_path):
    reader = Reader()
    path = tmp_path / 'snapshot.json'
    export_dashboard(reader, path)
    snapshot = json.loads(path.read_text())['2020-01-01']
    assert snapshot['run_id'] == 'run'
    assert snapshot['currency'] == 'RUB' and snapshot['exchange_rate']['rate'] == '57.6002'
    assert snapshot['segments'][0]['monetary'] == 6861182.61
    assert snapshot['segments'][0]['average_check'] == 2165.77
    assert snapshot['people'][0]['baseline_spend'] == 691.20
    assert snapshot['segments'][0]['households'] == 1
    assert snapshot['hypotheses'][0]['hypothesis_key'] == 'category_dropout'
    assert snapshot['people'][0]['frequency'] == 5
    detail = snapshot['details']['9007199254740993']
    assert detail['visits'][0]['gap_days'] == 3
    assert detail['visits'][0]['value'] == 2666.31
    assert detail['categories'][0]['category'] == 'Супы'
    assert detail['categories'][0]['last'] == 1440.01
    assert detail['categories'][0]['prior'] is None
    assert detail['totals']['last_sales_delta'] == 1743.55
    assert detail['lines'][0]['category'] == 'Супы'
    assert detail['lines'][0]['sales_value'] == 1440.01
    assert detail['categories'][0]['missing_last_two'] == 1
    assert detail['categories'][0]['last_quantity'] == 2
    assert detail['categories'][0]['prior_average_quantity'] == 1.5
    assert 'Нет данных' in snapshot['hypotheses'][0]['interpretation']
    assert 'привычная категория' in snapshot['hypotheses'][0]['method']
    assert detail['totals']['basket_id'] == '9007199254740994'
    assert detail['lines'][0]['product_id'] == '9007199254740995'
    for sql, params in reader.scoped_queries:
        assert params == {'run': 'run', 'day': date(2020, 1, 1)}
        assert 'run_id={run:String}' in sql and 'as_of={day:Date}' in sql


@pytest.mark.parametrize("change", ["new-run", "reactivated-run"])
def test_changed_publication_does_not_replace_snapshot(tmp_path, change):
    path = tmp_path / 'snapshot.json'
    path.write_text('old')
    with pytest.raises(RuntimeError):
        export_dashboard(Reader(changed=change), path)
    assert path.read_text() == 'old'


@pytest.mark.parametrize("delta, expected", [(12.5, "выше на 12.5"), (-3.2, "ниже на 3.2"), (0, "равны")])
def test_hypothesis_interpretation_uses_matched_delta(delta, expected):
    explanation = explain_hypothesis({"hypothesis_key": "stock_up_pause", "risk_total": 10,
                                      "active_total": 10, "delta_pp": delta, "small_sample": 1})
    assert expected in explanation["interpretation"]
    assert "Малая" in explanation["interpretation"]
    assert "не доказывает причинность" in explanation["interpretation"]
    assert "также входит" in explanation["method"]


def test_hypothesis_empty_group_does_not_report_direction():
    explanation = explain_hypothesis({"hypothesis_key": "lower_last_basket", "risk_total": 0,
                                      "active_total": 10, "delta_pp": None, "small_sample": 1})
    assert "группы пусты" in explanation["interpretation"]
    assert "выше" not in explanation["interpretation"]
