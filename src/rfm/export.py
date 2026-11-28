"""Offline jury reports from the same published ClickHouse views as the dashboard."""
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
import json
import os
import tempfile

import xlsxwriter
from .hypotheses import explain_hypothesis
from .monthly import monthly_comparison
from .presentation import FX_DATE, FX_RATE, FX_SOURCE, analysis_unit, basket_totals_rub, category_ru, display_receipt_line, money_rub, source_currency
from reportlab.lib import colors
from reportlab.graphics.shapes import Drawing, Line, Rect, String
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, PageBreak, Table, TableStyle
from xml.sax.saxutils import escape


def _query(client, sql, params=None):
    result = client.query(sql, parameters=params or {})
    return [dict(zip(result.column_names, row)) for row in result.result_rows]


def _text(value):
    if value is None:
        return '—'
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return str(value)


def _pdf_money(value):
    if value is None:
        return '—'
    return f'{value:,.2f}'.replace(',', '\u00a0').replace('.', ',')


def _hypothesis_chart(hypotheses):
    labels = {
        "category_dropout": "Выпала категория",
        "lower_last_basket": "Снизился чек",
        "stock_up_pause": "Закупка и пауза",
    }
    colors_by_cohort = (
        ("risk_pct", "VIP в зоне риска", colors.HexColor("#A34028")),
        ("active_pct", "Активные VIP", colors.HexColor("#236F86")),
    )
    chart = Drawing(460, 65 + 37 * len(hypotheses))
    axis_x, axis_width = 123, 270
    for value in range(0, 101, 25):
        x = axis_x + axis_width * value / 100
        chart.add(Line(x, 32, x, chart.height - 22, strokeColor=colors.HexColor("#D7E6EB")))
        chart.add(String(x, 20, f"{value}%", textAnchor="middle", fontName="ReportCyrillic", fontSize=8))
    for i, row in enumerate(hypotheses):
        y = chart.height - 38 - 37 * i
        label = labels.get(row.get("hypothesis_key"), f"Гипотеза {i + 1}")
        chart.add(String(0, y - 4, label, fontName="ReportCyrillic", fontSize=9))
        for offset, (field, _, color) in enumerate(colors_by_cohort):
            metric = row.get(field)
            y_bar = y - 12 * offset
            width = axis_width * float(metric) / 100 if metric is not None else 0
            if width > 0:
                chart.add(Rect(axis_x, y_bar, width, 9, fillColor=color, strokeColor=None))
            value = f"{float(metric):.1f}%" if metric is not None else "—"
            chart.add(String(axis_x + width + 4, y_bar + 1, value, fontName="ReportCyrillic", fontSize=8, fillColor=color))
    for i, (_, label, color) in enumerate(colors_by_cohort):
        x = axis_x + 137 * i
        chart.add(Rect(x, 3, 10, 8, fillColor=color, strokeColor=None))
        chart.add(String(x + 15, 3, label, fontName="ReportCyrillic", fontSize=8))
    return chart


