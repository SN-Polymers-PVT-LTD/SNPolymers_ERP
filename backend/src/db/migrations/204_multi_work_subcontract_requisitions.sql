-- Multi-work subcontract requisitions, approval, and payment settlement.

-- Store work-level allocations under one requisition without rewriting historical requests.
-- Workflow RPCs own writes. The application roles cannot write allocations directly.
CREATE TABLE public.subcontract_requisition_work_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requisition_id uuid NOT NULL REFERENCES public.requisitions (requisition_id),
  subcontract_work_id uuid NOT NULL REFERENCES public.subcontract_work_master (id),
  requested_amount numeric(18,2) NOT NULL,
  approved_amount numeric(18,2),
  paid_amount numeric(18,2),
  measurement jsonb,
  CONSTRAINT uq_subcontract_requisition_work_line UNIQUE (requisition_id, subcontract_work_id),
  CONSTRAINT ck_subcontract_requisition_work_requested CHECK (
    requested_amount > 0 AND requested_amount <> 'NaN'::numeric
  ),
  CONSTRAINT ck_subcontract_requisition_work_approved CHECK (
    approved_amount IS NULL OR approved_amount BETWEEN 0 AND requested_amount
  ),
  CONSTRAINT ck_subcontract_requisition_work_paid CHECK (
    paid_amount IS NULL OR (
      approved_amount IS NOT NULL AND paid_amount BETWEEN 0 AND approved_amount
    )
  ),
  CONSTRAINT ck_subcontract_requisition_work_measurement CHECK (
    measurement IS NULL OR jsonb_typeof(measurement) = 'object'
  )
);

ALTER TABLE public.subcontract_requisition_work_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.subcontract_requisition_work_lines FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.subcontract_requisition_work_lines TO service_role;

CREATE FUNCTION public.create_multi_work_subcontract_requisition(
  p_requester_user_id varchar, p_work_order_no varchar, p_estimate_no varchar,
  p_estimate_amount numeric, p_state varchar, p_district varchar, p_area_code varchar,
  p_department varchar, p_site_details text, p_requisition_no varchar,
  p_material_main_head varchar, p_requisition_pdf_url text, p_original_filename varchar,
  p_requisition_amount numeric, p_gst_bill public.gst_bill_enum, p_gst_bill_pdf_url text,
  p_bank_details text, p_expen_head_remarks text, p_requisition_status public.requisition_status_enum,
  p_created_by varchar, p_material_sub_head varchar DEFAULT NULL,
  p_material_details varchar DEFAULT NULL, p_beneficiary_id uuid DEFAULT NULL,
  p_beneficiary_name varchar DEFAULT NULL, p_beneficiary_ac_no varchar DEFAULT NULL,
  p_beneficiary_ifsc varchar DEFAULT NULL, p_beneficiary_bank_name varchar DEFAULT NULL,
  p_beneficiary_bank_id uuid DEFAULT NULL, p_zo_user_id varchar DEFAULT NULL,
  p_requisition_pdf_attachment_id uuid DEFAULT NULL, p_gst_bill_pdf_attachment_id uuid DEFAULT NULL,
  p_subcontractor_id uuid DEFAULT NULL, p_work_lines jsonb DEFAULT NULL,
  p_work_period_from date DEFAULT NULL, p_work_period_to date DEFAULT NULL
) RETURNS public.requisitions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_header public.requisitions;
  v_estimate_id uuid;
  v_line record;
  v_progress jsonb;
  v_total numeric;
  v_first_work uuid;
  v_line_count integer;
  v_distinct_work_count integer;
