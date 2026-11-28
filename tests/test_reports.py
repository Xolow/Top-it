from datetime import date
from types import SimpleNamespace
import pytest
from rfm.export import build_reports


class Client:
    def query(self, sql, parameters=None):
        if 'FROM publications' in sql:
            rows = [{'run_id': 'run1', 'published_at': '2020-01-02', 'quality_json': '{"source": {"source": "Тестовые данные"}, "input_rows": 2, "accepted_sales": "50.00"}'}]
        elif 'DISTINCT as_of' in sql:
            rows = [{'as_of': date(2020, 1, 1), 'run_id': 'run1'}]
        elif 'household_rfm' in sql:
            rows = [{'as_of': date(2020, 1, 1), 'run_id': 'run1', 'household_id': 1, 'segment': 'VIP в зоне риска', 'recency_days': 10, 'frequency': 2, 'monetary': 50}]
        elif 'segment_summary' in sql:
            rows = [{'as_of': date(2020, 1, 1), 'run_id': 'run1', 'segment': 'VIP в зоне риска', 'households': 1, 'purchases': 2, 'monetary': 50, 'average_check': 25}]
        else:
            rows = []
        keys = list(rows[0]) if rows else []
        return SimpleNamespace(column_names=keys, result_rows=[tuple(r[k] for k in keys) for r in rows])


def test_report_and_date_selection(tmp_path):
    result = build_reports(Client(), '2020-01-01', tmp_path)
    assert result['example_household_id'] == 1
    assert (tmp_path / 'rfm-report.xlsx').read_bytes().startswith(b'PK')
    assert (tmp_path / 'jury-preview.pdf').read_bytes().startswith(b'%PDF')
    with pytest.raises(ValueError):
        build_reports(Client(), '2021-01-01', tmp_path)
    with pytest.raises(ValueError):
        build_reports(Client(), 'bad', tmp_path)


def test_changed_publication_does_not_replace_reports(tmp_path):
    class ChangingClient(Client):
        count = 0
        def query(self, sql, parameters=None):
            result = super().query(sql, parameters)
            if 'FROM publications' in sql:
                self.count += 1
                if self.count > 1:
                    result.result_rows[0] = ('run2', '2020-01-03', '{}')
            return result
    old = tmp_path / 'rfm-report.xlsx'
    old.write_bytes(b'previous')
    with pytest.raises(RuntimeError, match='Публикация изменилась'):
        build_reports(ChangingClient(), output_dir=tmp_path)
    assert old.read_bytes() == b'previous'
    assert not (tmp_path / 'jury-preview.pdf').exists()


def test_hypothesis_explanations_are_in_both_reports(tmp_path):
    from openpyxl import load_workbook
    from pypdf import PdfReader

    class EvidenceClient(Client):
        def query(self, sql, parameters=None):
            if 'FROM hypothesis_evidence' in sql:
                rows = [dict(hypothesis_key=key, hypothesis=title, risk_positive=3,
                             risk_total=10, active_positive=2, active_total=10,
                             risk_pct=30., active_pct=20., delta_pp=10.,
                             risk_coverage_pct=90., active_coverage_pct=90., small_sample=0)
                        for key, title in [('category_dropout', 'Категория'),
                                           ('lower_last_basket', 'Чек'),
                                           ('stock_up_pause', 'Пауза')]]
                return SimpleNamespace(column_names=list(rows[0]), result_rows=[tuple(r.values()) for r in rows])
            return super().query(sql, parameters)

    build_reports(EvidenceClient(), output_dir=tmp_path)
    ws = load_workbook(tmp_path / 'rfm-report.xlsx', read_only=True)['Гипотезы']
    rows = list(ws.values)
    header = rows[2]
    method, interpretation = header.index('Метод проверки'), header.index('Интерпретация')
    assert all(row[method] and row[interpretation] for row in rows[3:6])
    pdf = PdfReader(tmp_path / 'jury-preview.pdf')
    assert len(pdf.pages) == 4
    text = pdf.pages[2].extract_text()
    assert text.count('Метод:') == 3
    assert text.count('Интерпретация:') == 3


def test_money_in_reports_is_converted_once(tmp_path):
    from openpyxl import load_workbook
    from pypdf import PdfReader
    from rfm.presentation import money_rub
    result = build_reports(Client(), output_dir=tmp_path)
    ws = load_workbook(tmp_path / 'rfm-report.xlsx', read_only=True)['Сегменты']
    rows = list(ws.values)
    index = rows[2].index('Сумма, ₽')
    assert rows[3][index] == float(money_rub(50))
    assert result['segments'][0]['monetary'] == 50
    quality = dict(list(load_workbook(tmp_path / 'rfm-report.xlsx', read_only=True)['Качество данных'].values)[3:])
    assert quality['Сумма принятых позиций (₽)'] == float(money_rub(50))
    text = ' '.join(PdfReader(tmp_path / 'jury-preview.pdf').pages[0].extract_text().split())
    assert '57,6002 руб.' in text and '2 880,01' in text
    assert 'руб..' not in text


def test_native_ruble_client_report(tmp_path):
    import json
    from openpyxl import load_workbook
    from pypdf import PdfReader

    class RubClient(Client):
        def query(self, sql, parameters=None):
            result = super().query(sql, parameters)
            if 'FROM publications' in sql:
                quality = {'source': {'source': 'Российская розница', 'currency': 'RUB', 'analysis_unit': 'client'}, 'accepted_sales': '50.00'}
                result.result_rows[0] = ('run1', '2020-01-02', json.dumps(quality))
            return result

    result = build_reports(RubClient(), output_dir=tmp_path)
    assert result['source_currency'] == 'RUB'
    rows = list(load_workbook(tmp_path / 'rfm-report.xlsx', read_only=True)['Сегменты'].values)
    assert 'Клиенты' in rows[2]
    assert rows[3][rows[2].index('Сумма, ₽')] == 50
    text = ' '.join(PdfReader(tmp_path / 'jury-preview.pdf').pages[0].extract_text().split())
    assert 'Исходные суммы указаны в рублях.' in text
    assert '57,6002' not in text


def test_native_rubles_in_dashboard_export(tmp_path):
    import json
    from types import SimpleNamespace
    from test_web_export import Reader
    from rfm.web_export import export_dashboard

    class RubReader(Reader):
        def query(self, sql, parameters):
            result = super().query(sql, parameters)
            data = list(result.named_results())
            if 'FROM active_publication' in sql and 'quality_json' in sql:
                data[0]['quality_json'] = json.dumps({'source': {'source': 'Российская розница', 'currency': 'RUB', 'analysis_unit': 'client'}})
            return SimpleNamespace(named_results=lambda: iter(data))

    path = tmp_path / 'snapshot.json'
    export_dashboard(RubReader(), path)
    snapshot = json.loads(path.read_text())['2020-01-01']
    assert snapshot['source_currency'] == 'RUB'
    assert snapshot['analysis_unit'] == 'client'
    assert snapshot['exchange_rate'] is None
    assert snapshot['segments'][0]['monetary'] == 119117.34
    assert snapshot['details']['9007199254740993']['totals']['last_sales_delta'] == 30.27
