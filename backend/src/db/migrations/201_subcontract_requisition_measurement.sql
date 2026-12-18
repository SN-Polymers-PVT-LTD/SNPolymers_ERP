-- Optional, point-in-time physical measurement on Sub Contractor requisitions.
ALTER TABLE public.requisitions
  ADD COLUMN subcontract_measurement jsonb,
  ADD CONSTRAINT chk_requisition_subcontract_measurement CHECK (
    subcontract_measurement IS NULL
    OR (material_main_head IS NOT DISTINCT FROM 'Sub Contractor'
        AND jsonb_typeof(subcontract_measurement) = 'object')
  );

-- Use the same approved header, contribution identity, and positive quantity
-- rules as Daily Work Entry. Work state and activity breaks do not hide logged work.
CREATE FUNCTION public.get_subcontract_requisition_progress(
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
    SELECT i.item_id, c.contribution_id, c.qty_contribution, l.subcontractor_id,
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
    'total_logged_qty', d.total_qty::text,
    'period_logged_qty', CASE WHEN p_work_period_from IS NOT NULL AND p_work_period_to IS NOT NULL
                              THEN d.period_qty::text END
  )
  FROM basis b CROSS JOIN logged d
  LEFT JOIN latest ce ON true
  LEFT JOIN public.subcontract_work_master w ON w.id = p_subcontract_work_id;
$$;

CREATE FUNCTION public.guard_subcontract_requisition_measurement()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.subcontract_measurement IS NOT NULL AND current_user <> (
      SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = 'public.guard_subcontract_requisition_measurement()'::regprocedure
    ) THEN
      RAISE EXCEPTION 'Measurement must be captured by the requisition creation function.'
        USING ERRCODE = 'SDW15';
    END IF;
  ELSIF NEW.subcontract_measurement IS DISTINCT FROM OLD.subcontract_measurement
     OR (OLD.subcontract_measurement IS NOT NULL AND (
       NEW.work_order_no IS DISTINCT FROM OLD.work_order_no
       OR NEW.subcontractor_id IS DISTINCT FROM OLD.subcontractor_id
       OR NEW.subcontract_work_id IS DISTINCT FROM OLD.subcontract_work_id
     )) THEN
    RAISE EXCEPTION 'Submitted subcontract measurement cannot be changed.'
      USING ERRCODE = 'SDW15';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public._create_subcontract_requisition_measured_core(

  p_requester_user_id varchar,
  p_work_order_no varchar,
  p_estimate_no varchar,
  p_estimate_amount numeric,
  p_state varchar,
  p_district varchar,
  p_area_code varchar,
  p_department varchar,
  p_site_details text,
  p_requisition_no varchar,
  p_material_main_head varchar,
  p_requisition_pdf_url text,
  p_original_filename varchar,
  p_requisition_amount numeric,
  p_gst_bill public.gst_bill_enum,
  p_gst_bill_pdf_url text,
  p_bank_details text,
  p_expen_head_remarks text,
  p_requisition_status public.requisition_status_enum,
  p_created_by varchar,
  p_material_sub_head varchar,
  p_material_details varchar,
  p_beneficiary_id uuid,
  p_beneficiary_name varchar,
  p_beneficiary_ac_no varchar,
  p_beneficiary_ifsc varchar,
  p_beneficiary_bank_name varchar,
  p_beneficiary_bank_id uuid,
  p_zo_user_id varchar,
  p_requisition_pdf_attachment_id uuid,
  p_gst_bill_pdf_attachment_id uuid,
  p_subcontractor_id uuid,
  p_subcontract_work_id uuid,
  p_work_period_from date, p_work_period_to date, p_claimed_work_qty numeric
) RETURNS public.requisitions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_req public.requisitions;
  v_measurement jsonb;
  v_beneficiary uuid;
  v_beneficiary_row public.projects_beneficiary_master%ROWTYPE;
  v_capacity record;
  v_req_attachment public.requisition_attachments;
  v_gst_attachment public.requisition_attachments;
