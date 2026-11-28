import json
from types import SimpleNamespace

from openpyxl import load_workbook

from test_ingest import sales, products
from test_reports import Client
from test_web_export import Reader
from rfm.ingest import validate
from rfm.export import build_reports
from rfm.web_export import export_dashboard


def test_catalog_preserves_optional_names():
    catalog = products().copy()
    catalog['product_name'] = [' Чай чёрный ', None]
    assert validate(sales(), catalog).products.product_name.tolist() == ['Чай чёрный', '']
    assert validate(sales(), products()).products.product_name.tolist() == ['', '']


def test_named_line_in_reports(tmp_path):
    class NamedClient(Client):
        def query(self, sql, parameters=None):
            if 'last_basket_lines' in sql:
                row = {'category': 'Молочные продукты', 'product_name': 'Кефир', 'quantity': 2, 'sales_value': 42.50,
                       'source_row': 7, 'basket_id': 123, 'store_id': 42, 'purchase_datetime': '2020-01-01 11:30:15'}
                return SimpleNamespace(column_names=list(row), result_rows=[tuple(row.values())])
            result = super().query(sql, parameters)
            if 'FROM publications' in sql:
                metadata = {'source': {'source': 'Тестовые данные', 'currency': 'RUB', 'analysis_unit': 'client'}}
                result.result_rows[0] = ('run1', '2020-01-02', json.dumps(metadata))
            return result
    build_reports(NamedClient(), output_dir=tmp_path)
    rows = list(load_workbook(tmp_path / 'rfm-report.xlsx', read_only=True)['Последний чек'].values)
    assert rows[2] == ('id_строки', 'номер_чека', 'дата_время', 'точка_питания', 'блюдо',
                       'категория', 'количество', 'цена_за_единицу', 'сумма_строки')
    assert rows[3] == (7, '123', '2020-01-01 11:30:15', 'Магазин №42', 'Кефир', 'Молочные продукты', 2, 21.25, 42.5)


def test_dashboard_named_line(tmp_path):
    class NamedReader(Reader):
        def query(self, sql, parameters):
            result = super().query(sql, parameters)
            data = list(result.named_results())
            if 'FROM active_publication' in sql and 'quality_json' in sql:
                data[0]['quality_json'] = json.dumps({'source': 'Тестовые данные', 'currency': 'RUB'})
            if 'FROM last_basket_lines' in sql:
                data[0].update(product_name='Кефир', category='Молочные продукты', quantity=2, basket_id='123', store_id='42', purchase_datetime='2020-01-01 11:30:15')
            return SimpleNamespace(named_results=lambda: iter(data))
    path = tmp_path / 'snapshot.json'
    export_dashboard(NamedReader(), path)
    snapshot = json.loads(path.read_text())['2020-01-01']
    line = snapshot['details']['9007199254740993']['lines'][0]
    assert (line['product_name'], line['quantity']) == ('Кефир', 2)
    assert line['unit_price'] == 12.5
    assert line['basket_id'] == '123' and line['store_id'] == '42'
    assert line['purchase_datetime'] == '2020-01-01 11:30:15'
