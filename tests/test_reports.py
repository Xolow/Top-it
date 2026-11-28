from datetime import date
from types import SimpleNamespace
import pytest
from rfm.export import build_reports


class Client:
    def query(self, sql, parameters=None):
        if 'FROM publications' in sql:
            rows = [{'run_id': 'run1', 'published_at': '2020-01-02', 'quality_json': '{"source": {"source": "Тестовые данные"}, "input_rows": 2}'}]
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
