from __future__ import annotations

import hashlib
import json
import os
import tempfile
import urllib.request
from pathlib import Path

import pandas as pd
import rdata

SOURCE_REVISION = "5b5d06192b9856edd04e4d405787af2f2e4a1fef"
SOURCE_BASE = f"https://raw.githubusercontent.com/bradleyboehmke/completejourney/{SOURCE_REVISION}/data"
SOURCE_FILES = {
    "transactions.rds": "1fa0700033f1e5d9bb6b09e2be063d8d68474d346e95c50f2833e09d083e0007",
    "products.rda": "a80c6df33623b4af296ae9f317a6647e369db7e8ce7e7baed0e1bf44b9d979e5",
}
FULL_TRANSACTIONS = 1_469_307


def _posixct(values, attributes):
    zone = attributes.get("tzone")
    return pd.to_datetime(values, unit="s", utc=True).tz_convert(str(zone[0]) if zone is not None and zone[0] else "UTC")


CONSTRUCTORS = dict(rdata.conversion.DEFAULT_CLASS_MAP)
CONSTRUCTORS["POSIXct"] = _posixct
for class_name in ("tbl_df", "tbl", "spec_tbl_df"):
    CONSTRUCTORS[class_name] = CONSTRUCTORS["data.frame"]


def checksum(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _download(path: Path, expected: str, base: str = SOURCE_BASE) -> None:
    url = f"{base}/{path.name}"
    fd, temp_path = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    temp = Path(temp_path)
    try:
        with os.fdopen(fd, "wb") as output, urllib.request.urlopen(url, timeout=35) as response:
            while chunk := response.read(1024 * 1024):
                output.write(chunk)
        if checksum(temp) != expected:
            raise ValueError(f"Ошибка SHA-256 после скачивания {path.name}")
        temp.replace(path)
    except OSError as exc:
        raise ValueError(
            f"Не удалось загрузить {url}. Сохраните оригинальный файл в {path}: {exc}"
        ) from exc
    finally:
        temp.unlink(missing_ok=True)


def describe_source(data_dir: Path, fixture: Path | None = None, offline: bool = False) -> dict:
    if fixture is not None:
        return {
            "source": "Тестовые данные", "revision": "fixture", "currency": "USD",
            "files": {fixture.name: checksum(fixture)}, "is_fixture": True,
        }

    data_dir.mkdir(parents=True, exist_ok=True)
    for name, expected in SOURCE_FILES.items():
        path = data_dir / name
        if not path.is_file():
            if offline:
                raise ValueError(f"Локальный источник отсутствует: {path}")
            _download(path, expected)
        if checksum(path) != expected:
            raise ValueError(f"SHA-256 файла {path} отличается от зафиксированного оригинала {SOURCE_REVISION}")
    return {
        "source": "Complete Journey 2.0", "revision": SOURCE_REVISION, "currency": "USD",
        "files": SOURCE_FILES.copy(), "is_fixture": False, "upstream": SOURCE_BASE,
        "trading_timezone": "America/New_York",
    }


def read_source(data_dir: Path, fixture: Path | None = None) -> tuple[pd.DataFrame, pd.DataFrame]:
    if fixture is not None:
        data = json.loads(fixture.read_text(encoding="utf-8"))
        return pd.DataFrame(data["transactions"]), pd.DataFrame(data["products"])
    transactions = rdata.read_rds(data_dir / "transactions.rds", constructor_dict=CONSTRUCTORS)
    products = rdata.read_rda(data_dir / "products.rda", constructor_dict=CONSTRUCTORS)["products"]
    if "product_type" in products.columns:
        products["product_name"] = products["product_type"]
    if len(transactions) != FULL_TRANSACTIONS:
        raise ValueError(f"Ожидалось {FULL_TRANSACTIONS:,} исходных позиций, получено {len(transactions):,}")
    return transactions, products