BEGIN
  IF p_subcontractor_id IS NULL OR p_subcontract_work_id IS NULL THEN
    RAISE EXCEPTION 'Canonical subcontractor and subcontract work IDs are required.' USING ERRCODE = 'P4B70';
  END IF;
  PERFORM public.lock_subcontract_financial_scopes(p_work_order_no, p_subcontractor_id, p_subcontract_work_id);
  IF NOT EXISTS (SELECT 1 FROM public.subcontractor_master WHERE id = p_subcontractor_id AND is_active) THEN
    RAISE EXCEPTION 'Selected subcontractor does not exist or is inactive.' USING ERRCODE = 'P4B71';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.subcontract_work_master WHERE id = p_subcontract_work_id AND is_active) THEN
    RAISE EXCEPTION 'Selected subcontract work does not exist or is inactive.' USING ERRCODE = 'P4B72';
  END IF;
  SELECT * INTO v_capacity
  FROM public.get_subcontract_finance_capacity(
    p_work_order_no, p_subcontractor_id, p_subcontract_work_id
  );
  IF COALESCE(v_capacity.approved_capacity, 0) <= 0 THEN
    RAISE EXCEPTION 'No positive effective Final Approved subcontract scope exists for this contractor and work.' USING ERRCODE = 'P6F01';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.project_cost_estimates WHERE btrim(work_order_no) = btrim(p_work_order_no) AND estimate_status = 'Final Approved') THEN
    RAISE EXCEPTION 'No Final Approved cost estimate found for this Work Order.' USING ERRCODE = 'EST01';
  END IF;
  v_beneficiary := p_beneficiary_id;
  IF v_beneficiary IS NOT NULL THEN
    SELECT * INTO v_beneficiary_row FROM public.projects_beneficiary_master WHERE id = v_beneficiary;
    IF NOT FOUND THEN RAISE EXCEPTION 'Selected beneficiary does not exist.' USING ERRCODE = 'P6F02'; END IF;
  END IF;
  IF p_requisition_pdf_attachment_id IS NOT NULL THEN
    SELECT * INTO v_req_attachment
    FROM public.requisition_attachments
    WHERE attachment_id = p_requisition_pdf_attachment_id
      AND kind = 'requisition_pdf'
      AND bucket = 'requisition-pdfs'
      AND status = 'pending'::public.requisition_attachment_status_enum
      AND uploaded_by = p_created_by
    FOR UPDATE;
    IF NOT FOUND OR v_req_attachment.storage_path IS DISTINCT FROM p_requisition_pdf_url THEN
      RAISE EXCEPTION 'Requisition PDF attachment is invalid or no longer pending.' USING ERRCODE = 'ATT01';
    END IF;
  END IF;
  IF p_gst_bill_pdf_attachment_id IS NOT NULL THEN
    SELECT * INTO v_gst_attachment
    FROM public.requisition_attachments
    WHERE attachment_id = p_gst_bill_pdf_attachment_id
      AND kind = 'gst_bill'
      AND bucket = 'gst-bills'
      AND status = 'pending'::public.requisition_attachment_status_enum
      AND uploaded_by = p_created_by
    FOR UPDATE;
    IF NOT FOUND OR v_gst_attachment.storage_path IS DISTINCT FROM p_gst_bill_pdf_url THEN
      RAISE EXCEPTION 'GST bill attachment is invalid or no longer pending.' USING ERRCODE = 'ATT01';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.projects_master WHERE work_order_no = btrim(p_work_order_no) AND status = 'Closed') THEN
    RAISE EXCEPTION 'Cannot create requisitions for a closed Work Order.' USING ERRCODE = 'PR001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.requisitions WHERE requisition_no = btrim(p_requisition_no) AND requisition_status IS DISTINCT FROM 'Cancelled') THEN
    RAISE EXCEPTION 'A requisition with number % already exists.', btrim(p_requisition_no) USING ERRCODE = '23505';
  END IF;
  IF (p_work_period_from IS NULL) <> (p_work_period_to IS NULL)
     OR p_work_period_from > p_work_period_to
     OR p_work_period_to > (now() AT TIME ZONE 'Asia/Kolkata')::date
     OR (p_claimed_work_qty IS NOT NULL AND (
       p_claimed_work_qty < 0 OR p_claimed_work_qty >= 100000000000000
       OR scale(p_claimed_work_qty) > 4
     )) THEN
    RAISE EXCEPTION 'Use paired valid work dates through today and a nonnegative claimed quantity with up to four decimals.'
      USING ERRCODE = 'SDW15';
  END IF;
  IF p_work_period_from IS NOT NULL OR p_claimed_work_qty IS NOT NULL THEN
    v_measurement := public.get_subcontract_requisition_progress(
      p_work_order_no, p_subcontractor_id, p_subcontract_work_id, p_work_period_from, p_work_period_to
    ) || jsonb_build_object(
      'work_period_from', p_work_period_from,
      'work_period_to', p_work_period_to,
      'claimed_work_qty', p_claimed_work_qty::numeric(18,4)::text,
      'captured_at', statement_timestamp()
    );
  END IF;
  INSERT INTO public.requisitions (
    requester_user_id, work_order_no, estimate_no, estimate_amount, state, district, area_code,
    department, site_details, requisition_no, material_main_head, material_sub_head, material_details,
    requisition_pdf_url, original_filename, requisition_amount, gst_bill, gst_bill_pdf_url, bank_details,
    expen_head_remarks, requisition_status, created_by, beneficiary_id, beneficiary_name,
    beneficiary_ac_no, beneficiary_ifsc, beneficiary_bank_name, beneficiary_bank_id,
    zo_user_id, subcontractor_id, subcontract_work_id, subcontract_measurement
  ) VALUES (
    p_requester_user_id, btrim(p_work_order_no), p_estimate_no, p_estimate_amount, p_state, p_district, p_area_code,
    p_department, p_site_details, p_requisition_no, 'Sub Contractor', p_material_sub_head, p_material_details,
    p_requisition_pdf_url, p_original_filename, p_requisition_amount, p_gst_bill, p_gst_bill_pdf_url, p_bank_details,
    p_expen_head_remarks, p_requisition_status, p_created_by, v_beneficiary, COALESCE(p_beneficiary_name, v_beneficiary_row.beneficiary_name),
    COALESCE(p_beneficiary_ac_no, v_beneficiary_row.beneficiary_ac_no), COALESCE(p_beneficiary_ifsc, v_beneficiary_row.beneficiary_ifsc), COALESCE(p_beneficiary_bank_name, v_beneficiary_row.beneficiary_bank_name), COALESCE(p_beneficiary_bank_id, v_beneficiary_row.beneficiary_bank_id),
    p_zo_user_id, p_subcontractor_id, p_subcontract_work_id, v_measurement
  ) RETURNING * INTO v_req;
  IF p_requisition_pdf_attachment_id IS NOT NULL THEN
    UPDATE public.requisition_attachments
    SET requisition_id = v_req.requisition_id,
        status = 'committed'::public.requisition_attachment_status_enum,
        committed_at = now()
    WHERE attachment_id = p_requisition_pdf_attachment_id;
  END IF;
  IF p_gst_bill_pdf_attachment_id IS NOT NULL THEN
    UPDATE public.requisition_attachments
    SET requisition_id = v_req.requisition_id,
        status = 'committed'::public.requisition_attachment_status_enum,
        committed_at = now()
    WHERE attachment_id = p_gst_bill_pdf_attachment_id;
  END IF;
  RETURN v_req;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_subcontract_requisition_secure(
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
  p_subcontractor_id uuid DEFAULT NULL, p_subcontract_work_id uuid DEFAULT NULL
) RETURNS public.requisitions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN public._create_subcontract_requisition_measured_core(
    p_requester_user_id, p_work_order_no, p_estimate_no, p_estimate_amount,
    p_state, p_district, p_area_code, p_department,
    p_site_details, p_requisition_no, p_material_main_head, p_requisition_pdf_url,
    p_original_filename, p_requisition_amount, p_gst_bill, p_gst_bill_pdf_url,
    p_bank_details, p_expen_head_remarks, p_requisition_status, p_created_by,
    p_material_sub_head, p_material_details, p_beneficiary_id, p_beneficiary_name,
    p_beneficiary_ac_no, p_beneficiary_ifsc, p_beneficiary_bank_name, p_beneficiary_bank_id,
    p_zo_user_id, p_requisition_pdf_attachment_id, p_gst_bill_pdf_attachment_id, p_subcontractor_id,
    p_subcontract_work_id, NULL, NULL, NULL
  );
