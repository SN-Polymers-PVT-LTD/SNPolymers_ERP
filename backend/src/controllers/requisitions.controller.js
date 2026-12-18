'use strict';

const crypto = require('crypto');
const { supabase } = require('../db/supabase');
const { computeMainHeadCapacity, computeSubcontractorCapacity, computeSubcontractFinanceCapacity } = require('../services/mainHeadCapacity.service');
const { getActiveIndianBanks, validateActiveIndianBank, invalidateBankCache } = require('../services/indianBanks.service');
const { BeneficiaryValidationError, resolveBeneficiaryBank, upsertProjectsBeneficiary: upsertSharedBeneficiary } = require('../services/beneficiaryMaster.service');
const { visibleWorkOrders } = require('../helpers/workOrderAccess');
const validate = require('../validation/validate');
const {
  createRequisitionSchema, actOnRequisitionSchema, cancelRequisitionSchema, adjustSubcontractorBalanceSchema,
  payFromZoBalanceSchema, sendToAccountsSchema, upsertProjectsBeneficiarySchema, upsertIndianBankSchema
} = require('../validation/requisition.schema');

const uuidRegex = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

// Display name resolver helper
async function resolveDisplayNames(mobiles) {
  const uniqueMobiles = Array.from(new Set(mobiles.filter(Boolean)));
  const userMap = {};
  if (uniqueMobiles.length > 0) {
    const { data: users, error } = await supabase
      .from('authorised_users')
      .select('mobile_number, display_name')
      .in('mobile_number', uniqueMobiles);
    if (!error && users) {
      users.forEach(u => {
        userMap[u.mobile_number] = u.display_name;
      });
    }
  }
  return userMap;
}

/**
 * POST /api/v1/auth/requisitions
 * Creates a new requisition.
 */
