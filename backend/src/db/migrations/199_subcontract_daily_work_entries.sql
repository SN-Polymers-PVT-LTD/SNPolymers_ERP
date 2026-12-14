-- Migration 199: Subcontractor Daily Work Entry schema, read scope/history RPCs,
-- and transactional save RPC with concurrency locking and audit logging.

-- ---------------------------------------------------------------------------
-- 1. Core table: public.subcontract_daily_work_entries
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.subcontract_daily_work_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_no varchar NOT NULL,
  work_date date NOT NULL,
  subcontractor_id uuid NOT NULL,
  subcontract_work_id uuid NOT NULL,
  completed_qty numeric(18,4) NOT NULL,
  unit_snapshot text NOT NULL,
  last_saved_cost_estimate_id uuid NOT NULL,
  last_saved_cost_estimate_revision integer NOT NULL,
  created_by varchar NOT NULL,
  updated_by varchar NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT fk_sdwe_work_order FOREIGN KEY (work_order_no)
    REFERENCES public.projects_master(work_order_no) ON DELETE RESTRICT,
  CONSTRAINT fk_sdwe_subcontractor FOREIGN KEY (subcontractor_id)
    REFERENCES public.subcontractor_master(id) ON DELETE RESTRICT,
  CONSTRAINT fk_sdwe_work FOREIGN KEY (subcontract_work_id)
    REFERENCES public.subcontract_work_master(id) ON DELETE RESTRICT,
  CONSTRAINT fk_sdwe_cost_estimate FOREIGN KEY (last_saved_cost_estimate_id)
    REFERENCES public.project_cost_estimates(estimate_id) ON DELETE RESTRICT,
  CONSTRAINT fk_sdwe_created_by FOREIGN KEY (created_by)
    REFERENCES public.authorised_users(mobile_number) ON DELETE RESTRICT,
  CONSTRAINT fk_sdwe_updated_by FOREIGN KEY (updated_by)
    REFERENCES public.authorised_users(mobile_number) ON DELETE RESTRICT,
  CONSTRAINT chk_sdwe_qty_nonnegative_finite CHECK (
    completed_qty <> 'NaN'::numeric AND completed_qty >= 0
  ),
  CONSTRAINT chk_sdwe_unit_nonempty CHECK (btrim(unit_snapshot) <> ''),
  CONSTRAINT chk_sdwe_revision_nonnegative CHECK (last_saved_cost_estimate_revision >= 0),
  CONSTRAINT chk_sdwe_row_version_positive CHECK (row_version >= 1),
  CONSTRAINT uq_sdwe_wo_date_party_work UNIQUE (
    work_order_no, work_date, subcontractor_id, subcontract_work_id
  )
);

CREATE INDEX IF NOT EXISTS idx_sdwe_wo_party_work_date
  ON public.subcontract_daily_work_entries (
    work_order_no, subcontractor_id, subcontract_work_id, work_date
  );

CREATE INDEX IF NOT EXISTS idx_sdwe_wo_history
  ON public.subcontract_daily_work_entries (
    work_order_no, work_date DESC, updated_at DESC, id DESC
  );

-- Restrict direct client writes; backend accesses via service_role RPCs.
ALTER TABLE public.subcontract_daily_work_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.subcontract_daily_work_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.subcontract_daily_work_entries TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Mutation guard trigger (reject direct writes, deletes, future IST dates,
--    and immutable column mutations)
-- ---------------------------------------------------------------------------

-- Serialize break activation with quantity saves, including pending breaks
-- that do not yet match the save guard's blocking-status predicate.
CREATE OR REPLACE FUNCTION public.lock_subcontract_daily_work_on_break_activation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'subcontract-daily-work|' || btrim(NEW.work_order_no), 0
  ));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lock_sdwe_on_break_activation ON public.work_order_activity_breaks;
CREATE TRIGGER trg_lock_sdwe_on_break_activation
  BEFORE INSERT OR UPDATE ON public.work_order_activity_breaks
  FOR EACH ROW
  WHEN (NEW.status IN ('Active', 'Reopen Requested'))
  EXECUTE FUNCTION public.lock_subcontract_daily_work_on_break_activation();