BEGIN
  IF p_material_main_head IS DISTINCT FROM 'Sub Contractor'
     OR p_requisition_status IS DISTINCT FROM 'Pending'
     OR p_subcontractor_id IS NULL
     OR jsonb_typeof(p_work_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Select a subcontractor and valid work lines.' USING ERRCODE = 'SDW15';
  END IF;
  IF jsonb_array_length(p_work_lines) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Select between 1 and 100 subcontract works.' USING ERRCODE = 'SDW15';
  END IF;
  IF EXISTS (
    SELECT FROM jsonb_to_recordset(p_work_lines)
      AS l(subcontract_work_id uuid, requested_amount numeric, claimed_work_qty numeric)
    WHERE l.subcontract_work_id IS NULL OR l.requested_amount IS NULL
      OR NOT (l.requested_amount > 0 AND l.requested_amount < 10000000000000000)
      OR scale(l.requested_amount) > 2
      OR (l.claimed_work_qty IS NOT NULL AND (
        NOT (l.claimed_work_qty >= 0 AND l.claimed_work_qty < 100000000000000)
        OR scale(l.claimed_work_qty) > 4
      ))
  ) THEN
    RAISE EXCEPTION 'Each work requires a valid amount and optional claimed quantity.' USING ERRCODE = 'SDW15';
  END IF;
  SELECT count(*), count(DISTINCT l.subcontract_work_id), sum(l.requested_amount),
         (array_agg(l.subcontract_work_id ORDER BY l.subcontract_work_id))[1]
  INTO v_line_count, v_distinct_work_count, v_total, v_first_work
  FROM jsonb_to_recordset(p_work_lines) AS l(subcontract_work_id uuid, requested_amount numeric);
  IF v_line_count <> v_distinct_work_count OR v_total IS DISTINCT FROM p_requisition_amount
     OR v_total >= 10000000000000000 THEN
    RAISE EXCEPTION 'Work lines must be unique and add up to the requisition amount.' USING ERRCODE = 'SDW15';
  END IF;
  -- Consistent lock order across work scopes before taking the Cost Estimate row lock.
  FOR v_line IN
    SELECT subcontract_work_id FROM jsonb_to_recordset(p_work_lines) AS l(subcontract_work_id uuid)
    ORDER BY subcontract_work_id
  LOOP
    PERFORM public.lock_subcontract_financial_scopes(p_work_order_no, p_subcontractor_id, v_line.subcontract_work_id);
  END LOOP;
  SELECT estimate_id INTO v_estimate_id
  FROM public.project_cost_estimates
  WHERE work_order_no = btrim(p_work_order_no) AND estimate_status = 'Final Approved'
  ORDER BY estimate_revision DESC LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No Final Approved cost estimate found for this Work Order.' USING ERRCODE = 'EST01';
  END IF;

  -- Reuse attachment, beneficiary and parent validation from the existing transactional RPC.
  v_header := public._create_subcontract_requisition_measured_core(
    p_requester_user_id, p_work_order_no, p_estimate_no, p_estimate_amount,
    p_state, p_district, p_area_code, p_department,
    p_site_details, p_requisition_no, p_material_main_head, p_requisition_pdf_url,
    p_original_filename, p_requisition_amount, p_gst_bill, p_gst_bill_pdf_url,
    p_bank_details, p_expen_head_remarks, p_requisition_status, p_created_by,
    p_material_sub_head, p_material_details, p_beneficiary_id, p_beneficiary_name,
    p_beneficiary_ac_no, p_beneficiary_ifsc, p_beneficiary_bank_name, p_beneficiary_bank_id,
    p_zo_user_id, p_requisition_pdf_attachment_id, p_gst_bill_pdf_attachment_id, p_subcontractor_id,
    v_first_work, p_work_period_from, p_work_period_to, NULL
  );

  FOR v_line IN
    SELECT * FROM jsonb_to_recordset(p_work_lines)
      AS l(subcontract_work_id uuid, requested_amount numeric, claimed_work_qty numeric)
  LOOP
    IF NOT EXISTS (
      SELECT FROM public.subcontract_work_master WHERE id = v_line.subcontract_work_id AND is_active
    ) THEN
      RAISE EXCEPTION 'Selected subcontract work does not exist or is inactive.' USING ERRCODE = 'P4B72';
    END IF;
    v_progress := public.get_subcontract_requisition_progress(
      p_work_order_no, p_subcontractor_id, v_line.subcontract_work_id, p_work_period_from, p_work_period_to
    );
    IF v_progress->>'approved_qty' IS NULL THEN
      RAISE EXCEPTION 'Selected subcontract work is outside the approved estimate scope.' USING ERRCODE = 'P6F01';
    END IF;
    INSERT INTO public.subcontract_requisition_work_lines
      (requisition_id, subcontract_work_id, requested_amount, measurement)
    VALUES (
      v_header.requisition_id, v_line.subcontract_work_id, v_line.requested_amount,
      v_progress || jsonb_build_object(
        'work_period_from', p_work_period_from,
        'work_period_to', p_work_period_to,
        'claimed_work_qty', v_line.claimed_work_qty::numeric(18,4)::text,
        'captured_at', statement_timestamp()
      )
    );
  END LOOP;
  RETURN v_header;
END;
$$;

-- Keep the writer internal until the work-level approval and settlement paths are connected.
REVOKE ALL ON FUNCTION public.create_multi_work_subcontract_requisition(varchar, varchar, varchar, numeric, varchar, varchar, varchar, varchar, text, varchar, varchar, text, varchar, numeric, public.gst_bill_enum, text, text, text, public.requisition_status_enum, varchar, varchar, varchar, uuid, varchar, varchar, varchar, varchar, uuid, varchar, uuid, uuid, uuid, jsonb, date, date)
  FROM PUBLIC, anon, authenticated, service_role;

-- Internal allocation transactions. Keep them inaccessible to the API until
-- the review and payment routes submit the work allocations.
CREATE FUNCTION public.apply_subcontract_requisition_work_allocations(
  p_requisition_id uuid,
  p_amounts jsonb,
  p_actor varchar,
  p_phase text
) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_req public.requisitions;
  v_line record;
  v_capacity record;
  v_count integer;
  v_total numeric := 0;
BEGIN
  SELECT * INTO v_req FROM public.requisitions WHERE requisition_id = p_requisition_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Requisition not found.' USING ERRCODE = 'P0002';
  END IF;
  IF p_phase IS NULL OR p_phase NOT IN ('approve', 'settle')
     OR v_req.material_main_head IS DISTINCT FROM 'Sub Contractor'
     OR v_req.subcontractor_id IS NULL
     OR jsonb_typeof(p_amounts) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid subcontract work allocation.' USING ERRCODE = 'SDW15';
  END IF;
  IF (p_phase = 'approve' AND v_req.requisition_status NOT IN ('Pending', 'Hold'))
     OR (p_phase = 'settle' AND v_req.requisition_status <> 'Approved') THEN
    RAISE EXCEPTION 'Requisition cannot accept allocations in its current status.' USING ERRCODE = 'STA01';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.subcontract_requisition_work_lines WHERE requisition_id = p_requisition_id;
  IF v_count = 0 OR v_count <> (SELECT count(*) FROM jsonb_object_keys(p_amounts)) THEN
    RAISE EXCEPTION 'Confirm an amount for every requisition work line.' USING ERRCODE = 'SDW15';
  END IF;

  FOR v_line IN
    SELECT subcontract_work_id FROM public.subcontract_requisition_work_lines
    WHERE requisition_id = p_requisition_id ORDER BY subcontract_work_id
  LOOP
    PERFORM public.lock_subcontract_financial_scopes(v_req.work_order_no, v_req.subcontractor_id, v_line.subcontract_work_id);
  END LOOP;
  IF p_phase = 'approve' THEN
    PERFORM 1 FROM public.project_cost_estimates
    WHERE work_order_no = v_req.work_order_no AND estimate_status = 'Final Approved'
    ORDER BY estimate_revision DESC LIMIT 1 FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No Final Approved cost estimate found for this Work Order.' USING ERRCODE = 'EST01';
    END IF;
  END IF;

  FOR v_line IN
    SELECT l.*, w.sub_head, w.material_details,
           CASE WHEN p_amounts->>l.id::text ~ '^\d{1,16}(\.\d{1,2})?$'
                THEN (p_amounts->>l.id::text)::numeric END AS allocated
    FROM public.subcontract_requisition_work_lines l
    JOIN public.subcontract_work_master w ON w.id = l.subcontract_work_id
    WHERE l.requisition_id = p_requisition_id ORDER BY l.subcontract_work_id
  LOOP
    IF v_line.allocated IS NULL
       OR (p_phase = 'approve' AND (v_line.approved_amount IS NOT NULL OR v_line.allocated > v_line.requested_amount))
       OR (p_phase = 'settle' AND (v_line.paid_amount IS NOT NULL OR v_line.approved_amount IS NULL
                                 OR v_line.allocated > v_line.approved_amount)) THEN
      RAISE EXCEPTION 'Invalid amount for subcontract work %.', v_line.sub_head USING ERRCODE = 'SDW15';
    END IF;

    IF p_phase = 'approve' THEN
      SELECT * INTO v_capacity FROM public.get_subcontract_finance_capacity(
        v_req.work_order_no, v_req.subcontractor_id, v_line.subcontract_work_id
      );
      IF v_line.allocated > 0 AND v_line.allocated > v_capacity.effective_available_capacity THEN
        RAISE EXCEPTION 'Approval exceeds available capacity for subcontract work %.', v_line.sub_head USING ERRCODE = 'P6F04';
      END IF;
      UPDATE public.subcontract_requisition_work_lines SET approved_amount = v_line.allocated WHERE id = v_line.id;
    ELSE
      UPDATE public.subcontract_requisition_work_lines SET paid_amount = v_line.allocated WHERE id = v_line.id;
      UPDATE public.subcontractor_ledger
      SET settlement_status = CASE WHEN v_line.allocated = 0 THEN 'RELEASED' ELSE 'SETTLED' END,
          settled_at = now(), settled_by = p_actor
      WHERE reference_type = 'REQUISITION' AND reference_id = v_line.id
        AND transaction_type = 'REQUISITION_APPROVAL' AND settlement_status = 'RESERVED';
      IF v_line.approved_amount > 0 AND NOT FOUND THEN
        RAISE EXCEPTION 'Work reservation is missing or already settled.' USING ERRCODE = 'STA01';
      END IF;
    END IF;

    -- Work-line UUIDs give each event an independent idempotency key while
    -- keeping the existing work-level capacity queries authoritative.
    IF v_line.allocated > 0 THEN
      INSERT INTO public.subcontractor_ledger (
        work_order_no, material_main_head, material_sub_head, material_details, transaction_type,
        reference_type, reference_id, amount, created_by, settlement_status, settled_at,
        settled_by, subcontractor_id, subcontract_work_id
      ) VALUES (
        v_req.work_order_no, 'Sub Contractor', v_line.sub_head, v_line.material_details,
        CASE WHEN p_phase = 'approve' THEN 'REQUISITION_APPROVAL' ELSE 'REQUISITION_PAYMENT' END,
        'REQUISITION', v_line.id, -v_line.allocated, p_actor,
        CASE WHEN p_phase = 'approve' THEN 'RESERVED' ELSE 'SETTLED' END,
        CASE WHEN p_phase = 'settle' THEN now() END,
        CASE WHEN p_phase = 'settle' THEN p_actor END,
        v_req.subcontractor_id, v_line.subcontract_work_id
      );
    END IF;

    IF p_phase = 'settle' AND v_line.allocated < v_line.approved_amount THEN
      INSERT INTO public.subcontractor_ledger (
        work_order_no, material_main_head, material_sub_head, material_details, transaction_type,
        reference_type, reference_id, amount, created_by, settlement_status, subcontractor_id, subcontract_work_id
      ) VALUES (
        v_req.work_order_no, 'Sub Contractor', v_line.sub_head, v_line.material_details, 'REQUISITION_RELEASE',
        'REQUISITION', v_line.id, v_line.approved_amount - v_line.allocated,
        p_actor, 'RELEASED', v_req.subcontractor_id, v_line.subcontract_work_id
      );
    END IF;
    v_total := v_total + v_line.allocated;
  END LOOP;

  IF p_phase = 'approve' AND (v_total <= 0 OR v_total > v_req.requisition_amount) THEN
    RAISE EXCEPTION 'Approval total is outside the requested amount.' USING ERRCODE = 'SDW15';
  END IF;
  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_subcontract_requisition_work_allocations(uuid, jsonb, varchar, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Keep work-level ledger entries searchable and linked by the parent requisition number.
CREATE OR REPLACE FUNCTION public.get_canonical_subcontractor_ledger_entries(
  p_subcontractor_id uuid DEFAULT NULL,
  p_work_order_no varchar DEFAULT NULL,
  p_subcontract_work_id uuid DEFAULT NULL,
  p_search varchar DEFAULT NULL,
  p_date_from timestamptz DEFAULT NULL,
  p_date_to timestamptz DEFAULT NULL
) RETURNS TABLE(
  entry jsonb,
  scope_opening_balance numeric,
  scope_closing_balance numeric
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH scoped AS (
    SELECT
      l.ledger_id,
      l.work_order_no,
      l.material_main_head,
      l.material_sub_head,
      l.material_details AS legacy_material_details,
      l.transaction_type,
      l.reference_type,
      COALESCE(wl.requisition_id, l.reference_id) AS reference_id,
      l.amount,
      l.created_at,
      l.created_by,
      l.settlement_status,
      l.settled_at,
      l.settled_by,
      l.subcontractor_id,
      l.subcontract_work_id,
      sm.subcontractor_name,
      swm.sub_head,
      swm.material_details,
      swm.unit,
      pm.site_details,
      pm.department,
      req.requisition_no,
      COALESCE(wl.requested_amount, req.requisition_amount) AS requisition_amount,
      COALESCE(wl.approved_amount, req.approved_amount) AS approved_amount,
      req.requisition_status,
      COALESCE(req.remarks_approved_authority, req.expen_head_remarks) AS req_remarks
    FROM public.subcontractor_ledger l
    JOIN public.subcontractor_master sm ON sm.id = l.subcontractor_id
    LEFT JOIN public.subcontract_work_master swm ON swm.id = l.subcontract_work_id
    LEFT JOIN public.projects_master pm ON pm.work_order_no = l.work_order_no
    LEFT JOIN public.subcontract_requisition_work_lines wl
      ON l.reference_type = 'REQUISITION' AND wl.id = l.reference_id
    LEFT JOIN public.requisitions req
      ON l.reference_type = 'REQUISITION' AND req.requisition_id = COALESCE(wl.requisition_id, l.reference_id)
    WHERE l.ledger_visible = true
      AND (p_subcontractor_id IS NULL OR l.subcontractor_id = p_subcontractor_id)
      AND (p_work_order_no IS NULL OR l.work_order_no = trim(p_work_order_no))
      AND (p_subcontract_work_id IS NULL OR l.subcontract_work_id = p_subcontract_work_id)
  ),
  full_window AS (
    SELECT
      s.*,
      SUM(CASE WHEN s.amount < 0 THEN abs(s.amount) ELSE 0 END) OVER (
        PARTITION BY s.subcontractor_id, s.work_order_no, COALESCE(s.subcontract_work_id, '00000000-0000-0000-0000-000000000000'::uuid)
        ORDER BY s.created_at, s.ledger_id
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      ) AS cumulative_paid
    FROM scoped s
  ),
  filtered AS (
    SELECT *
    FROM full_window
    WHERE (p_date_from IS NULL OR created_at >= p_date_from)
      AND (p_date_to IS NULL OR created_at <= p_date_to)
      AND (
        p_search IS NULL
        OR subcontractor_name ILIKE '%' || trim(p_search) || '%'
        OR COALESCE(sub_head, material_sub_head) ILIKE '%' || trim(p_search) || '%'
        OR COALESCE(material_details, legacy_material_details) ILIKE '%' || trim(p_search) || '%'
        OR work_order_no ILIKE '%' || trim(p_search) || '%'
        OR requisition_no ILIKE '%' || trim(p_search) || '%'
      )
  ),
  bounds AS (
    SELECT
      subcontractor_id,
      work_order_no,
      COALESCE(subcontract_work_id, '00000000-0000-0000-0000-000000000000'::uuid) AS sw_id,
      COALESCE(SUM(CASE WHEN amount < 0 THEN abs(amount) ELSE 0 END) FILTER (WHERE p_date_from IS NOT NULL AND created_at < p_date_from), 0)::numeric AS opening_balance,
      COALESCE((array_agg(cumulative_paid ORDER BY created_at DESC, ledger_id DESC))[1], 0)::numeric AS closing_balance
    FROM full_window
    WHERE (p_date_to IS NULL OR created_at <= p_date_to)
    GROUP BY subcontractor_id, work_order_no, COALESCE(subcontract_work_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  SELECT
    to_jsonb(f) - 'cumulative_paid' || jsonb_build_object(
      'paid_amount', CASE WHEN f.amount < 0 THEN abs(f.amount) ELSE 0 END,
      'cumulative_paid', f.cumulative_paid,
      'scope_running_balance', f.cumulative_paid,
      'credit_amount', CASE WHEN f.amount > 0 THEN f.amount ELSE 0 END,
      'debit_amount', CASE WHEN f.amount < 0 THEN abs(f.amount) ELSE 0 END,
      'remarks', COALESCE(f.req_remarks, f.legacy_material_details)
    ) AS entry,
    b.opening_balance AS scope_opening_balance,
    b.closing_balance AS scope_closing_balance
  FROM filtered f
  JOIN bounds b
    ON b.subcontractor_id = f.subcontractor_id
   AND b.work_order_no = f.work_order_no
   AND b.sw_id = COALESCE(f.subcontract_work_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ORDER BY f.created_at DESC, f.ledger_id DESC;
$$;

REVOKE ALL ON FUNCTION public.get_canonical_subcontractor_ledger_entries(uuid, varchar, uuid, varchar, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_canonical_subcontractor_ledger_entries(uuid, varchar, uuid, varchar, timestamptz, timestamptz) TO service_role;

-- Pay the combined requisition from Zonal Office balance in one transaction.
CREATE OR REPLACE FUNCTION public.select_zo_balance_payment_transact(
  p_requisition_id uuid, p_actioned_by varchar
) RETURNS public.requisitions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_req public.requisitions; v_balance numeric; v_allocations jsonb;
BEGIN
  SELECT * INTO v_req FROM public.requisitions WHERE requisition_id = p_requisition_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Requisition not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_req.requisition_status <> 'Approved' THEN
    RAISE EXCEPTION 'Only Approved requisitions can select a payment route. Current status: %', v_req.requisition_status USING ERRCODE = 'STA01';
  END IF;
  IF v_req.payment_destination IS NOT NULL THEN
    RAISE EXCEPTION 'This requisition has already selected a payment route (%).', v_req.payment_destination USING ERRCODE = 'RTE01';
  END IF;
  SELECT available_balance INTO v_balance FROM public.zo_balances WHERE zo_user_id = v_req.zo_user_id FOR UPDATE;
  IF NOT FOUND OR v_balance < v_req.approved_amount THEN
    RAISE EXCEPTION 'Insufficient available Zonal Office balance.' USING ERRCODE = 'BAL01';
  END IF;
  UPDATE public.zo_balances SET available_balance = available_balance - v_req.approved_amount, updated_at = now()
  WHERE zo_user_id = v_req.zo_user_id;
  INSERT INTO public.zo_fund_ledger (zo_user_id, transaction_type, reference_type, reference_id, amount, work_order_no, created_by)
  VALUES (v_req.zo_user_id, 'REQUISITION_APPROVAL', 'REQUISITION', p_requisition_id, -v_req.approved_amount, v_req.work_order_no, p_actioned_by);
  UPDATE public.requisitions SET payment_destination = 'ZO_BALANCE', payment_status = 'PAID', paid_amount = approved_amount,
    payment_date = now(), updated_at = now() WHERE requisition_id = p_requisition_id RETURNING * INTO v_req;
  SELECT jsonb_object_agg(id, approved_amount) INTO v_allocations
  FROM public.subcontract_requisition_work_lines WHERE requisition_id = p_requisition_id;
  IF v_allocations IS NULL THEN
    PERFORM public.mark_subcontractor_requisition_settled(v_req.requisition_id, v_req.payment_date, p_actioned_by);
    PERFORM public.record_subcontractor_payment(v_req.requisition_id, v_req.paid_amount, v_req.payment_date, p_actioned_by);
  ELSIF public.apply_subcontract_requisition_work_allocations(
    p_requisition_id, v_allocations, p_actioned_by, 'settle'
  ) IS DISTINCT FROM v_req.paid_amount THEN
    RAISE EXCEPTION 'Work payments do not match the Zonal Office debit.' USING ERRCODE = 'SDW15';
  END IF;
  RETURN v_req;
END;
$$;

-- Settle per-work allocations within the existing Accounts transition.
CREATE OR REPLACE FUNCTION public.sync_payment_requisition_execution_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_req public.requisitions; v_status varchar; v_paid numeric := 0; v_release numeric := 0; v_split jsonb; v_context jsonb;
BEGIN
  IF NEW.source_requisition_id IS NULL OR NEW.requisition_status IS NOT DISTINCT FROM OLD.requisition_status THEN RETURN NEW; END IF;
  SELECT * INTO v_req FROM public.requisitions WHERE requisition_id = NEW.source_requisition_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment Requisition source link is invalid.' USING ERRCODE = 'STA11'; END IF;
  IF v_req.accounts_line_item_id IS DISTINCT FROM NEW.id THEN RAISE EXCEPTION 'Payment Requisition Accounts lineage is stale.' USING ERRCODE = 'STA11'; END IF;
  v_status := CASE NEW.requisition_status
    WHEN 'Pending HO Review' THEN 'PENDING_HO_REVIEW' WHEN 'Pending Review' THEN 'PENDING_REVIEW'
    WHEN 'On Hold' THEN 'ON_HOLD' WHEN 'Returned for Correction' THEN 'RETURNED_FOR_CORRECTION'
    WHEN 'Rejected' THEN 'REJECTED' WHEN 'Approved' THEN 'PAID'
    WHEN 'Partially Approved' THEN 'PARTIALLY_PAID' ELSE 'ACCOUNTS_DRAFT' END;
  IF NEW.requisition_status IN ('Approved', 'Partially Approved') THEN v_paid := COALESCE(NEW.ho_pass_amount, 0); END IF;
  IF NEW.requisition_status = 'Rejected' THEN v_release := COALESCE(v_req.approved_amount, 0);
  ELSIF NEW.requisition_status = 'Partially Approved' THEN v_release := GREATEST(COALESCE(v_req.approved_amount, 0) - v_paid, 0); END IF;
  IF EXISTS (
    SELECT FROM public.subcontract_requisition_work_lines WHERE requisition_id = v_req.requisition_id
  ) THEN
    IF NEW.requisition_status IN ('Approved', 'Partially Approved', 'Rejected') THEN
      IF NEW.requisition_status = 'Partially Approved' THEN
        v_context := NULLIF(current_setting('app.subcontract_accounts_split', true), '')::jsonb;
        IF v_context->>'item_id' IS DISTINCT FROM NEW.id::text THEN
          RAISE EXCEPTION 'Confirm the partial payment amount for each subcontract work.' USING ERRCODE = 'SDW15';
        END IF;
        v_split := v_context->'amounts';
      ELSE
        SELECT jsonb_object_agg(id, CASE WHEN NEW.requisition_status = 'Rejected' THEN 0 ELSE approved_amount END)
        INTO v_split FROM public.subcontract_requisition_work_lines WHERE requisition_id = v_req.requisition_id;
      END IF;
      IF public.apply_subcontract_requisition_work_allocations(
        v_req.requisition_id, v_split, COALESCE(NEW.ho_actioned_by, 'SYSTEM'), 'settle'
      ) IS DISTINCT FROM v_paid THEN
        RAISE EXCEPTION 'Work payments must add up to the HO passed amount.' USING ERRCODE = 'SDW15';
      END IF;
    END IF;
  ELSE
    IF NEW.requisition_status IN ('Approved', 'Partially Approved') THEN
      PERFORM public.mark_subcontractor_requisition_settled(v_req.requisition_id, COALESCE(NEW.ho_actioned_at, now()), NEW.ho_actioned_by);
    END IF;
    IF v_release > 0 THEN
      PERFORM public.release_requisition_commitment_transact(v_req.requisition_id, v_release, COALESCE(NEW.ho_actioned_by, 'SYSTEM'));
    END IF;
  END IF;
  UPDATE public.requisitions SET payment_status = v_status, paid_amount = v_paid,
    payment_date = CASE WHEN v_status IN ('PAID', 'PARTIALLY_PAID') THEN COALESCE(NEW.ho_actioned_at, now()) ELSE NULL END,
    updated_at = now() WHERE requisition_id = v_req.requisition_id;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_subcontractor_requisition_payment()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_req public.requisitions;
BEGIN
  IF NEW.source_requisition_id IS NULL
     OR NEW.requisition_status IS NOT DISTINCT FROM OLD.requisition_status
     OR NEW.requisition_status NOT IN ('Approved', 'Partially Approved') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_req FROM public.requisitions
  WHERE requisition_id = NEW.source_requisition_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment Requisition source link is invalid.' USING ERRCODE = 'STA11'; END IF;
  IF v_req.accounts_line_item_id IS DISTINCT FROM NEW.id THEN
    RAISE EXCEPTION 'Payment Requisition Accounts lineage is stale.' USING ERRCODE = 'STA11';
  END IF;

  IF EXISTS (
    SELECT FROM public.subcontract_requisition_work_lines WHERE requisition_id = v_req.requisition_id
  ) THEN
    RETURN NEW;
  END IF;

  PERFORM public.record_subcontractor_payment(
    v_req.requisition_id, COALESCE(NEW.ho_pass_amount, 0),
    COALESCE(NEW.ho_actioned_at, now()), NEW.ho_actioned_by
  );
  RETURN NEW;
END;
$$;


-- Carry the confirmed split into the existing Accounts bank-debit transaction.
CREATE FUNCTION public.approve_acct_subcontract_work_split(
  p_line_item_id uuid, p_ho_pass_amount numeric, p_actioned_by varchar,
  p_work_amounts jsonb, p_ho_remarks text DEFAULT NULL
) RETURNS public.acct_requisition_line_items
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_item public.acct_requisition_line_items;
  v_previous text := current_setting('app.subcontract_accounts_split', true);
BEGIN
  IF jsonb_typeof(p_work_amounts) IS DISTINCT FROM 'object' OR NOT EXISTS (
    SELECT FROM public.acct_requisition_line_items i
    JOIN public.subcontract_requisition_work_lines w ON w.requisition_id = i.source_requisition_id
    WHERE i.id = p_line_item_id
  ) THEN
    RAISE EXCEPTION 'Invalid subcontract work split.' USING ERRCODE = 'SDW15';
  END IF;
  PERFORM set_config('app.subcontract_accounts_split', jsonb_build_object(
    'item_id', p_line_item_id, 'amounts', p_work_amounts
  )::text, true);
  v_item := public.approve_acct_line_item_transact(
    p_line_item_id, 'Partially Approved', p_ho_pass_amount, p_actioned_by, p_ho_remarks
  );
  PERFORM set_config('app.subcontract_accounts_split', COALESCE(v_previous, ''), true);
  RETURN v_item;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_acct_subcontract_work_split(uuid, numeric, varchar, jsonb, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_acct_subcontract_work_split(uuid, numeric, varchar, jsonb, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.release_requisition_commitment_transact(
  p_requisition_id uuid, p_release_amount numeric, p_actioned_by varchar
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_req public.requisitions; v_rows integer; v_work_split jsonb; v_already_released boolean;
BEGIN
  SELECT * INTO v_req FROM public.requisitions WHERE requisition_id = p_requisition_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Requisition not found.' USING ERRCODE = 'P0002'; END IF;
  IF btrim(COALESCE(v_req.material_main_head, '')) <> 'Sub Contractor' THEN RETURN false; END IF;
  SELECT jsonb_object_agg(id, 0), bool_and(paid_amount IS NOT DISTINCT FROM 0)
  INTO v_work_split, v_already_released
  FROM public.subcontract_requisition_work_lines WHERE requisition_id = p_requisition_id;
  IF v_work_split IS NOT NULL THEN
    IF v_already_released THEN RETURN false; END IF;
    IF p_release_amount IS DISTINCT FROM v_req.approved_amount THEN
      RAISE EXCEPTION 'Partial release requires confirmed work amounts.' USING ERRCODE = 'SDW15';
    END IF;
    PERFORM public.apply_subcontract_requisition_work_allocations(
      p_requisition_id, v_work_split, p_actioned_by, 'settle'
    );
    RETURN true;
  END IF;
  IF v_req.subcontractor_id IS NULL OR v_req.subcontract_work_id IS NULL THEN
    INSERT INTO public.subcontractor_ledger (work_order_no, material_main_head, material_sub_head, material_details, transaction_type, reference_type, reference_id, amount, created_by)
    VALUES (v_req.work_order_no, 'Sub Contractor', v_req.material_sub_head, v_req.material_details, 'REQUISITION_RELEASE', 'REQUISITION', p_requisition_id, p_release_amount, p_actioned_by)
    ON CONFLICT (transaction_type, reference_type, reference_id) DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 1 THEN
      UPDATE public.subcontractor_balances SET paid_total = paid_total - p_release_amount, available_balance = available_balance + p_release_amount, updated_at = now()
      WHERE work_order_no = v_req.work_order_no AND material_main_head = 'Sub Contractor' AND material_sub_head = v_req.material_sub_head AND material_details = v_req.material_details AND paid_total >= p_release_amount;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Subcontractor commitment release exceeds the reserved balance.' USING ERRCODE = 'BAL01';
      END IF;
    END IF;
    RETURN v_rows = 1;
  END IF;
  PERFORM public.lock_subcontract_financial_scopes(v_req.work_order_no, v_req.subcontractor_id, v_req.subcontract_work_id);
  INSERT INTO public.subcontractor_ledger (work_order_no, material_main_head, material_sub_head, material_details, transaction_type, reference_type, reference_id, amount, created_by, settlement_status, subcontractor_id, subcontract_work_id)
  VALUES (v_req.work_order_no, 'Sub Contractor', v_req.material_sub_head, v_req.material_details, 'REQUISITION_RELEASE', 'REQUISITION', p_requisition_id, p_release_amount, p_actioned_by, 'RELEASED', v_req.subcontractor_id, v_req.subcontract_work_id)
  ON CONFLICT (transaction_type, reference_type, reference_id) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$$;

-- Confirm explicit work allocations and approve the parent in the same transaction.
CREATE FUNCTION public.approve_multi_work_subcontract_requisition(
  p_requisition_id uuid, p_work_amounts jsonb, p_actioned_by varchar, p_remarks text
) RETURNS public.requisitions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_total numeric;
  v_req public.requisitions;
BEGIN
  v_total := public.apply_subcontract_requisition_work_allocations(
    p_requisition_id, p_work_amounts, p_actioned_by, 'approve'
  );
  UPDATE public.requisitions
  SET requisition_status = 'Approved', approve_type = 'Approve',
      approved_amount = v_total, approved_balance_amount = requisition_amount - v_total,
      approved_user_id = p_actioned_by, payment_date = now(),
      remarks_approved_authority = p_remarks, payment_status = 'AWAITING_PAYMENT_ROUTE',
      updated_at = now()
  WHERE requisition_id = p_requisition_id RETURNING * INTO v_req;
  RETURN v_req;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_multi_work_subcontract_requisition(uuid, jsonb, varchar, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Prevent a legacy approval from recording the combined amount against only
-- the compatibility work ID on the requisition header.
CREATE FUNCTION public.guard_multi_work_requisition_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_lines integer;
  v_confirmed integer;
  v_total numeric;
BEGIN
  IF NEW.requisition_status = 'Approved' AND OLD.requisition_status IS DISTINCT FROM NEW.requisition_status THEN
    SELECT count(*), count(approved_amount), sum(approved_amount)
    INTO v_lines, v_confirmed, v_total
    FROM public.subcontract_requisition_work_lines WHERE requisition_id = NEW.requisition_id;
    IF v_lines > 0 AND (v_lines <> v_confirmed OR v_total IS DISTINCT FROM NEW.approved_amount) THEN
      RAISE EXCEPTION 'Confirm the approved amount for each subcontract work.' USING ERRCODE = 'SDW15';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_multi_work_requisition_approval() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER trg_guard_multi_work_requisition_approval
  BEFORE UPDATE OF requisition_status ON public.requisitions
  FOR EACH ROW EXECUTE FUNCTION public.guard_multi_work_requisition_approval();

GRANT EXECUTE ON FUNCTION public.create_multi_work_subcontract_requisition(varchar, varchar, varchar, numeric, varchar, varchar, varchar, varchar, text, varchar, varchar, text, varchar, numeric, public.gst_bill_enum, text, text, text, public.requisition_status_enum, varchar, varchar, varchar, uuid, varchar, varchar, varchar, varchar, uuid, varchar, uuid, uuid, uuid, jsonb, date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_multi_work_subcontract_requisition(uuid, jsonb, varchar, text) TO service_role;

CREATE OR REPLACE FUNCTION "public"."act_acct_line_items_batch_transact"(
    p_actions      jsonb,
    p_actioned_by  varchar
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_action        jsonb;
    v_item_id       uuid;
    v_action_name   varchar;
    v_pass_amount   numeric(18,2);
    v_remarks       text;
    v_result        acct_requisition_line_items;
    v_results       jsonb := '[]'::jsonb;
BEGIN
    FOR v_action IN SELECT * FROM jsonb_array_elements(p_actions)
    LOOP
        v_item_id     := (v_action->>'line_item_id')::uuid;
        v_action_name := v_action->>'action';
        v_pass_amount := NULLIF(v_action->>'ho_pass_amount', '')::numeric;
        v_remarks     := v_action->>'ho_remarks';

        BEGIN
            IF v_action_name = 'PartiallyApprove' AND v_action ? 'work_amounts' THEN
                v_result := public.approve_acct_subcontract_work_split(
                    v_item_id, v_pass_amount, p_actioned_by, v_action->'work_amounts', v_remarks
                );
            ELSIF v_action_name IN ('Approve', 'PartiallyApprove') THEN
                v_result := approve_acct_line_item_transact(
                    v_item_id,
                    CASE WHEN v_action_name = 'Approve' THEN 'Approved' ELSE 'Partially Approved' END,
                    v_pass_amount,
                    p_actioned_by,
                    v_remarks
                );
            -- NEW
            ELSIF v_action_name = 'CreditApprove' THEN
                v_result := credit_approve_acct_line_item_transact(v_item_id, p_actioned_by, v_remarks);
            ELSIF v_action_name IN ('Hold', 'Return', 'Reject') THEN
                v_result := act_acct_line_item_non_approve_transact(
                    v_item_id, v_action_name, p_actioned_by, v_remarks
                );
            ELSE
                RAISE EXCEPTION 'Invalid action %.', v_action_name;
            END IF;

            v_results := v_results || jsonb_build_object(
                'line_item_id', v_item_id,
                'success', true,
                'item', to_jsonb(v_result)
            );
        EXCEPTION WHEN OTHERS THEN
            v_results := v_results || jsonb_build_object(
                'line_item_id', v_item_id,
                'success', false,
                'error_code', COALESCE(SQLSTATE, ''),
                'error_message', SQLERRM
            );
        END;
    END LOOP;

    RETURN v_results;
END; $$;

-- ----------------------------------------------------------------------------

ALTER FUNCTION public.act_acct_line_items_batch_transact(jsonb, varchar) SET search_path = public;
REVOKE ALL ON FUNCTION public.act_acct_line_items_batch_transact(jsonb, varchar) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.act_acct_line_items_batch_transact(jsonb, varchar) TO service_role;
