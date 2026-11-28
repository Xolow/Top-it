from datetime import date, timedelta

from rfm.backtest import build_backtest


class Result:
    def __init__(self, rows):
        self.rows = rows

    def named_results(self):
        return iter(self.rows)


class Client:
    def __init__(self, observed, people, outcomes):
        self.observed, self.people, self.outcomes = observed, people, outcomes

    def query(self, sql, parameters):
        assert parameters['run'] == 'run'
        if 'DISTINCT purchase_day' in sql:
            return Result([{'day': day} for day in self.observed])
        if 'FROM household_rfm' in sql:
            return Result(self.people)
        assert 'is_purchase=1' in sql
        assert parameters['start'] == date(2020, 2, 1)
        assert parameters['end'] == date(2020, 2, 28)
        return Result([{'id': key, 'purchases': value} for key, value in self.outcomes.items()])


def person(id, segment, recency, frequency):
    return {'id': id, 'segment': segment, 'recency_days': recency,
            'baseline_frequency': frequency, 'baseline_start': date(2019, 12, 1),
            'current_start': date(2020, 1, 1)}


def test_equal_quota_tie_break_and_frequency_boundary():
    day = date(2020, 1, 31)
    observed = {day + timedelta(days=i) for i in range(1, 29)}
    people = [person('20', 'VIP в зоне риска', 3, 31),
              person('10', 'Активные VIP', 9, 31),
              person('2', 'Активные VIP', 9, 31)]
    # 14 / 28 equals half of 31 / 31; 15 / 28 exceeds it.
    data = build_backtest(Client(observed, people, {'20': 15, '2': 14}), {}, 'run', [day])[str(day)]
    assert data['available'] and data['reason'] is None
    assert data['rfm'] == {'selected': 1, 'no_purchase': 0, 'lower_frequency': 0}
    assert data['recency'] == {'selected': 1, 'no_purchase': 0, 'lower_frequency': 1}
    assert data['recency_ids'] == ['2']


def test_missing_future_day_excludes_outcomes_but_keeps_selection():
    day = date(2020, 1, 31)
    observed = {day + timedelta(days=i) for i in range(1, 28)}
    people = [person('1', 'VIP в зоне риска', 1, 2)]
    data = build_backtest(Client(observed, people, {}), {}, 'run', [day])[str(day)]
    assert not data['available'] and '2020-02-28' in data['reason']
    assert data['from'] == '2020-02-01' and data['through'] == '2020-02-28'
    assert data['rfm'] == {'selected': 1, 'no_purchase': None, 'lower_frequency': None}
    assert data['recency_ids'] == ['1']


def test_absent_household_has_no_purchase():
    day = date(2020, 1, 31)
    observed = {day + timedelta(days=i) for i in range(1, 29)}
    people = [person('1', 'VIP в зоне риска', 1, 2)]
    data = build_backtest(Client(observed, people, {}), {}, 'run', [day])[str(day)]
    assert data['rfm'] == {'selected': 1, 'no_purchase': 1, 'lower_frequency': 1}
