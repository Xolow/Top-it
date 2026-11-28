from datetime import date
from types import SimpleNamespace

import pandas as pd
import pytest

from rfm.pipeline import _slices


def data(start, end, missing=()):
    days = pd.date_range(start, end, freq='D').difference(pd.DatetimeIndex(list(missing)))
    return SimpleNamespace(quality={'coverage_start': start, 'coverage_end': end},
                           lines=pd.DataFrame({'purchase_day': days}))


def test_months_across_leap_year_and_partial_edges():
    sample = data('2019-12-15', '2020-04-15')
    assert _slices(sample, {'calendar_months': True}, False, set()) == [date(2020, 2, 29), date(2020, 3, 31)]
    assert sample.quality['windows']['2020-02-29'] == {
        'baseline_start': '2020-01-01', 'current_start': '2020-02-01', 'cutoff': '2020-03-01'}


def test_missing_day_excludes_both_adjacent_pairs_even_if_documented():
    sample = data('2017-10-01', '2018-02-28', ['2017-12-25'])
    assert _slices(sample, {'calendar_months': True}, False, {date(2017, 12, 25)}) == [date(2017, 11, 30), date(2018, 2, 28)]
    assert sample.quality['windows']['2018-02-28']['baseline_start'] == '2018-01-01'


def test_as_of_excludes_incomplete_month_and_insufficient_coverage():
    sample = data('2020-01-01', '2020-03-31')
    assert _slices(sample, {'calendar_months': True, 'as_of': date(2020, 3, 15)}, False, set()) == [date(2020, 2, 29)]
    with pytest.raises(ValueError, match='двух соседних'):
        _slices(data('2020-01-02', '2020-02-29'), {'calendar_months': True}, False, set())


def test_fixture_preserves_existing_slices():
    sample = data('2020-01-01', '2020-03-31')
    settings = {'calendar_months': True, 'comparison_offset_days': 30}
    assert _slices(sample, settings, True, set()) == [date(2020, 3, 1), date(2020, 3, 31)]
    assert 'windows' not in sample.quality


def test_monthly_configuration_rejects_legacy_window_options(tmp_path):
    from pathlib import Path
    from rfm.pipeline import _settings

    config = tmp_path / 'analysis.toml'
    original = Path('analysis/monthly.toml').read_text(encoding='utf-8')
    config.write_text(original, encoding='utf-8')
    assert _settings(config)['calendar_months'] is True
    config.write_text(original + '\nwindow_days = 28\n', encoding='utf-8')
    with pytest.raises(ValueError, match='скользящих окон'):
        _settings(config)
