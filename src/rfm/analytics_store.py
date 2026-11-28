"""Build the offline analytics database from an active ClickHouse publication."""

import gzip
import shutil
import sqlite3
from collections.abc import Iterable, Iterator
from contextlib import closing
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory

from .presentation import category_ru


SCHEMA_VERSION = 1

_RECEIPTS = """
    SELECT basket_id, purchase_day, store_id, household_id, sales_value
    FROM receipts
    WHERE run_id = {run_id:String} AND is_purchase = 1
    ORDER BY basket_id
"""

_LINES = """
    SELECT basket_id, source_row, product_id, product_name, category, quantity, sales_value,
           purchase_datetime
    FROM sale_lines
    WHERE run_id = {run_id:String} AND basket_id IN (
        SELECT basket_id FROM receipts WHERE run_id = {run_id:String} AND is_purchase = 1
    )
    ORDER BY basket_id, source_row
"""

_SCHEMA = """
    CREATE TABLE publication (
        run_id TEXT NOT NULL PRIMARY KEY,
        schema_version INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE receipts (
        basket_id TEXT NOT NULL PRIMARY KEY,
        day TEXT NOT NULL,
        store_id TEXT NOT NULL,
        household_id TEXT NOT NULL,
        cents INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE categories (
        category_id INTEGER PRIMARY KEY,
        category TEXT NOT NULL UNIQUE
    );
    CREATE TABLE products (
        product_key INTEGER PRIMARY KEY,
        product_id TEXT NOT NULL,
        product_name TEXT NOT NULL,
        category_id INTEGER NOT NULL REFERENCES categories(category_id)
    );
    CREATE TABLE line_facts (
        basket_id TEXT NOT NULL REFERENCES receipts(basket_id),
        source_row INTEGER NOT NULL,
        product_key INTEGER NOT NULL REFERENCES products(product_key),
        quantity INTEGER NOT NULL,
        cents INTEGER NOT NULL,
        purchase_datetime TEXT,
        PRIMARY KEY (basket_id, source_row)
    ) WITHOUT ROWID;
    CREATE TABLE receipt_category_facts (
        basket_id TEXT NOT NULL REFERENCES receipts(basket_id),
        category_id INTEGER NOT NULL REFERENCES categories(category_id),
        cents INTEGER NOT NULL,
        PRIMARY KEY (basket_id, category_id)
    ) WITHOUT ROWID;
    CREATE VIEW lines AS
        SELECT l.basket_id, l.source_row, p.product_id, p.product_name, c.category,
               l.quantity, l.cents, l.purchase_datetime
        FROM line_facts AS l
        JOIN products AS p ON p.product_key = l.product_key
        JOIN categories AS c ON c.category_id = p.category_id;
    CREATE VIEW receipt_categories AS
        SELECT r.basket_id, c.category, r.cents
        FROM receipt_category_facts AS r
        JOIN categories AS c ON c.category_id = r.category_id;
"""

_INDEXES = """
    CREATE INDEX receipts_by_day ON receipts(day);
    CREATE INDEX receipts_by_store_day ON receipts(store_id, day);
    CREATE INDEX receipts_by_household_day ON receipts(household_id, day);
    CREATE INDEX receipt_categories_by_category ON receipt_category_facts(category_id);
    ANALYZE;
"""


def _line_facts(
    db: sqlite3.Connection,
    rows: Iterable[tuple[int, int, int, str, str, int, Decimal, str | None]],
) -> Iterator[tuple[str, int, int, int, int, str | None]]:
    category_ids = {}
    product_keys = {}
    for basket, source_row, product_id, name, category, quantity, value, timestamp in rows:
        product = (product_id, name, category)
        product_key = product_keys.get(product)
        if product_key is None:
            label = category_ru(category)
            category_id = category_ids.get(label)
            if category_id is None:
                category_id = category_ids[label] = len(category_ids) + 1
                db.execute("INSERT INTO categories VALUES (?, ?)", (category_id, label))
            product_key = product_keys[product] = len(product_keys) + 1
            db.execute("INSERT INTO products VALUES (?, ?, ?, ?)", (product_key, str(product_id), name, category_id))
        yield str(basket), source_row, product_key, quantity, int(value * 100), timestamp


def _write_database(client, run_id: str, database: Path) -> None:
    parameters = {"run_id": run_id}
    with closing(sqlite3.connect(database)) as db:
        # An interrupted build is discarded with its staging directory.
        db.execute("PRAGMA journal_mode = OFF")
        db.execute("PRAGMA synchronous = OFF")
        db.execute("PRAGMA foreign_keys = ON")
        db.executescript(_SCHEMA)
        with db:
            db.execute("INSERT INTO publication VALUES (?, ?)", (run_id, SCHEMA_VERSION))
            with client.query_rows_stream(_RECEIPTS, parameters=parameters) as rows:
                db.executemany("INSERT INTO receipts VALUES (?, ?, ?, ?, ?)", (
                    (str(basket), day.isoformat(), str(store), str(owner), int(value * 100))
                    for basket, day, store, owner, value in rows
                ))
            with client.query_rows_stream(_LINES, parameters=parameters) as rows:
                db.executemany("INSERT INTO line_facts VALUES (?, ?, ?, ?, ?, ?)", _line_facts(db, rows))
            db.execute("""INSERT INTO receipt_category_facts
                SELECT l.basket_id, p.category_id, sum(l.cents) FROM line_facts AS l
                JOIN products AS p ON p.product_key = l.product_key GROUP BY l.basket_id, p.category_id""")
        db.execute("VACUUM")
        db.executescript(_INDEXES)


def export_analytics_store(client, run_id: str, destination: Path) -> None:
    """Atomically replace destination with a gzip-compressed SQLite database."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".analytics-", dir=destination.parent) as directory:
        database = Path(directory) / "analytics.sqlite"
        compressed = database.with_suffix(".sqlite.gz")
        _write_database(client, run_id, database)
        with database.open("rb") as source, compressed.open("wb") as target:
            with gzip.GzipFile(filename="", mode="wb", fileobj=target, mtime=0) as archive:
                shutil.copyfileobj(source, archive, length=1024 * 1024)
        compressed.replace(destination)