END;
$$;

CREATE FUNCTION public.create_subcontract_requisition_with_measurement_secure(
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
  p_subcontractor_id uuid DEFAULT NULL, p_subcontract_work_id uuid DEFAULT NULL,
  p_work_period_from date DEFAULT NULL, p_work_period_to date DEFAULT NULL,
  p_claimed_work_qty numeric DEFAULT NULL
) RETURNS public.requisitions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN public._create_subcontract_requisition_measured_core(
    p_requester_user_id, p_work_order_no, p_estimate_no, p_estimate_amount,
    p_state, p_district, p_area_code, p_department,
    p_site_details, p_requisition_no, p_material_main_head, p_requisition_pdf_url,
    p_original_filename, p_requisition_amount, p_gst_bill, p_gst_bill_pdf_url,
    p_bank_details, p_expen_head_remarks, p_requisition_status, p_created_by,
    p_material_sub_head, p_material_details, p_beneficiary_id, p_beneficiary_name,
    p_beneficiary_ac_no, p_beneficiary_ifsc, p_beneficiary_bank_name, p_beneficiary_bank_id,
    p_zo_user_id, p_requisition_pdf_attachment_id, p_gst_bill_pdf_attachment_id, p_subcontractor_id,
    p_subcontract_work_id, p_work_period_from, p_work_period_to, p_claimed_work_qty
  );
