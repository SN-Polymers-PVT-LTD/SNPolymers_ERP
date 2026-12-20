-- Retain the last approved physical scope while a Cost Estimate is revised.
-- Capture before leaving Final Approved, before any editable-item synchronization.
-- Legacy estimates already reopened have no reliable historical split to backfill.
CREATE TABLE public.subcontract_daily_approved_scope (
  estimate_id uuid PRIMARY KEY REFERENCES public.project_cost_estimates(estimate_id) ON DELETE CASCADE,
  work_order_no varchar NOT NULL,
  estimate_revision integer NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  scope jsonb NOT NULL
);
ALTER TABLE public.subcontract_daily_approved_scope ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subcontract_daily_approved_scope FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX idx_sdas_work_order ON public.subcontract_daily_approved_scope(work_order_no, estimate_revision DESC);

CREATE FUNCTION public.calculate_subcontract_daily_approved_scope(p_estimate_id uuid, v_wo varchar)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_unavailable_items jsonb;
  v_rows jsonb;
BEGIN
    -- Identify generated subcontract Cost Estimate lines that lack valid
    -- contribution links (missing links, unapproved source lines, or
    -- work-order / work-ID mismatches). Zero-scope tombstones with valid
    -- links whose net quantity is zero are excluded rather than flagged.
    WITH generated_items AS (
      SELECT
        pcei.item_id,
        pcei.subcontract_work_id,
        pcei.qty AS ce_qty,
        pcei.amount AS ce_amount,
        pcei.material_sub_head,
        pcei.material_details,
        pcei.unit AS ce_unit,
        swm.sub_head AS master_sub_head,
        swm.material_details AS master_material_details,
        swm.unit AS master_unit
      FROM public.project_cost_estimate_items pcei
      LEFT JOIN public.subcontract_work_master swm
        ON swm.id = pcei.subcontract_work_id
      WHERE pcei.estimate_id = p_estimate_id
        AND pcei.source_type = 'SUBCONTRACT_ESTIMATE'
    ),
    item_link_stats AS (
      SELECT
        gi.item_id,
        gi.subcontract_work_id,
        gi.ce_qty,
        gi.ce_amount,
        COALESCE(gi.master_sub_head, gi.material_sub_head) AS sub_head,
        COALESCE(gi.master_material_details, gi.material_details) AS material_details,
        COALESCE(gi.master_unit, gi.ce_unit) AS unit,
        COUNT(cesc.contribution_id) AS total_links,
        COUNT(cesc.contribution_id) FILTER (
          WHERE psel.line_id IS NOT NULL
            AND psel.final_approved_revision IS NOT NULL
            AND btrim(pse.work_order_no) = btrim(v_wo)
            AND psel.subcontract_work_id = gi.subcontract_work_id
            AND gi.subcontract_work_id IS NOT NULL
        ) AS valid_links,
        COALESCE(SUM(cesc.qty_contribution) FILTER (
          WHERE psel.line_id IS NOT NULL
            AND psel.final_approved_revision IS NOT NULL
            AND btrim(pse.work_order_no) = btrim(v_wo)
            AND psel.subcontract_work_id = gi.subcontract_work_id
            AND gi.subcontract_work_id IS NOT NULL
        ), 0)::numeric(18,4) AS valid_qty_sum
      FROM generated_items gi
      LEFT JOIN public.cost_estimate_subcontract_contributions cesc
        ON cesc.cost_estimate_item_id = gi.item_id
      LEFT JOIN public.project_subcontract_estimate_lines psel
        ON psel.line_id = cesc.subcontract_estimate_line_id
      LEFT JOIN public.project_subcontract_estimates pse
        ON pse.subcontract_estimate_id = psel.subcontract_estimate_id
      GROUP BY
        gi.item_id, gi.subcontract_work_id, gi.ce_qty, gi.ce_amount,
        gi.master_sub_head, gi.material_sub_head,
        gi.master_material_details, gi.material_details,
        gi.master_unit, gi.ce_unit
    )
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'cost_estimate_item_id', ils.item_id,
        'subcontract_work_id', ils.subcontract_work_id,
        'sub_head', ils.sub_head,
        'material_details', ils.material_details,
        'unit', ils.unit,
        'reason', CASE
          WHEN ils.total_links = 0 THEN 'MISSING_CONTRIBUTION_LINKS'
          ELSE 'INVALID_CONTRIBUTION_LINKS'
        END
      )
      ORDER BY ils.sub_head NULLS LAST, ils.material_details NULLS LAST, ils.item_id
    ), '[]'::jsonb)
    INTO v_unavailable_items
    FROM item_link_stats ils
    WHERE (ils.total_links = 0 AND (ils.ce_qty <> 0 OR ils.ce_amount <> 0))
       OR (ils.total_links > 0 AND ils.valid_links <> ils.total_links);

    -- Recover contractor + work scope from valid contribution links on the
    -- active Final Approved Cost Estimate's generated subcontract items.
    WITH generated_items AS (
      SELECT
        pcei.item_id,
        pcei.subcontract_work_id
      FROM public.project_cost_estimate_items pcei
      WHERE pcei.estimate_id = p_estimate_id
        AND pcei.source_type = 'SUBCONTRACT_ESTIMATE'
        AND pcei.subcontract_work_id IS NOT NULL
    ),
    invalid_work_ids AS (
      SELECT DISTINCT gi.subcontract_work_id
      FROM generated_items gi
      LEFT JOIN public.cost_estimate_subcontract_contributions cesc
        ON cesc.cost_estimate_item_id = gi.item_id
      LEFT JOIN public.project_subcontract_estimate_lines psel
        ON psel.line_id = cesc.subcontract_estimate_line_id
      LEFT JOIN public.project_subcontract_estimates pse
        ON pse.subcontract_estimate_id = psel.subcontract_estimate_id
      GROUP BY gi.item_id, gi.subcontract_work_id
      HAVING COUNT(cesc.contribution_id) = 0
          OR COUNT(cesc.contribution_id) FILTER (
            WHERE psel.line_id IS NOT NULL
              AND psel.final_approved_revision IS NOT NULL
              AND btrim(pse.work_order_no) = btrim(v_wo)
              AND psel.subcontract_work_id = gi.subcontract_work_id
          ) <> COUNT(cesc.contribution_id)
    ),
    valid_scope AS (
      SELECT
        psel.subcontractor_id,
        psel.subcontract_work_id,
        round(SUM(cesc.qty_contribution), 4)::numeric(18,4) AS approved_qty
      FROM generated_items gi
      JOIN public.cost_estimate_subcontract_contributions cesc
        ON cesc.cost_estimate_item_id = gi.item_id
      JOIN public.project_subcontract_estimate_lines psel
        ON psel.line_id = cesc.subcontract_estimate_line_id
      JOIN public.project_subcontract_estimates pse
        ON pse.subcontract_estimate_id = psel.subcontract_estimate_id
      WHERE psel.final_approved_revision IS NOT NULL
        AND btrim(pse.work_order_no) = btrim(v_wo)
        AND psel.subcontract_work_id = gi.subcontract_work_id
        AND NOT EXISTS (
          SELECT 1 FROM invalid_work_ids iw
          WHERE iw.subcontract_work_id = gi.subcontract_work_id
        )
      GROUP BY psel.subcontractor_id, psel.subcontract_work_id
      HAVING round(SUM(cesc.qty_contribution), 4) > 0
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'subcontractor_id', vs.subcontractor_id,
      'subcontract_work_id', vs.subcontract_work_id,
      'approved_qty', vs.approved_qty::text
    )), '[]'::jsonb) INTO v_rows FROM valid_scope vs;
  RETURN jsonb_build_object('rows', v_rows, 'unavailable_items', v_unavailable_items);