async function createRequisition(req, res) {
  if (!validate(req, res, createRequisitionSchema)) return;

  let {
    work_order_no,
    requisition_no,
    material_main_head,
    material_sub_head,
    material_details,
    subcontractor_id,
    subcontract_work_id,
    work_lines,
    work_period_from,
    work_period_to,
    claimed_work_qty,
    requisition_pdf_attachment_id,
    gst_bill_pdf_attachment_id,
    original_filename,
    requisition_amount,
    gst_bill,
    bank_details,
    beneficiary_id,
    beneficiary_name,
    beneficiary_ac_no,
    beneficiary_ifsc,
    beneficiary_bank_name,
    beneficiary_bank_id,
    expen_head_remarks
  } = req.body;

  // Populated once the corresponding attachment is resolved (step 0 below). Only ever
    // holds attachments this request has actually claimed the right to use — cleanup never
    // touches storage/rows it hasn't verified ownership of.
    let resolvedReqPdf = null; // { attachmentId, storagePath, uploadedBy }
    let resolvedGstPdf = null; // { attachmentId, storagePath, uploadedBy }

  const cleanupUploadedFiles = async () => {
    // Keep pending attachments available for correction/retry. Any destructive
    // cleanup after exposure must use the DB-first attachment delete endpoint.
  };

  let rowCommitted = false;

  try {
    // 0. Resolve & validate the attachment(s) this request claims to use — must exist,
    //    belong to this user (or admin), still be unclaimed ('pending'), and be the right
    //    kind. This is what replaces trusting a raw, client-suppliable storage path string.
    const { data: reqAttachment, error: reqAttErr } = await supabase
      .from('requisition_attachments')
      .select('storage_path, kind, uploaded_by, status')
      .eq('attachment_id', requisition_pdf_attachment_id)
      .maybeSingle();
    if (reqAttErr) throw reqAttErr;
    if (
      !reqAttachment ||
      reqAttachment.kind !== 'requisition_pdf' ||
      reqAttachment.status !== 'pending' ||
      (reqAttachment.uploaded_by !== req.user.mobile_number && req.user.role !== 'admin')
    ) {
      return res.status(400).json({ success: false, message: 'Invalid or already-used requisition PDF attachment. Please re-upload.' });
    }
    resolvedReqPdf = {
      attachmentId: requisition_pdf_attachment_id,
      storagePath: reqAttachment.storage_path,
      uploadedBy: reqAttachment.uploaded_by
    };

    if (gst_bill === 'Yes') {
      const { data: gstAttachment, error: gstAttErr } = await supabase
        .from('requisition_attachments')
        .select('storage_path, kind, uploaded_by, status')
        .eq('attachment_id', gst_bill_pdf_attachment_id)
        .maybeSingle();
      if (gstAttErr) throw gstAttErr;
      if (
        !gstAttachment ||
        gstAttachment.kind !== 'gst_bill' ||
        gstAttachment.status !== 'pending' ||
        (gstAttachment.uploaded_by !== req.user.mobile_number && req.user.role !== 'admin')
      ) {
        await cleanupUploadedFiles();
        return res.status(400).json({ success: false, message: 'Invalid or already-used GST bill attachment. Please re-upload.' });
      }
      resolvedGstPdf = {
        attachmentId: gst_bill_pdf_attachment_id,
        storagePath: gstAttachment.storage_path,
        uploadedBy: gstAttachment.uploaded_by
      };
    }

    // 1. Unique check
    const { count, error: countError } = await supabase
      .from('requisitions')
      .select('requisition_no', { count: 'exact', head: true })
      .eq('requisition_no', requisition_no.trim())
      .neq('requisition_status', 'Cancelled');

    if (countError) throw countError;
    if (count && count > 0) {
      await cleanupUploadedFiles();
      return res.status(409).json({
        success: false,
        message: `A requisition with number ${requisition_no.trim()} already exists.`
      });
    }

    // 1a. If beneficiary_id is supplied, resolve authoritative snapshot from master
    if (beneficiary_id) {
      const { data: beneficiary, error: benErr } = await supabase
        .from('projects_beneficiary_master')
        .select('id, beneficiary_name, beneficiary_ac_no, beneficiary_ifsc, beneficiary_bank_id, beneficiary_bank_name')
        .eq('id', beneficiary_id)
        .maybeSingle();

      if (benErr) throw benErr;
      if (!beneficiary) {
        await cleanupUploadedFiles();
        return res.status(422).json({
          success: false,
          message: 'Selected beneficiary does not exist.'
        });
      }

      beneficiary_name = beneficiary.beneficiary_name;
      beneficiary_ac_no = beneficiary.beneficiary_ac_no;
      beneficiary_ifsc = beneficiary.beneficiary_ifsc;
      beneficiary_bank_id = beneficiary.beneficiary_bank_id;
      beneficiary_bank_name = beneficiary.beneficiary_bank_name;
    }

    // 1a-2. Validate beneficiary_bank_id and resolve bank name snapshot
    let resolvedBankName, validatedBankId;
    try {
      ({ validatedBankId, resolvedBankName } = await resolveBeneficiaryBank(beneficiary_bank_id, beneficiary_bank_name));
    } catch (err) {
      if (err instanceof BeneficiaryValidationError) {
        await cleanupUploadedFiles();
        return res.status(err.status).json({ success: false, message: err.message });
      }
      throw err;
    }

    // 1b. Verify JE is actively mapped to the work order
    const { data: woMapping, error: woMapErr } = await supabase
      .from('work_order_mappings')
      .select('id')
      .eq('work_order_no', work_order_no.trim())
      .eq('je_user_id', req.user.mobile_number)
      .eq('is_active', true)
      .maybeSingle();

    if (woMapErr) throw woMapErr;
    if (!woMapping) {
      await cleanupUploadedFiles();
      return res.status(403).json({ success: false, message: 'You are not assigned to this Work Order.' });
    }

    // 1c. Fetch JE's active Zonal Office mapping
    const { data: jeMapping, error: jeMapErr } = await supabase
      .from('je_zo_mappings')
      .select('zo_user_id')
      .eq('je_user_id', req.user.mobile_number)
      .eq('is_active', true)
      .maybeSingle();

    if (jeMapErr) throw jeMapErr;
    if (!jeMapping) {
      await cleanupUploadedFiles();
      return res.status(400).json({ success: false, message: 'Junior Engineer has no active Zonal Office mapping.' });
    }
    const zo_user_id = jeMapping.zo_user_id;

    // 2. Validate work_order_no exists and fetch details
    const { data: project, error: projectErr } = await supabase
      .from('projects_master')
      .select('estimate_no, state, district, zone, department, site_details')
      .eq('work_order_no', work_order_no.trim())
      .maybeSingle();

    if (projectErr) throw projectErr;
    if (!project) {
      await cleanupUploadedFiles();
      return res.status(404).json({ success: false, message: 'Work order not found.' });
    }

    // 3. Fetch estimate_amount (snapshot) from Final Approved estimate
    const { data: estimate, error: estimateErr } = await supabase
      .from('project_cost_estimates')
      .select('estimate_amount')
      .eq('work_order_no', work_order_no.trim())
      .eq('estimate_status', 'Final Approved')
      .order('estimate_revision', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (estimateErr) throw estimateErr;
    const estimateAmount = estimate ? Number(estimate.estimate_amount) : null;

    // 4. Resolve the canonical master identity. Sub Contractor requisitions
    // no longer use display strings as identity; the snapshots below are
    // sourced from the selected canonical work master.
    if (material_main_head.trim() === 'Sub Contractor') {
      const [{ data: subcontractor, error: subcontractorError }, { data: work, error: workError }] = await Promise.all([
        supabase.from('subcontractor_master').select('id, is_active').eq('id', subcontractor_id).maybeSingle(),
        supabase.from('subcontract_work_master').select('id, sub_head, material_details, is_active').eq('id', work_lines ? work_lines.map((line) => line.subcontract_work_id).sort()[0] : subcontract_work_id).maybeSingle()
      ]);
      if (subcontractorError) throw subcontractorError;
      if (workError) throw workError;
      if (!subcontractor || !subcontractor.is_active) {
        await cleanupUploadedFiles();
        return res.status(422).json({ success: false, message: 'Selected subcontractor does not exist or is inactive.' });
      }
      if (!work || !work.is_active) {
        await cleanupUploadedFiles();
        return res.status(422).json({ success: false, message: 'Selected subcontract work does not exist or is inactive.' });
      }
      material_sub_head = work_lines?.length > 1 ? 'Multiple subcontract works' : work.sub_head;
      material_details = work_lines?.length > 1 ? `${work_lines.length} subcontract work items` : work.material_details;
    } else {
      const { data: materialExists, error: materialErr } = await supabase
        .from('material_master')
        .select('Material_Main_Head')
        .eq('Material_Main_Head', material_main_head.trim())
        .limit(1)
        .maybeSingle();
      if (materialErr) throw materialErr;
      if (!materialExists) {
        await cleanupUploadedFiles();
        return res.status(400).json({ success: false, message: `material_main_head '${material_main_head}' does not exist in Material Master.` });
      }
    }

    // Synthesize bank_details if not directly provided
    let effectiveBankDetails = (bank_details || '').trim();
    if (!effectiveBankDetails && (beneficiary_ac_no || beneficiary_name)) {
      effectiveBankDetails = [
        beneficiary_name?.trim(),
        beneficiary_ac_no?.trim() ? `A/C: ${beneficiary_ac_no.trim()}` : null,
        beneficiary_ifsc?.trim() ? `IFSC: ${beneficiary_ifsc.trim()}` : null,
        resolvedBankName ? `Bank: ${resolvedBankName}` : null
      ].filter(Boolean).join(' | ');
    }
    if (!effectiveBankDetails) {
      effectiveBankDetails = '—';
    }

    // 4c. Upsert into projects_beneficiary_master if account_no and ifsc provided
    const upsertedBeneficiaryId = await upsertSharedBeneficiary({
      acNo: beneficiary_ac_no,
      ifsc: beneficiary_ifsc,
      name: beneficiary_name,
      fallbackName: material_details,
      bankId: validatedBankId,
      bankName: resolvedBankName,
      actorMobile: req.user.mobile_number
    });
    const resolvedBeneficiaryId = upsertedBeneficiaryId || beneficiary_id || null;

    // 5. Call the transactional RPC create_requisition_secure to insert atomically with lock and budget check
    const isSubcontract = material_main_head.trim() === 'Sub Contractor';
    const hasMeasurement = isSubcontract && (work_period_from != null || claimed_work_qty != null);
    let rpcName = 'create_requisition_secure';
    if (isSubcontract) {
      rpcName = work_lines ? 'create_multi_work_subcontract_requisition' : hasMeasurement ? 'create_subcontract_requisition_with_measurement_secure' : 'create_subcontract_requisition_secure';
    }
    const rpcPayload = {
      p_requester_user_id: req.user.mobile_number,
      p_work_order_no: work_order_no.trim(),
      p_estimate_no: project.estimate_no,
      p_estimate_amount: estimateAmount,
      p_state: project.state,
      p_district: project.district,
      p_area_code: project.zone,
      p_department: project.department,
      p_site_details: project.site_details,
      p_requisition_no: requisition_no.trim(),
      p_material_main_head: material_main_head.trim(),
      p_material_sub_head: material_sub_head?.trim() || null,
      p_material_details: material_details?.trim() || null,
      p_requisition_pdf_url: resolvedReqPdf.storagePath,
      p_original_filename: original_filename?.trim() || null,
      p_requisition_amount: Number(requisition_amount),
      p_gst_bill: gst_bill,
      p_gst_bill_pdf_url: gst_bill === 'Yes' ? resolvedGstPdf.storagePath : null,
      p_bank_details: effectiveBankDetails,
      p_expen_head_remarks: expen_head_remarks?.trim() || null,
      p_requisition_status: 'Pending',
      p_created_by: req.user.mobile_number,
      p_beneficiary_id: resolvedBeneficiaryId,
      p_beneficiary_name: beneficiary_name?.trim() || null,
      p_beneficiary_ac_no: beneficiary_ac_no?.trim() || null,
      p_beneficiary_ifsc: beneficiary_ifsc?.trim() || null,
      p_beneficiary_bank_name: resolvedBankName,
      p_beneficiary_bank_id: validatedBankId,
      p_zo_user_id: zo_user_id,
      p_requisition_pdf_attachment_id: requisition_pdf_attachment_id,
      p_gst_bill_pdf_attachment_id: gst_bill === 'Yes' ? gst_bill_pdf_attachment_id : null
    };
    if (isSubcontract) {
      rpcPayload.p_subcontractor_id = subcontractor_id;
      if (work_lines) rpcPayload.p_work_lines = work_lines;
      else rpcPayload.p_subcontract_work_id = subcontract_work_id;
    }
    if (hasMeasurement || work_lines) {
      rpcPayload.p_work_period_from = work_period_from ?? null;
      rpcPayload.p_work_period_to = work_period_to ?? null;
      if (!work_lines) rpcPayload.p_claimed_work_qty = claimed_work_qty ?? null;
    }
    const { data: newReq, error: rpcError } = await supabase.rpc(rpcName, rpcPayload);

    if (rpcError) {
      if (rpcError.code === 'ATT01' || rpcError.message?.includes('attachment is invalid or no longer pending')) {
        // A concurrent submission may have claimed this attachment after the controller's
        // initial validation. Never clean it up here: it can now belong to that committed
        // requisition, and deleting its storage object would break the other record.
        return res.status(409).json({
          success: false,
          message: 'An uploaded attachment was changed or already used. Please re-upload and try again.'
        });
      }
      await cleanupUploadedFiles();
      if (rpcError.code === '23505') {
        return res.status(409).json({
          success: false,
          message: `A requisition with number ${requisition_no.trim()} already exists.`
        });
      }
      if (rpcError.code === 'BUD01' || rpcError.message?.includes('Main Head capacity') || rpcError.message?.includes('exceeds the remaining estimate balance')) {
        const capacity = await computeMainHeadCapacity(work_order_no.trim(), material_main_head.trim());

        return res.status(422).json({
          success: false,
          message: `Requisition amount exceeds the remaining Main Head capacity for '${material_main_head.trim()}'. Main Head Estimate: ₹${capacity.mainHeadEstimate.toLocaleString('en-IN')}. Cumulative ZO-Approved: ₹${capacity.cumulativeApproved.toLocaleString('en-IN')}. Remaining Capacity: ₹${capacity.remainingCapacity.toLocaleString('en-IN')}. Your Request: ₹${Number(requisition_amount).toLocaleString('en-IN')}.`
        });
      }
      if (rpcError.code === 'BUD03' || rpcError.message?.includes('Subcontractor Ledger balance')) {
        const capacity = await computeSubcontractorCapacity(work_order_no.trim(), material_sub_head.trim(), material_details.trim());
        return res.status(422).json({
          success: false,
          message: `Requisition amount exceeds the remaining Subcontractor Ledger balance for '${material_details.trim()}' (${material_sub_head.trim()}). Estimated Total: ₹${capacity.estimatedTotal.toLocaleString('en-IN')}. Paid So Far: ₹${capacity.paidTotal.toLocaleString('en-IN')}. Remaining Balance: ₹${capacity.availableBalance.toLocaleString('en-IN')}. Your Request: ₹${Number(requisition_amount).toLocaleString('en-IN')}.`
        });
      }
      if (rpcError.code === 'VAL01' || rpcError.message?.includes('material_sub_head and material_details are required')) {
        return res.status(400).json({
          success: false,
          message: 'material_sub_head and material_details are required for a Sub Contractor requisition.'
        });
      }
      if (['P4B70', 'P4B71', 'P4B72', 'P6F01', 'P6F02', 'P6F05', 'SDW15'].includes(rpcError.code)) {
        return res.status(422).json({ success: false, code: rpcError.code, message: rpcError.message });
      }
      if (rpcError.code === 'EST02' || rpcError.code === 'EST01') {
        return res.status(422).json({
          success: false,
          code: rpcError.code,
          message: rpcError.message
        });
      }
      if (rpcError.code === 'PR001' || rpcError.message?.includes('Closed')) {
        return res.status(403).json({
          success: false,
          message: 'Cannot create requisitions for projects with "Closed" status. All linked reports are immutable.'
        });
      }
      throw rpcError;
    }

    // The row is now durably committed by the RPC — any failure from here on must NOT
    // trigger cleanupUploadedFiles(), since the requisition already references these files.
    rowCommitted = true;

    // zo_user_id is now set atomically inside create_requisition_secure (p_zo_user_id
    // above) — newReq.zo_user_id is already populated from the RPC's RETURNING row.

    if (validatedBankId) {
      newReq.beneficiary_bank = { id: validatedBankId, bank_name: resolvedBankName };
      newReq.beneficiary_bank_id = validatedBankId;
      newReq.beneficiary_bank_name = resolvedBankName;
    }

    // 6. Calculate remaining amount for response
    const { data: committedRes } = await supabase
      .from('requisitions')
      .select('requisition_amount, requisition_status, approved_amount')
      .eq('work_order_no', work_order_no.trim())
      .neq('requisition_status', 'Cancelled');
    const committedAmt = (committedRes || []).reduce((sum, r) => {
      if (r.requisition_status === 'Approved') {
        return sum + Number(r.approved_amount !== null && r.approved_amount !== undefined ? r.approved_amount : r.requisition_amount);
      }
      return sum + Number(r.requisition_amount);
    }, 0);
    const resRemaining = estimateAmount !== null ? estimateAmount - committedAmt : null;

    // Resolve Main Head capacity metrics
    const {
      mainHeadEstimate,
      cumulativeApproved,
      remainingCapacity
    } = await computeMainHeadCapacity(work_order_no.trim(), material_main_head.trim());

    const { notifyZoRequisitionSubmitted, notifyHoRequisitionSubmitted } = require('../services/telegram.service');
    notifyZoRequisitionSubmitted(newReq).catch(err => {
      console.error(`[REQUISITION] Telegram notification failed: ${err.message}`);
    });
    notifyHoRequisitionSubmitted(newReq).catch(err => {
      console.error(`[REQUISITION] Telegram notification to HO failed: ${err.message}`);
    });

    return res.status(201).json({
      success: true,
      requisition: newReq,
      estimateAmount: estimateAmount,
      committedAmount: committedAmt,
      remainingAmount: resRemaining,
      remainingAmountAfter: resRemaining,
      mainHeadEstimate,
      cumulativeApproved,
      remainingCapacity,
      message: 'Requisition created successfully.'
    });

  } catch (error) {
    if (!rowCommitted) {
      await cleanupUploadedFiles();
    }
    if (process.env.NODE_ENV !== 'production') {
      console.error('createRequisition failed:', error);
    } else {
      console.error(`createRequisition failed: ${error.message}`);
    }
    return res.status(500).json({ success: false, message: 'Failed to create requisition.' });
  }
}

/**
 * GET /api/v1/auth/requisitions
 * Retrieves a list of requisitions with role filtering and pagination.
 */
async function getRequisitions(req, res) {
  try {
    const query = req.query || {};
    const hasPagination = query.page !== undefined || query.limit !== undefined;

    let dbQuery = supabase
      .from('requisitions')
      .select('*', { count: 'exact' });

    if (req.user.role === 'je') {
      dbQuery = dbQuery.eq('requester_user_id', req.user.mobile_number);
    }

    if (req.user.role === 'zo') {
      dbQuery = dbQuery.eq('zo_user_id', req.user.mobile_number);
    }

    if (query.status) {
      dbQuery = dbQuery.eq('requisition_status', query.status);
    }

    let result;
    let page = 1;
    let limit = 0;

    if (hasPagination) {
      page = Math.max(parseInt(query.page) || 1, 1);
      limit = Math.min(Math.max(parseInt(query.limit) || 50, 1), 100);
      const offset = (page - 1) * limit;
      result = await dbQuery
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);
    } else {
      result = await dbQuery.order('created_at', { ascending: false });
    }

    const { data: requisitions, count, error } = result;
    if (error) throw error;

    const enriched = [];
    if (requisitions && requisitions.length > 0) {
      const mobiles = [];
      requisitions.forEach(r => {
        mobiles.push(r.requester_user_id);
        mobiles.push(r.approved_user_id);
        mobiles.push(r.zo_user_id);
        mobiles.push(r.cancelled_by);
      });
      const userMap = await resolveDisplayNames(mobiles);
      const subcontractorIds = [...new Set(requisitions.map((r) => r.subcontractor_id).filter(Boolean))];
      const subcontractorMap = {};
      if (subcontractorIds.length > 0) {
        const { data: contractors } = await supabase
          .from('subcontractor_master')
          .select('id, subcontractor_name')
          .in('id', subcontractorIds);
        (contractors || []).forEach((c) => {
          subcontractorMap[c.id] = c.subcontractor_name;
        });
      }

      for (const r of requisitions) {
        let remainingEstimateAmount = null;
        if (req.user.role === 'je' && r.estimate_amount !== null) {
          const { data: comm } = await supabase
            .from('requisitions')
            .select('requisition_amount, requisition_status, approved_amount')
            .eq('work_order_no', r.work_order_no)
            .neq('requisition_status', 'Cancelled');
          const commAmt = (comm || []).reduce((sum, item) => {
            if (item.requisition_status === 'Approved') {
              return sum + Number(item.approved_amount !== null && item.approved_amount !== undefined ? item.approved_amount : item.requisition_amount);
            }
            return sum + Number(item.requisition_amount);
          }, 0);
          remainingEstimateAmount = Number(r.estimate_amount) - commAmt;
        }

        let signedUrl = null;
        let gstSignedUrl = null;
        if (r.requisition_pdf_url) {
          const { data: signData } = await supabase.storage
            .from('requisition-pdfs')
            .createSignedUrl(r.requisition_pdf_url, 3600);
          signedUrl = signData?.signedUrl || null;
        }
        if (r.gst_bill_pdf_url) {
          const { data: signData } = await supabase.storage
            .from('gst-bills')
            .createSignedUrl(r.gst_bill_pdf_url, 3600);
          gstSignedUrl = signData?.signedUrl || null;
        }

        enriched.push({
          ...r,
          subcontractor_name: r.subcontractor_id ? (subcontractorMap[r.subcontractor_id] || null) : null,
          beneficiary_bank: r.beneficiary_bank_id ? {
            id: r.beneficiary_bank_id,
            bank_name: r.beneficiary_bank_name
          } : null,
          requester_name: userMap[r.requester_user_id] || r.requester_user_id || null,
          approved_name: userMap[r.approved_user_id] || r.approved_user_id || null,
          zo_name: userMap[r.zo_user_id] || userMap[r.approved_user_id] || r.zo_user_id || null,
          cancelled_name: userMap[r.cancelled_by] || r.cancelled_by || null,
          remainingEstimateAmount,
          requisition_pdf_signed_url: signedUrl,
          gst_bill_pdf_signed_url: gstSignedUrl
        });
      }
    }

    return res.status(200).json({
      success: true,
      requisitions: enriched,
      pagination: {
        page,
        limit: hasPagination ? limit : (count || enriched.length),
        total: count || 0,
        totalPages: hasPagination ? Math.ceil((count || 0) / limit) : 1
      }
    });

  } catch (error) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('getRequisitions failed:', error);
    } else {
      console.error(`getRequisitions failed: ${error.message}`);
    }
    return res.status(500).json({ success: false, message: 'Failed to retrieve requisitions.' });
  }
}

