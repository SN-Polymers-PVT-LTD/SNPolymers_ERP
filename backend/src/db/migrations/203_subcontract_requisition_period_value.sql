-- Value work logged during the requested measurement period.
CREATE OR REPLACE FUNCTION public.get_subcontract_requisition_progress(
  p_work_order_no varchar, p_subcontractor_id uuid, p_subcontract_work_id uuid,
  p_work_period_from date DEFAULT NULL, p_work_period_to date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH latest AS (
    SELECT estimate_id, estimate_revision, estimate_status
    FROM public.project_cost_estimates
    WHERE btrim(work_order_no) = btrim(p_work_order_no)
      AND estimate_status NOT IN ('Rejected by ZO', 'Rejected by HO')
    ORDER BY (estimate_status = 'Final Approved') DESC,
             estimate_revision DESC, updated_at DESC, estimate_id DESC
    LIMIT 1
  ), scope_links AS (
    SELECT i.item_id, c.contribution_id, c.qty_contribution, c.amount_contribution, l.subcontractor_id,
           (l.final_approved_revision IS NOT NULL
             AND btrim(e.work_order_no) = btrim(p_work_order_no)
             AND l.subcontract_work_id = p_subcontract_work_id) AS valid_link
    FROM latest ce
    JOIN public.project_cost_estimate_items i ON i.estimate_id = ce.estimate_id
    LEFT JOIN public.cost_estimate_subcontract_contributions c ON c.cost_estimate_item_id = i.item_id
    LEFT JOIN public.project_subcontract_estimate_lines l ON l.line_id = c.subcontract_estimate_line_id
    LEFT JOIN public.project_subcontract_estimates e ON e.subcontract_estimate_id = l.subcontract_estimate_id
    WHERE ce.estimate_status = 'Final Approved' AND i.source_type = 'SUBCONTRACT_ESTIMATE'
      AND i.subcontract_work_id = p_subcontract_work_id
  ), basis AS (
    SELECT round(sum(qty_contribution) FILTER (
             WHERE valid_link AND subcontractor_id = p_subcontractor_id
           ), 4) AS approved_qty,
           sum(amount_contribution) FILTER (
             WHERE valid_link AND subcontractor_id = p_subcontractor_id
           ) AS approved_amount,
           bool_or(contribution_id IS NULL OR valid_link IS DISTINCT FROM true) AS invalid_links
    FROM scope_links
  ), logged AS (
    SELECT coalesce(sum(completed_qty), 0.0000) AS total_qty,
           coalesce(sum(completed_qty) FILTER (
             WHERE work_date BETWEEN p_work_period_from AND p_work_period_to
           ), 0.0000) AS period_qty
    FROM public.subcontract_daily_work_entries
    WHERE work_order_no = btrim(p_work_order_no)
      AND subcontractor_id = p_subcontractor_id AND subcontract_work_id = p_subcontract_work_id
  )
  SELECT jsonb_build_object(
    'unit', w.unit,
    'cost_estimate_id', CASE WHEN ce.estimate_status = 'Final Approved' THEN ce.estimate_id END,
    'cost_estimate_revision', CASE WHEN ce.estimate_status = 'Final Approved' THEN ce.estimate_revision END,
    'approved_qty', CASE WHEN ce.estimate_status = 'Final Approved' AND NOT b.invalid_links
                               AND b.approved_qty > 0 THEN b.approved_qty::text END,
    'scope_unavailable_reason', CASE
      WHEN ce.estimate_status = 'Estimate Reopened' THEN 'ESTIMATE_REOPENED'
      WHEN ce.estimate_status IS DISTINCT FROM 'Final Approved' THEN 'NO_FINAL_APPROVED_ESTIMATE'
      WHEN b.invalid_links THEN 'INVALID_CONTRIBUTION_LINKS'
      WHEN coalesce(b.approved_qty, 0) <= 0 THEN 'PAIR_NOT_IN_APPROVED_CE_SCOPE'
    END,
    'effective_unit_rate', CASE WHEN b.approved_qty > 0 AND NOT b.invalid_links
      THEN round(b.approved_amount / b.approved_qty, 2)::text END,
    'total_logged_value', CASE WHEN b.approved_qty > 0 AND NOT b.invalid_links
      THEN round((d.total_qty * b.approved_amount) / b.approved_qty, 2)::text END,
    'total_logged_qty', d.total_qty::text,
    'period_logged_value', CASE WHEN p_work_period_from IS NOT NULL AND p_work_period_to IS NOT NULL
      AND b.approved_qty > 0 AND NOT b.invalid_links
      THEN round((d.period_qty * b.approved_amount) / b.approved_qty, 2)::text END,
    'period_logged_qty', CASE WHEN p_work_period_from IS NOT NULL AND p_work_period_to IS NOT NULL
                              THEN d.period_qty::text END
  )
  FROM basis b CROSS JOIN logged d
  LEFT JOIN latest ce ON true
  LEFT JOIN public.subcontract_work_master w ON w.id = p_subcontract_work_id;
$$;
