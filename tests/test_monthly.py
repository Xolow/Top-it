import json
from datetime import date
from decimal import Decimal
from types import SimpleNamespace

import pytest
from openpyxl import load_workbook
from pypdf import PdfReader

from rfm.monthly import monthly_comparison
from rfm.export import build_reports
from test_reports import Client

WINDOW = {'baseline_start': '2020-01-01', 'current_start': '2020-02-01', 'cutoff': '2020-03-01'}
QUALITY = {'currency': 'RUB', 'windows': {'2020-02-29': WINDOW}}
VALUES = (3, 6, Decimal('60.00'), 2, 5, Decimal('75.00'), 1, 2, Decimal('20.00'), 3, Decimal('45.00'))

class MonthlyClient:
    def query(self, sql, parameters=None):
        assert 'is_purchase = 1' in sql
        assert parameters['current'] == date(2020, 2, 1)
        assert parameters['cutoff'] == date(2020, 3, 1)
        return SimpleNamespace(first_row=VALUES)


def test_monthly_comparison_and_legacy():
    assert monthly_comparison(None, {}, date(2020, 2, 29), 'run') is None
    result = monthly_comparison(MonthlyClient(), QUALITY, date(2020, 2, 29), 'run')
    assert result['matched_households'] == 1
    assert result['baseline'] == {'households': 3, 'purchases': 6, 'sales': Decimal('60.00'), 'average_check': Decimal('10.00')}
    assert result['matched_current'] == {'purchases': 3, 'sales': Decimal('45.00')}
    usd = monthly_comparison(MonthlyClient(), {**QUALITY, 'currency': 'USD'}, date(2020, 2, 29), 'run')
    assert usd['current']['average_check'] == Decimal('864.00')
    with pytest.raises(ValueError, match='границы'):
        monthly_comparison(None, {'windows': {'2020-02-29': {**WINDOW, 'cutoff': '2020-02-29'}}}, date(2020, 2, 29), 'run')


def test_monthly_export_excel_and_pdf(tmp_path):
    class ReportClient(Client):
        def query(self, sql, parameters=None):
            if 'countIf(bc > 0)' in sql:
                return MonthlyClient().query(sql, parameters)
            result = super().query(sql, parameters)
            if 'FROM publications' in sql:
                result.result_rows[0] = ('run1', '2020-01-02', json.dumps(QUALITY))
            elif 'DISTINCT as_of' in sql:
                result.result_rows[0] = (date(2020, 2, 29), 'run1')
            return result
    build_reports(ReportClient(), output_dir=tmp_path)
    with_book = load_workbook(tmp_path / 'rfm-report.xlsx', read_only=True)
    rows = list(with_book['Сравнение месяцев'].values)
    assert 'Покупатели' in rows[2]
    assert 'Покупатели' in list(with_book['Сегменты'].values)[2]
    with_book.close()
    assert rows[3][:3] == ('Базовый', '2020-01-01', '2020-01-31')
    assert rows[4][:3] == ('Текущий', '2020-02-01', '2020-02-29')
    pdf = PdfReader(tmp_path / 'jury-preview.pdf')
    assert len(pdf.pages) == 4
    summary = ' '.join(pdf.pages[0].extract_text().split())
    assert 'Покупатели с покупками в обоих месяцах — 1.' in summary
    assert 'Один ID может объединять покупки семьи' in summary
    assert 'Человек #1' in pdf.pages[1].extract_text()


def test_web_export_exposes_comparison(tmp_path):
    from test_web_export import Reader
    from rfm.web_export import export_dashboard
    quality = {'currency': 'RUB', 'windows': {'2020-01-01': {'baseline_start': '2019-11-01', 'current_start': '2019-12-01', 'cutoff': '2020-01-02'}}}
    class MonthlyReader(Reader):
        def query(self, sql, parameters=None):
            if 'countIf(bc > 0)' in sql:
                return SimpleNamespace(first_row=VALUES)
            result = super().query(sql, parameters)
            data = list(result.named_results())
            if 'quality_json' in sql:
                data[0]['quality_json'] = json.dumps(quality)
            return SimpleNamespace(named_results=lambda: iter(data))
    path = tmp_path / 'web.json'
    export_dashboard(MonthlyReader(), path)
    comparison = json.loads(path.read_text())['2020-01-01']['comparison']
    assert comparison['matched_households'] == 1
    assert comparison['current']['sales'] == 75.00