/**
 * GET /api/v1/auth/requisitions/:id
 * Retrieves a single requisition by ID.
 */
async function getRequisitionById(req, res) {
  const { id } = req.params;
  if (!uuidRegex.test(id)) {
    return res.status(400).json({ success: false, message: 'Invalid requisition ID.' });
  }

  try {
    const { data: requisition, error } = await supabase
      .from('requisitions')
      .select('*')
      .eq('requisition_id', id)
      .maybeSingle();

    if (error) throw error;
    if (!requisition) {
      return res.status(404).json({ success: false, message: 'Requisition not found.' });
    }

    // Visibility gate
    if (req.user.role === 'je' && requisition.requester_user_id !== req.user.mobile_number) {
      return res.status(404).json({ success: false, message: 'Requisition not found.' });
    }

    if (req.user.role === 'zo' && requisition.zo_user_id !== req.user.mobile_number) {
      return res.status(404).json({ success: false, message: 'Requisition not found.' });
    }

    const userMap = await resolveDisplayNames([
      requisition.requester_user_id,
      requisition.approved_user_id,
      requisition.zo_user_id,
      requisition.cancelled_by
    ]);

    // Generate signed URLs
    let signedUrl = null;
    let gstSignedUrl = null;
    if (requisition.requisition_pdf_url) {
      const { data: signData } = await supabase.storage
        .from('requisition-pdfs')
        .createSignedUrl(requisition.requisition_pdf_url, 3600);
      signedUrl = signData?.signedUrl || null;
    }
    if (requisition.gst_bill_pdf_url) {
      const { data: signData } = await supabase.storage
        .from('gst-bills')
        .createSignedUrl(requisition.gst_bill_pdf_url, 3600);
      gstSignedUrl = signData?.signedUrl || null;
    }

    // Calculate remainingEstimateAmount
    let remainingEstimateAmount = null;
    if (requisition.estimate_amount !== null) {
      const { data: comm } = await supabase
        .from('requisitions')
        .select('requisition_amount, requisition_status, approved_amount')
        .eq('work_order_no', requisition.work_order_no)
        .neq('requisition_status', 'Cancelled');
      const commAmt = (comm || []).reduce((sum, item) => {
        if (item.requisition_status === 'Approved') {
          return sum + Number(item.approved_amount !== null && item.approved_amount !== undefined ? item.approved_amount : item.requisition_amount);
        }
        return sum + Number(item.requisition_amount);
      }, 0);
      remainingEstimateAmount = Number(requisition.estimate_amount) - commAmt;
    }

    // If this requisition was routed to Accounts, resolve the destination sheet
    // so the frontend can deep-link straight to it.
    let accountsSheet = null;
    if (requisition.accounts_line_item_id) {
      const { data: lineItem } = await supabase
        .from('acct_requisition_line_items')
        .select('sheet_id, acct_requisition_sheets(id, sheet_number)')
        .eq('id', requisition.accounts_line_item_id)
        .maybeSingle();
      if (lineItem?.acct_requisition_sheets) {
        accountsSheet = {
          sheet_id: lineItem.acct_requisition_sheets.id,
          sheet_number: lineItem.acct_requisition_sheets.sheet_number
        };
      }
    }

    let workLines = [];
    let subcontractorName = null;
    if (requisition.material_main_head === 'Sub Contractor' && requisition.subcontractor_id) {
      const [workLinesRes, contractorRes] = await Promise.all([
        supabase.from('subcontract_requisition_work_lines')
          .select('*, subcontract_work_master(sub_head, material_details, unit)')
          .eq('requisition_id', id)
          .order('subcontract_work_id'),
        supabase.from('subcontractor_master')
          .select('subcontractor_name')
          .eq('id', requisition.subcontractor_id)
          .maybeSingle()
      ]);
      if (workLinesRes.error) throw workLinesRes.error;
      workLines = workLinesRes.data || [];
      subcontractorName = contractorRes.data?.subcontractor_name || null;
    }

    return res.status(200).json({
      success: true,
      requisition: {
        ...requisition,
        subcontractor_name: subcontractorName,
        ...(workLines.length && { work_lines: workLines }),
        beneficiary_bank: requisition.beneficiary_bank_id ? {
          id: requisition.beneficiary_bank_id,
          bank_name: requisition.beneficiary_bank_name
        } : null,
        requester_name: userMap[requisition.requester_user_id] || requisition.requester_user_id || null,
        approved_name: userMap[requisition.approved_user_id] || requisition.approved_user_id || null,
        zo_name: userMap[requisition.zo_user_id] || userMap[requisition.approved_user_id] || requisition.zo_user_id || null,
        cancelled_name: userMap[requisition.cancelled_by] || requisition.cancelled_by || null,
        requisition_pdf_signed_url: signedUrl,
        gst_bill_pdf_signed_url: gstSignedUrl,
        remainingEstimateAmount,
        accounts_sheet: accountsSheet
      }
    });

  } catch (error) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('getRequisitionById failed:', error);
    } else {
      console.error(`getRequisitionById failed: ${error.message}`);
    }
    return res.status(500).json({ success: false, message: 'Failed to retrieve requisition.' });
  }
}