END;
$$;
REVOKE ALL ON FUNCTION public.calculate_subcontract_daily_approved_scope(uuid, varchar) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.retain_subcontract_daily_approved_scope()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.subcontract_daily_approved_scope(estimate_id, work_order_no, estimate_revision, scope)
  VALUES (OLD.estimate_id, btrim(OLD.work_order_no), OLD.estimate_revision,
    public.calculate_subcontract_daily_approved_scope(OLD.estimate_id, OLD.work_order_no))
  ON CONFLICT (estimate_id) DO UPDATE SET
    work_order_no = EXCLUDED.work_order_no,
    estimate_revision = EXCLUDED.estimate_revision,
    captured_at = now(), scope = EXCLUDED.scope;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.retain_subcontract_daily_approved_scope() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER retain_subcontract_daily_approved_scope
BEFORE UPDATE OF estimate_status ON public.project_cost_estimates
FOR EACH ROW WHEN (OLD.estimate_status = 'Final Approved' AND NEW.estimate_status <> 'Final Approved')
EXECUTE FUNCTION public.retain_subcontract_daily_approved_scope();

CREATE OR REPLACE FUNCTION public.get_subcontract_daily_entry_scope(
  p_work_order_no varchar,
  p_work_date date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_project public.projects_master%ROWTYPE;
  v_wo varchar;
  v_final_ce public.project_cost_estimates%ROWTYPE;
  v_latest_ce public.project_cost_estimates%ROWTYPE;
  v_active_break public.work_order_activity_breaks%ROWTYPE;
  v_has_final_ce boolean := false;
  v_retained_scope public.subcontract_daily_approved_scope%ROWTYPE;
  v_using_retained_scope boolean := false;
  v_approved_scope jsonb;
  v_has_latest_ce boolean := false;
  v_has_active_break boolean := false;
  v_unavailable_reason text := NULL;
  v_unavailable_items jsonb := '[]'::jsonb;
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF p_work_order_no IS NULL OR btrim(p_work_order_no) = '' THEN
    RAISE EXCEPTION 'work_order_no is required' USING ERRCODE = 'SDW01';
  END IF;
  IF p_work_date IS NULL THEN
    RAISE EXCEPTION 'work_date is required' USING ERRCODE = 'SDW01';
  END IF;

  SELECT * INTO v_project
  FROM public.projects_master
  WHERE btrim(work_order_no) = btrim(p_work_order_no);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'SDW04';
  END IF;

  v_wo := v_project.work_order_no;

  SELECT * INTO v_final_ce
  FROM public.project_cost_estimates
  WHERE btrim(work_order_no) = btrim(v_wo)
    AND estimate_status = 'Final Approved'
  ORDER BY estimate_revision DESC, updated_at DESC
  LIMIT 1;
  v_has_final_ce := FOUND;

  SELECT * INTO v_retained_scope
  FROM public.subcontract_daily_approved_scope
  WHERE work_order_no = btrim(v_wo)
  ORDER BY estimate_revision DESC, captured_at DESC, estimate_id
  LIMIT 1;
  v_using_retained_scope := FOUND AND (
    NOT v_has_final_ce OR v_retained_scope.estimate_revision > v_final_ce.estimate_revision
  );
  IF v_using_retained_scope THEN
    v_final_ce.estimate_id := v_retained_scope.estimate_id;
    v_final_ce.estimate_revision := v_retained_scope.estimate_revision;
    v_final_ce.estimate_status := 'Final Approved';
    v_has_final_ce := true;
    v_approved_scope := v_retained_scope.scope;
  ELSIF v_has_final_ce THEN
    v_approved_scope := public.calculate_subcontract_daily_approved_scope(v_final_ce.estimate_id, v_wo);
  END IF;

  SELECT * INTO v_latest_ce
  FROM public.project_cost_estimates
  WHERE btrim(work_order_no) = btrim(v_wo)
    AND estimate_status NOT IN ('Rejected by ZO', 'Rejected by HO')
  ORDER BY estimate_revision DESC, updated_at DESC
  LIMIT 1;
  v_has_latest_ce := FOUND;

  SELECT * INTO v_active_break
  FROM public.work_order_activity_breaks
  WHERE btrim(work_order_no) = btrim(v_wo)
    AND status IN ('Active', 'Reopen Requested')
  LIMIT 1;
  v_has_active_break := FOUND;

  IF NOT v_has_final_ce THEN
    IF v_has_latest_ce AND v_latest_ce.estimate_status = 'Estimate Reopened' THEN
      v_unavailable_reason := 'ESTIMATE_REOPENED';
    ELSIF v_has_latest_ce THEN
      v_unavailable_reason := 'ESTIMATE_NOT_FINAL_APPROVED';
    ELSE
      v_unavailable_reason := 'NO_FINAL_APPROVED_ESTIMATE';
    END IF;
  ELSIF v_project.status <> 'Running' THEN
    v_unavailable_reason := 'PROJECT_NOT_RUNNING';
  ELSIF v_has_active_break THEN
    v_unavailable_reason := 'ACTIVITY_BREAK_ACTIVE';
  END IF;

  IF v_has_final_ce THEN
    v_unavailable_items := v_approved_scope->'unavailable_items';
    WITH valid_scope AS (
      SELECT * FROM jsonb_to_recordset(v_approved_scope->'rows')
        AS scope(subcontractor_id uuid, subcontract_work_id uuid, approved_qty numeric)
    ),
    entry_agg AS (
      SELECT
        e.subcontractor_id,
        e.subcontract_work_id,
        COALESCE(SUM(e.completed_qty) FILTER (WHERE e.work_date < p_work_date), 0.0000) AS before_qty,
        SUM(e.completed_qty) AS all_dates_qty,
        MAX(e.completed_qty) FILTER (WHERE e.work_date = p_work_date) AS on_date_qty,
        MAX(e.id::text) FILTER (WHERE e.work_date = p_work_date) AS entry_id,
        MAX(e.row_version) FILTER (WHERE e.work_date = p_work_date) AS row_version,
        MAX(e.unit_snapshot) FILTER (WHERE e.work_date = p_work_date) AS unit_snapshot,
        MAX(e.updated_by) FILTER (WHERE e.work_date = p_work_date) AS updated_by,
        MAX(e.updated_at) FILTER (WHERE e.work_date = p_work_date) AS updated_at
      FROM public.subcontract_daily_work_entries e
      WHERE e.work_order_no = v_wo
        -- History calls with -infinity to resolve eligibility without reading entries.
        AND p_work_date <> '-infinity'::date
      GROUP BY e.subcontractor_id, e.subcontract_work_id
    )
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'subcontractor_id', vs.subcontractor_id,
        'subcontractor_name', sm.subcontractor_name,
        'subcontract_work_id', vs.subcontract_work_id,
        'sub_head', swm.sub_head,
        'material_details', swm.material_details,
        'unit', swm.unit,
        'approved_qty', vs.approved_qty::numeric(18,4)::text,
        'maximum_on_date_qty', GREATEST(
          vs.approved_qty - COALESCE(ea.all_dates_qty, 0) + COALESCE(ea.on_date_qty, 0), 0
        )::numeric(18,4)::text,
        'is_over_scope_all_dates', COALESCE(ea.all_dates_qty, 0) > vs.approved_qty,
        'before_qty', COALESCE(ea.before_qty, 0.0000)::text,
        'on_date_qty', CASE
          WHEN ea.on_date_qty IS NULL THEN NULL
          ELSE ea.on_date_qty::numeric(18,4)::text
        END,
        'total_qty', (COALESCE(ea.before_qty, 0.0000) + COALESCE(ea.on_date_qty, 0.0000))::text,
        'remaining_qty', (vs.approved_qty - (COALESCE(ea.before_qty, 0.0000) + COALESCE(ea.on_date_qty, 0.0000)))::text,
        'is_over_scope', (COALESCE(ea.before_qty, 0) + COALESCE(ea.on_date_qty, 0)) > vs.approved_qty,
        'entry_id', ea.entry_id,
        'row_version', ea.row_version,
        'unit_snapshot', ea.unit_snapshot,
        'updated_by', ea.updated_by,
        'updated_at', ea.updated_at
      )
      ORDER BY sm.subcontractor_name, swm.sub_head, swm.material_details, vs.subcontractor_id, vs.subcontract_work_id
    ), '[]'::jsonb)
    INTO v_rows
    FROM valid_scope vs
    JOIN public.subcontractor_master sm
      ON sm.id = vs.subcontractor_id
    JOIN public.subcontract_work_master swm
      ON swm.id = vs.subcontract_work_id
    LEFT JOIN entry_agg ea
      ON ea.subcontractor_id = vs.subcontractor_id
     AND ea.subcontract_work_id = vs.subcontract_work_id;
  END IF;

  RETURN jsonb_build_object(
    'work_order_no', v_wo,
    'work_date', p_work_date,
    'project_status', v_project.status,
    'zo_user_id', v_project.zo_user_id,
    'has_active_break', v_has_active_break,
    'active_break', CASE
      WHEN v_has_active_break THEN jsonb_build_object(
        'id', v_active_break.id,
        'status', v_active_break.status,
        'start_date', v_active_break.start_date,
        'expected_end_date', v_active_break.expected_end_date
      )
      ELSE NULL
    END,
    'cost_estimate', CASE
      WHEN v_has_final_ce THEN jsonb_build_object(
        'estimate_id', v_final_ce.estimate_id,
        'estimate_revision', v_final_ce.estimate_revision,
        'estimate_status', v_final_ce.estimate_status
      )
      ELSE NULL
    END,
    'latest_cost_estimate', CASE
      WHEN v_has_latest_ce THEN jsonb_build_object(
        'estimate_id', v_latest_ce.estimate_id,
        'estimate_revision', v_latest_ce.estimate_revision,
        'estimate_status', v_latest_ce.estimate_status
      )
      ELSE NULL
    END,
    'using_retained_scope', v_using_retained_scope,
    'can_write_scope', (v_has_final_ce AND v_project.status = 'Running' AND NOT v_has_active_break),
    'unavailable_reason', v_unavailable_reason,
    'unavailable_items', v_unavailable_items,
    'rows', v_rows
  );
