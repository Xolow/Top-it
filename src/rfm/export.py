"""Offline jury reports from the same published ClickHouse views as the dashboard."""
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
import json
import os
import tempfile

import xlsxwriter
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
    params = {'day': day, 'run': run_id}
    def view(name):
        return _query(client, f'SELECT * FROM {name} WHERE as_of = {{day:Date}} AND run_id = {{run:String}}', params)
    segments, rfm, hypotheses, actions = (view(n) for n in ('segment_summary', 'household_rfm', 'hypothesis_evidence', 'retention_actions'))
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
    destination = Path(output_dir)
    destination.mkdir(parents=True, exist_ok=True)
    staging = tempfile.TemporaryDirectory(prefix='.report-', dir=destination)
    out = Path(staging.name)
    source = quality.get('source', {})
    if isinstance(source, dict):
        source = source.get('source', 'Источник указан в журнале качества')
    if not source: source = 'Источник указан в журнале качества'
    methodology = [{'Параметр': 'Источник', 'Значение': f'{source}; домохозяйства; валюта USD'}, {'Параметр': 'Дата среза', 'Значение': day}, {'Параметр': 'Расчёт', 'Значение': run_id}, {'Параметр': 'R / F / M', 'Значение': 'Дни с последней покупки / число покупок / сумма покупок'}, {'Параметр': 'Интерпретация', 'Значение': 'Гипотезы показывают наблюдаемые связи; эффект проверяется экспериментом.'}]
    quality_rows = [{'Показатель': k, 'Значение': json.dumps(v, ensure_ascii=False, default=str) if isinstance(v, (dict, list)) else v} for k, v in quality.items()]
    sheets = [('Методика', methodology), ('Качество данных', quality_rows), ('Сегменты', segments), ('RFM', rfm), ('Гипотезы', hypotheses), ('Действия', actions)]
    book = xlsxwriter.Workbook(str(out / 'rfm-report.xlsx'), {'constant_memory': True})
    header = book.add_format({'bold': True, 'bg_color': '#174A68', 'font_color': 'white', 'text_wrap': True, 'valign': 'vcenter'})
    title = book.add_format({'bold': True, 'font_size': 14, 'font_color': '#174A68'})
    money = book.add_format({'num_format': '#,##0.00 "USD"'})
    labels = {'segment':'Сегмент', 'households':'Домохозяйства', 'purchases':'Покупки, шт.', 'monetary':'Сумма, USD', 'average_check':'Средний чек, USD', 'baseline_spend':'Базовые траты, USD', 'household_id':'ID домохозяйства', 'recency_days':'Дней с покупки', 'frequency':'Покупки, шт.', 'current_frequency':'Текущая частота', 'baseline_frequency':'Базовая частота', 'risk_reasons':'Причины риска', 'hypothesis':'Гипотеза', 'observed_result':'Наблюдение', 'intervention':'Действие', 'target_group':'Целевая группа', 'success_metric':'Метрика', 'measurement':'Измерение', 'risk_pct':'Риск, %', 'active_pct':'Активные, %', 'delta_pp':'Разница, п.п.'}
    money_fields = {'monetary', 'average_check', 'baseline_spend', 'current_spend', 'last_sales', 'prior_average_sales', 'last_sales_delta'}
    for name, rows in sheets:
        ws = book.add_worksheet(name)
        ws.write(0, 0, f'{name} | {_text(day)} | run_id: {run_id}', title)
        if not rows:
            ws.write(2, 0, 'Нет данных для выбранного среза')
            continue
        keys = list(rows[0])
        ws.set_row(2, 32)
        for col, key in enumerate(keys):
            ws.write(2, col, labels.get(key, key), header)
            ws.set_column(col, col, min(38, max(16, len(key) + 3)))
        for ri, row in enumerate(rows, 3):
            for ci, key in enumerate(keys):
                value = row.get(key)
                if isinstance(value, Decimal): value = float(value)
                elif isinstance(value, (date, datetime)): value = value.isoformat()
                elif isinstance(value, (dict, list, tuple)): value = json.dumps(value, ensure_ascii=False, default=str)
                if value is not None:
                    ws.write(ri, ci, value, money if key in money_fields and isinstance(value, (int, float)) else None)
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
    story = [p('RFM-анализ: кто в зоне риска', heading), p(f'{source} · срез {_text(day)} · USD'), p(f'Расчёт: {run_id}')]
    risk_count = sum(int(r.get('households') or 0) for r in segments if r.get('segment') == 'VIP в зоне риска')
    vip_count = sum(int(r.get('vip_households') or 0) for r in segments)
    story.append(p(f'VIP в зоне риска: {risk_count} домохозяйств; доля среди VIP: {risk_count / vip_count * 100:.1f}%' if vip_count else f'VIP в зоне риска: {risk_count}; доля среди VIP: нет данных', sub))
    table_data = [[p('Сегмент'), p('Домохозяйства'), p('Покупки'), p('Сумма, USD')]]
    for row in segments:
        table_data.append([p(_text(row.get('segment'))), p(_text(row.get('households'))), p(_text(row.get('purchases'))), p(_text(row.get('monetary')))])
    table = Table(table_data, colWidths=[65*mm, 35*mm, 28*mm, 42*mm], repeatRows=1)
    table.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#E4EFF4')), ('GRID', (0, 0), (-1, -1), 0.3, colors.HexColor('#AAC4D0')), ('VALIGN', (0, 0), (-1, -1), 'TOP'), ('TOPPADDING', (0, 0), (-1, -1), 5), ('BOTTOMPADDING', (0, 0), (-1, -1), 5)]))
    story.extend([table, Spacer(1, 12)])
    story += [p('Методика', sub), p('VIP определяется по базовым тратам. Риск отражает снижение частоты или превышение привычного интервала. Группы сравниваются по базовым тратам и частоте.'), PageBreak(), p('Как изменились покупки', heading)]
    if example:
        story.append(p('Пример домохозяйства: ' + _text(example.get('household_id')), sub))
        story.append(p(f"Сегмент: {_text(example.get('segment'))}; причины: {_text(example.get('risk_reasons'))}"))
        story.append(p(f"R: {_text(example.get('recency_days'))} дней; F: {_text(example.get('frequency'))} покупок; M: {_text(example.get('monetary'))} USD; средний чек: {_text(example.get('average_check'))} USD"))
        story.append(p(f"Частота: базовая {_text(example.get('baseline_frequency'))}, текущая {_text(example.get('current_frequency'))}; типичный интервал: {_text(example.get('typical_interval_days'))} дней"))
        if totals:
            last = totals[0]
            story.append(p(f"Последний чек: {_text(last['last_sales'])} USD. Среднее по {last['prior_baskets']} предыдущим: {_text(last['prior_average_sales'])} USD. Разница: {_text(last['last_sales_delta'])} USD."))
        story.append(p('Категории: последняя корзина и среднее предыдущих', sub))
        relevant = sorted(comparisons, key=lambda r: (-bool(r.get('missing_last_two')), -float(r.get('prior_average_sales') or 0), str(r.get('category'))))[:3]
        data = [[p('Категория'), p('Последняя, USD'), p('Ранее в среднем, USD')]]
        for row in relevant:
            data.append([p(_text(row.get('category'))), p(_text(row.get('last_sales'))), p(_text(row.get('prior_average_sales')))])
        story.append(Table(data, colWidths=[75*mm, 43*mm, 52*mm], style=[('BACKGROUND', (0,0), (-1,0), colors.HexColor('#E4EFF4')), ('GRID', (0,0), (-1,-1), .3, colors.HexColor('#AAC4D0')), ('VALIGN', (0,0), (-1,-1), 'TOP')]))
    else: story.append(p('Нет домохозяйств для примера.'))
    if visits:
        recent = sorted(visits, key=lambda r: (r.get('purchase_day'), r.get('basket_id')), reverse=True)[:3]
        story.append(p('Последние визиты', sub))
        for v in recent: story.append(p(f"{_text(v.get('purchase_day'))}: {_text(v.get('sales_value'))} USD; интервал {_text(v.get('gap_days'))} дней"))
    if lines:
        story.append(p(f'Позиций в последнем чеке: {len(lines)}'))
    story += [PageBreak(), p('Сравнение гипотез', heading)]
    if hypotheses:
        story.extend([_hypothesis_chart(hypotheses), Spacer(1, 14)])
    def number(value):
        return f'{float(value):.1f}' if value is not None else '—'
    for row in hypotheses:
        story.append(p(f"{row.get('hypothesis')}: риск {row.get('risk_positive')}/{row.get('risk_total')} ({number(row.get('risk_pct'))}%), активные {row.get('active_positive')}/{row.get('active_total')} ({number(row.get('active_pct'))}%), разница {number(row.get('delta_pp'))} п.п.; покрытие {number(row.get('risk_coverage_pct'))}% / {number(row.get('active_coverage_pct'))}%; малая выборка: {'да' if row.get('small_sample') else 'нет'}"))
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
    return {'as_of': str(day), 'run_id': str(run_id), 'example_household_id': example.get('household_id') if example else None, 'segments': segments, 'excel': str(out / 'rfm-report.xlsx'), 'pdf': str(out / 'jury-preview.pdf')}
