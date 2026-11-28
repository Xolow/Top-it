INSERT INTO calc_hypothesis_evidence
WITH
    definitions AS (
        SELECT tupleElement(item, 1) AS hypothesis_key, tupleElement(item, 2) AS hypothesis
        FROM (
            SELECT arrayJoin([
                ('category_dropout', 'Привычная категория отсутствует в двух последних покупках'),
                ('lower_last_basket', 'Последний чек меньше среднего по предыдущим покупкам'),
                ('stock_up_pause', 'Крупная закупка в категории предшествует длинной паузе')
            ]) AS item
        )
    ),
    receipt_comparison AS (
        SELECT
            household_id,
            countIf(purchase_rank > 1) AS prior_baskets,
            countIf(purchase_rank > 1) * sumIf(sales_value, purchase_rank = 1)
                < sumIf(sales_value, purchase_rank > 1) AS lower_last_basket
        FROM calc_household_visits
        WHERE run_id = {run_id:String} AND as_of = {as_of:Date}
            AND purchase_rank <= {basket_history:UInt16} + 1
        GROUP BY household_id
    ),
    category_comparison AS (
        SELECT
            household_id, max(missing_last_two) AS category_dropout,
            max(category != 'Неизвестно' AND historic_category_purchases >= {category_repeat:UInt16}) AS has_repeat_category
        FROM calc_basket_comparison
        WHERE run_id = {run_id:String} AND as_of = {as_of:Date}
        GROUP BY household_id
    ),
    -- Observe the elapsed time after each anchor, including censored pauses already over the threshold.
    pause_comparison AS (
        SELECT
            v.household_id AS household_id,
            countIf(isNotNull(v.next_purchase_day) OR followed_by_long_pause) AS observable_anchors,
            countIf(s.stock_up AND followed_by_long_pause) AS stock_up_pauses
        FROM (
            SELECT household_id, purchase_rank, max(stock_up) AS stock_up
            FROM calc_stock_up
            WHERE run_id = {run_id:String} AND as_of = {as_of:Date}
            GROUP BY household_id, purchase_rank
        ) AS s
        INNER JOIN (
            SELECT *, ifNull(dateDiff('day', purchase_day, coalesce(next_purchase_day, {as_of:Date}))
                 > typical_interval_days * {pause_multiplier:Float64}, false) AS followed_by_long_pause
            FROM calc_household_visits
            WHERE run_id = {run_id:String} AND as_of = {as_of:Date} AND purchase_rank <= 2
                AND purchase_day >= (SELECT any(current_start) FROM calc_household_rfm
                    WHERE run_id = {run_id:String} AND as_of = {as_of:Date})
                AND isNotNull(typical_interval_days)
        ) AS v ON s.household_id = v.household_id AND s.purchase_rank = v.purchase_rank
        GROUP BY v.household_id
    ),
    signals AS (
        SELECT
            f.household_id AS household_id, f.segment = 'VIP в зоне риска' AS is_risk,
            floor(log2(greatest(f.baseline_frequency, 1))) AS visit_tier,
            floor(2 * log2(toFloat64(f.baseline_spend) / toFloat64(f.vip_threshold))) AS spend_tier,
            arrayJoin([
                ('category_dropout', r.prior_baskets > {category_repeat:UInt16} AND c.has_repeat_category = 1, c.category_dropout = 1),
                ('lower_last_basket', r.prior_baskets > 0, r.lower_last_basket = 1),
                ('stock_up_pause', p.observable_anchors > 0, p.stock_up_pauses > 0)
            ]) AS signal
        FROM calc_household_rfm AS f
        INNER JOIN receipt_comparison AS r ON f.household_id = r.household_id
        LEFT JOIN category_comparison AS c ON f.household_id = c.household_id
        LEFT JOIN pause_comparison AS p ON f.household_id = p.household_id
        WHERE f.run_id = {run_id:String} AND f.as_of = {as_of:Date}
            AND f.segment IN ('VIP в зоне риска', 'Активные VIP')
    ),
    eligible AS (
        SELECT
            household_id, is_risk, visit_tier, spend_tier,
            tupleElement(signal, 1) AS hypothesis_key, tupleElement(signal, 3) AS positive
        FROM signals WHERE tupleElement(signal, 2)
    ),
    strata AS (
        SELECT *,
            least(countIf(is_risk) OVER stratum, countIf(NOT is_risk) OVER stratum) AS match_count,
            row_number() OVER (
                PARTITION BY hypothesis_key, visit_tier, spend_tier, is_risk
                ORDER BY cityHash64(household_id), household_id
            ) AS match_rank
        FROM eligible
        WINDOW stratum AS (PARTITION BY hypothesis_key, visit_tier, spend_tier)
    ),
    totals AS (
        SELECT
            hypothesis_key,
            countIf(is_risk) AS risk_eligible,
            countIf(NOT is_risk) AS active_eligible,
            countIf(is_risk AND match_rank <= match_count) AS risk_total,
            countIf(NOT is_risk AND match_rank <= match_count) AS active_total,
            countIf(is_risk AND match_rank <= match_count AND positive) AS risk_positive,
            countIf(NOT is_risk AND match_rank <= match_count AND positive) AS active_positive
        FROM strata GROUP BY hypothesis_key
    )
SELECT
    {run_id:String}, {as_of:Date}, d.hypothesis_key, d.hypothesis,
    t.risk_positive, t.risk_total, t.active_positive, t.active_total,
    100.0 * t.risk_positive / nullIf(t.risk_total, 0) AS risk_pct,
    100.0 * t.active_positive / nullIf(t.active_total, 0) AS active_pct,
    risk_pct - active_pct,
    t.risk_eligible, t.active_eligible,
    100.0 * t.risk_total / nullIf(t.risk_eligible, 0),
    100.0 * t.active_total / nullIf(t.active_eligible, 0),
    least(t.risk_total, t.active_total) < {minimum_hypothesis_sample:UInt16}
FROM definitions AS d LEFT JOIN totals AS t ON d.hypothesis_key = t.hypothesis_key;
