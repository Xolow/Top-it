"""Published calendar-window comparisons, based on purchase receipts."""
from datetime import date, timedelta
from decimal import Decimal

from .presentation import money_rub, source_currency


def monthly_comparison(client, quality: dict, as_of: date, run_id: str) -> dict | None:
    windows = quality.get('windows', {})
    window = windows.get(str(as_of))
    if window is None:
        return None
    try:
        baseline, current, cutoff = (date.fromisoformat(window[key]) for key in ('baseline_start', 'current_start', 'cutoff'))
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError('Некорректные границы календарных окон') from exc
    if not baseline < current < cutoff or cutoff != as_of + timedelta(days=1):
        raise ValueError('Некорректные границы календарных окон')
    result = client.query('''
        SELECT countIf(bc > 0), sum(bc), sum(bs), countIf(cc > 0), sum(cc), sum(cs),
               countIf(bc > 0 AND cc > 0), sumIf(bc, bc > 0 AND cc > 0),
               sumIf(bs, bc > 0 AND cc > 0), sumIf(cc, bc > 0 AND cc > 0),
               sumIf(cs, bc > 0 AND cc > 0)
        FROM (
            SELECT household_id,
                countIf(purchase_day < {current:Date}) AS bc,
                sumIf(sales_value, purchase_day < {current:Date}) AS bs,
                countIf(purchase_day >= {current:Date}) AS cc,
                sumIf(sales_value, purchase_day >= {current:Date}) AS cs
            FROM receipts WHERE run_id = {run:String} AND is_purchase = 1
                AND purchase_day >= {baseline:Date} AND purchase_day < {cutoff:Date}
            GROUP BY household_id
        )
    ''', parameters={'run': run_id, 'baseline': baseline, 'current': current, 'cutoff': cutoff}).first_row
    bh, bp, bs, ch, cp, cs, matched, mbp, mbs, mcp, mcs = result
    currency = source_currency(quality)
    def period(households, purchases, sales):
        sales = Decimal(sales)
        return {'households': households, 'purchases': purchases, 'sales': money_rub(sales, currency),
                'average_check': money_rub(sales / purchases, currency) if purchases else None}
    return {'baseline_start': baseline.isoformat(), 'current_start': current.isoformat(), 'cutoff': cutoff.isoformat(),
            'matched_households': matched, 'baseline': period(bh, bp, bs), 'current': period(ch, cp, cs),
            'matched_baseline': {'purchases': mbp, 'sales': money_rub(mbs, currency)},
            'matched_current': {'purchases': mcp, 'sales': money_rub(mcs, currency)}}