END;
$$;

CREATE TRIGGER trg_guard_subcontract_requisition_measurement
BEFORE INSERT OR UPDATE ON public.requisitions
FOR EACH ROW EXECUTE FUNCTION public.guard_subcontract_requisition_measurement();

REVOKE ALL ON FUNCTION public.guard_subcontract_requisition_measurement() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._create_subcontract_requisition_measured_core(varchar, varchar, varchar, numeric, varchar, varchar, varchar, varchar, text, varchar, varchar, text, varchar, numeric, public.gst_bill_enum, text, text, text, public.requisition_status_enum, varchar, varchar, varchar, uuid, varchar, varchar, varchar, varchar, uuid, varchar, uuid, uuid, uuid, uuid, date, date, numeric) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_subcontract_requisition_progress(varchar, uuid, uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_subcontract_requisition_progress(varchar, uuid, uuid, date, date) TO service_role;
REVOKE ALL ON FUNCTION public.create_subcontract_requisition_with_measurement_secure(varchar, varchar, varchar, numeric, varchar, varchar, varchar, varchar, text, varchar, varchar, text, varchar, numeric, public.gst_bill_enum, text, text, text, public.requisition_status_enum, varchar, varchar, varchar, uuid, varchar, varchar, varchar, varchar, uuid, varchar, uuid, uuid, uuid, uuid, date, date, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_subcontract_requisition_with_measurement_secure(varchar, varchar, varchar, numeric, varchar, varchar, varchar, varchar, text, varchar, varchar, text, varchar, numeric, public.gst_bill_enum, text, text, text, public.requisition_status_enum, varchar, varchar, varchar, uuid, varchar, varchar, varchar, varchar, uuid, varchar, uuid, uuid, uuid, uuid, date, date, numeric) TO service_role;

NOTIFY pgrst, 'reload schema';
