/*
# Exclude manually partner-paid sales from commission report eligibility

1. Purpose
- Sales marked as `paid_to_partner = true` (paid to the partner manually,
  without a report) must not appear in any future commission report.

2. Functions updated
- `get_partners_with_sales_for_month(p_month, p_year)`: adds
  `AND s.paid_to_partner = false` to eligible sales.

3. Notes
- Frontend report flows additionally filter `paid_to_partner` client-side
  (openPrintWindow, getPaidSalesForReport-based exports).
- No schema or policy changes.
*/

CREATE OR REPLACE FUNCTION public.get_partners_with_sales_for_month(p_month integer, p_year integer)
RETURNS TABLE(partner_id uuid, partner_name text, sales_count bigint, total_commission numeric)
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
BEGIN
RETURN QUERY
WITH settled_sales AS (
  SELECT DISTINCT jsonb_array_elements_text(cr.sales_included)::uuid as sale_id
  FROM commission_reports cr
  WHERE cr.sales_included IS NOT NULL
),
eligible_sales AS (
  SELECT
    s.partner_id,
    s.id as sale_id,
    COALESCE(s.calculated_commission, 0) as commission
  FROM sales s
  WHERE s.status = 'Ativo'
    AND s.paid_to_operator = true
    AND s.paid_to_partner = false
    AND EXTRACT(MONTH FROM s.activation_date) = p_month
    AND EXTRACT(YEAR FROM s.activation_date) = p_year
    AND s.id NOT IN (SELECT sale_id FROM settled_sales)
)
SELECT
  es.partner_id,
  p.name as partner_name,
  COUNT(es.sale_id)::bigint as sales_count,
  SUM(es.commission) as total_commission
FROM eligible_sales es
JOIN partners p ON p.id = es.partner_id
GROUP BY es.partner_id, p.name
ORDER BY p.name;
END;
$function$;