def build_reports(client, as_of=None, output_dir=Path('output')):
    if as_of is not None:
        try:
            as_of = date.fromisoformat(str(as_of))
        except ValueError as exc:
            raise ValueError('AS_OF должен быть датой в формате YYYY-MM-DD') from exc
    publication_sql = 'SELECT run_id, published_at, quality_json FROM publications ORDER BY published_at DESC, run_id DESC LIMIT 1'
    initial = _query(client, publication_sql)
    if not initial:
        raise ValueError('Нет опубликованного расчёта')
    slices = _query(client, 'SELECT DISTINCT as_of, run_id FROM household_rfm ORDER BY as_of DESC')
    selected = next((r for r in slices if as_of is None or str(r['as_of']) == str(as_of)), None)
    if not selected:
        raise ValueError('Для выбранной даты нет опубликованного расчёта')
    day, run_id = selected['as_of'], selected['run_id']
    if run_id != initial[0]['run_id']:
        raise ValueError('Публикация изменилась во время чтения')
    quality = json.loads(initial[0]['quality_json'])
    currency = source_currency(quality)
    unit = analysis_unit(quality)
    is_client = unit == 'client'
    comparison = monthly_comparison(client, quality, day, str(run_id))
    buyer_labels = comparison is not None and not is_client
    buyer_note = 'Покупатели считаются по анонимным ID. Один ID может объединять покупки семьи.'
    if is_client:
        unit_singular, unit_plural, unit_count, unit_id = 'Клиент', 'Клиенты', 'клиентов', 'ID клиента'
    elif buyer_labels:
        unit_singular, unit_plural, unit_count, unit_id = 'Человек', 'Покупатели', 'покупателей', 'ID покупателя'
    else:
        unit_singular, unit_plural, unit_count, unit_id = 'Домохозяйство', 'Домохозяйства', 'домохозяйств', 'ID домохозяйства'
    params = {'day': day, 'run': run_id}
    def view(name):
        return _query(client, f'SELECT * FROM {name} WHERE as_of = {{day:Date}} AND run_id = {{run:String}}', params)
    segments, rfm, hypotheses, actions = (view(n) for n in ('segment_summary', 'household_rfm', 'hypothesis_evidence', 'retention_actions'))
    hypotheses = [{**row, **explain_hypothesis(row)} for row in hypotheses]
    candidates = _query(client, """SELECT household_id, max(missing_last_two) AS dropout
        FROM basket_comparison WHERE as_of = {day:Date} AND run_id = {run:String}
        GROUP BY household_id""", params)
    dropouts = {r['household_id'] for r in candidates if r['dropout']}
    risk = [r for r in rfm if r.get('segment') == 'VIP в зоне риска']
    def rank(r):
        return (-(r['household_id'] in dropouts), -bool(r.get('risk_frequency')), -bool(r.get('risk_pause')), r['household_id'])
    example = min(risk, key=rank) if risk else (min(rfm, key=lambda r: r['household_id']) if rfm else None)
    def household_view(name):
        return _query(client, f'SELECT * FROM {name} WHERE as_of = {{day:Date}} AND run_id = {{run:String}} AND household_id = {{household:UInt64}}', {**params, 'household': example['household_id']}) if example else []
    totals = household_view('basket_totals')
    comparisons = household_view('basket_comparison')
    visits = household_view('household_visits')
    lines = household_view('last_basket_lines')
    # Keep SQL values unchanged for reconciliation and API consumers.
    raw_segments = segments
    monetary_keys = {'monetary', 'average_check', 'baseline_spend', 'current_spend', 'vip_threshold', 'last_sales', 'prior_average_sales', 'last_sales_delta', 'sales_value'}
    def display_money(row):
        return {key: money_rub(value, currency) if key in monetary_keys and value is not None else value for key, value in row.items()}
    segments = [display_money(row) for row in segments]
    example = display_money(example) if example else None
    rfm = [display_money(row) for row in rfm]
    totals = [basket_totals_rub(row, currency) for row in totals]
    comparisons = [{**display_money(row), 'category': category_ru(row['category'])} for row in comparisons]
    visits = [display_money(row) for row in visits]
    destination = Path(output_dir)
    destination.mkdir(parents=True, exist_ok=True)
    staging = tempfile.TemporaryDirectory(prefix='.report-', dir=destination)
    out = Path(staging.name)
    source = quality.get('source', {})
    if isinstance(source, dict):
        source = source.get('source', 'Источник указан в журнале качества')
    if not source: source = 'Источник указан в журнале качества'
    fx_date_ru = date.fromisoformat(FX_DATE).strftime('%d.%m.%Y')
    fx_rate_ru = str(FX_RATE).replace('.', ',')
    fx_text = (f'Пересчёт по единому курсу Банка России на {fx_date_ru}. 1 доллар США = {fx_rate_ru} руб. Источник: {FX_SOURCE}. Исходная валюта — доллары США.' if currency == 'USD' else 'Исходные суммы указаны в рублях.')
    unit_label = unit_plural.lower()
    methodology = [{'Параметр': 'Источник', 'Значение': f'{source}; {unit_label}; суммы в рублях'}, {'Параметр': 'Пересчёт валюты', 'Значение': fx_text}, {'Параметр': 'Дата среза', 'Значение': day}, {'Параметр': 'Расчёт', 'Значение': run_id}, {'Параметр': 'R / F / M', 'Значение': 'Дни с последней покупки / число покупок / сумма покупок'}, {'Параметр': 'Интерпретация', 'Значение': 'Гипотезы показывают наблюдаемые связи; эффект проверяется экспериментом.'}]
    if buyer_labels:
        methodology.append({'Параметр': 'Единица анализа', 'Значение': buyer_note})
    quality_money = {'input_valid_money', 'accepted_sales', 'excluded_valid_money', 'financial_sales', 'purchase_sales', 'non_purchase_sales'}
    quality_labels = {'source':'Источник', 'revision':'Версия источника', 'currency':'Исходная валюта', 'files':'Файлы и SHA-256', 'is_fixture':'Тестовые данные', 'upstream':'Адрес источника', 'run_id':'Идентификатор расчёта', 'method_version':'Версия методики', 'input_rows':'Исходные позиции', 'accepted_rows':'Принятые позиции', 'excluded_rows':'Исключённые позиции', 'rejection_reasons':'Причины исключений', 'invalid_money_rows':'Строки с некорректной суммой', 'input_valid_money':'Исходная сумма корректных строк', 'accepted_sales':'Сумма принятых позиций', 'excluded_valid_money':'Сумма исключённых корректных строк', 'catalog_rows':'Товаров в справочнике', 'unknown_sku_lines':'Позиций с неизвестным товаром', 'unknown_category_lines':'Позиций с неизвестной категорией', 'duplicate_looking_extras':'Внешне совпадающих позиций сверх первых', 'positive_purchase_lines':'Положительных позиций покупки', 'negative_money_lines':'Строк с отрицательной суммой', 'negative_quantity_lines':'Строк с отрицательным количеством', 'zero_money_lines':'Строк с нулевой суммой', 'zero_quantity_lines':'Строк с нулевым количеством', 'coverage_start':'Начало периода', 'coverage_end':'Конец периода', 'observed_days':'Наблюдаемых дней', 'receipts':'Чеков всего', 'purchase_receipts':'Чеков покупок', 'non_purchase_receipts':'Чеков вне покупок', 'financial_sales':'Сумма всех чеков', 'purchase_sales':'Сумма чеков покупок', 'non_purchase_sales':'Сумма чеков вне покупок'}
    quality_labels.update({
        'analysis_unit': 'Единица анализа',
        'windows': 'Календарные окна',
        'calendar_excluded_months': 'Месяцы с пропусками',
    })
    quality_rows = [{'Показатель': quality_labels.get(k, k) + (' (₽)' if k in quality_money else ''), 'Значение': float(money_rub(v, currency)) if k in quality_money and v is not None else (json.dumps(v, ensure_ascii=False, default=str) if isinstance(v, (dict, list)) else v)} for k, v in quality.items()]
    receipt_rows = []
    for row in sorted(lines, key=lambda line: line.get('source_row', 0)):
        line = display_receipt_line(row, currency)
        basket_id = line.get('basket_id')
        store_id = line.get('store_id')
        receipt_rows.append({
            'id_строки': line.get('source_row'),
            'номер_чека': str(basket_id) if basket_id is not None else None,
            'дата_время': line.get('purchase_datetime') or line.get('purchase_day'),
            'точка_питания': f'Магазин №{store_id}' if store_id is not None else None,
            'блюдо': line.get('product_name') or line['category'],
            'категория': line['category'],
            'количество': line['quantity'],
            'цена_за_единицу': line['unit_price'],
            'сумма_строки': line.get('sales_value'),
        })
    if receipt_rows:
        methodology.append({
            'Параметр': 'Поля чека',
            'Значение': 'В поле «блюдо» указано название товара или его вид из каталога. Цена за единицу равна сумме строки, делённой на количество.',
        })
    sheets = [('Методика', methodology), ('Качество данных', quality_rows), ('Сегменты', segments), ('RFM', rfm), ('Последний чек', receipt_rows), ('Гипотезы', hypotheses), ('Действия', actions)]
    if comparison:
        end_baseline = date.fromisoformat(comparison['current_start']) - timedelta(days=1)
        end_current = date.fromisoformat(comparison['cutoff']) - timedelta(days=1)
        monthly_rows = []
        for label, start, end, key, matched_key in (
            ('Базовый', comparison['baseline_start'], end_baseline, 'baseline', 'matched_baseline'),
            ('Текущий', comparison['current_start'], end_current, 'current', 'matched_current'),
        ):
            period, paired = comparison[key], comparison[matched_key]
            monthly_rows.append({'Период': label, 'Начало': start, 'Конец включительно': end.isoformat(),
                                 unit_plural if buyer_labels else unit_count.capitalize(): period['households'],
                                 'Покупок': period['purchases'], 'Сумма, ₽': period['sales'],
                                 'Средний чек, ₽': period['average_check'], 'В обоих периодах': comparison['matched_households'],
                                 'Покупок общей группы': paired['purchases'], 'Сумма общей группы, ₽': paired['sales']})
        sheets.insert(4, ('Сравнение месяцев', monthly_rows))
    book = xlsxwriter.Workbook(str(out / 'rfm-report.xlsx'), {'constant_memory': True, 'strings_to_formulas': False, 'strings_to_urls': False})
    header = book.add_format({'bold': True, 'bg_color': '#174A68', 'font_color': 'white', 'text_wrap': True, 'valign': 'vcenter'})
    title = book.add_format({'bold': True, 'font_size': 14, 'font_color': '#174A68'})
    money = book.add_format({'num_format': '#,##0.00 "₽"'})
    wrap = book.add_format({'text_wrap': True, 'valign': 'top'})
    labels = {'segment':'Сегмент', 'households':unit_plural, 'purchases':'Покупки, шт.', 'monetary':'Сумма, ₽', 'average_check':'Средний чек, ₽', 'baseline_spend':'Базовые траты, ₽', 'household_id':unit_id, 'recency_days':'Дней с покупки', 'frequency':'Покупки, шт.', 'current_frequency':'Текущая частота', 'baseline_frequency':'Базовая частота', 'risk_reasons':'Причины риска', 'hypothesis':'Гипотеза', 'observed_result':'Наблюдение', 'intervention':'Действие', 'target_group':'Целевая группа', 'success_metric':'Метрика', 'measurement':'Измерение', 'risk_pct':'Риск, %', 'active_pct':'Активные, %', 'delta_pp':'Разница, п.п.', 'method':'Метод проверки', 'interpretation':'Интерпретация'}
    labels.update({'run_id':'Идентификатор расчёта', 'as_of':'Дата среза', 'baseline_start':'Начало базового окна', 'current_start':'Начало текущего окна', 'last_purchase_day':'Дата последней покупки', 'current_spend':'Текущие траты, ₽', 'prior_purchase_days':'Дней покупок ранее', 'typical_interval_days':'Типичный интервал, дней', 'vip_threshold':'Порог VIP, ₽', 'is_vip':'VIP', 'risk_frequency':'Риск снижения частоты', 'risk_pause':'Риск длинной паузы', 'insufficient_history':'Недостаточно истории', 'vip_households':f'VIP-{unit_count}', 'share_of_vip_pct':'Доля VIP, %', 'hypothesis_key':'Ключ гипотезы', 'risk_positive':'Риск: сигнал, чел.', 'risk_total':'Риск: группа, чел.', 'active_positive':'Активные: сигнал, чел.', 'active_total':'Активные: группа, чел.', 'risk_eligible':'Риск: подходят для сравнения', 'active_eligible':'Активные: подходят для сравнения', 'risk_coverage_pct':'Покрытие риска, %', 'active_coverage_pct':'Покрытие активных, %', 'small_sample':'Малая выборка', 'action_key':'Ключ действия', 'evidence_key':'Ключ подтверждения'})
    money_fields = {'monetary', 'average_check', 'baseline_spend', 'current_spend', 'last_sales', 'prior_average_sales', 'last_sales_delta', 'vip_threshold', 'цена_за_единицу', 'сумма_строки'}
    widths = {'блюдо': 42, 'категория': 33, 'дата_время': 23, 'точка_питания': 22,
              'цена_за_единицу': 23, 'method': 55, 'interpretation': 55}
    for name, rows in sheets:
        ws = book.add_worksheet(name)
        example_label = f" | {unit_singular} #{example['household_id']}" if name == 'Последний чек' and example else ''
        ws.write(0, 0, f'{name} | {_text(day)} | Расчёт {run_id}{example_label}', title)
        if not rows:
            ws.write(2, 0, 'Нет данных для выбранного среза')
            continue
        keys = list(rows[0])
        ws.set_row(2, 32)
        for col, key in enumerate(keys):
            ws.write(2, col, labels.get(key, key), header)
            ws.set_column(col, col, widths.get(key, min(38, max(16, len(key) + 3))))
        for ri, row in enumerate(rows, 3):
            if name == 'Гипотезы': ws.set_row(ri, 90)
            for ci, key in enumerate(keys):
                value = row.get(key)
                if isinstance(value, Decimal): value = float(value)
                elif isinstance(value, (date, datetime)): value = value.isoformat()
                elif isinstance(value, (dict, list, tuple)): value = json.dumps(value, ensure_ascii=False, default=str)
                if value is not None:
                    ws.write(ri, ci, value, money if key in money_fields and isinstance(value, (int, float)) else (wrap if key in {'method', 'interpretation'} else None))
        ws.freeze_panes(3, 1)
        ws.autofilter(2, 0, len(rows) + 2, len(keys) - 1)
    book.close()
    font = os.environ.get('RFM_FONT_PATH', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
    if not Path(font).exists():
        font = '/System/Library/Fonts/Supplemental/Arial Unicode.ttf'
    if not Path(font).exists():
        raise FileNotFoundError('Укажите кириллический TTF через RFM_FONT_PATH')
    pdfmetrics.registerFont(TTFont('ReportCyrillic', font))
    styles = getSampleStyleSheet()
    body = ParagraphStyle('ru', parent=styles['Normal'], fontName='ReportCyrillic', fontSize=9, leading=13, spaceAfter=6)
    heading = ParagraphStyle('ruhead', parent=body, fontSize=17, leading=22, textColor=colors.HexColor('#174A68'), spaceAfter=12)
    sub = ParagraphStyle('rusub', parent=body, fontSize=12, leading=16, textColor=colors.HexColor('#174A68'), spaceAfter=8)
    def p(s, style=body): return Paragraph(escape(str(s)), style)
    story = [p('RFM-анализ: кто в зоне риска', heading), p(f'{source} · срез {_text(day)} · суммы в рублях'), p(f'Расчёт: {run_id}'), p(fx_text)]
    if comparison:
        end_baseline = date.fromisoformat(comparison['current_start']) - timedelta(days=1)
        end_current = date.fromisoformat(comparison['cutoff']) - timedelta(days=1)
        story.append(p(f"Сравнение {comparison['baseline_start']} – {end_baseline} и {comparison['current_start']} – {end_current}. {unit_plural} с покупками в обоих месяцах — {comparison['matched_households']}."))
    if buyer_labels:
        story.append(p(buyer_note))
    risk_count = sum(int(r.get('households') or 0) for r in segments if r.get('segment') == 'VIP в зоне риска')
    vip_count = sum(int(r.get('vip_households') or 0) for r in segments)
    vip_share = f'{risk_count / vip_count * 100:.1f}%' if vip_count else 'нет данных'
    story.append(p(f'VIP в зоне риска — {risk_count}. Доля среди VIP — {vip_share}.', sub))
    table_data = [[p('Сегмент'), p(unit_plural), p('Покупки'), p('Сумма, руб.')]]
    for row in segments:
        table_data.append([p(_text(row.get('segment'))), p(_text(row.get('households'))), p(_text(row.get('purchases'))), p(_pdf_money(row.get('monetary')))])
    table = Table(table_data, colWidths=[65*mm, 35*mm, 28*mm, 42*mm], repeatRows=1)
    table.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#E4EFF4')), ('GRID', (0, 0), (-1, -1), 0.3, colors.HexColor('#AAC4D0')), ('VALIGN', (0, 0), (-1, -1), 'TOP'), ('TOPPADDING', (0, 0), (-1, -1), 5), ('BOTTOMPADDING', (0, 0), (-1, -1), 5)]))
    story.extend([table, Spacer(1, 12)])
    story += [p('Методика', sub), p('VIP определяется по базовым тратам. Риск отражает снижение частоты или превышение привычного интервала. Группы сравниваются по базовым тратам и частоте.'), PageBreak(), p('Как изменились покупки', heading)]
    if example:
        example_title = f"Человек #{example['household_id']}" if buyer_labels else f"Пример {'клиента' if is_client else 'домохозяйства'}: {example['household_id']}"
        story.append(p(example_title, sub))
        story.append(p(f"Сегмент: {_text(example.get('segment'))}; причины: {_text(example.get('risk_reasons'))}"))
        story.append(p(f"R: {_text(example.get('recency_days'))} дней; F: {_text(example.get('frequency'))} покупок; M: {_pdf_money(example.get('monetary'))} руб., средний чек: {_pdf_money(example.get('average_check'))} руб."))
        story.append(p(f"Частота: базовая {_text(example.get('baseline_frequency'))}, текущая {_text(example.get('current_frequency'))}; типичный интервал: {_text(example.get('typical_interval_days'))} дней"))
        if totals:
            last = totals[0]
            story.append(p(f"Последний чек: {_pdf_money(last['last_sales'])} руб. Среднее по {last['prior_baskets']} предыдущим: {_pdf_money(last['prior_average_sales'])} руб. Разница: {_pdf_money(last['last_sales_delta'])} руб."))
        story.append(p('Категории: последняя корзина и среднее предыдущих', sub))
        relevant = sorted(comparisons, key=lambda r: (-bool(r.get('missing_last_two')), -float(r.get('prior_average_sales') or 0), str(r.get('category'))))[:3]
        data = [[p('Категория'), p('Последняя, руб.'), p('Ранее в среднем, руб.')]]
        for row in relevant:
            data.append([p(_text(row.get('category'))), p(_pdf_money(row.get('last_sales'))), p(_pdf_money(row.get('prior_average_sales')))])
        story.append(Table(data, colWidths=[75*mm, 43*mm, 52*mm], style=[('BACKGROUND', (0,0), (-1,0), colors.HexColor('#E4EFF4')), ('GRID', (0,0), (-1,-1), .3, colors.HexColor('#AAC4D0')), ('VALIGN', (0,0), (-1,-1), 'TOP')]))
    else: story.append(p(f'Нет {unit_count} для примера.'))
    if visits:
        recent = sorted(visits, key=lambda r: (r.get('purchase_day'), r.get('basket_id')), reverse=True)[:3]
        story.append(p('Последние визиты', sub))
        for v in recent: story.append(p(f"{_text(v.get('purchase_day'))}: {_pdf_money(v.get('sales_value'))} руб., интервал {_text(v.get('gap_days'))} дней"))
    if lines:
        story.append(p(f'Позиций в последнем чеке: {len(lines)}'))
    story += [PageBreak(), p('Сравнение гипотез', heading)]
    if hypotheses:
        story.extend([_hypothesis_chart(hypotheses), Spacer(1, 14)])
    def number(value):
        return f'{float(value):.1f}' if value is not None else '—'
    evidence_style = ParagraphStyle('evidence', parent=body, fontSize=8, leading=10, spaceAfter=4)
    for row in hypotheses:
        story.append(p(f"{row.get('hypothesis')}: риск {row.get('risk_positive')}/{row.get('risk_total')} ({number(row.get('risk_pct'))}%), активные {row.get('active_positive')}/{row.get('active_total')} ({number(row.get('active_pct'))}%), разница {number(row.get('delta_pp'))} п.п.; покрытие {number(row.get('risk_coverage_pct'))}% / {number(row.get('active_coverage_pct'))}%; малая выборка: {'да' if row.get('small_sample') else 'нет'}", evidence_style))
        story.append(p(f"Метод: {row['method']}", evidence_style))
        story.append(p(f"Интерпретация: {row['interpretation']}", evidence_style))
    story += [p('Связи наблюдательные, причинный эффект требует проверки.', sub), PageBreak(), p('Три действия для проверки', heading)]
    for row in actions:
        story.append(p(_text(row.get('target_group')), sub))
        for key in ('observed_result', 'intervention', 'success_metric', 'measurement'):
            story.append(p(f'{labels.get(key, key)}: {_text(row.get(key))}'))
    SimpleDocTemplate(str(out / 'jury-preview.pdf'), pagesize=(210*mm, 297*mm), leftMargin=20*mm, rightMargin=20*mm, topMargin=18*mm, bottomMargin=18*mm).build(story)
    final = _query(client, publication_sql)
    if not final or final[0] != initial[0]:
        raise RuntimeError('Публикация изменилась во время экспорта; повторите запуск')
    for filename in ('rfm-report.xlsx', 'jury-preview.pdf'):
        (out / filename).replace(destination / filename)
    staging.cleanup()
    out = destination
    return {'as_of': str(day), 'run_id': str(run_id), 'source_currency': currency, 'analysis_unit': unit, 'example_household_id': example.get('household_id') if example else None, 'segments': raw_segments, 'excel': str(out / 'rfm-report.xlsx'), 'pdf': str(out / 'jury-preview.pdf')}
