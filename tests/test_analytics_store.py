import gzip
import sqlite3
from contextlib import closing, contextmanager
from datetime import date
from decimal import Decimal

import pytest

from rfm.analytics_store import export_analytics_store


class Reader:
    def __init__(self, fail=False):
        self.fail = fail

    @contextmanager
    def query_rows_stream(self, sql, parameters):
        assert parameters == {"run_id": "published-run"}
        assert "run_id = {run_id:String}" in sql
        assert "is_purchase = 1" in sql
        if "FROM sale_lines" not in sql:
            assert "FROM receipts" in sql
            yield iter([(9007199254740993, date(2020, 1, 1), 0, 9007199254740995, Decimal("10.03"))])
            return
        assert "FROM receipts" in sql and "ORDER BY basket_id, source_row" in sql
        yield self._lines()

    def _lines(self):
        yield (9007199254740993, 11, 9007199254740997, "Грибной суп", "SOUP", 2,
               Decimal("11.11"), "2020-01-01 14:20:05")
        if self.fail:
            raise RuntimeError("stream interrupted")
        yield (9007199254740993, 12, 8, "Лапша", "Супы", -1, Decimal("-1.08"), None)
        yield (9007199254740993, 13, 9, "", "", 1, Decimal("0.00"), None)


def test_export_analytics_store(tmp_path):
    artifact = tmp_path / "analytics.sqlite.gz"
    export_analytics_store(Reader(), "published-run", artifact)
    original = artifact.read_bytes()
    export_analytics_store(Reader(), "published-run", artifact)
    assert original == artifact.read_bytes()

    unpacked = tmp_path / "unpacked.sqlite"
    unpacked.write_bytes(gzip.decompress(original))
    with closing(sqlite3.connect(unpacked)) as db:
        assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert db.execute("SELECT * FROM publication").fetchall() == [("published-run", 1)]
        assert db.execute("SELECT * FROM receipts").fetchall() == [
            ("9007199254740993", "2020-01-01", "0", "9007199254740995", 1003),
        ]
        assert db.execute("SELECT * FROM lines ORDER BY source_row").fetchall() == [
            ("9007199254740993", 11, "9007199254740997", "Грибной суп", "Супы", 2, 1111, "2020-01-01 14:20:05"),
            ("9007199254740993", 12, "8", "Лапша", "Супы", -1, -108, None),
            ("9007199254740993", 13, "9", "", "Неизвестная категория", 1, 0, None),
        ]
        assert db.execute("SELECT * FROM receipt_categories ORDER BY category").fetchall() == [
            ("9007199254740993", "Неизвестная категория", 0),
            ("9007199254740993", "Супы", 1003),
        ]


def test_interrupted_export_preserves_previous_artifact(tmp_path):
    artifact = tmp_path / "analytics.sqlite.gz"
    artifact.write_bytes(b"old snapshot")

    with pytest.raises(RuntimeError, match="stream interrupted"):
        export_analytics_store(Reader(fail=True), "published-run", artifact)

    assert artifact.read_bytes() == b"old snapshot"
    assert list(tmp_path.iterdir()) == [artifact]
