from datetime import date
from decimal import Decimal

import pytest
from openpyxl import Workbook

from rfm.presentation import category_ru, money_rub
from rfm.verification import _check_excel


def test_ruble_rounding_and_russian_category_labels():
    assert money_rub(Decimal("25.00")) == Decimal("1440.01")
    assert money_rub(Decimal("-25.00")) == Decimal("-1440.01")
    assert money_rub(None) is None
    assert category_ru("SOUP") == "Супы"
    assert category_ru("Неизвестно") == "Неизвестно"


@pytest.mark.parametrize("unit, amount", [("RUB", Decimal("1440.01")), ("USD", Decimal("25.00"))])
def test_excel_verifier_understands_current_and_legacy_currency(tmp_path, unit, amount):
    path = tmp_path / "report.xlsx"
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Сегменты"
    worksheet.append(["2017-12-31 · run"])
    worksheet.append([])
    label = "₽" if unit == "RUB" else unit
    worksheet.append(["Сегмент", "Домохозяйства", "Покупки, шт.", f"Сумма, {label}", f"Средний чек, {label}"])
    worksheet.append(["Активные VIP", 1, 1, float(amount), float(amount)])
    workbook.save(path)
    workbook.close()

    segments = [("Активные VIP", 1, 1, Decimal("25.00"), Decimal("25.00"))]
    _check_excel(path, "run", date(2017, 12, 31), segments)
    wrong = [("Активные VIP", 1, 1, Decimal("24.00"), Decimal("24.00"))]
    with pytest.raises(ValueError, match="расходятся"):
        _check_excel(path, "run", date(2017, 12, 31), wrong)


def test_native_rubles_preserve_kopecks_and_basket_delta():
    from rfm.presentation import basket_totals_rub, source_currency
    assert source_currency({'source': {'currency': 'RUB'}}) == 'RUB'
    assert source_currency({'source': 'legacy'}) == 'USD'
    assert money_rub(Decimal('25.01'), 'RUB') == Decimal('25.01')
    assert basket_totals_rub({'last_sales': Decimal('25.01'), 'prior_average_sales': Decimal('20.02')}, 'RUB')['last_sales_delta'] == Decimal('4.99')


def test_excel_verifier_native_rubles(tmp_path):
    path = tmp_path / 'native.xlsx'
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = 'Сегменты'
    sheet.append(['2020-01-01 · run'])
    sheet.append([])
    sheet.append(['Сегмент', 'Клиенты', 'Покупки, шт.', 'Сумма, ₽', 'Средний чек, ₽'])
    sheet.append(['Активные VIP', 1, 1, 25.01, 25.01])
    workbook.save(path)
    workbook.close()
    _check_excel(path, 'run', date(2020, 1, 1), [('Активные VIP', 1, 1, Decimal('25.01'), Decimal('25.01'))], 'RUB', 'client')
