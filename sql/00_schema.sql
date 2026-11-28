CREATE TABLE IF NOT EXISTS raw_sale_lines (
    run_id String,
    source_row UInt64,
    household_id UInt64,
    basket_id UInt64,
    purchase_day Date,
    store_id UInt64,
    product_id UInt64,
    quantity Int64,
    sales_value Decimal(18, 2)
) ENGINE = MergeTree ORDER BY (run_id, basket_id, source_row);

ALTER TABLE raw_sale_lines ADD COLUMN IF NOT EXISTS purchase_datetime Nullable(String) DEFAULT NULL;

CREATE TABLE IF NOT EXISTS raw_products (
    run_id String,
    product_id UInt64,
    category LowCardinality(String)
) ENGINE = MergeTree ORDER BY (run_id, product_id);

ALTER TABLE raw_products ADD COLUMN IF NOT EXISTS product_name String DEFAULT '';

CREATE TABLE IF NOT EXISTS publications (
    run_id String,
    published_at DateTime64(6, 'UTC'),
    quality_json String
) ENGINE = MergeTree ORDER BY (published_at, run_id);

CREATE TABLE IF NOT EXISTS run_actions (
    run_id String,
    action_key String,
    target_group String,
    evidence_key String,
    intervention String,
    success_metric String,
    measurement String
) ENGINE = MergeTree ORDER BY (run_id, action_key);

CREATE TABLE IF NOT EXISTS calc_sale_lines (
    run_id String,
    source_row UInt64,
    household_id UInt64,
    basket_id UInt64,
    purchase_day Date,
    store_id UInt64,
    product_id UInt64,
    quantity Int64,
    sales_value Decimal(18, 2),
    category LowCardinality(String)
) ENGINE = MergeTree ORDER BY (run_id, basket_id, source_row);

ALTER TABLE calc_sale_lines ADD COLUMN IF NOT EXISTS purchase_datetime Nullable(String) DEFAULT NULL;

CREATE TABLE IF NOT EXISTS calc_receipts (
    run_id String,
    household_id UInt64,
    basket_id UInt64,
    purchase_day Date,
    store_id UInt64,
    line_count UInt64,
    quantity Int64,
    sales_value Decimal(38, 2),
    is_purchase UInt8
) ENGINE = MergeTree ORDER BY (run_id, household_id, purchase_day, basket_id);

CREATE TABLE IF NOT EXISTS calc_household_rfm (
    run_id String,
    as_of Date,
    household_id UInt64,
    history_start Date,
    baseline_start Date,
    current_start Date,
    last_purchase_day Date,
    recency_days UInt32,
    frequency UInt64,
    monetary Decimal(38, 2),
    average_check Nullable(Decimal(38, 2)),
    baseline_frequency UInt64,
    current_frequency UInt64,
    baseline_spend Decimal(38, 2),
    current_spend Decimal(38, 2),
    prior_purchase_days UInt64,
    typical_interval_days Nullable(Float64),
    vip_threshold Nullable(Decimal(38, 2)),
    is_vip UInt8,
    risk_frequency UInt8,
    risk_pause UInt8,
    insufficient_history UInt8,
    segment LowCardinality(String),
    risk_reasons String
) ENGINE = MergeTree ORDER BY (run_id, as_of, household_id);

CREATE TABLE IF NOT EXISTS calc_household_visits (
    run_id String,
    as_of Date,
    household_id UInt64,
    basket_id UInt64,
    purchase_day Date,
    store_id UInt64,
    line_count UInt64,
    quantity Int64,
    sales_value Decimal(38, 2),
    gap_days Nullable(UInt32),
    typical_interval_days Nullable(Float64),
    purchase_rank UInt64,
    next_purchase_day Nullable(Date)
) ENGINE = MergeTree ORDER BY (run_id, as_of, household_id, purchase_rank);

CREATE TABLE IF NOT EXISTS calc_basket_categories (
    run_id String,
    as_of Date,
    household_id UInt64,
    purchase_rank UInt64,
    category LowCardinality(String),
    category_quantity Int64,
    category_sales Decimal(38, 2)
) ENGINE = MergeTree ORDER BY (run_id, as_of, household_id, purchase_rank, category);

CREATE TABLE IF NOT EXISTS calc_stock_up (
    run_id String,
    as_of Date,
    household_id UInt64,
    purchase_rank UInt64,
    category LowCardinality(String),
    comparable_purchases UInt64,
    typical_quantity Float64,
    stock_up UInt8
) ENGINE = MergeTree ORDER BY (run_id, as_of, household_id, purchase_rank, category);

CREATE TABLE IF NOT EXISTS calc_basket_comparison (
    run_id String,
    as_of Date,
    household_id UInt64,
    category LowCardinality(String),
    last_quantity Int64,
    last_sales Decimal(38, 2),
    prior_average_quantity Nullable(Float64),
    prior_average_sales Nullable(Decimal(38, 2)),
    last_sales_delta Nullable(Decimal(38, 2)),
    prior_baskets UInt64,
    historic_category_purchases UInt64,
    missing_last_two UInt8,
    stock_up UInt8
) ENGINE = MergeTree ORDER BY (run_id, as_of, household_id, category);

CREATE TABLE IF NOT EXISTS calc_hypothesis_evidence (
    run_id String,
    as_of Date,
    hypothesis_key String,
    hypothesis String,
    risk_positive UInt64,
    risk_total UInt64,
    active_positive UInt64,
    active_total UInt64,
    risk_pct Nullable(Float64),
    active_pct Nullable(Float64),
    delta_pp Nullable(Float64),
    risk_eligible UInt64,
    active_eligible UInt64,
    risk_coverage_pct Nullable(Float64),
    active_coverage_pct Nullable(Float64),
    small_sample UInt8
) ENGINE = MergeTree ORDER BY (run_id, as_of, hypothesis_key);