END;
$$;


CREATE OR REPLACE FUNCTION public.save_subcontract_daily_work_entries(
  p_work_order_no varchar,
  p_work_date date,
  p_expected_cost_estimate_id uuid,
  p_expected_cost_estimate_revision integer,
  p_entries jsonb,
  p_actor varchar
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_actor public.authorised_users%ROWTYPE;
  v_project public.projects_master%ROWTYPE;
  v_wo varchar;
  v_mapping_id uuid;
  v_break_id uuid;
  v_final_ce public.project_cost_estimates%ROWTYPE;
  v_batch_count integer;
  v_item jsonb;
  v_subcontractor_id uuid;
  v_subcontract_work_id uuid;
  v_qty_raw text;
  v_qty numeric(18,4);
  v_expected_version integer;
  v_seen_keys text[] := ARRAY[]::text[];
  v_pair_key text;
  v_scope_unit text;
  v_approved_qty numeric(18,4);
  v_entry_exists boolean;
  v_other_dates_qty numeric;
  v_existing public.subcontract_daily_work_entries%ROWTYPE;
  v_saved public.subcontract_daily_work_entries%ROWTYPE;
  v_saved_rows jsonb := '[]'::jsonb;
  v_scope_result jsonb;
BEGIN
  IF p_work_order_no IS NULL OR btrim(p_work_order_no) = '' THEN
    RAISE EXCEPTION 'work_order_no is required' USING ERRCODE = 'SDW01';
  END IF;
  IF p_work_date IS NULL THEN
    RAISE EXCEPTION 'work_date is required' USING ERRCODE = 'SDW01';
  END IF;
  IF p_work_date > v_today_ist THEN
    RAISE EXCEPTION 'Future work dates are not permitted (Asia/Kolkata)' USING ERRCODE = 'SDW02';
  END IF;
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' THEN
    RAISE EXCEPTION 'entries must be a JSON array' USING ERRCODE = 'SDW01';
  END IF;

  v_batch_count := jsonb_array_length(p_entries);
  IF v_batch_count < 1 OR v_batch_count > 200 THEN
    RAISE EXCEPTION 'Batch must contain between 1 and 200 entries' USING ERRCODE = 'SDW01';
  END IF;

  -- Validate actor role and active status.
  SELECT * INTO v_actor
  FROM public.authorised_users
  WHERE mobile_number = p_actor
    AND is_active = true;
  IF NOT FOUND OR v_actor.role <> 'je' THEN
    RAISE EXCEPTION 'Only an active Junior Engineer may save subcontract daily work entries'
      USING ERRCODE = 'SDW03';
  END IF;

  -- Lock projects_master row first (canonical WO identity + status guard).
  SELECT * INTO v_project
  FROM public.projects_master
  WHERE btrim(work_order_no) = btrim(p_work_order_no)
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'SDW04';
  END IF;

  v_wo := v_project.work_order_no;

  IF v_project.status <> 'Running' THEN
    RAISE EXCEPTION 'Subcontract daily quantities can only be saved for Running projects'
      USING ERRCODE = 'SDW05';
  END IF;

  -- Lock active work_order_mappings row FOR SHARE so uncommitted unmaps or
  -- JE->ZO transfers serialize cleanly, and committed deactivations fail
  -- re-evaluation in READ COMMITTED.
  SELECT id INTO v_mapping_id
  FROM public.work_order_mappings
  WHERE work_order_no = v_wo
    AND je_user_id = p_actor
    AND is_active = true
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Access denied. You are not actively mapped to this Work Order.'
      USING ERRCODE = 'SDW06';
  END IF;

  -- Break activation takes this same lock. Do not also lock a break row:
  -- the UPDATE invoking the break trigger may already hold that row lock.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'subcontract-daily-work|' || btrim(v_wo), 0
  ));

  SELECT id INTO v_break_id
  FROM public.work_order_activity_breaks
  WHERE work_order_no = v_wo
    AND status IN ('Active', 'Reopen Requested')
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Daily work saves are blocked while an activity break is Active or Reopen Requested.'
      USING ERRCODE = 'SDW07';
  END IF;

  -- Header locks serialize reopen, approval and sync for existing estimates.
  -- The sync RPC locks its own header before taking its own advisory lock.
  -- Do not take that advisory lock from the daily save.
  PERFORM 1
  FROM public.project_cost_estimates
  WHERE btrim(work_order_no) = btrim(v_wo)
  ORDER BY estimate_id
  FOR SHARE;

  -- Resolve the same approved scope as the entry and history views, under locks.
  v_scope_result := public.get_subcontract_daily_entry_scope(v_wo, '-infinity'::date);
  IF v_scope_result->>'cost_estimate' IS NULL THEN
    IF v_scope_result->>'unavailable_reason' = 'ESTIMATE_REOPENED' THEN
      RAISE EXCEPTION 'Cost Estimate is reopened and no retained approved scope is available.'
        USING ERRCODE = 'SDW08';
    END IF;
    RAISE EXCEPTION 'No Final Approved Cost Estimate exists for this Work Order.'
      USING ERRCODE = 'SDW09';
  END IF;
  v_final_ce.estimate_id := (v_scope_result->'cost_estimate'->>'estimate_id')::uuid;
  v_final_ce.estimate_revision := (v_scope_result->'cost_estimate'->>'estimate_revision')::integer;

  IF p_expected_cost_estimate_id IS NULL
     OR p_expected_cost_estimate_revision IS NULL
     OR v_final_ce.estimate_id IS DISTINCT FROM p_expected_cost_estimate_id
     OR v_final_ce.estimate_revision IS DISTINCT FROM p_expected_cost_estimate_revision THEN
    RAISE EXCEPTION 'Approved Cost Estimate scope has changed; reload before saving.'
      USING ERRCODE = 'SDW10';
  END IF;

  -- Pre-validate payload structure and deduplicate before any row mutation.
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_entries) LOOP
    BEGIN
      v_subcontractor_id := NULLIF(btrim(v_item->>'subcontractor_id'), '')::uuid;
      v_subcontract_work_id := NULLIF(btrim(v_item->>'subcontract_work_id'), '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Invalid contractor or work item UUID in batch' USING ERRCODE = 'SDW01';
    END;

    IF v_subcontractor_id IS NULL OR v_subcontract_work_id IS NULL THEN
      RAISE EXCEPTION 'subcontractor_id and subcontract_work_id are required for each row'
        USING ERRCODE = 'SDW01';
    END IF;

    v_pair_key := v_subcontractor_id::text || '|' || v_subcontract_work_id::text;
    IF v_pair_key = ANY(v_seen_keys) THEN
      RAISE EXCEPTION 'Duplicate contractor and work item in batch' USING ERRCODE = 'SDW01';
    END IF;
    v_seen_keys := array_append(v_seen_keys, v_pair_key);

    v_qty_raw := btrim(COALESCE(v_item->>'completed_qty', ''));
    IF v_qty_raw = '' OR v_qty_raw !~ '^[0-9]+(\.[0-9]{1,4})?$' THEN
      RAISE EXCEPTION 'completed_qty must be a nonnegative decimal with up to 4 decimal places'
        USING ERRCODE = 'SDW01';
    END IF;

    BEGIN
      v_qty := v_qty_raw::numeric(18,4);
    EXCEPTION WHEN numeric_value_out_of_range OR invalid_text_representation THEN
      RAISE EXCEPTION 'completed_qty is out of range for numeric(18,4)'
        USING ERRCODE = 'SDW01';
    END;

    IF v_qty < 0 OR v_qty = 'NaN'::numeric THEN
      RAISE EXCEPTION 'completed_qty must be finite and nonnegative' USING ERRCODE = 'SDW01';
    END IF;

    IF (v_item ? 'expected_row_version') AND (v_item->>'expected_row_version') IS NOT NULL
       AND btrim(v_item->>'expected_row_version') <> '' THEN
      BEGIN
        v_expected_version := (v_item->>'expected_row_version')::integer;
      EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
        RAISE EXCEPTION 'expected_row_version must be an integer or null' USING ERRCODE = 'SDW01';
      END;
      IF v_expected_version < 1 THEN
        RAISE EXCEPTION 'expected_row_version must be >= 1' USING ERRCODE = 'SDW01';
      END IF;
    END IF;
  END LOOP;

  PERFORM set_config('app.subcontract_daily_work_write', 'on', true);

  -- Process each row in deterministic order to avoid self-deadlocks across batches.
  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_entries)
    ORDER BY (value->>'subcontractor_id'), (value->>'subcontract_work_id')
  LOOP
    v_subcontractor_id := (v_item->>'subcontractor_id')::uuid;
    v_subcontract_work_id := (v_item->>'subcontract_work_id')::uuid;
    v_qty := btrim(v_item->>'completed_qty')::numeric(18,4);
    IF (v_item ? 'expected_row_version') AND (v_item->>'expected_row_version') IS NOT NULL
       AND btrim(v_item->>'expected_row_version') <> '' THEN
      v_expected_version := (v_item->>'expected_row_version')::integer;
    ELSE
      v_expected_version := NULL;
    END IF;

    -- Validate the selected contractor/work pair against the same approved scope.
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_scope_result->'unavailable_items') AS item
      WHERE (item->>'subcontract_work_id')::uuid = v_subcontract_work_id
    ) THEN
      RAISE EXCEPTION 'Subcontract work item % lacks valid Cost Estimate contribution links.', v_subcontract_work_id
        USING ERRCODE = 'SDW11';
    END IF;
    SELECT scope.approved_qty, scope.unit INTO v_approved_qty, v_scope_unit
    FROM jsonb_to_recordset(v_scope_result->'rows')
      AS scope(subcontractor_id uuid, subcontract_work_id uuid, approved_qty numeric, unit text)
    WHERE scope.subcontractor_id = v_subcontractor_id
      AND scope.subcontract_work_id = v_subcontract_work_id;

    IF v_approved_qty IS NULL OR v_approved_qty <= 0 OR v_scope_unit IS NULL THEN
      RAISE EXCEPTION 'Contractor % / work item % is not in eligible approved scope.', v_subcontractor_id, v_subcontract_work_id
        USING ERRCODE = 'SDW12';
    END IF;

    -- Lock target entry row if it exists.
    SELECT * INTO v_existing
    FROM public.subcontract_daily_work_entries
    WHERE work_order_no = v_wo
      AND work_date = p_work_date
      AND subcontractor_id = v_subcontractor_id
      AND subcontract_work_id = v_subcontract_work_id
    FOR UPDATE;

    v_entry_exists := FOUND;

    -- Check effective increases only after the request matches the current row.
    -- Retries and downward corrections to an existing overrun can still succeed.
    IF ((NOT v_entry_exists AND v_expected_version IS NULL)
        OR (v_entry_exists AND v_existing.row_version = v_expected_version))
       AND v_qty > COALESCE(v_existing.completed_qty, 0) THEN
      -- The work-order lock is already held. Include later dates so a
      -- backdated save competes for the same capacity as a current-day save.
      SELECT COALESCE(SUM(completed_qty), 0.0000) INTO v_other_dates_qty
      FROM public.subcontract_daily_work_entries
      WHERE work_order_no = v_wo
        AND subcontractor_id = v_subcontractor_id
        AND subcontract_work_id = v_subcontract_work_id
        AND work_date <> p_work_date;

      IF v_other_dates_qty + v_qty > v_approved_qty THEN
        RAISE EXCEPTION 'Quantity exceeds approved subcontract scope across all recorded dates.'
          USING ERRCODE = 'SDW14',
                DETAIL = jsonb_build_object(
                  'subcontractor_id', v_subcontractor_id,
                  'subcontract_work_id', v_subcontract_work_id,
                  'maximum_on_date_qty', GREATEST(v_approved_qty - v_other_dates_qty, 0)::numeric(18,4)::text,
                  'unit', v_scope_unit
                )::text;
      END IF;
    END IF;

    IF v_expected_version IS NULL THEN
      IF NOT v_entry_exists THEN
        INSERT INTO public.subcontract_daily_work_entries (
          work_order_no, work_date, subcontractor_id, subcontract_work_id,
          completed_qty, unit_snapshot,
          last_saved_cost_estimate_id, last_saved_cost_estimate_revision,
          created_by, updated_by, row_version
        ) VALUES (
          v_wo, p_work_date, v_subcontractor_id, v_subcontract_work_id,
          v_qty, v_scope_unit,
          v_final_ce.estimate_id, v_final_ce.estimate_revision,
          p_actor, p_actor, 1
        )
        RETURNING * INTO v_saved;

        INSERT INTO public.audit_log (
          user_id, action, module_name, record_identifier, old_value, new_value
        ) VALUES (
          p_actor,
          'CREATE',
          'Subcontractor Daily Work',
          v_saved.id::varchar,
          NULL,
          jsonb_build_object(
            'work_order_no', v_saved.work_order_no,
            'work_date', v_saved.work_date,
            'subcontractor_id', v_saved.subcontractor_id,
            'subcontract_work_id', v_saved.subcontract_work_id,
            'completed_qty', v_saved.completed_qty::numeric(18,4)::text,
            'unit_snapshot', v_saved.unit_snapshot,
            'cost_estimate_id', v_saved.last_saved_cost_estimate_id,
            'cost_estimate_revision', v_saved.last_saved_cost_estimate_revision,
            'row_version', v_saved.row_version,
            'created_by', v_saved.created_by,
            'updated_by', v_saved.updated_by
          )
        );
      ELSIF v_existing.row_version = 1
        AND v_existing.completed_qty = v_qty
        AND v_existing.created_by = p_actor
        AND v_existing.updated_by = p_actor THEN
        -- Idempotent retry of initial save: preserve row_version and audit log.
        v_saved := v_existing;
      ELSE
        RAISE EXCEPTION 'An entry already exists for contractor % / work item % on %; reload and try again.',
          v_subcontractor_id, v_subcontract_work_id, p_work_date
          USING ERRCODE = 'SDW13';
      END IF;
    ELSE
      IF NOT v_entry_exists THEN
        RAISE EXCEPTION 'Daily entry no longer exists for expected row version %; reload and try again.',
          v_expected_version
          USING ERRCODE = 'SDW13';
      END IF;

      IF v_existing.row_version = v_expected_version THEN
        IF v_existing.completed_qty = v_qty THEN
          -- Unchanged value: no effective change, no version bump or audit noise.
          v_saved := v_existing;
        ELSE
          UPDATE public.subcontract_daily_work_entries
          SET completed_qty = v_qty,
              last_saved_cost_estimate_id = v_final_ce.estimate_id,
              last_saved_cost_estimate_revision = v_final_ce.estimate_revision,
              updated_by = p_actor,
              updated_at = now(),
              row_version = v_existing.row_version + 1
          WHERE id = v_existing.id
          RETURNING * INTO v_saved;

          INSERT INTO public.audit_log (
            user_id, action, module_name, record_identifier, old_value, new_value
          ) VALUES (
            p_actor,
            'UPDATE',
            'Subcontractor Daily Work',
            v_saved.id::varchar,
            jsonb_build_object(
              'work_order_no', v_existing.work_order_no,
              'work_date', v_existing.work_date,
              'subcontractor_id', v_existing.subcontractor_id,
              'subcontract_work_id', v_existing.subcontract_work_id,
              'completed_qty', v_existing.completed_qty::numeric(18,4)::text,
              'unit_snapshot', v_existing.unit_snapshot,
              'cost_estimate_id', v_existing.last_saved_cost_estimate_id,
              'cost_estimate_revision', v_existing.last_saved_cost_estimate_revision,
              'row_version', v_existing.row_version,
              'updated_by', v_existing.updated_by
            ),
            jsonb_build_object(
              'work_order_no', v_saved.work_order_no,
              'work_date', v_saved.work_date,
              'subcontractor_id', v_saved.subcontractor_id,
              'subcontract_work_id', v_saved.subcontract_work_id,
              'completed_qty', v_saved.completed_qty::numeric(18,4)::text,
              'unit_snapshot', v_saved.unit_snapshot,
              'cost_estimate_id', v_saved.last_saved_cost_estimate_id,
              'cost_estimate_revision', v_saved.last_saved_cost_estimate_revision,
              'row_version', v_saved.row_version,
              'created_by', v_saved.created_by,
              'updated_by', v_saved.updated_by
            )
          );
        END IF;
      ELSIF v_existing.row_version = v_expected_version + 1
        AND v_existing.completed_qty = v_qty
        AND v_existing.updated_by = p_actor THEN
        -- Idempotent retry of a successful update: return existing state cleanly.
        v_saved := v_existing;
      ELSE
        RAISE EXCEPTION 'Row version conflict for contractor % / work item % (expected %, current %); reload and try again.',
          v_subcontractor_id, v_subcontract_work_id, v_expected_version, v_existing.row_version
          USING ERRCODE = 'SDW13';
      END IF;
    END IF;

    v_saved_rows := v_saved_rows || jsonb_build_array(jsonb_build_object(
      'id', v_saved.id,
      'work_order_no', v_saved.work_order_no,
      'work_date', v_saved.work_date,
      'subcontractor_id', v_saved.subcontractor_id,
      'subcontract_work_id', v_saved.subcontract_work_id,
      'completed_qty', v_saved.completed_qty::numeric(18,4)::text,
      'unit_snapshot', v_saved.unit_snapshot,
      'last_saved_cost_estimate_id', v_saved.last_saved_cost_estimate_id,
      'last_saved_cost_estimate_revision', v_saved.last_saved_cost_estimate_revision,
      'created_by', v_saved.created_by,
      'created_at', v_saved.created_at,
      'updated_by', v_saved.updated_by,
      'updated_at', v_saved.updated_at,
      'row_version', v_saved.row_version
    ));
  END LOOP;

  v_scope_result := public.get_subcontract_daily_entry_scope(v_wo, p_work_date);

  RETURN jsonb_build_object(
    'saved_rows', v_saved_rows,
    'entry', v_scope_result
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