/**
 * PATCH /api/v1/auth/requisitions/:id/action
 * Approves or Holds a pending requisition.
 */
async function actOnRequisition(req, res) {
  if (!validate(req, res, actOnRequisitionSchema)) return;

  const { id } = req.params;
  const { action, approved_amount, remarks_approved_authority } = req.body;

  try {
    // 1. Fetch current requisition record
    const { data: reqRecord, error: fetchError } = await supabase
      .from('requisitions')
      .select('*')
      .eq('requisition_id', id)
      .maybeSingle();

    if (fetchError) throw fetchError;
    if (!reqRecord) {
      return res.status(404).json({ success: false, message: 'Requisition not found.' });
    }

    // ZO validation guard
    if (req.user.role === 'zo' && reqRecord.zo_user_id !== req.user.mobile_number) {
      return res.status(403).json({ success: false, message: 'Access denied. You can only action requisitions within your Zonal Office.' });
    }

    let updated;

    if (action === 'Hold') {
      let updatePayload = {
        approved_user_id: req.user.mobile_number,
        payment_date: new Date().toISOString(),
        remarks_approved_authority: remarks_approved_authority.trim(),
        requisition_status: 'Hold',
        approve_type: 'Hold'
      };

      const { data: heldReq, error: updateError } = await supabase
        .from('requisitions')
        .update(updatePayload)
        .eq('requisition_id', id)
        .in('requisition_status', ['Pending', 'Hold'])
        .select()
        .maybeSingle();

      if (updateError) throw updateError;
      if (!heldReq) {
        return res.status(409).json({
          success: false,
          message: 'Conflict: The requisition status was already changed by another action.'
        });
      }
      updated = heldReq;
    }

    if (action === 'Approve') {
      const hoAmount = Number(approved_amount);
      if (hoAmount > Number(reqRecord.requisition_amount)) {
        return res.status(400).json({
          success: false,
          message: 'Approved amount cannot exceed requisition amount.'
        });
      }

      // Call transactional RPC
      const allocations = req.body.work_amounts;
      const { data: approvedReq, error: rpcErr } = allocations
        ? await supabase.rpc('approve_multi_work_subcontract_requisition', {
          p_requisition_id: id, p_work_amounts: allocations, p_actioned_by: req.user.mobile_number,
          p_remarks: remarks_approved_authority.trim()
        })
        : await supabase.rpc('approve_requisition_transact', {
          p_requisition_id: id, p_approved_amount: hoAmount,
          p_actioned_by: req.user.mobile_number, p_remarks_approved_authority: remarks_approved_authority.trim()
        });

      if (rpcErr) {
        if (rpcErr.code === 'BAL01' || rpcErr.message?.includes('Insufficient available Zonal Office balance') || rpcErr.message?.includes('Insufficient available balance')) {
          return res.status(422).json({ success: false, message: 'Insufficient available Zonal Office balance.' });
        }
        if (rpcErr.code === 'BUD02' || rpcErr.message?.includes('exceeds the remaining Main Head capacity')) {
          return res.status(422).json({ success: false, message: rpcErr.message });
        }
        if (rpcErr.code === 'BUD04' || rpcErr.message?.includes('exceeds the remaining Subcontractor Ledger balance')) {
          return res.status(422).json({ success: false, message: rpcErr.message });
        }
        if (['P4B19', 'P6F03', 'P6F04', 'SDW15'].includes(rpcErr.code) || rpcErr.message?.includes('exceeds the Final Approved subcontract authorization') || rpcErr.message?.includes('remaining Cost Estimate work capacity')) {
          return res.status(422).json({ success: false, message: rpcErr.message, code: rpcErr.code });
        }
        throw rpcErr;
      }
      updated = approvedReq;
    }

    const { notifyJeRequisitionActed, notifyZoAndHoRequisitionActed } = require('../services/telegram.service');
    notifyJeRequisitionActed(reqRecord, updated).catch(err => {
      console.error(`[REQUISITION] Telegram notification failed: ${err.message}`);
    });
    notifyZoAndHoRequisitionActed(reqRecord, updated).catch(err => {
      console.error(`[REQUISITION] Telegram ZO/HO notification failed: ${err.message}`);
    });

    return res.status(200).json({
      success: true,
      requisition: updated,
      message: `Requisition has been ${action === 'Approve' ? 'approved' : 'placed on hold'}.`
    });

  } catch (error) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('actOnRequisition failed:', error);
    } else {
      console.error(`actOnRequisition failed: ${error.message}`);
    }
    return res.status(500).json({ success: false, message: 'Failed to process requisition action.' });
  }
}

/**
 * POST /api/v1/auth/requisitions/:id/pay-from-zo-balance
 * Selects the ZO Balance payment route for an Approved requisition - debits
 * the ZO's zo_balances float and writes a zo_fund_ledger entry (the logic
 * that used to run unconditionally inside approve_requisition_transact).
 */
async function payFromZoBalance(req, res) {
  if (!validate(req, res, payFromZoBalanceSchema)) return;

  const { id } = req.params;

  try {
    const { data: reqRecord, error: fetchError } = await supabase
      .from('requisitions')
      .select('*')
      .eq('requisition_id', id)
      .maybeSingle();

    if (fetchError) throw fetchError;
    if (!reqRecord) {
      return res.status(404).json({ success: false, message: 'Requisition not found.' });
    }

    if (req.user.role === 'zo' && reqRecord.zo_user_id !== req.user.mobile_number) {
      return res.status(403).json({ success: false, message: 'Access denied. You can only action requisitions within your Zonal Office.' });
    }

    const { data: updated, error: rpcErr } = await supabase.rpc('select_zo_balance_payment_transact', {
      p_requisition_id: id,
      p_actioned_by: req.user.mobile_number
    });

    if (rpcErr) {
      if (rpcErr.code === 'BAL01' || rpcErr.message?.includes('Insufficient available Zonal Office balance')) {
        return res.status(422).json({ success: false, message: 'Insufficient available Zonal Office balance.' });
      }
      if (rpcErr.code === 'STA01') {
        return res.status(409).json({ success: false, message: rpcErr.message });
      }
      if (rpcErr.code === 'RTE01') {
        return res.status(409).json({ success: false, message: rpcErr.message });
      }
      if (rpcErr.code === 'P0002' || rpcErr.message?.includes('not found')) {
        return res.status(404).json({ success: false, message: rpcErr.message });
      }
      throw rpcErr;
    }

    return res.status(200).json({
      success: true,
      requisition: updated,
      message: 'Requisition will be paid from the Zonal Office balance.'
    });

  } catch (error) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('payFromZoBalance failed:', error);
    } else {
      console.error(`payFromZoBalance failed: ${error.message}`);
    }
    return res.status(500).json({ success: false, message: 'Failed to select the ZO Balance payment route.' });
  }
}

/**
 * POST /api/v1/auth/requisitions/:id/send-to-accounts
 * Selects the Accounts payment route for an Approved requisition - creates an
 * Accounts line item (in an Open acct_requisition_sheets row) prefilled from
 * Finance data. Accounts fills in the debit account, payment mode, and cheque
 * details afterward through the existing line-item edit flow.
 */
async function sendToAccounts(req, res) {
  if (!validate(req, res, sendToAccountsSchema)) return;

  const { id } = req.params;

  try {
    const { data: reqRecord, error: fetchError } = await supabase
      .from('requisitions')
      .select('*')
      .eq('requisition_id', id)
      .maybeSingle();

    if (fetchError) throw fetchError;
    if (!reqRecord) {
      return res.status(404).json({ success: false, message: 'Requisition not found.' });
    }

    if (req.user.role === 'zo' && reqRecord.zo_user_id !== req.user.mobile_number) {
      return res.status(403).json({ success: false, message: 'Access denied. You can only action requisitions within your Zonal Office.' });
    }

    const { data, error: rpcErr } = await supabase.rpc('route_requisition_to_accounts_transact', {
      p_requisition_id: id,
      p_actor: req.user.mobile_number
    });

    if (rpcErr) {
      if (rpcErr.code === 'STA01') {
        return res.status(409).json({ success: false, message: rpcErr.message });
      }
      if (rpcErr.code === 'RTE01') {
        return res.status(409).json({ success: false, message: rpcErr.message });
      }
      if (rpcErr.code === 'P0002' || rpcErr.message?.includes('not found')) {
        return res.status(404).json({ success: false, message: rpcErr.message });
      }
      throw rpcErr;
    }

    return res.status(200).json({
      success: true,
      requisition: data.requisition,
      message: 'Requisition sent to Accounts.'
    });

  } catch (error) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('sendToAccounts failed:', error);
    } else {
      console.error(`sendToAccounts failed: ${error.message}`);
    }
    return res.status(500).json({ success: false, message: 'Failed to send the requisition to Accounts.' });
  }
}

async function cleanupCancelledRequisitionAttachments(requisitionId, actor) {
  const { data: attachments, error: acquireError } = await supabase.rpc('acquire_cancelled_requisition_attachment_cleanup', {
    p_requisition_id: requisitionId,
    p_actor: actor
  });
  if (acquireError) throw acquireError;
  const failures = [];
  for (const attachment of attachments || []) {
    const { error: removeError } = await supabase.storage.from(attachment.bucket).remove([attachment.storage_path]);
    if (removeError) {
      failures.push({ attachment_id: attachment.attachment_id, error: removeError.message });
      continue;
    }
    const { error: finalizeError } = await supabase.rpc('finalize_requisition_attachment_delete', {
      p_attachment_id: attachment.attachment_id
    });
    if (finalizeError) failures.push({ attachment_id: attachment.attachment_id, error: finalizeError.message });
  }
  return failures;
}

