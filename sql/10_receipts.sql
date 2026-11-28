INSERT INTO calc_sale_lines
SELECT
    l.run_id, l.source_row, l.household_id, l.basket_id, l.purchase_day,
    l.store_id, l.product_id, l.quantity, l.sales_value,
    coalesce(nullIf(p.category, ''), 'Неизвестно') AS category
FROM raw_sale_lines AS l
LEFT JOIN (
    SELECT product_id, category FROM raw_products WHERE run_id = {run_id:String}
) AS p ON l.product_id = p.product_id
WHERE l.run_id = {run_id:String};

-- The loader checks that a basket identifies one household, day and store.
INSERT INTO calc_receipts
SELECT
    run_id, any(household_id), basket_id, any(purchase_day), any(store_id),
    count() AS line_count,
    sum(quantity), sum(sales_value) AS net_sales,
    net_sales > 0 AND countIf(quantity > 0 AND sales_value > 0) > 0 AS is_purchase
FROM calc_sale_lines
WHERE run_id = {run_id:String}
GROUP BY run_id, basket_id;
