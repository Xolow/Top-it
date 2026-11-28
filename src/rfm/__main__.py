from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from pathlib import Path

from .pipeline import connect, prepare


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Локальный RFM-анализ розничных покупок")
    commands = parser.add_subparsers(dest="command", required=True)
    data = commands.add_parser("prepare", help="Проверить, загрузить и опубликовать данные")
    data.add_argument("--data-dir", type=Path, default=Path("data/raw"))
    data.add_argument("--output-dir", type=Path, default=Path("output"))
    data.add_argument("--config", type=Path, help="Переопределить параметры расчёта")
    data.add_argument("--fixture", type=Path, help="Явно опубликовать тестовый набор JSON")
    data.add_argument("--offline", action="store_true", help="Использовать только локальные исходники")
    report = commands.add_parser("report", help="Экспортировать Excel и PDF")
    report.add_argument("--as-of", type=date.fromisoformat)
    report.add_argument("--output-dir", type=Path, default=Path("output"))
    verify = commands.add_parser("verify", help="Сверить активные витрины")
    verify.add_argument("--as-of", type=date.fromisoformat)
    commands.add_parser("ping", help="Проверить доступ к ClickHouse")
    args = parser.parse_args(argv)
    try:
        with connect(reader=args.command == "verify") as client:
            if args.command == "prepare":
                config = args.config or Path("analysis/monthly.toml")
                prepare(client, args.data_dir, args.output_dir, config, args.fixture, args.offline)
            elif args.command == "report":
                from .export import build_reports
                from .presentation import RUBLE_DISPLAY, convert_money
                summary = build_reports(client, as_of=args.as_of, output_dir=args.output_dir)
                summary["currency"] = "RUB"
                currency = summary["source_currency"]
                summary["exchange_rate"] = RUBLE_DISPLAY if currency == "USD" else None
                summary["segments"] = [convert_money(segment, "monetary", "average_check", "baseline_spend", currency=currency)
                                       for segment in summary["segments"]]
                print(json.dumps(summary, default=str, ensure_ascii=False))
            elif args.command == "verify":
                from .verification import verify_views
                print(json.dumps(verify_views(client, args.as_of), default=str, ensure_ascii=False))
            else:
                if client.command("SELECT 1") != 1:
                    raise RuntimeError("ClickHouse вернул неожиданный результат SELECT 1")
                print("ClickHouse: SELECT 1")
    except Exception as exc:
        print(f"Ошибка {args.command}: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