/** PATCH /api/v1/auth/requisitions/:id/cancel */
async function cancelRequisition(req, res) {
  if (!validate(req, res, cancelRequisitionSchema)) return;

  const { id } = req.params;

  try {
    const { data: reqRecord, error: fetchError } = await supabase
      .from('requisitions')
      .select('*')
      .eq('requisition_id', id)
      .maybeSingle();

    if (fetchError) throw fetchError;
    if (!reqRecord) {
      return res.status(404).json({ success: false, message: 'Requisition not found.' });
    }

    // Role ownership guard
    const isAdmin = req.user.role === 'admin';
    if (!isAdmin && reqRecord.requester_user_id !== req.user.mobile_number) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only the JE who created this requisition can cancel it.'
      });
    }

    // Status guard
    if (reqRecord.requisition_status !== 'Pending' && reqRecord.requisition_status !== 'Hold') {
      return res.status(403).json({
        success: false,
        message: `Only Pending or Hold requisitions can be cancelled. Current status: ${reqRecord.requisition_status}`
      });
    }

    // Mark the row cancelled and clear references before external storage work.
    // Storage deletion is retried per attachment below; the cancelled row remains
    // safe to retry and never points at a file that should be used operationally.
    const { data: updated, error: updateError } = await supabase
      .from('requisitions')
      .update({
        requisition_status: 'Cancelled',
        cancelled_by: req.user.mobile_number,
        cancelled_at: new Date().toISOString(),
        requisition_pdf_url: null,
        gst_bill_pdf_url: null
      })
      .eq('requisition_id', id)
      .in('requisition_status', ['Pending', 'Hold'])
      .select()
      .maybeSingle();

    if (updateError) throw updateError;
    if (!updated) {
      return res.status(409).json({
        success: false,
        message: 'Conflict: The requisition was already acted upon.'
      });
    }

    let cleanupFailures;
    try {
      cleanupFailures = await cleanupCancelledRequisitionAttachments(id, req.user.mobile_number);
    } catch (cleanupError) {
      // Cancellation is the business transaction. Attachment cleanup is an
      // external, retryable side effect and must not turn a successful
      // cancellation into an HTTP 500.
      cleanupFailures = [{ stage: 'acquire', error: cleanupError.message }];
    }

    return res.status(200).json({
      success: true,
      requisition: updated,
      message: cleanupFailures.length
        ? 'Requisition cancelled; some attachment cleanup will require retry.'
        : 'Requisition cancelled successfully.',
      cleanup_pending: cleanupFailures.length > 0
    });

  } catch (error) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('cancelRequisition failed:', error);
    } else {
      console.error(`cancelRequisition failed: ${error.message}`);
    }
    return res.status(500).json({ success: false, message: 'Failed to cancel requisition.' });
  }
}

