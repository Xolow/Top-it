"""Historical comparison of fixed, as-of risk selections."""
from datetime import date, timedelta


def build_backtest(client, quality: dict, run_id: str, dates: list[date]) -> dict[str, dict]:
    def rows(sql, **params):
        return list(client.query(sql, parameters=params).named_results())

    # A day without any source receipts is unknown, consistent with the
    # calendar-window publication rules; it must not be treated as zero sales.
    observed = {row['day'] for row in rows(
        'SELECT DISTINCT purchase_day AS day FROM receipts WHERE run_id={run:String}', run=run_id)}
    result = {}
    for day in dates:
        start, end = day + timedelta(days=1), day + timedelta(days=28)
        population = rows('''SELECT toString(household_id) AS id, recency_days, segment,
            baseline_frequency, baseline_start, current_start FROM household_rfm
            WHERE run_id={run:String} AND as_of={day:Date} AND is_vip=1
              AND segment IN ('VIP в зоне риска', 'Активные VIP')''',
            run=run_id, day=day)
        risk = [p for p in population if p['segment'] == 'VIP в зоне риска']
        by_recency = sorted(population, key=lambda p: (-p['recency_days'], int(p['id'])))[:len(risk)]
        missing = [start + timedelta(days=i) for i in range(28)
                   if start + timedelta(days=i) not in observed]
        available = not missing
        outcome = {}
        if available:
            outcome = {r['id']: r['purchases'] for r in rows('''
                SELECT toString(household_id) AS id, count() AS purchases FROM receipts
                WHERE run_id={run:String} AND is_purchase=1
                  AND purchase_day >= {start:Date} AND purchase_day <= {end:Date}
                GROUP BY household_id''', run=run_id, start=start, end=end)}

        def evaluate(selection):
            if not available:
                return {'selected': len(selection), 'no_purchase': None, 'lower_frequency': None}
            return {'selected': len(selection),
                    'no_purchase': sum(outcome.get(p['id'], 0) == 0 for p in selection),
                    'lower_frequency': sum(outcome.get(p['id'], 0) * 2 * (p['current_start'] - p['baseline_start']).days
                                           <= p['baseline_frequency'] * 28
                                           for p in selection)}

        result[day.isoformat()] = {'from': start.isoformat(), 'through': end.isoformat(),
            'available': available,
            'reason': None if available else 'Нет наблюдений за все 28 дней после среза: ' + ', '.join(d.isoformat() for d in missing),
            'rfm': evaluate(risk), 'recency': evaluate(by_recency),
            'recency_ids': [p['id'] for p in by_recency]}
    return result