CREATE OR REPLACE FUNCTION public.guard_subcontract_daily_work_entries_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF current_setting('app.subcontract_daily_work_write', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Direct mutations on subcontract_daily_work_entries are not permitted'
      USING ERRCODE = 'SDW99';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Deleting subcontract daily work entries is not permitted; enter 0 to record a correction'
      USING ERRCODE = 'SDW99';
  END IF;

  IF NEW.work_date IS NULL OR NEW.work_date > v_today_ist THEN
    RAISE EXCEPTION 'Work date cannot be in the future (Asia/Kolkata)'
      USING ERRCODE = 'SDW02';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.id IS DISTINCT FROM NEW.id
       OR OLD.work_order_no IS DISTINCT FROM NEW.work_order_no
       OR OLD.work_date IS DISTINCT FROM NEW.work_date
       OR OLD.subcontractor_id IS DISTINCT FROM NEW.subcontractor_id
       OR OLD.subcontract_work_id IS DISTINCT FROM NEW.subcontract_work_id
       OR OLD.unit_snapshot IS DISTINCT FROM NEW.unit_snapshot
       OR OLD.created_by IS DISTINCT FROM NEW.created_by
       OR OLD.created_at IS DISTINCT FROM NEW.created_at THEN
      RAISE EXCEPTION 'Identity, unit_snapshot, and creation metadata are immutable on subcontract_daily_work_entries'
        USING ERRCODE = 'SDW99';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_sdwe_mutation
  ON public.subcontract_daily_work_entries;
CREATE TRIGGER trg_guard_sdwe_mutation
  BEFORE INSERT OR UPDATE OR DELETE ON public.subcontract_daily_work_entries
  FOR EACH ROW EXECUTE FUNCTION public.guard_subcontract_daily_work_entries_mutation();

-- ---------------------------------------------------------------------------
-- 3. Scope & Daily Entry Read RPC
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_subcontract_daily_entry_scope(
  p_work_order_no varchar,
  p_work_date date
)
RETURNS jsonb
LANGUAGE plpgsql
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
      WHERE pcei.estimate_id = v_final_ce.estimate_id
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
      WHERE pcei.estimate_id = v_final_ce.estimate_id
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
    ),
    entry_agg AS (
      SELECT
        e.subcontractor_id,
        e.subcontract_work_id,
        COALESCE(SUM(e.completed_qty) FILTER (WHERE e.work_date < p_work_date), 0)::numeric(18,4) AS before_qty,
        MAX(e.completed_qty) FILTER (WHERE e.work_date = p_work_date) AS on_date_qty,
        MAX(e.id::text) FILTER (WHERE e.work_date = p_work_date) AS entry_id,
        MAX(e.row_version) FILTER (WHERE e.work_date = p_work_date) AS row_version,
        MAX(e.unit_snapshot) FILTER (WHERE e.work_date = p_work_date) AS unit_snapshot,
        MAX(e.updated_by) FILTER (WHERE e.work_date = p_work_date) AS updated_by,
        MAX(e.updated_at) FILTER (WHERE e.work_date = p_work_date) AS updated_at
      FROM public.subcontract_daily_work_entries e
      WHERE e.work_order_no = v_wo
        AND e.work_date <= p_work_date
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
        'before_qty', COALESCE(ea.before_qty, 0)::numeric(18,4)::text,
        'on_date_qty', CASE
          WHEN ea.on_date_qty IS NULL THEN NULL
          ELSE ea.on_date_qty::numeric(18,4)::text
        END,
        'total_qty', (COALESCE(ea.before_qty, 0) + COALESCE(ea.on_date_qty, 0))::numeric(18,4)::text,
        'remaining_qty', (vs.approved_qty - (COALESCE(ea.before_qty, 0) + COALESCE(ea.on_date_qty, 0)))::numeric(18,4)::text,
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
    'can_write_scope', (v_has_final_ce AND v_project.status = 'Running' AND NOT v_has_active_break),
    'unavailable_reason', v_unavailable_reason,
    'unavailable_items', v_unavailable_items,
    'rows', v_rows
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. History Read RPC (paged newest-first with scope status indicator)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_subcontract_daily_work_history(
  p_work_order_no varchar,
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_subcontractor_id uuid DEFAULT NULL,
  p_subcontract_work_id uuid DEFAULT NULL,
  p_page integer DEFAULT 1,
  p_limit integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_project public.projects_master%ROWTYPE;
  v_wo varchar;
  v_page integer := GREATEST(COALESCE(p_page, 1), 1);
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset integer;

  v_total bigint := 0;
  v_rows jsonb := '[]'::jsonb;
  v_filters jsonb := '{}'::jsonb;
BEGIN
  IF p_work_order_no IS NULL OR btrim(p_work_order_no) = '' THEN
    RAISE EXCEPTION 'work_order_no is required' USING ERRCODE = 'SDW01';
  END IF;

  SELECT * INTO v_project
  FROM public.projects_master
  WHERE btrim(work_order_no) = btrim(p_work_order_no);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work order not found' USING ERRCODE = 'SDW04';
  END IF;

  v_wo := v_project.work_order_no;
  v_offset := (v_page - 1) * v_limit;

  SELECT COUNT(*) INTO v_total
  FROM public.subcontract_daily_work_entries e
  WHERE e.work_order_no = v_wo
    AND (p_date_from IS NULL OR e.work_date >= p_date_from)
    AND (p_date_to IS NULL OR e.work_date <= p_date_to)
    AND (p_subcontractor_id IS NULL OR e.subcontractor_id = p_subcontractor_id)
    AND (p_subcontract_work_id IS NULL OR e.subcontract_work_id = p_subcontract_work_id);

  -- History needs eligibility only. Use a date before any work entries so
  -- the shared scope calculation does not aggregate the full quantity history.
  WITH current_scope AS (
    SELECT subcontractor_id, subcontract_work_id, approved_qty
    FROM jsonb_to_recordset(
      public.get_subcontract_daily_entry_scope(v_wo, '-infinity'::date)->'rows'
    ) AS scope(subcontractor_id uuid, subcontract_work_id uuid, approved_qty numeric)
  ),
  paged_entries AS (
    SELECT
      e.id,
      e.work_order_no,
      e.work_date,
      e.subcontractor_id,
      sm.subcontractor_name,
      e.subcontract_work_id,
      swm.sub_head,
      swm.material_details,
      e.unit_snapshot,
      e.completed_qty,
      e.last_saved_cost_estimate_id,
      e.last_saved_cost_estimate_revision,
      e.created_by,
      COALESCE(u_crt.display_name, e.created_by) AS created_by_name,
      e.created_at,
      e.updated_by,
      COALESCE(u_upd.display_name, e.updated_by) AS updated_by_name,
      e.updated_at,
      e.row_version,
      (cs.subcontractor_id IS NOT NULL) AS in_current_scope,
      cs.approved_qty AS current_approved_qty
    FROM public.subcontract_daily_work_entries e
    JOIN public.subcontractor_master sm
      ON sm.id = e.subcontractor_id
    JOIN public.subcontract_work_master swm
      ON swm.id = e.subcontract_work_id
    LEFT JOIN public.authorised_users u_crt
      ON u_crt.mobile_number = e.created_by
    LEFT JOIN public.authorised_users u_upd
      ON u_upd.mobile_number = e.updated_by
    LEFT JOIN current_scope cs
      ON cs.subcontractor_id = e.subcontractor_id
     AND cs.subcontract_work_id = e.subcontract_work_id
    WHERE e.work_order_no = v_wo
      AND (p_date_from IS NULL OR e.work_date >= p_date_from)
      AND (p_date_to IS NULL OR e.work_date <= p_date_to)
      AND (p_subcontractor_id IS NULL OR e.subcontractor_id = p_subcontractor_id)
      AND (p_subcontract_work_id IS NULL OR e.subcontract_work_id = p_subcontract_work_id)
    ORDER BY e.work_date DESC, e.updated_at DESC, e.id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', pe.id,
      'work_order_no', pe.work_order_no,
      'work_date', pe.work_date,
      'subcontractor_id', pe.subcontractor_id,
      'subcontractor_name', pe.subcontractor_name,
      'subcontract_work_id', pe.subcontract_work_id,
      'sub_head', pe.sub_head,
      'material_details', pe.material_details,
      'unit', pe.unit_snapshot,
      'completed_qty', pe.completed_qty::numeric(18,4)::text,
      'last_saved_cost_estimate_id', pe.last_saved_cost_estimate_id,
      'last_saved_cost_estimate_revision', pe.last_saved_cost_estimate_revision,
      'created_by', pe.created_by,
      'created_by_name', pe.created_by_name,
      'created_at', pe.created_at,
      'updated_by', pe.updated_by,
      'updated_by_name', pe.updated_by_name,
      'updated_at', pe.updated_at,
      'row_version', pe.row_version,
      'in_current_scope', pe.in_current_scope,
      'current_approved_qty', CASE
        WHEN pe.current_approved_qty IS NULL THEN NULL
        ELSE pe.current_approved_qty::numeric(18,4)::text
      END
    )
  ), '[]'::jsonb)
  INTO v_rows
  FROM paged_entries pe;

  WITH distinct_contractors AS (
    SELECT DISTINCT e.subcontractor_id, sm.subcontractor_name
    FROM public.subcontract_daily_work_entries e
    JOIN public.subcontractor_master sm ON sm.id = e.subcontractor_id
    WHERE e.work_order_no = v_wo
  ),
  distinct_works AS (
    SELECT DISTINCT e.subcontract_work_id, swm.sub_head, swm.material_details, swm.unit
    FROM public.subcontract_daily_work_entries e
    JOIN public.subcontract_work_master swm ON swm.id = e.subcontract_work_id
    WHERE e.work_order_no = v_wo
  )
  SELECT jsonb_build_object(
    'contractors', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'subcontractor_id', dc.subcontractor_id,
          'subcontractor_name', dc.subcontractor_name
        ) ORDER BY dc.subcontractor_name, dc.subcontractor_id
      ) FROM distinct_contractors dc
    ), '[]'::jsonb),
    'works', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'subcontract_work_id', dw.subcontract_work_id,
          'sub_head', dw.sub_head,
          'material_details', dw.material_details,
          'unit', dw.unit
        ) ORDER BY dw.sub_head, dw.material_details, dw.subcontract_work_id
      ) FROM distinct_works dw
    ), '[]'::jsonb)
  ) INTO v_filters;

  RETURN jsonb_build_object(
    'work_order_no', v_wo,
    'rows', v_rows,
    'filter_options', v_filters,
    'pagination', jsonb_build_object(
      'page', v_page,
      'limit', v_limit,
      'total', v_total,
      'totalPages', GREATEST(1, CEIL(v_total::numeric / v_limit)::integer)
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Transactional Save RPC
-- ---------------------------------------------------------------------------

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
  v_latest_ce public.project_cost_estimates%ROWTYPE;
  v_has_final_ce boolean := false;
  v_has_latest_ce boolean := false;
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
  v_is_invalid_work boolean;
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

  -- Resolve latest Final Approved Cost Estimate under locks.
  SELECT * INTO v_final_ce
  FROM public.project_cost_estimates
  WHERE btrim(work_order_no) = btrim(v_wo)
    AND estimate_status = 'Final Approved'
  ORDER BY estimate_revision DESC, updated_at DESC
  LIMIT 1;
  v_has_final_ce := FOUND;

  IF NOT v_has_final_ce THEN
    SELECT * INTO v_latest_ce
    FROM public.project_cost_estimates
    WHERE btrim(work_order_no) = btrim(v_wo)
      AND estimate_status NOT IN ('Rejected by ZO', 'Rejected by HO')
    ORDER BY estimate_revision DESC, updated_at DESC
    LIMIT 1;
    v_has_latest_ce := FOUND;

    IF v_has_latest_ce AND v_latest_ce.estimate_status = 'Estimate Reopened' THEN
      RAISE EXCEPTION 'Cost Estimate is currently reopened; quantity edits are suspended until Final Approved.'
        USING ERRCODE = 'SDW08';
    END IF;
    RAISE EXCEPTION 'No Final Approved Cost Estimate exists for this Work Order.'
      USING ERRCODE = 'SDW09';
  END IF;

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

    -- Check if work item has broken/missing contribution links on the active CE.
    SELECT EXISTS (
      SELECT 1
      FROM public.project_cost_estimate_items pcei
      LEFT JOIN public.cost_estimate_subcontract_contributions cesc
        ON cesc.cost_estimate_item_id = pcei.item_id
      LEFT JOIN public.project_subcontract_estimate_lines psel
        ON psel.line_id = cesc.subcontract_estimate_line_id
      LEFT JOIN public.project_subcontract_estimates pse
        ON pse.subcontract_estimate_id = psel.subcontract_estimate_id
      WHERE pcei.estimate_id = v_final_ce.estimate_id
        AND pcei.source_type = 'SUBCONTRACT_ESTIMATE'
        AND pcei.subcontract_work_id = v_subcontract_work_id
      GROUP BY pcei.item_id, pcei.qty, pcei.amount, pcei.subcontract_work_id
      HAVING (COUNT(cesc.contribution_id) = 0 AND (pcei.qty <> 0 OR pcei.amount <> 0))
          OR COUNT(cesc.contribution_id) FILTER (
            WHERE psel.line_id IS NOT NULL
              AND psel.final_approved_revision IS NOT NULL
              AND btrim(pse.work_order_no) = btrim(v_wo)
              AND psel.subcontract_work_id = pcei.subcontract_work_id
          ) <> COUNT(cesc.contribution_id)
    ) INTO v_is_invalid_work;

    IF v_is_invalid_work THEN
      RAISE EXCEPTION 'Subcontract work item % lacks valid Cost Estimate contribution links.', v_subcontract_work_id
        USING ERRCODE = 'SDW11';
    END IF;

    -- Verify positive eligible scope for this (contractor, work) and read Work Master unit.
    SELECT
      round(SUM(cesc.qty_contribution), 4)::numeric(18,4),
      MAX(swm.unit)
    INTO v_approved_qty, v_scope_unit
    FROM public.project_cost_estimate_items pcei
    JOIN public.cost_estimate_subcontract_contributions cesc
      ON cesc.cost_estimate_item_id = pcei.item_id
    JOIN public.project_subcontract_estimate_lines psel
      ON psel.line_id = cesc.subcontract_estimate_line_id
    JOIN public.project_subcontract_estimates pse
      ON pse.subcontract_estimate_id = psel.subcontract_estimate_id
    JOIN public.subcontract_work_master swm
      ON swm.id = psel.subcontract_work_id
    WHERE pcei.estimate_id = v_final_ce.estimate_id
      AND pcei.source_type = 'SUBCONTRACT_ESTIMATE'
      AND pcei.subcontract_work_id = v_subcontract_work_id
      AND psel.subcontractor_id = v_subcontractor_id
      AND psel.subcontract_work_id = v_subcontract_work_id
      AND psel.final_approved_revision IS NOT NULL
      AND btrim(pse.work_order_no) = btrim(v_wo);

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

    IF v_expected_version IS NULL THEN
      IF NOT FOUND THEN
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
      IF NOT FOUND THEN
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

-- ---------------------------------------------------------------------------
-- 6. Function Privileges & Schema Cache Reload
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.lock_subcontract_daily_work_on_break_activation() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.guard_subcontract_daily_work_entries_mutation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_subcontract_daily_work_entries_mutation() TO service_role;

REVOKE ALL ON FUNCTION public.get_subcontract_daily_entry_scope(varchar, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_subcontract_daily_entry_scope(varchar, date) TO service_role;

REVOKE ALL ON FUNCTION public.get_subcontract_daily_work_history(varchar, date, date, uuid, uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_subcontract_daily_work_history(varchar, date, date, uuid, uuid, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.save_subcontract_daily_work_entries(varchar, date, uuid, integer, jsonb, varchar) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_subcontract_daily_work_entries(varchar, date, uuid, integer, jsonb, varchar) TO service_role;

NOTIFY pgrst, 'reload schema';