/** POST /api/v1/auth/requisitions/:id/retry-attachment-cleanup */
async function retryCancelledRequisitionAttachmentCleanup(req, res) {
  const { id } = req.params;
  try {
    const { data: reqRecord, error } = await supabase.from('requisitions').select('requisition_id, requisition_status, requester_user_id').eq('requisition_id', id).maybeSingle();
    if (error) throw error;
    if (!reqRecord) return res.status(404).json({ success: false, message: 'Requisition not found.' });
    if (req.user.role !== 'admin' && reqRecord.requester_user_id !== req.user.mobile_number) return res.status(403).json({ success: false, message: 'Access denied.' });
    if (reqRecord.requisition_status !== 'Cancelled') return res.status(409).json({ success: false, message: 'Attachment cleanup is only available for cancelled requisitions.' });
    const failures = await cleanupCancelledRequisitionAttachments(id, req.user.mobile_number);
    return res.status(200).json({ success: true, cleanup_pending: failures.length > 0, failures });
  } catch (error) {
    console.error(`retryCancelledRequisitionAttachmentCleanup failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retry attachment cleanup.' });
  }
}

/**
 * GET /api/v1/auth/requisitions/capacity
 * Fetches current Main Head Estimated Amount, Total ZO-Approved Amount, and Remaining Main Head Capacity.
 */
async function getMainHeadCapacity(req, res) {
  const { work_order_no, material_main_head } = req.query;

  if (!work_order_no || !material_main_head) {
    return res.status(400).json({
      success: false,
      message: 'work_order_no and material_main_head query parameters are required.'
    });
  }

  try {
    const capacity = await computeMainHeadCapacity(work_order_no, material_main_head);

    return res.status(200).json({
      success: true,
      mainHeadEstimate: capacity.mainHeadEstimate,
      cumulativeApproved: capacity.cumulativeApproved,
      remainingCapacity: capacity.remainingCapacity,
      estimateLifecycle: capacity.estimateLifecycle
    });
  } catch (error) {
    console.error(`getMainHeadCapacity failed: ${error.message}`);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve Main Head capacity.'
    });
  }
}

/**
 * GET /api/v1/auth/requisitions/subcontractor-capacity
 * Fetches current Estimated Total, Paid So Far, and Remaining Balance for a
 * (work_order_no, material_sub_head, material_details) Subcontractor Ledger
 * entry, read straight from subcontractor_balances (a persisted cache, not
 * a live SUM — unlike computeMainHeadCapacity, this balance must survive an
 * estimate reopen, during which there is briefly no 'Final Approved'
 * estimate row for the work order to sum from).
 */
async function getSubcontractorCapacity(req, res) {
  const { work_order_no, material_sub_head, material_details } = req.query;

  if (!work_order_no || !material_sub_head || !material_details) {
    return res.status(400).json({
      success: false,
      message: 'work_order_no, material_sub_head, and material_details query parameters are required.'
    });
  }

  try {
    const capacity = await computeSubcontractorCapacity(work_order_no, material_sub_head, material_details);
    return res.status(200).json({ success: true, ...capacity });
  } catch (error) {
    console.error(`getSubcontractorCapacity failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve Subcontractor Ledger capacity.' });
  }
}

/** GET /requisitions/subcontract-finance-capacity — canonical Phase 6 read model. */
async function getSubcontractFinanceCapacity(req, res) {
  const { work_order_no, subcontractor_id, subcontract_work_id } = req.query;
  if (!work_order_no || !uuidRegex.test(String(subcontractor_id || '')) || !uuidRegex.test(String(subcontract_work_id || ''))) {
    return res.status(400).json({ success: false, message: 'work_order_no, subcontractor_id, and subcontract_work_id are required and must be valid UUIDs.' });
  }
  try {
    const cleanWorkOrderNo = work_order_no.trim();
    const allowed = await visibleWorkOrders(req.user);

    if (allowed !== null && !allowed.includes(cleanWorkOrderNo)) {
      return res.status(403).json({
        success: false,
        message: 'You are not assigned to this Work Order.'
      });
    }

    const capacity = await computeSubcontractFinanceCapacity(cleanWorkOrderNo, subcontractor_id, subcontract_work_id);
    return res.status(200).json({ success: true, capacity });
  } catch (error) {
    console.error(`getSubcontractFinanceCapacity failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve subcontract finance capacity.' });
  }
}

async function getSubcontractRequisitionReview(req, res) {
  const { id } = req.params;
  if (!uuidRegex.test(id)) {
    return res.status(400).json({ success: false, message: 'Invalid requisition ID.' });
  }

  try {
    let query = supabase.from('requisitions')
      .select('work_order_no, material_main_head, subcontractor_id, subcontract_work_id, subcontract_measurement')
      .eq('requisition_id', id);
    if (req.user.role === 'zo') {
      query = query.eq('zo_user_id', req.user.mobile_number);
    }
    const { data: requisition, error } = await query.maybeSingle();
    if (error) throw error;
    if (!requisition) {
      return res.status(404).json({ success: false, message: 'Requisition not found.' });
    }

    const { work_order_no, material_main_head, subcontractor_id, subcontract_work_id, subcontract_measurement } = requisition;
    if (material_main_head !== 'Sub Contractor' || !subcontractor_id || !subcontract_work_id) {
      return res.status(422).json({ success: false, message: 'Requisition has no canonical subcontract scope.' });
    }
    const { data: workLines, error: workLinesError } = await supabase.from('subcontract_requisition_work_lines')
      .select('*, subcontract_work_master(sub_head, material_details, unit)')
      .eq('requisition_id', id)
      .order('subcontract_work_id');
    if (workLinesError) throw workLinesError;
    if (workLines.length) {
      const lines = await Promise.all(workLines.map(async (line) => ({
        ...line,
        capacity: await computeSubcontractFinanceCapacity(work_order_no, subcontractor_id, line.subcontract_work_id)
      })));
      return res.json({ success: true, work_lines: lines });
    }
    const [capacity, progressResult] = await Promise.all([
      computeSubcontractFinanceCapacity(work_order_no, subcontractor_id, subcontract_work_id),
      supabase.rpc('get_subcontract_requisition_progress', {
        p_work_order_no: work_order_no,
        p_subcontractor_id: subcontractor_id,
        p_subcontract_work_id: subcontract_work_id,
        p_work_period_from: subcontract_measurement?.work_period_from ?? null,
        p_work_period_to: subcontract_measurement?.work_period_to ?? null
      })
    ]);
    if (progressResult.error) throw progressResult.error;
    return res.json({ success: true, capacity, progress: progressResult.data });
  } catch (error) {
    console.error('getSubcontractRequisitionReview failed:', error.message);
    return res.status(500).json({ success: false, message: 'Failed to load subcontract review figures.' });
  }
}

async function getSubcontractRequisitionProgress(req, res) {
  const { work_order_no, subcontractor_id, subcontract_work_id, work_period_from, work_period_to } = req.query;
  try {
    const allowed = await visibleWorkOrders(req.user);
    if (allowed !== null && !allowed.includes(work_order_no)) {
      return res.status(403).json({ success: false, message: 'You are not assigned to this Work Order.' });
    }

    const { data, error } = await supabase.rpc('get_subcontract_requisition_progress', {
      p_work_order_no: work_order_no,
      p_subcontractor_id: subcontractor_id,
      p_subcontract_work_id: subcontract_work_id,
      p_work_period_from: work_period_from ?? null,
      p_work_period_to: work_period_to ?? null
    });
    if (error) throw error;
    return res.json({ success: true, progress: data });
  } catch (error) {
    console.error(`getSubcontractRequisitionProgress failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to load subcontract work progress.' });
  }
}

/**
 * GET /api/v1/auth/requisitions/subcontractor-ledger
 * Browse view over subcontractor_balances (047_subcontractor_ledger.sql) —
 * one row per (work_order_no, material_sub_head, material_details), i.e.
 * per subcontractor-on-a-work-order. Optional work_order_no filter and a
 * free-text search over sub head / subcontractor name. Enriched with each
 * work order's department/site_details for display, the same shape
 * getCreditLedger uses for its beneficiary/source enrichment.
 */
async function getSubcontractorLedger(req, res) {
  try {
    const query = req.query || {};
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    let limit = parseInt(query.limit, 10) || 20;
    if (limit < 1) limit = 20;
    limit = Math.min(limit, 100);
    const offset = (page - 1) * limit;

    // 1. Authorization: Work Order restriction check
    const allowed = await visibleWorkOrders(req.user);
    if (allowed !== null) {
      if (query.work_order_no) {
        if (!allowed.includes(query.work_order_no.trim())) {
          return res.status(403).json({ success: false, message: 'You are not assigned to this Work Order.' });
        }
      } else if (allowed.length === 0) {
        return res.status(200).json({
          success: true,
          contractors: [],
          balances: [],
          pagination: { page: 1, limit, total: 0, totalPages: 1 }
        });
      }
    }

    // 2. Query canonical summary RPC
    const pSubcontractorId = query.subcontractor_id && uuidRegex.test(query.subcontractor_id) ? query.subcontractor_id : null;
    const { data: canonicalRows, error } = await supabase.rpc('get_canonical_subcontractor_summary', {
      p_work_order_no: query.work_order_no ? query.work_order_no.trim() : null,
      p_subcontractor_id: pSubcontractorId,
      p_search: query.search?.trim() || null
    });

    if (error) throw error;

    let contractors = canonicalRows || [];

    // 3. Filter scopes for restricted users
    if (allowed !== null) {
      contractors = contractors.map(c => {
        const accessibleScopes = (c.scopes || []).filter(s => allowed.includes(s.work_order_no));
        if (accessibleScopes.length === 0) return null;
        const total_approved = accessibleScopes.reduce((sum, s) => sum + Number(s.approved_scope || 0), 0);
        const total_reserved = accessibleScopes.reduce((sum, s) => sum + Number(s.reserved || 0), 0);
        const total_paid = accessibleScopes.reduce((sum, s) => sum + Number(s.paid || 0), 0);
        const total_remaining = accessibleScopes.reduce((sum, s) => sum + Number(s.remaining || 0), 0);
        const scope_count = accessibleScopes.reduce((sum, s) => sum + (s.works?.length || 0), 0);
        return {
          ...c,
          total_approved: Number(total_approved.toFixed(2)),
          total_reserved: Number(total_reserved.toFixed(2)),
          total_paid: Number(total_paid.toFixed(2)),
          total_remaining: Number(total_remaining.toFixed(2)),
          work_order_count: accessibleScopes.length,
          scope_count,
          scopes: accessibleScopes
        };
      }).filter(Boolean);
    }

    // 4. If canonical contractors exist and export=true is requested, return all matching contractors and all their scopes
    if (contractors.length > 0 && query.export === 'true') {
      const allFlatBalances = [];
      for (const c of contractors) {
        for (const s of (c.scopes || [])) {
          for (const w of (s.works || [])) {
            allFlatBalances.push({
              subcontractor_id: c.subcontractor_id,
              subcontractor_name: c.subcontractor_name,
              work_order_no: s.work_order_no,
              department: s.department,
              site_details: s.site_details,
              project: { department: s.department, site_details: s.site_details },
              material_sub_head: w.sub_head,
              material_details: w.material_details,
              subcontract_work_id: w.subcontract_work_id,
              unit: w.unit,
              estimated_total: Number(w.approved_scope || 0),
              total_paid: Number(w.paid || 0),
              reserved_amount: Number(w.reserved || 0),
              remaining_balance: Number(w.remaining || 0),
              available_balance: Number(w.remaining || 0),
              is_active: c.is_active
            });
          }
        }
      }

      return res.status(200).json({
        success: true,
        contractors,
        balances: allFlatBalances,
        pagination: {
          page: 1,
          limit: contractors.length || 1,
          total: contractors.length,
          totalPages: 1
        }
      });
    }

    if (contractors.length === 0) {
      let legacyDbQuery = supabase
        .from('subcontractor_balance_summary')
        .select('*', { count: 'exact' });

      if (query.work_order_no) {
        legacyDbQuery = legacyDbQuery.eq('work_order_no', query.work_order_no.trim());
      } else if (allowed !== null) {
        legacyDbQuery = legacyDbQuery.in('work_order_no', allowed);
      }

      if (query.search) {
        const s = query.search.trim().replace(/[,()]/g, ' ').trim();
        if (s) {
          legacyDbQuery = legacyDbQuery.or(`material_details.ilike.%${s}%,material_sub_head.ilike.%${s}%,work_order_no.ilike.%${s}%`);
        }
      }

      legacyDbQuery = legacyDbQuery.order('updated_at', { ascending: false });
      if (query.export !== 'true') {
        legacyDbQuery = legacyDbQuery.range(offset, offset + limit - 1);
      }

      const { data: legacyBalances, count, error: legacyErr } = await legacyDbQuery;
      if (legacyErr) throw legacyErr;

      const workOrderNos = [...new Set((legacyBalances || []).map(b => b.work_order_no))];
      let projectMap = {};
      if (workOrderNos.length > 0) {
        const { data: projects } = await supabase
          .from('projects_master')
          .select('work_order_no, department, site_details')
          .in('work_order_no', workOrderNos);
        projectMap = (projects || []).reduce((acc, p) => { acc[p.work_order_no] = p; return acc; }, {});
      }

      const enriched = (legacyBalances || []).map(b => ({
        ...b,
        project: projectMap[b.work_order_no] || null
      }));

      return res.status(200).json({
        success: true,
        contractors: [],
        balances: enriched,
        legacy: true,
        pagination: {
          page: query.export === 'true' ? 1 : page,
          limit: query.export === 'true' ? (enriched.length || 1) : limit,
          total: count || enriched.length,
          totalPages: query.export === 'true' ? 1 : Math.max(Math.ceil((count || 0) / limit), 1)
        }
      });
    }

    const total = contractors.length;
    const pagedContractors = contractors.slice(offset, offset + limit);

    // Build page-scoped flattened balances directly from the paginated contractors on this page
    const pageFlatBalances = [];
    for (const c of pagedContractors) {
      for (const s of (c.scopes || [])) {
        for (const w of (s.works || [])) {
          pageFlatBalances.push({
            subcontractor_id: c.subcontractor_id,
            subcontractor_name: c.subcontractor_name,
            work_order_no: s.work_order_no,
            department: s.department,
            site_details: s.site_details,
            project: { department: s.department, site_details: s.site_details },
            material_sub_head: w.sub_head,
            material_details: w.material_details,
            subcontract_work_id: w.subcontract_work_id,
            unit: w.unit,
            estimated_total: Number(w.approved_scope || 0),
            total_paid: Number(w.paid || 0),
            reserved_amount: Number(w.reserved || 0),
            remaining_balance: Number(w.remaining || 0),
            available_balance: Number(w.remaining || 0),
            is_active: c.is_active
          });
        }
      }
    }

    return res.status(200).json({
      success: true,
      contractors: pagedContractors,
      balances: pageFlatBalances,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(Math.ceil(total / limit), 1)
      }
    });
  } catch (error) {
    console.error(`getSubcontractorLedger failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve Subcontractor Ledger.' });
  }
}

/**
 * GET /api/v1/auth/requisitions/subcontractor-ledger/entries
 * The append-only transaction trail (subcontractor_ledger) — every credit
 * (estimate item HO approval), debit (requisition approval), and administrative
 * adjustment, newest first, with actor names, requisition numbers, remarks,
 * credit/debit breakdown, and chronological running balances.
 * Supports filtering by subcontractor_id, work_order_no, subcontract_work_id,
 * material_sub_head, material_details, search term, and date range.
 */
async function getSubcontractorLedgerEntries(req, res) {
  const { work_order_no, material_sub_head, material_details, subcontractor_id, subcontract_work_id, search, date_from, date_to } = req.query || {};

  try {
    // 1. Authorization: Work Order restriction check
    const allowed = await visibleWorkOrders(req.user);
    if (allowed !== null) {
      if (work_order_no) {
        if (!allowed.includes(work_order_no.trim())) {
          return res.status(403).json({ success: false, message: 'You are not assigned to this Work Order.' });
        }
      }
    }

    const cleanSubcontractorId = subcontractor_id && uuidRegex.test(subcontractor_id) ? subcontractor_id : null;
    const cleanWorkId = subcontract_work_id && uuidRegex.test(subcontract_work_id) ? subcontract_work_id : null;

    // 2. Query canonical RPC (supports both single-contractor and cross-contractor queries)
    const { data: canonicalRows, error } = await supabase.rpc('get_canonical_subcontractor_ledger_entries', {
      p_subcontractor_id: cleanSubcontractorId,
      p_work_order_no: work_order_no?.trim() || null,
      p_subcontract_work_id: cleanWorkId,
      p_search: search?.trim() || null,
      p_date_from: date_from ? `${date_from}T00:00:00+05:30` : null,
      p_date_to: date_to ? `${date_to}T23:59:59.999+05:30` : null
    });

    if (error) throw error;

    if (canonicalRows && canonicalRows.length > 0) {
      let rawEntries = canonicalRows.map(row => ({
        ...(row.entry || {}),
        scope_opening_balance: Number(row.scope_opening_balance || 0),
        scope_closing_balance: Number(row.scope_closing_balance || 0)
      }));

      // Filter by visible work orders if user is restricted and no specific WO filter
      if (allowed !== null) {
        rawEntries = rawEntries.filter(e => allowed.includes(e.work_order_no));
      }

      const requisitionIds = [...new Set(rawEntries
        .filter((entry) => entry.reference_type === 'REQUISITION' && entry.requisition_no)
        .map((entry) => entry.reference_id))];
      const measurementsByRequisition = new Map();
      for (let offset = 0; offset < requisitionIds.length; offset += 100) {
        const { data, error: measurementError } = await supabase.from('requisitions')
          .select('requisition_id, subcontract_measurement, subcontract_requisition_work_lines(subcontract_work_id, measurement)')
          .in('requisition_id', requisitionIds.slice(offset, offset + 100));
        if (measurementError) throw measurementError;
        for (const requisition of data || []) measurementsByRequisition.set(requisition.requisition_id, requisition);
      }

      const userMap = await resolveDisplayNames(rawEntries.map(e => e.created_by));

      const enriched = rawEntries.map((entry) => {
        const requisition = entry.reference_type === 'REQUISITION'
          ? measurementsByRequisition.get(entry.reference_id) : undefined;
        const lines = requisition?.subcontract_requisition_work_lines;
        const measurement = lines?.length
          ? lines.find((line) => line.subcontract_work_id === entry.subcontract_work_id)?.measurement
          : requisition?.subcontract_measurement;
        return {
          ...entry,
          claimed_work_qty: measurement?.claimed_work_qty ?? null,
          claimed_work_unit: measurement?.unit ?? null,
          created_by_name: userMap[entry.created_by] || entry.created_by,
          reference_doc_no: entry.requisition_no || (entry.reference_type ? `${entry.reference_type}: ${entry.reference_id?.slice(0, 8)}` : null)
        };
      });

      return res.status(200).json({ success: true, entries: enriched });
    }

    // 3. Fallback to legacy RPC for non-canonical legacy queries when canonical rows are empty and no UUID specified
    if (!cleanSubcontractorId && !cleanWorkId) {
      const { data: ledgerRows, error: legacyErr } = await supabase.rpc('get_subcontractor_ledger_entries', {
        p_work_order_no: work_order_no?.trim() || null,
        p_material_sub_head: material_sub_head?.trim() || null,
        p_material_details: material_details?.trim() || null,
        p_search: search?.trim() || null,
        p_date_from: date_from ? `${date_from}T00:00:00+05:30` : null,
        p_date_to: date_to ? `${date_to}T23:59:59.999+05:30` : null
      });

      if (legacyErr) throw legacyErr;

      let rawEntries = (ledgerRows || []).map(row => ({
        ...(row.entry || {}),
        opening_balance: Number(row.opening_balance || 0),
        closing_balance: Number(row.closing_balance || 0)
      }));

      if (allowed !== null) {
        rawEntries = rawEntries.filter(e => allowed.includes(e.work_order_no));
      }

      const userMap = await resolveDisplayNames(rawEntries.map(e => e.created_by));

      const enriched = rawEntries.map(e => ({
        ...e,
        created_by_name: userMap[e.created_by] || e.created_by,
        reference_doc_no: e.requisition_no || (e.reference_type ? `${e.reference_type}: ${e.reference_id?.slice(0, 8)}` : null)
      }));

      return res.status(200).json({ success: true, entries: enriched });
    }

    return res.status(200).json({ success: true, entries: [] });
  } catch (error) {
    console.error(`getSubcontractorLedgerEntries failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve Subcontractor Ledger entries.' });
  }
}

/**
 * GET /api/v1/auth/requisitions/subcontractor-ledger/requisitions
 * Every Requisition raised against a Sub Contractor, across every work
 * order — the raw material for "group by subcontractor" reporting, since
 * subcontractor_balances itself is deliberately scoped per work order (see
 * 047_subcontractor_ledger.sql's design notes) and can't answer "show me
 * everything raised against this person." Filterable by work_order_no,
 * a sub head/subcontractor-name search, and a requisition creation date
 * range; grouping by (material_sub_head, material_details) is left to the
 * caller (the browse UI groups client-side; an Excel export just wants the
 * flat filtered rows).
 */
async function getSubcontractorRequisitions(req, res) {
  try {
    const query = req.query || {};
    const dateBasis = ['approved', 'paid'].includes(query.date_basis) ? query.date_basis : 'created';
    const dateCol = dateBasis === 'approved' ? 'zo_actioned_at' : dateBasis === 'paid' ? 'payment_date' : 'created_at';

    // 1. Authorization: Work Order restriction check
    const allowed = await visibleWorkOrders(req.user);
    if (allowed !== null) {
      if (query.work_order_no) {
        if (!allowed.includes(query.work_order_no.trim())) {
          return res.status(403).json({ success: false, message: 'You are not assigned to this Work Order.' });
        }
      } else if (allowed.length === 0) {
        return res.status(200).json({ success: true, requisitions: [] });
      }
    }

    let dbQuery = supabase
      .from('requisitions')
      .select('*, subcontractor:subcontractor_id (id, subcontractor_name), subcontract_work:subcontract_work_id (id, sub_head, material_details, unit)')
      .eq('material_main_head', 'Sub Contractor');

    if (query.work_order_no) {
      dbQuery = dbQuery.eq('work_order_no', query.work_order_no.trim());
    } else if (allowed !== null) {
      dbQuery = dbQuery.in('work_order_no', allowed);
    }

    if (query.subcontractor_id && uuidRegex.test(query.subcontractor_id)) {
      dbQuery = dbQuery.eq('subcontractor_id', query.subcontractor_id);
    }

    if (dateBasis === 'approved') {
      dbQuery = dbQuery.not('zo_actioned_at', 'is', null);
    } else if (dateBasis === 'paid') {
      dbQuery = dbQuery.not('payment_date', 'is', null);
    }

    if (query.date_from) {
      dbQuery = dbQuery.gte(dateCol, `${query.date_from}T00:00:00+05:30`);
    }
    if (query.date_to) {
      dbQuery = dbQuery.lte(dateCol, `${query.date_to}T23:59:59.999+05:30`);
    }

    dbQuery = dbQuery.order('material_details', { ascending: true })
      .order('created_at', { ascending: false }).order('requisition_id');

    const pageSize = 1000;
    const rawRequisitions = [];
    const workLinesByReqId = {};
    for (let offset = 0; ; offset += pageSize) {
      const { data: requisitions, error } = await dbQuery.range(offset, offset + pageSize - 1);
      if (error) throw error;
      const page = requisitions || [];
      rawRequisitions.push(...page);

      // Bound the IN list independently of the work-line response size.
      const ids = page.map((r) => r.requisition_id);
      for (let start = 0; start < ids.length; start += 100) {
        const workQuery = supabase.from('subcontract_requisition_work_lines')
          .select('*, subcontract_work_master(sub_head, material_details, unit)')
          .in('requisition_id', ids.slice(start, start + 100))
          .order('subcontract_work_id').order('id');
        for (let lineOffset = 0; ; lineOffset += pageSize) {
          const { data: workLines, error: workLinesError } = await workQuery.range(lineOffset, lineOffset + pageSize - 1);
          if (workLinesError) throw workLinesError;
          const lines = workLines || [];
          for (const line of lines) {
            (workLinesByReqId[line.requisition_id] ??= []).push(line);
          }
          if (lines.length < pageSize) break;
        }
      }
      if (page.length < pageSize) break;
    }

    let filtered = rawRequisitions.map((r) => ({
      ...r,
      subcontractor_name: r.subcontractor?.subcontractor_name || r.subcontractor_name || null,
      work_lines: workLinesByReqId[r.requisition_id] || []
    }));

    if (query.subcontract_work_id && uuidRegex.test(query.subcontract_work_id)) {
      filtered = filtered.filter((r) =>
        r.subcontract_work_id === query.subcontract_work_id ||
        r.work_lines.some((wl) => wl.subcontract_work_id === query.subcontract_work_id)
      );
    }

    if (query.search) {
      const term = query.search.toLowerCase();
      filtered = filtered.filter(r =>
        r.subcontractor?.subcontractor_name?.toLowerCase().includes(term) ||
        r.subcontractor_name?.toLowerCase().includes(term) ||
        r.subcontract_work?.sub_head?.toLowerCase().includes(term) ||
        r.subcontract_work?.material_details?.toLowerCase().includes(term) ||
        r.work_lines.some((wl) =>
          wl.subcontract_work_master?.sub_head?.toLowerCase().includes(term) ||
          wl.subcontract_work_master?.material_details?.toLowerCase().includes(term)
        ) ||
        r.material_sub_head?.toLowerCase().includes(term) ||
        r.material_details?.toLowerCase().includes(term) ||
        r.work_order_no?.toLowerCase().includes(term) ||
        r.requisition_no?.toLowerCase().includes(term)
      );
    }

    const userMap = await resolveDisplayNames(filtered.flatMap(r => [r.requester_user_id, r.approved_user_id]));
    const enriched = filtered.map(r => ({
      ...r,
      requester_name: userMap[r.requester_user_id] || r.requester_user_id || null,
      approved_name: userMap[r.approved_user_id] || r.approved_user_id || null
    }));

    return res.status(200).json({ success: true, requisitions: enriched });
  } catch (error) {
    console.error(`getSubcontractorRequisitions failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve Subcontractor requisitions.' });
  }
}

/**
 * POST /api/v1/auth/requisitions/subcontractor-ledger/adjust
 * Admin balance adjustment for a subcontractor ledger entry (HO or Admin only).
 * Audited and idempotent via adjustment_id.
 */
async function adjustSubcontractorBalance(req, res) {
  const {
    adjustment_id = crypto.randomUUID(),
    work_order_no,
    material_sub_head,
    material_details,
    adjustment_amount,
    remarks
  } = req.body;

  const actioned_by = req.user?.mobile_number;

  try {
    const { data: updatedBalance, error } = await supabase.rpc('adjust_subcontractor_balance_transact', {
      p_adjustment_id: adjustment_id,
      p_work_order_no: work_order_no.trim(),
      p_material_sub_head: material_sub_head.trim(),
      p_material_details: material_details.trim(),
      p_adjustment_amount: Number(adjustment_amount),
      p_remarks: remarks.trim(),
      p_actioned_by: actioned_by
    });

    if (error) {
      if (error.code === 'AUTH1' || error.code === 'AUTH2') {
        return res.status(403).json({ success: false, message: error.message });
      }
      if (error.code === 'P0002') {
        return res.status(404).json({ success: false, message: error.message });
      }
      if (error.code === 'BAL01' || error.code === 'BAL02' || error.code === 'VAL09' || error.code === 'VAL10' || error.code === 'VAL11') {
        return res.status(422).json({ success: false, message: error.message, code: error.code });
      }
      throw error;
    }

    return res.status(200).json({
      success: true,
      message: 'Subcontractor balance adjusted successfully.',
      balance: updatedBalance
    });
  } catch (error) {
    console.error(`adjustSubcontractorBalance failed: ${error.message}`);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to adjust subcontractor balance.'
    });
  }
}

/**
 * GET /requisitions/beneficiary-master?page=&limit=&search=
 * Paginated/searchable list backing the Beneficiary Master page, distinct
 * from searchProjectsBeneficiaries' typeahead below.
 */
async function getProjectsBeneficiaries(req, res) {
  try {
    const query = req.query || {};
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    let limit = parseInt(query.limit, 10) || 20;
    if (limit < 1) limit = 20;
    limit = Math.min(limit, 100);
    const offset = (page - 1) * limit;

    let dbQuery = supabase
      .from('projects_beneficiary_master')
      .select('*, indian_bank_master:beneficiary_bank_id (id, bank_name)', { count: 'exact' });

    if (query.search) {
      const term = query.search.replace(/[%,]/g, '');
      dbQuery = dbQuery.or(`beneficiary_ac_no.ilike.%${term}%,beneficiary_name.ilike.%${term}%`);
    }

    const { data: beneficiaries, count, error } = await dbQuery
      .order('beneficiary_name', { ascending: true })
      .range(offset, offset + limit - 1);
    if (error) throw error;

    const enriched = (beneficiaries || []).map(b => ({
      ...b,
      beneficiary_bank: b.indian_bank_master ? {
        id: b.indian_bank_master.id,
        bank_name: b.indian_bank_master.bank_name
      } : null,
      beneficiary_bank_name: b.indian_bank_master?.bank_name || b.beneficiary_bank_name
    }));

    const total = count || 0;
    return res.status(200).json({
      success: true,
      beneficiaries: enriched,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(Math.ceil(total / limit), 1)
      }
    });
  } catch (error) {
    console.error(`getProjectsBeneficiaries failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve beneficiaries.' });
  }
}

/**
 * PUT /requisitions/beneficiary-master
 * Manual add/edit entry point for the Beneficiary Master page, distinct from
 * the automatic upsert createRequisition performs on submit.
 */
async function upsertProjectsBeneficiary(req, res) {
  if (!validate(req, res, upsertProjectsBeneficiarySchema)) return;
  const { beneficiary_ac_no, beneficiary_ifsc, beneficiary_name, beneficiary_bank_name, beneficiary_bank_id } = req.body;

  let resolvedBankId = beneficiary_bank_id || null;
  let resolvedBankName = beneficiary_bank_name?.trim() || null;

  if (resolvedBankId) {
    const bankCheck = await validateActiveIndianBank(resolvedBankId);
    if (!bankCheck.valid) {
      if (bankCheck.reason === 'NOT_FOUND') {
        return res.status(422).json({ success: false, message: 'Selected bank does not exist.' });
      }
      if (bankCheck.reason === 'INACTIVE') {
        return res.status(422).json({ success: false, message: 'Selected bank is currently inactive.' });
      }
    }
    resolvedBankName = bankCheck.bank.bank_name;
  } else if (resolvedBankName) {
    const { data: matchedBank } = await supabase
      .from('indian_bank_master')
      .select('id, bank_name, is_active')
      .ilike('bank_name', resolvedBankName)
      .maybeSingle();
    if (matchedBank) {
      resolvedBankId = matchedBank.id;
      resolvedBankName = matchedBank.bank_name;
    }
  }

  try {
    const { data, error } = await supabase
      .from('projects_beneficiary_master')
      .upsert(
        {
          beneficiary_ac_no,
          beneficiary_ifsc: beneficiary_ifsc.toUpperCase(),
          beneficiary_name,
          beneficiary_bank_id: resolvedBankId,
          beneficiary_bank_name: resolvedBankName,
          last_used_at: new Date().toISOString(),
          created_by: req.user.mobile_number,
          updated_by: req.user.mobile_number
        },
        { onConflict: 'beneficiary_ac_no,beneficiary_ifsc' }
      )
      .select('*, indian_bank_master:beneficiary_bank_id (id, bank_name)')
      .single();

    if (error) throw error;

    const enriched = {
      ...data,
      beneficiary_bank: data.indian_bank_master ? {
        id: data.indian_bank_master.id,
        bank_name: data.indian_bank_master.bank_name
      } : null,
      beneficiary_bank_name: data.indian_bank_master?.bank_name || data.beneficiary_bank_name
    };

    return res.status(200).json({ success: true, beneficiary: enriched, message: 'Beneficiary saved.' });
  } catch (error) {
    console.error(`upsertProjectsBeneficiary failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to save beneficiary.' });
  }
}

/**
 * PUT /requisitions/indian-banks
 * Shared indian_bank_master table — same write path as the Accounts module's
 * equivalent endpoint, exposed here so Financial Twin users can add/deactivate
 * banks without needing Accounts access.
 */
async function upsertIndianBank(req, res) {
  if (!validate(req, res, upsertIndianBankSchema)) return;
  const { bank_name, is_active } = req.body;

  try {
    const { data, error } = await supabase
      .from('indian_bank_master')
      .upsert(
        {
          bank_name,
          is_active: is_active !== undefined ? is_active : true,
          created_by: req.user.mobile_number,
          updated_by: req.user.mobile_number
        },
        { onConflict: 'bank_name' }
      )
      .select()
      .single();

    if (error) throw error;

    invalidateBankCache();

    return res.status(200).json({ success: true, indianBank: data, message: 'Indian bank saved.' });
  } catch (error) {
    if (error?.code === 'PY409') return res.status(409).json({ success: false, code: 'PAYROLL_SOURCE_BUSY', message: error.message });
    console.error(`upsertIndianBank failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to save Indian bank.' });
  }
}

/**
 * GET /api/v1/auth/requisitions/beneficiary-suggestions?prefix=...&limit=...
 * Live typeahead for project payment requisition beneficiary account numbers or names.
 */
async function searchProjectsBeneficiaries(req, res) {
  const prefix = (req.query?.prefix || '').trim().replace(/[%_]/g, '');
  if (prefix.length < 3) {
    return res.status(200).json({ success: true, beneficiaries: [] });
  }
  const limit = Math.min(parseInt(req.query?.limit, 10) || 8, 20);
  const searchBy = req.query?.search_by;

  try {
    let query = supabase
      .from('projects_beneficiary_master')
      .select('id, beneficiary_name, beneficiary_ac_no, beneficiary_ifsc, beneficiary_bank_name, beneficiary_bank_id, last_used_at, indian_bank_master:beneficiary_bank_id (id, bank_name)');

    if (searchBy === 'name') {
      query = query.ilike('beneficiary_name', `%${prefix}%`);
    } else if (searchBy === 'ac_no') {
      query = query.like('beneficiary_ac_no', `${prefix}%`);
    } else if (/^\d+$/.test(prefix)) {
      query = query.like('beneficiary_ac_no', `${prefix}%`);
    } else {
      query = query.ilike('beneficiary_name', `%${prefix}%`);
    }

    const { data, error } = await query
      .order('last_used_at', { ascending: false, nullsFirst: false })
      .limit(limit);

    if (error) throw error;

    let activeBanks = null;
    try {
      activeBanks = await getActiveIndianBanks();
    } catch {
      activeBanks = [];
    }
    const bankNameMap = new Map((activeBanks || []).map(bank => [bank.bank_name.trim().toLowerCase(), bank]));

    const enriched = (data || []).map(b => {
      let bankId = b.beneficiary_bank_id || b.indian_bank_master?.id || null;
      let bankName = b.indian_bank_master?.bank_name || b.beneficiary_bank_name || null;
      if (!bankId && bankName) {
        const matched = bankNameMap.get(bankName.trim().toLowerCase());
        if (matched) {
          bankId = matched.id;
          bankName = matched.bank_name;
        }
      }
      return {
        id: b.id,
        beneficiary_name: b.beneficiary_name,
        beneficiary_ac_no: b.beneficiary_ac_no,
        beneficiary_ifsc: b.beneficiary_ifsc,
        beneficiary_bank_id: bankId,
        beneficiary_bank: bankId ? {
          id: bankId,
          bank_name: bankName
        } : null,
        beneficiary_bank_name: bankName,
        last_used_at: b.last_used_at
      };
    });

    return res.status(200).json({ success: true, beneficiaries: enriched });
  } catch (error) {
    console.error(`searchProjectsBeneficiaries failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to search project beneficiaries.' });
  }
}

/**
 * GET /requisitions/indian-banks
 * Returns active Indian banks for dropdown population.
 */
async function getIndianBanks(req, res) {
  try {
    const indianBanks = await getActiveIndianBanks();
    return res.status(200).json({ success: true, indianBanks });
  } catch (error) {
    console.error(`getIndianBanks failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve Indian banks.' });
  }
}

module.exports = {
  createRequisition,
  getRequisitions,
  getRequisitionById,
  actOnRequisition,
  payFromZoBalance,
  sendToAccounts,
  cancelRequisition,
  retryCancelledRequisitionAttachmentCleanup,
  getMainHeadCapacity,
  getSubcontractorCapacity,
  getSubcontractFinanceCapacity,
  getSubcontractRequisitionProgress,
  getSubcontractRequisitionReview,
  getSubcontractorLedger,
  getSubcontractorLedgerEntries,
  getSubcontractorRequisitions,
  adjustSubcontractorBalance,
  searchProjectsBeneficiaries,
  getProjectsBeneficiaries,
  upsertProjectsBeneficiary,
  upsertIndianBank,
  getIndianBanks
};
