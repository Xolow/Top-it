INSERT INTO calc_household_rfm
WITH
    addDays({as_of:Date}, 1) AS cutoff,
    if({calendar_months:UInt8}, toDate(subtractMonths(toStartOfMonth(cutoff), 2)), subtractDays(cutoff, 2 * {window_days:UInt16})) AS baseline_start,
    if({calendar_months:UInt8}, toDate(subtractMonths(toStartOfMonth(cutoff), 1)), subtractDays(cutoff, {window_days:UInt16})) AS current_start,
    if({calendar_months:UInt8}, baseline_start, subtractDays(cutoff, {rfm_days:UInt16})) AS history_start,
    spend AS (
        SELECT
            household_id,
            max(purchase_day) AS last_purchase_day,
            countIf(purchase_day >= history_start) AS frequency,
            sumIf(sales_value, purchase_day >= history_start) AS monetary,
            countIf(purchase_day >= baseline_start AND purchase_day < current_start) AS baseline_frequency,
            countIf(purchase_day >= current_start) AS current_frequency,
            sumIf(sales_value, purchase_day >= baseline_start AND purchase_day < current_start) AS baseline_spend,
            sumIf(sales_value, purchase_day >= current_start) AS current_spend,
            arraySort(groupUniqArrayIf(toInt32(purchase_day), purchase_day < current_start)) AS prior_days
        FROM calc_receipts
        WHERE run_id = {run_id:String} AND is_purchase = 1 AND purchase_day < cutoff
        GROUP BY household_id
    ),
    vip AS (
        SELECT quantileExactOrNull({vip_quantile:Float64})(baseline_spend) AS vip_threshold
        FROM spend WHERE baseline_spend > 0
    ),
    indicators AS (
        SELECT
            household_id, last_purchase_day, frequency, monetary, baseline_frequency,
            current_frequency, baseline_spend, current_spend, vip_threshold,
            dateDiff('day', last_purchase_day, {as_of:Date}) AS recency_days,
            length(prior_days) AS prior_purchase_days,
            if(prior_purchase_days >= {minimum_prior_days:UInt16},
               arrayReduce('quantileExactInclusive(0.5)', arrayPopFront(arrayDifference(prior_days))), NULL)
                AS typical_interval_days,
            baseline_spend > 0 AND ifNull(baseline_spend >= vip_threshold, false) AS is_vip
        FROM spend CROSS JOIN vip
    ),
    signals AS (
        SELECT *,
            baseline_frequency >= {minimum_baseline_purchases:UInt16}
                AND if(
                    {calendar_months:UInt8},
                    current_frequency * dateDiff('day', baseline_start, current_start)
                        <= baseline_frequency * dateDiff('day', current_start, cutoff) * {frequency_ratio:Float64},
                    current_frequency <= baseline_frequency * {frequency_ratio:Float64}
                ) AS risk_frequency,
            ifNull(recency_days > typical_interval_days * {pause_multiplier:Float64}, false) AS risk_pause,
            baseline_frequency < {minimum_baseline_purchases:UInt16} OR isNull(typical_interval_days)
                AS insufficient_history
        FROM indicators
    )
SELECT
    {run_id:String}, {as_of:Date}, household_id, history_start, baseline_start, current_start,
    last_purchase_day, recency_days, frequency, monetary,
    if(frequency = 0, NULL,
       CAST(round(divideDecimal(monetary, toDecimal128(greatest(frequency, 1), 0), 8), 2), 'Decimal(38, 2)')),
    baseline_frequency, current_frequency, baseline_spend, current_spend,
    prior_purchase_days, typical_interval_days, vip_threshold, is_vip, risk_frequency, risk_pause,
    insufficient_history,
    multiIf(is_vip AND (risk_frequency OR risk_pause), 'VIP в зоне риска',
            is_vip AND insufficient_history, 'VIP: мало истории',
            is_vip, 'Активные VIP', 'Остальные'),
    arrayStringConcat(arrayFilter(label -> label != '', [
        if(risk_frequency, 'Падение частоты', ''),
        if(risk_pause, 'Длинная пауза', ''),
        if(insufficient_history, 'Неполная история', '')
    ]), ', ')
FROM signals;

INSERT INTO calc_household_visits
WITH visit_days AS (
    SELECT
        household_id, purchase_day,
        lagInFrame(toNullable(purchase_day)) OVER calendar AS prev_day,
        leadInFrame(toNullable(purchase_day)) OVER calendar AS next_day
    FROM calc_receipts
    WHERE run_id = {run_id:String} AND is_purchase = 1 AND purchase_day <= {as_of:Date}
    GROUP BY household_id, purchase_day
    WINDOW calendar AS (
        PARTITION BY household_id ORDER BY purchase_day
        ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
    )
)
SELECT
    r.run_id, {as_of:Date}, r.household_id, r.basket_id, r.purchase_day, r.store_id,
    r.line_count, r.quantity, r.sales_value,
    dateDiff('day', d.prev_day, r.purchase_day), f.typical_interval_days,
    row_number() OVER (PARTITION BY r.household_id ORDER BY r.purchase_day DESC, r.basket_id DESC),
    d.next_day
FROM calc_receipts AS r
INNER JOIN visit_days AS d ON r.household_id = d.household_id AND r.purchase_day = d.purchase_day
INNER JOIN (
    SELECT household_id, typical_interval_days FROM calc_household_rfm
    WHERE run_id = {run_id:String} AND as_of = {as_of:Date}
) AS f ON r.household_id = f.household_id
WHERE r.run_id = {run_id:String} AND r.is_purchase = 1 AND r.purchase_day <= {as_of:Date};
