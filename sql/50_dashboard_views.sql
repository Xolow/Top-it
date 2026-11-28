CREATE OR REPLACE VIEW active_publication SQL SECURITY DEFINER AS
SELECT run_id, published_at, quality_json FROM publications
ORDER BY published_at DESC, run_id DESC LIMIT 1;

CREATE OR REPLACE VIEW sale_lines SQL SECURITY DEFINER AS
SELECT l.run_id AS run_id, l.source_row AS source_row, l.household_id AS household_id,
       l.basket_id AS basket_id, l.purchase_day AS purchase_day, l.store_id AS store_id,
       l.product_id AS product_id, l.quantity AS quantity, l.sales_value AS sales_value,
       l.category AS category, l.purchase_datetime AS purchase_datetime, p.product_name AS product_name
FROM calc_sale_lines AS l
LEFT JOIN raw_products AS p ON l.run_id = p.run_id AND l.product_id = p.product_id
WHERE l.run_id = (SELECT run_id FROM active_publication);

CREATE OR REPLACE VIEW receipts SQL SECURITY DEFINER AS
SELECT run_id, household_id, basket_id, purchase_day, store_id, line_count,
       quantity, sales_value, is_purchase
FROM calc_receipts WHERE run_id = (SELECT run_id FROM active_publication);

CREATE OR REPLACE VIEW household_rfm SQL SECURITY DEFINER AS
SELECT run_id, as_of, household_id, history_start, baseline_start, current_start,
       last_purchase_day, recency_days, frequency, monetary, average_check, baseline_frequency,
       current_frequency, baseline_spend, current_spend, prior_purchase_days, typical_interval_days,
       vip_threshold, is_vip, risk_frequency, risk_pause, insufficient_history, segment, risk_reasons
FROM calc_household_rfm WHERE run_id = (SELECT run_id FROM active_publication);

CREATE OR REPLACE VIEW segment_summary SQL SECURITY DEFINER AS
WITH segments AS (
    SELECT
        run_id, as_of, segment, count() AS households, sum(frequency) AS purchases,
        sum(monetary) AS monetary, sum(baseline_spend) AS baseline_spend,
        countIf(is_vip) AS vip_households
    FROM household_rfm GROUP BY run_id, as_of, segment
)
SELECT
    run_id, as_of, segment, households, purchases, monetary,
    if(purchases = 0, NULL,
       CAST(round(divideDecimal(monetary, toDecimal128(greatest(purchases, 1), 0), 8), 2),
         'Decimal(38, 2)')) AS average_check,
    baseline_spend, vip_households,
    100.0 * vip_households / nullIf(sum(vip_households) OVER (PARTITION BY run_id, as_of), 0)
        AS share_of_vip_pct
FROM segments;

CREATE OR REPLACE VIEW household_visits SQL SECURITY DEFINER AS
SELECT run_id, as_of, household_id, basket_id, purchase_day, store_id,
       line_count, quantity, sales_value, gap_days, typical_interval_days, purchase_rank
FROM calc_household_visits WHERE run_id = (SELECT run_id FROM active_publication);

CREATE OR REPLACE VIEW basket_comparison SQL SECURITY DEFINER AS
SELECT run_id, as_of, household_id, category, last_quantity, last_sales,
       prior_average_quantity, prior_average_sales, last_sales_delta, prior_baskets,
       historic_category_purchases, missing_last_two, stock_up
FROM calc_basket_comparison WHERE run_id = (SELECT run_id FROM active_publication);

CREATE OR REPLACE VIEW last_basket_lines SQL SECURITY DEFINER AS
SELECT v.run_id AS run_id, v.as_of AS as_of, v.household_id AS household_id,
       v.basket_id AS basket_id, v.purchase_day AS purchase_day, v.store_id AS store_id,
       l.product_id AS product_id, l.category AS category, l.product_name AS product_name, l.source_row AS source_row,
       l.purchase_datetime AS purchase_datetime,
       l.quantity AS quantity, l.sales_value AS sales_value,
       l.quantity > 0 AND l.sales_value > 0 AS bought_position
FROM household_visits AS v INNER JOIN sale_lines AS l
    ON v.run_id = l.run_id AND v.basket_id = l.basket_id
WHERE v.purchase_rank = 1;

CREATE OR REPLACE VIEW hypothesis_evidence SQL SECURITY DEFINER AS
SELECT run_id, as_of, hypothesis_key, hypothesis, risk_positive, risk_total,
       active_positive, active_total, risk_pct, active_pct, delta_pp, risk_eligible,
       active_eligible, risk_coverage_pct, active_coverage_pct, small_sample
FROM calc_hypothesis_evidence WHERE run_id = (SELECT run_id FROM active_publication);

CREATE OR REPLACE VIEW retention_actions SQL SECURITY DEFINER AS
SELECT a.run_id AS run_id, e.as_of AS as_of, a.action_key AS action_key,
       a.target_group AS target_group, a.evidence_key AS evidence_key,
       concat('VIP в зоне риска: ', toString(e.risk_positive), '/', toString(e.risk_total),
              '. Активные VIP: ', toString(e.active_positive), '/', toString(e.active_total),
              '. Разница: ', ifNull(concat(toString(round(e.delta_pp, 1)), ' п. п.'), 'н/д'),
              if(e.small_sample, ' Малая сопоставимая выборка.', '')) AS observed_result,
       a.intervention AS intervention, a.success_metric AS success_metric, a.measurement AS measurement
FROM run_actions AS a INNER JOIN hypothesis_evidence AS e
    ON a.run_id = e.run_id AND a.evidence_key = e.hypothesis_key;

-- Compare signed receipt totals on the same set of purchases as the category view.
CREATE OR REPLACE VIEW basket_totals SQL SECURITY DEFINER AS
WITH history AS (
    SELECT run_id, as_of, household_id, max(prior_baskets) AS prior_baskets
    FROM basket_comparison GROUP BY run_id, as_of, household_id
), totals AS (
    SELECT
        v.run_id AS run_id, v.as_of AS as_of, v.household_id AS household_id,
        anyIf(v.basket_id, v.purchase_rank = 1) AS basket_id,
        max(v.purchase_day) AS purchase_day,
        sumIf(v.quantity, v.purchase_rank = 1) AS last_quantity,
        sumIf(v.sales_value, v.purchase_rank = 1) AS last_sales,
        any(h.prior_baskets) AS prior_baskets,
        sumIf(v.quantity, v.purchase_rank > 1) AS prior_quantity,
        sumIf(v.sales_value, v.purchase_rank > 1) AS prior_sales
    FROM household_visits AS v INNER JOIN history AS h
        ON v.run_id = h.run_id AND v.as_of = h.as_of AND v.household_id = h.household_id
    WHERE v.purchase_rank <= h.prior_baskets + 1
    GROUP BY v.run_id, v.as_of, v.household_id
)
SELECT
    run_id, as_of, household_id, basket_id, purchase_day, last_quantity, last_sales, prior_baskets,
    toFloat64(prior_quantity) / nullIf(prior_baskets, 0) AS prior_average_quantity,
    if(prior_baskets = 0, NULL,
       CAST(round(divideDecimal(prior_sales, toDecimal128(greatest(prior_baskets, 1), 0), 8), 2),
            'Decimal(38, 2)')) AS prior_average_sales,
    last_sales - prior_average_sales AS last_sales_delta
FROM totals;
