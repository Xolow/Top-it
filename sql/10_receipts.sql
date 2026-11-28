INSERT INTO calc_sale_lines (run_id, source_row, household_id, basket_id, purchase_day, store_id, product_id, quantity, sales_value, category, purchase_datetime)
SELECT
    l.run_id, l.source_row, l.household_id, l.basket_id, l.purchase_day,
    l.store_id, l.product_id, l.quantity, l.sales_value,
    coalesce(nullIf(p.category, ''), 'Неизвестно') AS category, l.purchase_datetime
FROM raw_sale_lines AS l
LEFT JOIN (
    SELECT product_id, category FROM raw_products WHERE run_id = {run_id:String}
) AS p ON l.product_id = p.product_id
WHERE l.run_id = {run_id:String};

-- The loader checks that a basket identifies one household, day and store.
INSERT INTO calc_receipts
SELECT
    items.run_id, items.household_id, items.basket_id, items.purchase_day, items.store_id,
    items.line_count, items.total_quantity, items.position_total AS net_sales,
    net_sales > 0 AND items.positive_lines > 0 AS is_purchase
FROM (
    SELECT run_id, any(household_id) AS household_id, basket_id,
        any(purchase_day) AS purchase_day, any(store_id) AS store_id,
        count() AS line_count, sum(quantity) AS total_quantity, sum(sales_value) AS position_total,
        countIf(quantity > 0 AND sales_value > 0) AS positive_lines
    FROM calc_sale_lines WHERE run_id = {run_id:String}
    GROUP BY run_id, basket_id
) AS items;
