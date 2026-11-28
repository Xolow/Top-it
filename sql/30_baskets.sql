-- Bought positions are positive in both units and sales. Receipt totals remain net.
INSERT INTO calc_basket_categories
SELECT
    v.run_id, v.as_of, v.household_id, v.purchase_rank, l.category,
    sum(l.quantity), sum(l.sales_value)
FROM calc_sale_lines AS l
INNER JOIN (
    SELECT run_id, as_of, household_id, basket_id, purchase_rank
    FROM calc_household_visits
    WHERE run_id = {run_id:String} AND as_of = {as_of:Date}
        AND purchase_rank <= {basket_history:UInt16} + 2
) AS v ON l.basket_id = v.basket_id
WHERE l.run_id = {run_id:String} AND l.quantity > 0 AND l.sales_value > 0
GROUP BY v.run_id, v.as_of, v.household_id, v.purchase_rank, l.category;

INSERT INTO calc_stock_up
WITH categories AS (
    SELECT household_id, purchase_rank, category, category_quantity
    FROM calc_basket_categories
    WHERE run_id = {run_id:String} AND as_of = {as_of:Date} AND category != 'Неизвестно'
)
SELECT
    {run_id:String}, {as_of:Date}, anchor.household_id, anchor.purchase_rank, anchor.category,
    count() AS comparable_purchases,
    quantileExactInclusive(0.5)(prior.category_quantity) AS typical_quantity,
    anchor.category_quantity >= typical_quantity * {stock_up_multiplier:Float64} AS stock_up
FROM categories AS anchor
INNER JOIN categories AS prior ON anchor.household_id = prior.household_id AND anchor.category = prior.category
WHERE anchor.purchase_rank <= 2 AND prior.purchase_rank > anchor.purchase_rank
    AND prior.purchase_rank <= anchor.purchase_rank + {basket_history:UInt16}
GROUP BY anchor.household_id, anchor.purchase_rank, anchor.category, anchor.category_quantity
HAVING comparable_purchases >= {minimum_stock_up_history:UInt16};

INSERT INTO calc_basket_comparison
WITH comparison AS (
    SELECT
        c.household_id AS household_id, c.category AS category,
        sumIf(c.category_quantity, c.purchase_rank = 1) AS last_quantity,
        sumIf(c.category_sales, c.purchase_rank = 1) AS last_sales,
        sumIf(c.category_quantity, c.purchase_rank > 1) AS prior_quantity,
        sumIf(c.category_sales, c.purchase_rank > 1) AS prior_sales,
        countIf(c.purchase_rank > 2) AS historic_category_purchases,
        countIf(c.purchase_rank <= 2) = 0 AND c.category != 'Неизвестно'
            AND countIf(c.purchase_rank > 2) >= {category_repeat:UInt16} AS missing_last_two,
        max(ifNull(s.stock_up, 0)) AS stock_up
    FROM calc_basket_categories AS c
    LEFT JOIN (
        SELECT household_id, category, stock_up FROM calc_stock_up
        WHERE run_id = {run_id:String} AND as_of = {as_of:Date} AND purchase_rank = 1
    ) AS s ON c.household_id = s.household_id AND c.category = s.category
    WHERE c.run_id = {run_id:String} AND c.as_of = {as_of:Date}
        AND c.purchase_rank <= {basket_history:UInt16} + 1
    GROUP BY c.household_id, c.category
), history AS (
    SELECT household_id, countIf(purchase_rank > 1) AS prior_baskets
    FROM calc_household_visits
    WHERE run_id = {run_id:String} AND as_of = {as_of:Date}
        AND purchase_rank <= {basket_history:UInt16} + 1
    GROUP BY household_id
)
SELECT
    {run_id:String}, {as_of:Date}, c.household_id, c.category, c.last_quantity, c.last_sales,
    toFloat64(c.prior_quantity) / nullIf(h.prior_baskets, 0),
    if(h.prior_baskets = 0, NULL,
       CAST(round(divideDecimal(c.prior_sales, toDecimal128(greatest(h.prior_baskets, 1), 0), 8), 2),
         'Decimal(38, 2)')) AS prior_average_sales,
    c.last_sales - prior_average_sales,
    h.prior_baskets, c.historic_category_purchases, c.missing_last_two, c.stock_up
FROM comparison AS c INNER JOIN history AS h ON c.household_id = h.household_id;
