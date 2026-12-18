'use strict';

const { supabase } = require('../db/supabase');
const validate = require('../validation/validate');
const {
  addLineItemSchema, updateLineItemSchema, actOnLineItemSchema, actOnLineItemsBatchSchema,
  resubmitLineItemSchema,
  upsertBankBalanceSchema, upsertAccountSubTitleSchema, upsertBeneficiarySchema,
  upsertParticularsSchema,
  upsertIndianBankSchema,
  exportNeftSchema,
  refreshIndianBanksCache
} = require('../validation/acctRequisition.schema');
const { buildBulkNeftWorkbook } = require('../services/bulkNeftExport.service');
const { getActiveIndianBanks, validateActiveIndianBank, invalidateBankCache } = require('../services/indianBanks.service');

const uuidRegex = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

// Every requisition_status a line item can carry — used to whitelist the
// getLineItems status filter, same "check against the known enum before
// .eq()" convention as getSheets' sheet_status and IMPORT_ELIGIBLE_STATUSES.
const LINE_ITEM_STATUSES = [
  'Pending HO Review', 'Approved', 'Partially Approved', 'On Hold',
  'Returned for Correction', 'Rejected', 'Pending Review', 'Credit Approved'
];

/**
 * Maps the custom ERRCODEs raised by the acct_requisition_* RPCs
 * (021_create_accounts_ho_approval.sql) to an HTTP status. Same inline-mapping
 * convention as fundRequests.controller.js's BUD02/EST01 handling — no shared
 * cross-controller helper in this codebase.
 */
function mapAcctRpcError(rpcErr) {
  switch (rpcErr.code) {
    case 'PY409':
    case 'STA01':
    case 'STA03':
    case 'STA05':
    case 'STA06':
    case 'STA07':
    case 'STA08':
    case 'STA09':
    case 'STA10':
    case 'STA11':
    case 'STA12':
      return { status: 409, message: rpcErr.message };
    case 'SDW15':
    case 'VAL01':
    case 'VAL02':
    case 'VAL03':
    case 'VAL04':
    case 'VAL05':
    case 'VAL06':
    case 'VAL07':
    case 'VAL09':
    case 'VAL10':
    case 'VAL11':
    case 'VAL12':
    case 'VAL13':
      return { status: 400, message: rpcErr.message };
    case 'BNK01':
      return { status: 404, message: rpcErr.message };
    case 'BAL01':
      return { status: 422, message: rpcErr.message };
    default:
      if (rpcErr.message && rpcErr.message.includes('not found')) {
        return { status: 404, message: rpcErr.message };
      }
      return null; // unmapped — caller should throw and fall through to 500
  }
}

// ============================================================================
// Sheets
// ============================================================================

/**
 * POST /acct-requisitions/sheets
 */
async function createSheet(req, res) {
  try {
    const p_date = req.body?.date || undefined;
    const { data, error: rpcErr } = await supabase.rpc('create_acct_sheet_transact', {
      p_created_by: req.user.mobile_number,
      ...(p_date ? { p_date } : {})
    });

    if (rpcErr) {
      const mapped = mapAcctRpcError(rpcErr);
      if (mapped) return res.status(mapped.status).json({ success: false, message: mapped.message });
      throw rpcErr;
    }

    return res.status(201).json({ success: true, sheet: data, message: 'Requisition sheet created.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`createSheet failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to create requisition sheet.' });
  }
}

/**
 * DELETE /acct-requisitions/sheets/:sheetId
 * Best-effort cleanup, called when the frontend leaves a sheet that's still
 * Open with zero line items — whether it was never touched or every item on
 * it was added then deleted. Deliberately NOT hooked into deleteLineItem
 * itself: deleting a row and then immediately adding a replacement in the
 * same session is normal editing, not abandonment, so the sheet must not
 * disappear out from under that flow. The DB trigger
 * (030_allow_empty_open_sheet_delete.sql) only permits deletion for this
 * exact still-Open-zero-items case, so this silently no-ops (still 200)
 * rather than erroring if the sheet is already gone, not Open, or no longer
 * empty by the time this runs.
 */
async function deleteSheetIfEmpty(req, res) {
  const { sheetId } = req.params;
  if (!uuidRegex.test(sheetId)) {
    return res.status(400).json({ success: false, message: 'Invalid UUID format.' });
  }

  try {
    const { data: sheet, error: sheetErr } = await supabase
      .from('acct_requisition_sheets')
      .select('id, sheet_status')
      .eq('id', sheetId)
      .maybeSingle();
    if (sheetErr) throw sheetErr;
    // Distinct from "still exists but no longer eligible" below —
    // `alreadyGone: true` lets the caller tell "someone else discarded it
    // already" (a harmless race, not really a failure) apart from "it's not
    // empty/Open anymore" (a real reason this specific attempt can't do
    // anything). The auto-cleanup on leaving a sheet's own detail page and
    // this manual list-row Discard button can race exactly this way.
    if (!sheet) {
      return res.status(200).json({ success: true, deleted: false, alreadyGone: true });
    }
    if (sheet.sheet_status !== 'Open') {
      return res.status(200).json({ success: true, deleted: false, alreadyGone: false });
    }

    const { count, error: countErr } = await supabase
      .from('acct_requisition_line_items')
      .select('id', { count: 'exact', head: true })
      .eq('sheet_id', sheetId);
    if (countErr) throw countErr;
    if (count > 0) {
      return res.status(200).json({ success: true, deleted: false, alreadyGone: false });
    }

    // Restores eligibility on any item imported into this sheet before
    // deleting it (039_delete_empty_sheet_restores_imports.sql) — this
    // sheet has 0 current items, but if an imported copy was added and then
    // removed again before submit, the source item elsewhere still points
    // imported_to_sheet_id here, which would otherwise block the delete
    // outright (ON DELETE RESTRICT).
    const { data: restoredCount, error: deleteErr } = await supabase.rpc('delete_empty_acct_sheet_transact', {
      p_sheet_id: sheetId
    });
    if (deleteErr) throw deleteErr;

    return res.status(200).json({ success: true, deleted: true, restoredImportCount: restoredCount || 0 });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`deleteSheetIfEmpty failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to clean up empty sheet.' });
  }
}

/**
 * GET /acct-requisitions/sheets
 */
async function getSheets(req, res) {
  try {
    const query = req.query || {};
    const page = Math.max(parseInt(query.page) || 1, 1);
    let limit = parseInt(query.limit) || 20;
    if (limit < 1) limit = 20;
    limit = Math.min(limit, 100);
    const offset = (page - 1) * limit;

    let dbQuery = supabase.from('acct_requisition_sheets').select('*', { count: 'exact' });

    if (query.sheet_status && ['Open', 'Submitted', 'Reviewed'].includes(query.sheet_status)) {
      dbQuery = dbQuery.eq('sheet_status', query.sheet_status);
    }

    if (query.sheet_number) {
      dbQuery = dbQuery.ilike('sheet_number', `%${query.sheet_number}%`);
    }

    if (query.date_from) {
      dbQuery = dbQuery.gte('created_at', query.date_from);
    }

    if (query.date_to) {
      // date_to is a plain date (YYYY-MM-DD); push to end-of-day so the
      // filter includes the whole day rather than cutting off at midnight.
      dbQuery = dbQuery.lte('created_at', `${query.date_to}T23:59:59.999`);
    }

    const { data: sheets, count, error } = await dbQuery
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;

    const sheetIds = (sheets || []).map(s => s.id);
    let statsMap = {};

    if (sheetIds.length > 0) {
      const { data: items, error: itemsErr } = await supabase
        .from('acct_requisition_line_items')
        .select('sheet_id, req_amount')
        .in('sheet_id', sheetIds);

      if (itemsErr) throw itemsErr;

      statsMap = (items || []).reduce((acc, item) => {
        const entry = acc[item.sheet_id] || { item_count: 0, total_req_amount: 0 };
        entry.item_count += 1;
        entry.total_req_amount += Number(item.req_amount) || 0;
        acc[item.sheet_id] = entry;
        return acc;
      }, {});
    }

    let salarySummaries = {};
    const salarySheetIds = (sheets || []).filter(s => s.payroll_run_id).map(s => s.id);
    if (salarySheetIds.length) {
      const {data,error: salaryError} = await supabase.rpc('get_payroll_accounts_summaries', {p_sheet_ids:salarySheetIds,p_actor_id:req.user.id});
      if (salaryError) throw salaryError;
      salarySummaries = data || {};
    }
    const enrichedSheets = (sheets || []).map(sheet => ({
      ...sheet,
      item_count: statsMap[sheet.id]?.item_count || 0,
      total_req_amount: statsMap[sheet.id]?.total_req_amount || 0,
      ...(salarySummaries[sheet.id] || {})
    }));

    const total = count || 0;
    return res.status(200).json({
      success: true,
      sheets: enrichedSheets,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(Math.ceil(total / limit), 1)
      }
    });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getSheets failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve requisition sheets.' });
  }
}

/**
 * GET /acct-requisitions/line-items
 * Flattened, cross-sheet search over requisition line items for the
 * "Requisition Details" filter view (Account Sub-title, Beneficiary A/c No.,
 * Debit Bank Account, date range) — shared by accounts and ho, unlike
 * getSheets/getSheetById which are sheet-scoped. Only items that have left
 * an Open sheet (requisition_status is set) count as "requisitions" here.
 *
 * `export=true` skips pagination and returns up to 5000 matching rows in one
 * shot, for the frontend's "export all filtered rows" button — same filters,
 * no page window.
 */
async function getLineItems(req, res) {
  try {
    const query = req.query || {};
    const isExport = query.export === 'true' || query.export === true;

    const page = Math.max(parseInt(query.page) || 1, 1);
    let limit = parseInt(query.limit) || 20;
    if (limit < 1) limit = 20;
    limit = Math.min(limit, 100);
    const offset = (page - 1) * limit;

    // Exclude items that have since been re-imported into a later sheet
    // (034_add_line_item_import.sql) — imported_to_sheet_id is set on the
    // source row the moment its copy is created, so the copy (current state)
    // is what should show here, not both the old On Hold/Rejected source
    // row and its replacement.
    let dbQuery = supabase
      .from('acct_requisition_line_items')
      .select('*', { count: 'exact' })
      .not('requisition_status', 'is', null)
      .is('imported_to_sheet_id', null);

    if (query.account_sub_title) {
      dbQuery = dbQuery.ilike('account_sub_title_text', `%${query.account_sub_title}%`);
    }

    if (query.beneficiary_ac_no) {
      dbQuery = dbQuery.ilike('beneficiary_ac_no', `%${query.beneficiary_ac_no}%`);
    }

    if (query.beneficiary_name) {
      dbQuery = dbQuery.ilike('beneficiary_name', `%${query.beneficiary_name}%`);
    }

    if (query.debit_bank_ac_type) {
      dbQuery = dbQuery.eq('debit_bank_ac_type', query.debit_bank_ac_type);
    }

    if (query.work_order_no) {
      dbQuery = dbQuery.eq('work_order_no', query.work_order_no);
    }

    if (query.requisition_status && LINE_ITEM_STATUSES.includes(query.requisition_status)) {
      dbQuery = dbQuery.eq('requisition_status', query.requisition_status);
    }

    if (query.date_from) {
      dbQuery = dbQuery.gte('created_at', query.date_from);
    }

    if (query.date_to) {
      // date_to is a plain date (YYYY-MM-DD); push to end-of-day so the
      // filter includes the whole day rather than cutting off at midnight.
      dbQuery = dbQuery.lte('created_at', `${query.date_to}T23:59:59.999`);
    }

    dbQuery = dbQuery.order('created_at', { ascending: false });
    dbQuery = isExport ? dbQuery.limit(5000) : dbQuery.range(offset, offset + limit - 1);

    const { data: items, count, error } = await dbQuery;
    if (error) throw error;

    const sheetIds = [...new Set((items || []).map(i => i.sheet_id))];
    let sheetMap = {};

    if (sheetIds.length > 0) {
      const { data: sheets, error: sheetsErr } = await supabase
        .from('acct_requisition_sheets')
        .select('id, sheet_number, sheet_status')
        .in('id', sheetIds);
      if (sheetsErr) throw sheetsErr;

      sheetMap = (sheets || []).reduce((acc, s) => {
        acc[s.id] = s;
        return acc;
      }, {});
    }

    const enrichedItems = (items || []).map(item => ({
      ...item,
      sheet_number: sheetMap[item.sheet_id]?.sheet_number || null,
      sheet_status: sheetMap[item.sheet_id]?.sheet_status || null
    }));

    if (isExport) {
      return res.status(200).json({ success: true, items: enrichedItems });
    }

    const total = count || 0;
    return res.status(200).json({
      success: true,
      items: enrichedItems,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(Math.ceil(total / limit), 1)
      }
    });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getLineItems failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve requisition line items.' });
  }
}

/**
 * GET /acct-requisitions/sheets/:sheetId
 */
async function getSheetById(req, res) {
  const { sheetId } = req.params;
  if (!uuidRegex.test(sheetId)) {
    return res.status(400).json({ success: false, message: 'Invalid UUID format.' });
  }

  try {
    const { data: sheet, error: sheetErr } = await supabase
      .from('acct_requisition_sheets')
      .select('*')
      .eq('id', sheetId)
      .maybeSingle();

    if (sheetErr) throw sheetErr;
    if (!sheet) return res.status(404).json({ success: false, message: 'Requisition sheet not found.' });

    const { data: items, error: itemsErr } = await supabase
      .from('acct_requisition_line_items')
      .select('*')
      .eq('sheet_id', sheetId)
      .order('created_at', { ascending: true });

    const sourceReqIds = [...new Set((items || []).map(i => i.source_requisition_id).filter(Boolean))];
    let sourceReqMap = {};
    if (sourceReqIds.length > 0) {
      const { data: sourceReqs } = await supabase
        .from('requisitions')
        .select('requisition_id, requisition_no, accounts_sent_by, accounts_sent_at')
        .in('requisition_id', sourceReqIds);
      sourceReqMap = (sourceReqs || []).reduce((acc, r) => { acc[r.requisition_id] = r; return acc; }, {});
    }

    const sourceFrIds = [...new Set((items || []).map(i => i.source_fund_request_id).filter(Boolean))];
    let sourceFrMap = {};
    if (sourceFrIds.length > 0) {
      const { data: sourceFrs } = await supabase
        .from('fund_requests')
        .select('fund_request_id, zo_fr_no, zo_user_id, created_at')
        .in('fund_request_id', sourceFrIds);
      sourceFrMap = (sourceFrs || []).reduce((acc, f) => { acc[f.fund_request_id] = f; return acc; }, {});
    }

    const enrichedItems = (items || []).map(item => ({
      ...item,
      beneficiary_bank: item.beneficiary_bank_id ? {
        id: item.beneficiary_bank_id,
        bank_name: item.beneficiary_bank_name
      } : null,
      source_requisition: item.source_requisition_id ? (sourceReqMap[item.source_requisition_id] || null) : null,
      source_fund_request: item.source_fund_request_id ? (sourceFrMap[item.source_fund_request_id] || null) : null
    }));

    return res.status(200).json({ success: true, sheet: { ...sheet, items: enrichedItems } });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getSheetById failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve requisition sheet.' });
  }
}

// ============================================================================
// Line items — Accounts side
// ============================================================================

/**
 * POST /acct-requisitions/sheets/:sheetId/items
/**
 * Helper to resolve beneficiary bank id and name consistently.
 * If bankId is supplied, validates that it exists and is active.
 * If bankId is omitted/null but bankName is supplied, attempts to match
 * an active bank in indian_bank_master by name (case-insensitive) to populate bankId.
 * If neither is supplied, returns null for both.
 */
async function resolveBeneficiaryBankFields(bankId, bankName) {
  let resolvedBankId = bankId || null;
  let resolvedBankName = bankName?.trim() || null;

  if (resolvedBankId) {
    const bankCheck = await validateActiveIndianBank(resolvedBankId);
    if (!bankCheck.valid) {
      if (bankCheck.reason === 'NOT_FOUND') {
        return { error: { status: 422, message: 'Selected bank does not exist.' } };
      }
      if (bankCheck.reason === 'INACTIVE') {
        return { error: { status: 422, message: 'Selected bank is currently inactive.' } };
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

  return { bankId: resolvedBankId, bankName: resolvedBankName };
}

/**
 * POST /acct-requisitions/sheets/:sheetId/items
 * Gate (§4c): sheet_status === 'Open'.
 */
async function addLineItem(req, res) {
  if (!validate(req, res, addLineItemSchema)) return;
  const { sheetId } = req.params;

  try {
    const { bankId: resolvedBankId, bankName: resolvedBankName, error: bankErr } = await resolveBeneficiaryBankFields(
      req.body.beneficiary_bank_id,
      req.body.beneficiary_bank_name
    );
    if (bankErr) {
      return res.status(bankErr.status).json({ success: false, message: bankErr.message });
    }
    req.body.beneficiary_bank_id = resolvedBankId;
    req.body.beneficiary_bank_name = resolvedBankName;

    // add_acct_line_item_transact (033_add_line_item_transact_and_neft_beneficiary_check.sql)
    // locks the sheet row FOR UPDATE before checking sheet_status, closing the race where a
    // concurrent submit could flip the sheet to 'Submitted' between a separate SELECT check
    // and this INSERT, stranding the new item with requisition_status = NULL.
    const { data: item, error: rpcErr } = await supabase.rpc('add_acct_line_item_transact', {
      p_sheet_id: sheetId,
      p_created_by: req.user.mobile_number,
      p_item: req.body
    });

    if (rpcErr) {
      if (rpcErr.message && rpcErr.message.includes('Sheet not found')) {
        return res.status(404).json({ success: false, message: 'Requisition sheet not found.' });
      }
      if (rpcErr.code === 'STA01') {
        return res.status(403).json({ success: false, message: rpcErr.message });
      }
      throw rpcErr;
    }

    const enrichedItem = item ? {
      ...item,
      beneficiary_bank: item.beneficiary_bank_id ? {
        id: item.beneficiary_bank_id,
        bank_name: item.beneficiary_bank_name
      } : null
    } : item;

    return res.status(201).json({ success: true, item: enrichedItem, message: 'Line item added.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`addLineItem failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to add line item.' });
  }
}

/**
 * PATCH /acct-requisitions/sheets/:sheetId/items/:itemId
 * Gate (§4c, B3 fix): sheet_status === 'Open' OR item.requisition_status === 'Returned for Correction'.
 * These are mutually exclusive by definition. In both cases only Accounts-side fields are
 * writable — accountsLineItemBody never contains ho_process, ho_actioned_by, last_ho_* fields, or is_reopened,
 * and validate() replaces req.body with the parsed (stripped-of-unknown-keys) Zod output, so
 * those fields can never reach this UPDATE regardless of what the caller sends.
 */
async function updateLineItem(req, res) {
  if (!validate(req, res, updateLineItemSchema)) return;
  const { sheetId, itemId } = req.params;

  try {
    const { data: sheet, error: sheetErr } = await supabase
      .from('acct_requisition_sheets')
      .select('id, sheet_status')
      .eq('id', sheetId)
      .maybeSingle();

    if (sheetErr) throw sheetErr;
    if (!sheet) return res.status(404).json({ success: false, message: 'Requisition sheet not found.' });

    const { data: item, error: itemErr } = await supabase
      .from('acct_requisition_line_items')
      .select('id, sheet_id, requisition_status, source_fund_request_id, source_requisition_id')
      .eq('id', itemId)
      .eq('sheet_id', sheetId)
      .maybeSingle();

    if (itemErr) throw itemErr;
    if (!item) return res.status(404).json({ success: false, message: 'Line item not found.' });

    const openPath = sheet.sheet_status === 'Open';
    const returnedPath = item.requisition_status === 'Returned for Correction';
    if (!openPath && !returnedPath) {
      return res.status(403).json({
        success: false,
        message: 'Line item can only be updated while its sheet is Open, or while the item is Returned for Correction.'
      });
    }

    if ((item.source_fund_request_id || item.source_requisition_id)
      && (req.body.payment_mode === 'Credit' || req.body.debit_bank_ac_type === 'Credit')) {
      return res.status(400).json({
        success: false,
        message: 'Credit is not available for Fund Request or Payment Requisition rows.'
      });
    }

    if ('beneficiary_bank_id' in req.body || 'beneficiary_bank_name' in req.body) {
      const { bankId: resolvedBankId, bankName: resolvedBankName, error: bankErr } = await resolveBeneficiaryBankFields(
        req.body.beneficiary_bank_id,
        req.body.beneficiary_bank_name
      );
      if (bankErr) {
        return res.status(bankErr.status).json({ success: false, message: bankErr.message });
      }
      req.body.beneficiary_bank_id = resolvedBankId;
      req.body.beneficiary_bank_name = resolvedBankName;
    }

    const { data: updated, error: updateErr } = await supabase
      .from('acct_requisition_line_items')
      .update(req.body)
      .eq('id', itemId)
      .select()
      .single();

    if (updateErr) throw updateErr;

    const enrichedUpdated = updated ? {
      ...updated,
      beneficiary_bank: updated.beneficiary_bank_id ? {
        id: updated.beneficiary_bank_id,
        bank_name: updated.beneficiary_bank_name
      } : null
    } : updated;

    return res.status(200).json({ success: true, item: enrichedUpdated, message: 'Line item updated.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`updateLineItem failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to update line item.' });
  }
}

/**
 * DELETE /acct-requisitions/sheets/:sheetId/items/:itemId
 * Gate (§4c): sheet_status === 'Open'. (The DB trigger, NB3, additionally blocks any
 * DELETE once requisition_status IS NOT NULL — this app-layer gate keeps that state
 * unreachable via this endpoint, but the trigger remains the real backstop.)
 */
async function deleteLineItem(req, res) {
  const { sheetId, itemId } = req.params;
  if (!uuidRegex.test(sheetId) || !uuidRegex.test(itemId)) {
    return res.status(400).json({ success: false, message: 'Invalid UUID format.' });
  }

  try {
    const { data: sheet, error: sheetErr } = await supabase
      .from('acct_requisition_sheets')
      .select('id, sheet_status')
      .eq('id', sheetId)
      .maybeSingle();

    if (sheetErr) throw sheetErr;
    if (!sheet) return res.status(404).json({ success: false, message: 'Requisition sheet not found.' });
    if (sheet.sheet_status !== 'Open') {
      return res.status(403).json({ success: false, message: 'Line items can only be deleted while the sheet is Open.' });
    }

    const { error: deleteErr } = await supabase.rpc('delete_acct_line_item_transact', {
      p_sheet_id: sheetId,
      p_line_item_id: itemId
    });

    if (deleteErr) {
      const mapped = mapAcctRpcError(deleteErr);
      if (mapped) return res.status(mapped.status).json({ success: false, message: mapped.message });
      throw deleteErr;
    }

    return res.status(200).json({ success: true, message: 'Line item deleted.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`deleteLineItem failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to delete line item.' });
  }
}

/**
 * POST /acct-requisitions/sheets/:sheetId/submit
 */
async function submitSheet(req, res) {
  const { sheetId } = req.params;
  if (!uuidRegex.test(sheetId)) {
    return res.status(400).json({ success: false, message: 'Invalid UUID format.' });
  }

  try {
    const { data, error: rpcErr } = await supabase.rpc('submit_acct_sheet_transact', {
      p_sheet_id: sheetId,
      p_submitted_by: req.user.mobile_number
    });

    if (rpcErr) {
      const mapped = mapAcctRpcError(rpcErr);
      if (mapped) {
        // VAL02 here means some row's edits were only ever typed into the
        // form and never actually saved — submit_acct_sheet_transact
        // validates against the persisted row data, not whatever's still
        // sitting unsaved in the browser. Spelling that out avoids the
        // confusing "it failed, then I saved a draft, then it worked" loop.
        const message = rpcErr.code === 'VAL02'
          ? `${mapped.message} Click "Save Draft" first to persist any unsaved edits, then Submit Sheet again.`
          : mapped.message;
        return res.status(mapped.status).json({ success: false, message });
      }
      throw rpcErr;
    }

    const { notifyHoAcctSheetSubmitted } = require('../services/telegram.service');
    notifyHoAcctSheetSubmitted(data).catch(err => {
      console.error(`[ACCT SHEET] Telegram notification failed: ${err.message}`);
    });

    return res.status(200).json({ success: true, sheet: data, message: 'Requisition sheet submitted.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`submitSheet failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to submit requisition sheet.' });
  }
}

// ============================================================================
// Line items — HO side
// ============================================================================

/**
 * PATCH /acct-requisitions/items/:itemId/action
 * Gate (§4c, tightened by 037_terminal_hold_and_rejected.sql): fast-path
 * check requisition_status = 'Pending HO Review' before RPC. On Hold and
 * Rejected are terminal on their original sheet — re-import into a new
 * sheet (import_acct_line_item_transact) is the only way forward from
 * either, not a repeat action here.
 */
async function actOnLineItem(req, res) {
  if (!validate(req, res, actOnLineItemSchema)) return;
  const { itemId } = req.params;
  const { action, ho_pass_amount, ho_remarks } = req.body;

  try {
    const { data: item, error: itemErr } = await supabase
      .from('acct_requisition_line_items')
      .select('id, requisition_status, debit_bank_ac_type, payment_mode, req_amount, source_fund_request_id, source_requisition_id')
      .eq('id', itemId)
      .maybeSingle();

    if (itemErr) throw itemErr;
    if (!item) return res.status(404).json({ success: false, message: 'Line item not found.' });

    if (item.requisition_status !== 'Pending HO Review') {
      return res.status(409).json({
        success: false,
        message: `HO can only act on Pending HO Review items. Current: ${item.requisition_status}`
      });
    }

    let data, rpcErr;

    if ((action === 'Approve' || action === 'PartiallyApprove') && item.payment_mode === 'Credit') {
      return res.status(400).json({
        success: false,
        message: 'Credit payment rows must use Credit Approved.'
      });
    }

    if (action === 'CreditApprove' && (item.source_fund_request_id || item.source_requisition_id)) {
      return res.status(400).json({
        success: false,
        message: 'Credit is not available for Fund Request or Payment Requisition rows.'
      });
    }

    if (action === 'PartiallyApprove' && work_amounts) {
      ({ data, error: rpcErr } = await supabase.rpc('approve_acct_subcontract_work_split', {
        p_line_item_id: itemId, p_ho_pass_amount: ho_pass_amount,
        p_actioned_by: req.user.mobile_number, p_work_amounts: work_amounts,
        p_ho_remarks: ho_remarks?.trim() || null
      }));
    } else if (action === 'Approve' || action === 'PartiallyApprove') {
      ({ data, error: rpcErr } = await supabase.rpc('approve_acct_line_item_transact', {
        p_line_item_id: itemId,
        p_ho_process: action === 'Approve' ? 'Approved' : 'Partially Approved',
        p_ho_pass_amount: ho_pass_amount ?? null,
        p_actioned_by: req.user.mobile_number,
        p_ho_remarks: ho_remarks?.trim() || null
      }));
    } else if (action === 'CreditApprove') {
      ({ data, error: rpcErr } = await supabase.rpc('credit_approve_acct_line_item_transact', {
        p_line_item_id: itemId,
        p_actioned_by: req.user.mobile_number,
        p_ho_remarks: ho_remarks?.trim() || null
      }));
    } else {
      // Hold | Return | Reject
      ({ data, error: rpcErr } = await supabase.rpc('act_acct_line_item_non_approve_transact', {
        p_line_item_id: itemId,
        p_action: action,
        p_actioned_by: req.user.mobile_number,
        p_ho_remarks: ho_remarks?.trim() || null
      }));
    }

    if (rpcErr) {
      const mapped = mapAcctRpcError(rpcErr);
      if (mapped) {
        if (rpcErr.code === 'BAL01') {
          const { data: bbm } = await supabase
            .from('bank_balance_master')
            .select('available_balance')
            .eq('bank_name', item.debit_bank_ac_type)
            .maybeSingle();
          const { notifyAcctBankBalanceInsufficient } = require('../services/telegram.service');
          notifyAcctBankBalanceInsufficient(
            item.debit_bank_ac_type,
            bbm?.available_balance ?? 0,
            ho_pass_amount ?? item.req_amount
          ).catch(err => {
            console.error(`[ACCT BANK] Telegram notification failed: ${err.message}`);
          });
        }
        return res.status(mapped.status).json({ success: false, message: mapped.message });
      }
      throw rpcErr;
    }

    const { notifyAcctSheetReviewComplete, notifyZoFundRequestApproved, notifyZoFundRequestHeld } = require('../services/telegram.service');

    // If this line item was imported from a Fund Request, notify the Zonal Officer
    if (item.source_fund_request_id) {
      const { data: fr } = await supabase
        .from('fund_requests')
        .select('*')
        .eq('fund_request_id', item.source_fund_request_id)
        .maybeSingle();

      if (fr) {
        if (action === 'Approve' || action === 'PartiallyApprove') {
          notifyZoFundRequestApproved(fr, fr).catch(err => {
            console.error(`[FUND REQUEST] Telegram notification failed: ${err.message}`);
          });
        } else if (action === 'Hold') {
          notifyZoFundRequestHeld(fr, fr).catch(err => {
            console.error(`[FUND REQUEST] Telegram notification failed: ${err.message}`);
          });
        }
      }
    }

    // Returned/Rejected items no longer get their own immediate Telegram
    // message here — on a large sheet that meant one ping per item as HO
    // worked through the queue. They're folded into the single
    // review-complete summary below instead (which already collects every
    // Returned/Rejected item's particulars/amount/remarks), fired once per
    // review session rather than once per action.
    //
    // Event 2 — fires once HO has no more Pending HO Review items left on
    // this sheet. On Hold is a terminal state now (037_terminal_hold_and_rejected.sql,
    // no further in-place action possible), not "still needs a decision", so
    // it no longer holds this boundary open.
    const { count: pendingCount, error: pendingErr } = await supabase
      .from('acct_requisition_line_items')
      .select('id', { count: 'exact', head: true })
      .eq('sheet_id', data.sheet_id)
      .eq('requisition_status', 'Pending HO Review');

    if (!pendingErr && pendingCount === 0) {
      notifyAcctSheetReviewComplete(data.sheet_id).catch(err => {
        console.error(`[ACCT SHEET] Telegram notification failed: ${err.message}`);
      });
    }

    return res.status(200).json({ success: true, item: data, message: `Line item action '${action}' applied.` });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`actOnLineItem failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to act on line item.' });
  }
}

/**
 * POST /acct-requisitions/sheets/:sheetId/items/batch-action
 * Batch counterpart of actOnLineItem — one request carrying every HO
 * decision for a review session (mirrors the cost-estimate HO review's
 * submit_row_approvals), instead of one PATCH per line item per click.
 *
 * act_acct_line_items_batch_transact (migration 027) runs every action in
 * one transaction but isolates each item behind its own savepoint, so one
 * item failing (e.g. insufficient bank balance) doesn't roll back the
 * others — the response reports success/failure per item rather than
 * succeeding or failing as a whole.
 */
async function actOnLineItemsBatch(req, res) {
  if (!validate(req, res, actOnLineItemsBatchSchema)) return;
  const { sheetId } = req.params;
  const { actions } = req.body;

  try {
    const itemIds = actions.map(a => a.line_item_id);
    const { data: items, error: itemsErr } = await supabase
      .from('acct_requisition_line_items')
      .select('id, debit_bank_ac_type, req_amount, source_fund_request_id')
      .eq('sheet_id', sheetId)
      .in('id', itemIds);
    if (itemsErr) throw itemsErr;

    const foundIds = new Set((items || []).map(i => i.id));
    const notInSheet = itemIds.filter(id => !foundIds.has(id));
    if (notInSheet.length > 0) {
      return res.status(400).json({
        success: false,
        message: `${notInSheet.length} item(s) do not belong to this sheet.`
      });
    }
    const itemById = new Map((items || []).map(i => [i.id, i]));

    const { data: results, error: rpcErr } = await supabase.rpc('act_acct_line_items_batch_transact', {
      p_actions: actions.map(a => ({
        line_item_id: a.line_item_id,
        action: a.action,
        ho_pass_amount: a.ho_pass_amount ?? null,
        ...(a.work_amounts && { work_amounts: a.work_amounts }),
        ho_remarks: a.ho_remarks?.trim() || null
      })),
      p_actioned_by: req.user.mobile_number
    });
    if (rpcErr) throw rpcErr;

    const { notifyAcctBankBalanceInsufficient, notifyAcctSheetReviewComplete, notifyZoFundRequestApproved, notifyZoFundRequestHeld } = require('../services/telegram.service');

    const successfulFrs = results
      .filter(r => r.success)
      .map(r => {
        const item = itemById.get(r.line_item_id);
        const action = actions.find(a => a.line_item_id === r.line_item_id);
        return {
          source_fund_request_id: item?.source_fund_request_id,
          action: action?.action
        };
      })
      .filter(x => x.source_fund_request_id);

    if (successfulFrs.length > 0) {
      const frIds = successfulFrs.map(x => x.source_fund_request_id);
      supabase.from('fund_requests')
        .select('*')
        .in('fund_request_id', frIds)
        .then(({ data: frs }) => {
          if (!frs) return;
          const frMap = new Map(frs.map(f => [f.fund_request_id, f]));
          for (const s of successfulFrs) {
            const fr = frMap.get(s.source_fund_request_id);
            if (!fr) continue;
            if (s.action === 'Approve' || s.action === 'PartiallyApprove') {
              notifyZoFundRequestApproved(fr, fr).catch(err => console.error(`[FUND REQUEST] Telegram notify failed: ${err.message}`));
            } else if (s.action === 'Hold') {
              notifyZoFundRequestHeld(fr, fr).catch(err => console.error(`[FUND REQUEST] Telegram notify failed: ${err.message}`));
            }
          }
        })
        .catch(err => console.error(`[FUND REQUEST] Batch telegram notify failed: ${err.message}`));
    }

    const failed = results.filter(r => !r.success);
    // Fire-and-forget, same as the single-item path — one message per bank
    // that hit BAL01 in this batch, not deduped, matching existing behavior.
    for (const r of failed) {
      if (r.error_code === 'BAL01') {
        const item = itemById.get(r.line_item_id);
        const action = actions.find(a => a.line_item_id === r.line_item_id);
        supabase.from('bank_balance_master')
          .select('available_balance')
          .eq('bank_name', item?.debit_bank_ac_type)
          .maybeSingle()
          .then(({ data: bbm }) => notifyAcctBankBalanceInsufficient(
            item?.debit_bank_ac_type,
            bbm?.available_balance ?? 0,
            action?.ho_pass_amount ?? item?.req_amount
          ))
          .catch(err => console.error(`[ACCT BANK] Telegram notification failed: ${err.message}`));
      }
    }

    // Same "review session complete" boundary as the single-item path, just
    // checked once after the whole batch instead of after every action.
    const { count: pendingCount, error: pendingErr } = await supabase
      .from('acct_requisition_line_items')
      .select('id', { count: 'exact', head: true })
      .eq('sheet_id', sheetId)
      .eq('requisition_status', 'Pending HO Review');

    if (!pendingErr && pendingCount === 0) {
      notifyAcctSheetReviewComplete(sheetId).catch(err => {
        console.error(`[ACCT SHEET] Telegram notification failed: ${err.message}`);
      });
    }

    return res.status(200).json({
      success: true,
      results,
      message: `${results.length - failed.length} of ${results.length} action(s) applied.`
    });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`actOnLineItemsBatch failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to apply batch actions.' });
  }
}

/**
 * POST /acct-requisitions/sheets/:sheetId/close-review
 * HO ends a review session before every line item has a decision. Every
 * item still at 'Pending HO Review' on this sheet becomes 'Pending Review'
 * — a new terminal status that joins the existing On Hold/Rejected
 * rollover queue (close_acct_sheet_review_transact, 041). Sheet moves to
 * 'Reviewed' regardless of how many items were actually decided.
 */
async function closeSheetReview(req, res) {
  const { sheetId } = req.params;
  if (!uuidRegex.test(sheetId)) {
    return res.status(400).json({ success: false, message: 'Invalid UUID format.' });
  }

  try {
    const { data, error: rpcErr } = await supabase.rpc('close_acct_sheet_review_transact', {
      p_sheet_id: sheetId,
      p_closed_by: req.user.mobile_number
    });

    if (rpcErr) {
      const mapped = mapAcctRpcError(rpcErr);
      if (mapped) return res.status(mapped.status).json({ success: false, message: mapped.message });
      throw rpcErr;
    }

    return res.status(200).json({ success: true, sheet: data, message: 'Review closed. Remaining items moved to the pending queue.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`closeSheetReview failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to close sheet review.' });
  }
}

/**
 * POST /acct-requisitions/items/:itemId/resubmit
 */
async function resubmitLineItem(req, res) {
  if (!validate(req, res, resubmitLineItemSchema)) return;
  const { itemId } = req.params;
  const b = req.body;

  const { bankId: resolvedBankId, bankName: resolvedBankName, error: bankErr } = await resolveBeneficiaryBankFields(
    b.beneficiary_bank_id,
    b.beneficiary_bank_name
  );
  if (bankErr) {
    return res.status(bankErr.status).json({ success: false, message: bankErr.message });
  }

  try {
    const { data, error: rpcErr } = await supabase.rpc('resubmit_acct_line_item_transact', {
      p_line_item_id: itemId,
      p_resubmitted_by: req.user.mobile_number,
      p_account_sub_title_id: b.account_sub_title_id ?? null,
      p_account_sub_title_text: b.account_sub_title_text ?? null,
      p_particulars: b.particulars ?? null,
      p_beneficiary_ac_no: b.beneficiary_ac_no ?? null,
      p_beneficiary_name: b.beneficiary_name ?? null,
      p_beneficiary_ifsc: b.beneficiary_ifsc ?? null,
      p_beneficiary_bank_name: resolvedBankName,
      p_debit_bank_ac_type: b.debit_bank_ac_type ?? null,
      p_req_amount: b.req_amount ?? null,
      p_payment_mode: b.payment_mode ?? null,
      p_cheque_no: b.cheque_no ?? null,
      p_cheque_date: b.cheque_date ?? null,
      p_beneficiary_bank_id: resolvedBankId
    });

    if (rpcErr) {
      const mapped = mapAcctRpcError(rpcErr);
      if (mapped) return res.status(mapped.status).json({ success: false, message: mapped.message });
      throw rpcErr;
    }

    const { notifyHoAcctItemResubmitted } = require('../services/telegram.service');
    notifyHoAcctItemResubmitted(data).catch(err => {
      console.error(`[ACCT ITEM] Telegram notification failed: ${err.message}`);
    });

    const enrichedItem = data ? {
      ...data,
      beneficiary_bank: resolvedBankId ? {
        id: resolvedBankId,
        bank_name: resolvedBankName
      } : null,
      beneficiary_bank_name: resolvedBankName || data.beneficiary_bank_name
    } : data;

    return res.status(200).json({ success: true, item: enrichedItem, message: 'Line item resubmitted.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`resubmitLineItem failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to resubmit line item.' });
  }
}

// Rejected generic Accounts rows remain eligible. Rejected source-derived
// obligations are terminal and are excluded both here and in RPC 067.
const IMPORT_ELIGIBLE_STATUSES = ['On Hold', 'Rejected', 'Pending Review'];

/**
 * GET /acct-requisitions/import-eligible-items
 * On Hold/Rejected/Pending Review line items across ALL sheets that have not
 * yet been imported into a later sheet or dismissed — same filter/pagination/
 * sheet-join shape as getLineItems, narrowed to the importable subset
 * (034_add_line_item_import.sql's idx_arli_importable backs this query,
 * widened to include Pending Review by 041_close_review_pending_rollover.sql).
 */
async function getImportEligibleItems(req, res) {
  try {
    const query = req.query || {};
    const isExport = query.export === 'true' || query.export === true;

    const page = Math.max(parseInt(query.page) || 1, 1);
    let limit = parseInt(query.limit) || 20;
    if (limit < 1) limit = 20;
    limit = Math.min(limit, 100);
    const offset = (page - 1) * limit;

    // The queue is a single server-side read model.  Keeping the merge and
    // global ordering in PostgreSQL prevents per-source caps from producing
    // pages whose totals do not match the available records.
    const commonRpcParams = {
      p_status: query.status || null,
      p_particulars: query.particulars || null,
      p_account_sub_title: query.account_sub_title || null,
      p_beneficiary_ac_no: query.beneficiary_ac_no || null,
      p_debit_bank_ac_type: query.debit_bank_ac_type || null,
      p_date_from: query.date_from ? `${query.date_from}T00:00:00+05:30` : null,
      p_date_to: query.date_to ? `${query.date_to}T23:59:59.999+05:30` : null
    };

    if (isExport) {
      const { data: exportResult, error: exportError } = await supabase.rpc(
        'get_accounts_import_queue_export',
        commonRpcParams
      );
      if (exportError) throw exportError;

      const exportedItems = exportResult?.items || [];
      const total = Number(exportResult?.total || 0);
      if (exportedItems.length !== total) {
        throw new Error(`Accounts import export count mismatch: retrieved ${exportedItems.length} of ${total}.`);
      }
      return res.status(200).json({ success: true, items: exportedItems, total });
    }

    const { data: queueResult, error: queueError } = await supabase.rpc(
      'get_accounts_import_queue',
      { ...commonRpcParams, p_page: page, p_limit: limit }
    );
    if (queueError) throw queueError;

    const queueItems = queueResult?.items || [];
    const queueTotal = Number(queueResult?.total || 0);
    return res.status(200).json({
      success: true,
      items: queueItems,
      pagination: { page, limit, total: queueTotal, totalPages: Math.ceil(queueTotal / limit) }
    });

    let dbQuery = supabase
      .from('acct_requisition_line_items')
      .select('*', { count: 'exact' })
      .in('requisition_status', IMPORT_ELIGIBLE_STATUSES)
      .is('imported_to_sheet_id', null)
      .eq('import_dismissed', false);

    dbQuery = dbQuery.or(
      'requisition_status.in.("On Hold","Pending Review"),and(requisition_status.eq.Rejected,source_fund_request_id.is.null,source_requisition_id.is.null)'
    );

    // Narrow to one specific status, still within the eligible set
    if (query.status && IMPORT_ELIGIBLE_STATUSES.includes(query.status)) {
      dbQuery = dbQuery.eq('requisition_status', query.status);
    }

    if (query.particulars) {
      dbQuery = dbQuery.ilike('particulars', `%${query.particulars}%`);
    }

    if (query.account_sub_title) {
      dbQuery = dbQuery.ilike('account_sub_title_text', `%${query.account_sub_title}%`);
    }

    if (query.beneficiary_ac_no) {
      dbQuery = dbQuery.ilike('beneficiary_ac_no', `%${query.beneficiary_ac_no}%`);
    }

    if (query.debit_bank_ac_type) {
      dbQuery = dbQuery.eq('debit_bank_ac_type', query.debit_bank_ac_type);
    }

    if (query.date_from) {
      dbQuery = dbQuery.gte('created_at', query.date_from);
    }

    if (query.date_to) {
      dbQuery = dbQuery.lte('created_at', `${query.date_to}T23:59:59.999`);
    }

    dbQuery = dbQuery.order('created_at', { ascending: false });

    // Fetch line items (up to 5000 for export/merging)
    const { data: items, count: lineItemsCount, error } = await dbQuery.limit(5000);
    if (error) throw error;

    const sheetIds = [...new Set((items || []).map(i => i.sheet_id).filter(Boolean))];
    let sheetMap = {};

    if (sheetIds.length > 0) {
      const { data: sheets, error: sheetsErr } = await supabase
        .from('acct_requisition_sheets')
        .select('id, sheet_number, sheet_status')
        .in('id', sheetIds);
      if (sheetsErr) throw sheetsErr;

      sheetMap = (sheets || []).reduce((acc, s) => {
        acc[s.id] = s;
        return acc;
      }, {});
    }

    const enrichedLineItems = (items || []).map(item => ({
      ...item,
      item_type: 'LINE_ITEM',
      sheet_number: sheetMap[item.sheet_id]?.sheet_number || null,
      sheet_status: sheetMap[item.sheet_id]?.sheet_status || null
    }));

    // Payment Requisitions queued for Accounts have requisition_status = 'Pending Review'
    let reqs = [];
    let reqsCount = 0;
    if (!query.status || query.status === 'Pending Review') {
      let reqQuery = supabase
        .from('requisitions')
        .select('*', { count: 'exact' })
        .eq('payment_destination', 'ACCOUNTS')
        .is('accounts_line_item_id', null)
        .eq('accounts_import_dismissed', false);

      if (query.particulars) {
        reqQuery = reqQuery.ilike('expen_head_remarks', `%${query.particulars}%`);
      }
      if (query.account_sub_title) {
        reqQuery = reqQuery.ilike('material_main_head', `%${query.account_sub_title}%`);
      }
      if (query.beneficiary_ac_no) {
        reqQuery = reqQuery.ilike('beneficiary_ac_no', `%${query.beneficiary_ac_no}%`);
      }
      if (query.date_from) {
        reqQuery = reqQuery.gte('accounts_sent_at', query.date_from);
      }
      if (query.date_to) {
        reqQuery = reqQuery.lte('accounts_sent_at', `${query.date_to}T23:59:59.999`);
      }

      // If debit_bank_ac_type filter is present, payment requisitions have no debit bank yet so exclude
      if (!query.debit_bank_ac_type) {
        const { data: fetchedReqs, count: rCount, error: reqErr } = await reqQuery.order('accounts_sent_at', { ascending: false }).limit(5000);
        if (reqErr) throw reqErr;
        reqs = (fetchedReqs || []).map(r => ({
          id: r.requisition_id,
          item_type: 'PAYMENT_REQUISITION',
          sheet_id: null,
          sheet_number: r.requisition_no, // User confirmed: "show req number"
          sheet_status: null,
          account_sub_title_id: null,
          account_sub_title_text: r.material_main_head || null,
          particulars: r.expen_head_remarks || null,
          beneficiary_ac_no: r.beneficiary_ac_no || null,
          beneficiary_name: r.beneficiary_name || null,
          beneficiary_ifsc: r.beneficiary_ifsc || null,
          beneficiary_bank_name: r.beneficiary_bank_name || null,
          beneficiary_bank_id: r.beneficiary_bank_id || null,
          debit_bank_ac_type: null,
          req_amount: r.approved_amount,
          payment_mode: null,
          cheque_no: null,
          cheque_date: null,
          requisition_status: 'Pending Review', // User confirmed: "the status label wud be pending review"
          work_order_no: r.work_order_no,
          source_requisition_id: r.requisition_id,
          created_at: r.accounts_sent_at || r.payment_date || r.created_at
        }));
        reqsCount = rCount || reqs.length;
      }
    }

    // Only submitted, unimported Pending Fund Requests enter the Accounts queue.
    let fundReqs = [];
    let fundReqsCount = 0;
    if (!query.status || query.status === 'Pending Review') {
      let frQuery = supabase
        .from('fund_requests')
        .select('*', { count: 'exact' })
        .is('accounts_line_item_id', null)
        .eq('accounts_import_dismissed', false)
        .eq('request_status', 'Pending');

      if (query.status === 'Pending Review') {
        frQuery = frQuery.eq('request_status', 'Pending');
      }

      if (query.particulars) {
        frQuery = frQuery.ilike('zo_remarks', `%${query.particulars}%`);
      }
      if (query.beneficiary_ac_no) {
        frQuery = frQuery.ilike('beneficiary_ac_no', `%${query.beneficiary_ac_no}%`);
      }
      if (query.date_from) {
        frQuery = frQuery.gte('submitted_at', query.date_from);
      }
      if (query.date_to) {
        frQuery = frQuery.lte('submitted_at', `${query.date_to}T23:59:59.999`);
      }

      // If debit_bank_ac_type filter is present, fund requests have no debit bank yet so exclude
      if (!query.debit_bank_ac_type && (!query.account_sub_title || 'fund request'.includes(query.account_sub_title.toLowerCase()))) {
        const { data: fetchedFrs, count: fCount, error: frErr } = await frQuery.order('submitted_at', { ascending: false }).limit(5000);
        if (frErr) throw frErr;
        fundReqs = (fetchedFrs || []).map(f => ({
          id: f.fund_request_id,
          item_type: 'FUND_REQUEST',
          sheet_id: null,
          sheet_number: f.zo_fr_no,
          sheet_status: null,
          account_sub_title_id: null,
          account_sub_title_text: 'Fund Request',
          particulars: f.zo_remarks || `Fund Request ${f.zo_fr_no}`,
          beneficiary_ac_no: f.beneficiary_ac_no || null,
          beneficiary_name: f.beneficiary_name || null,
          beneficiary_ifsc: f.beneficiary_ifsc || null,
          beneficiary_bank_name: f.beneficiary_bank_name || null,
          beneficiary_bank_id: f.beneficiary_bank_id || null,
          debit_bank_ac_type: null,
          req_amount: f.zo_fr_amount,
          payment_mode: null,
          cheque_no: null,
          cheque_date: null,
          requisition_status: 'Pending Review',
          work_order_no: f.work_order_no,
          source_fund_request_id: f.fund_request_id,
          created_at: f.submitted_at || f.created_at
        }));
        fundReqsCount = fCount || fundReqs.length;
      }
    }

    const allCombined = [...enrichedLineItems, ...reqs, ...fundReqs].sort((a, b) => {
      const timeA = new Date(a.created_at || 0).getTime();
      const timeB = new Date(b.created_at || 0).getTime();
      return timeB - timeA;
    });

    const total = (lineItemsCount || 0) + reqsCount + fundReqsCount;

    if (isExport) {
      return res.status(200).json({ success: true, items: allCombined });
    }

    const pagedItems = allCombined.slice(offset, offset + limit);

    return res.status(200).json({
      success: true,
      items: pagedItems,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
    });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getImportEligibleItems failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve importable line items.' });
  }
}

/**
 * POST /acct-requisitions/import-eligible-items/:itemId/import
 * body: { target_sheet_id, item_type }
 * Copies an On Hold/Rejected/Pending Review line item, Payment Requisition, or Fund Request into target_sheet_id.
 */
async function importLineItem(req, res) {
  const { itemId } = req.params;
  const { target_sheet_id, item_type } = req.body;

  try {
    let isPaymentReq = item_type === 'PAYMENT_REQUISITION';
    let isFundReq = item_type === 'FUND_REQUEST';

    if (!isPaymentReq && !isFundReq) {
      const { data: maybeReq } = await supabase
        .from('requisitions')
        .select('requisition_id')
        .eq('requisition_id', itemId)
        .eq('payment_destination', 'ACCOUNTS')
        .is('accounts_line_item_id', null)
        .maybeSingle();
      if (maybeReq) {
        isPaymentReq = true;
      } else {
        const { data: maybeFr } = await supabase
          .from('fund_requests')
          .select('fund_request_id')
          .eq('fund_request_id', itemId)
          .is('accounts_line_item_id', null)
          .eq('request_status', 'Pending')
          .maybeSingle();
        if (maybeFr) isFundReq = true;
      }
    }

    if (isPaymentReq) {
      const { data, error: rpcErr } = await supabase.rpc('import_payment_requisition_to_acct_sheet_transact', {
        p_requisition_id: itemId,
        p_target_sheet_id: target_sheet_id,
        p_imported_by: req.user.mobile_number
      });

      if (rpcErr) {
        const mapped = mapAcctRpcError(rpcErr);
        if (mapped) return res.status(mapped.status).json({ success: false, message: mapped.message });
        throw rpcErr;
      }

      return res.status(201).json({
        success: true,
        item: data.line_item,
        requisition: data.requisition,
        message: 'Line item imported.'
      });
    }

    if (isFundReq) {
      const { data, error: rpcErr } = await supabase.rpc('import_fund_request_to_acct_sheet_transact', {
        p_fund_request_id: itemId,
        p_target_sheet_id: target_sheet_id,
        p_imported_by: req.user.mobile_number
      });

      if (rpcErr) {
        const mapped = mapAcctRpcError(rpcErr);
        if (mapped) return res.status(mapped.status).json({ success: false, message: mapped.message });
        throw rpcErr;
      }

      return res.status(201).json({
        success: true,
        item: data.line_item,
        fund_request: data.fund_request,
        message: 'Line item imported.'
      });
    }

    const { data, error: rpcErr } = await supabase.rpc('import_acct_line_item_transact', {
      p_source_item_id: itemId,
      p_target_sheet_id: target_sheet_id,
      p_imported_by: req.user.mobile_number
    });

    if (rpcErr) {
      const mapped = mapAcctRpcError(rpcErr);
      if (mapped) return res.status(mapped.status).json({ success: false, message: mapped.message });
      throw rpcErr;
    }

    return res.status(201).json({ success: true, item: data, message: 'Line item imported.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`importLineItem failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to import line item.' });
  }
}

/**
 * POST /acct-requisitions/import-eligible-items/fund-request/:id/restore
 * DEPRECATED: Dismiss is now a terminal rejection for Fund Requests.
 * Restoring dismissed Fund Requests is disallowed.
 */
async function restoreFundRequestImport(req, res) {
  return res.status(410).json({
    success: false,
    message: 'Restoring dismissed items is deprecated. Dismissal is a terminal rejection.'
  });
}

/**
 * POST /acct-requisitions/import-eligible-items/:itemId/dismiss
 * Terminal rejection for Payment Requisitions and Fund Requests, or dismisses
 * an eligible line item, propagating terminal rejection to any source record.
 */
async function dismissImportEligibleItem(req, res) {
  const { itemId } = req.params;
  const itemType = req.query?.item_type || req.body?.item_type || null;

  try {
    const { data, error } = await supabase.rpc('dismiss_accounts_import_item_transact', {
      p_item_id: itemId,
      p_item_type: itemType,
      p_actor: req.user?.mobile_number || req.user?.id || 'SYSTEM'
    });

    if (error) {
      if (
        error.code === 'P0002' ||
        error.code === 'STA01' ||
        error.message?.includes('already imported or dismissed') ||
        error.message?.includes('Item does not exist')
      ) {
        return res.status(409).json({
          success: false,
          message: 'Item does not exist, or is already imported or dismissed.'
        });
      }
      throw error;
    }

    return res.status(200).json({ success: true, item: data, message: 'Line item dismissed.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`dismissImportEligibleItem failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to dismiss line item.' });
  }
}

// ============================================================================
// Master data — Bank balances
// ============================================================================

/**
 * GET /acct-requisitions/bank-balances
 */
async function getBankBalances(req, res) {
  try {
    const { data, error } = await supabase
      .from('bank_balance_master')
      .select('*')
      .order('bank_name', { ascending: true });

    if (error) throw error;

    return res.status(200).json({ success: true, bankBalances: data || [] });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getBankBalances failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve bank balances.' });
  }
}

/**
 * PUT /acct-requisitions/bank-balances
 * True upsert on bank_name (§3a design decision).
 */
async function upsertBankBalance(req, res) {
  if (!validate(req, res, upsertBankBalanceSchema)) return;
  const { bank_name, balance_date, available_balance, account_number } = req.body;

  try {
    // Read the pre-upsert balance so the audit_log entry below can record a real
    // delta (credit/debit) rather than just the new absolute figure — this table
    // has no dedicated ledger, so audit_log is the only place that history lives.
    const { data: before } = await supabase
      .from('bank_balance_master')
      .select('available_balance')
      .eq('bank_name', bank_name)
      .maybeSingle();

    const payload = {
      bank_name,
      balance_date,
      available_balance,
      created_by: req.user.mobile_number,
      updated_by: req.user.mobile_number
    };
    // Omit entirely (rather than send null) when not provided, so an upsert that only
    // means to update available_balance doesn't clobber an already-set account_number.
    if (account_number !== undefined) payload.account_number = account_number;

    const { data, error } = await supabase
      .from('bank_balance_master')
      .upsert(payload, { onConflict: 'bank_name' })
      .select()
      .single();

    if (error) throw error;

    const oldBalance = Number(before?.available_balance ?? 0);
    const newBalance = Number(available_balance);
    const delta = newBalance - oldBalance;

    await supabase.from('audit_log').insert({
      user_id: req.user.mobile_number,
      action: !before ? 'BANK_ADDED' : delta > 0 ? 'BANK_CREDITED' : delta < 0 ? 'BANK_DEBITED' : 'BANK_RECONCILED',
      module_name: 'Bank Balance Master',
      record_identifier: bank_name,
      old_value: before ? { available_balance: oldBalance } : null,
      new_value: { available_balance: newBalance, delta, account_number: data.account_number }
    });

    // Event 8 — only for adjustments to an existing bank, not for a brand-new
    // bank being added (that's just setup, not a debit/credit worth alerting on).
    if (before && delta !== 0) {
      const { notifyAcctBankBalanceAdjusted } = require('../services/telegram.service');
      notifyAcctBankBalanceAdjusted(
        bank_name,
        delta > 0 ? 'Credited' : 'Debited',
        delta,
        newBalance,
        req.user.mobile_number
      ).catch(err => {
        console.error(`[ACCT BANK] Telegram notification failed: ${err.message}`);
      });
    }

    return res.status(200).json({ success: true, bankBalance: data, message: 'Bank balance saved.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`upsertBankBalance failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to save bank balance.' });
  }
}

/**
 * GET /acct-requisitions/bank-ledger
 * Paginated ledger of bank_balance_master reconciliation events, sourced from
 * audit_log (no dedicated ledger table exists). Optional ?bank_name= filter.
 */
async function getBankBalanceLedger(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '10', 10)));
    const offset = (page - 1) * limit;

    let query = supabase
      .from('audit_log')
      .select('*', { count: 'exact' })
      .eq('module_name', 'Bank Balance Master');

    if (req.query.bank_name) {
      query = query.eq('record_identifier', req.query.bank_name);
    }

    const { data, error, count } = await query
      .order('timestamp', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;

    const userIds = [...new Set((data || []).map(log => log.user_id).filter(Boolean))];
    let userMap = {};
    if (userIds.length > 0) {
      const { data: users } = await supabase
        .from('authorised_users')
        .select('mobile_number, display_name')
        .in('mobile_number', userIds);
      (users || []).forEach(u => { userMap[u.mobile_number] = u.display_name; });
    }

    const entries = (data || []).map(log => ({ ...log, user_name: userMap[log.user_id] || log.user_id || 'System' }));

    return res.status(200).json({
      success: true,
      entries,
      totalCount: count || 0,
      page,
      totalPages: Math.ceil((count || 0) / limit)
    });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getBankBalanceLedger failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve bank balance ledger.' });
  }
}

// ============================================================================
// Master data — Beneficiary
// ============================================================================

/**
 * GET /acct-requisitions/beneficiary-master
 * Paginated/searchable list, distinct from lookupBeneficiary's single
 * (account_number, ifsc) lookup below — this backs the Beneficiary Master
 * management page rather than the line-item form's autofill.
 */
async function getBeneficiaries(req, res) {
  try {
    const query = req.query || {};
    const page = Math.max(parseInt(query.page) || 1, 1);
    let limit = parseInt(query.limit) || 20;
    if (limit < 1) limit = 20;
    limit = Math.min(limit, 100);
    const offset = (page - 1) * limit;

    let dbQuery = supabase.from('beneficiary_master').select('*, indian_bank_master:beneficiary_bank_id (id, bank_name)', { count: 'exact' });

    if (query.search) {
      const term = query.search.replace(/[%,]/g, '');
      dbQuery = dbQuery.or(`account_number.ilike.%${term}%,beneficiary_name.ilike.%${term}%`);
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
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getBeneficiaries failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve beneficiaries.' });
  }
}

/**
 * GET /acct-requisitions/beneficiary?account_number=...&ifsc=...
 */
async function lookupBeneficiary(req, res) {
  const { account_number, ifsc } = req.query || {};
  if (!account_number || !ifsc) {
    return res.status(400).json({ success: false, message: 'account_number and ifsc are required.' });
  }

  try {
    const { data, error } = await supabase
      .from('beneficiary_master')
      .select('*, indian_bank_master:beneficiary_bank_id (id, bank_name)')
      .eq('account_number', account_number)
      .eq('ifsc', ifsc)
      .maybeSingle();

    if (error) throw error;

    const enriched = data ? {
      ...data,
      beneficiary_bank: data.indian_bank_master ? {
        id: data.indian_bank_master.id,
        bank_name: data.indian_bank_master.bank_name
      } : null,
      beneficiary_bank_name: data.indian_bank_master?.bank_name || data.beneficiary_bank_name
    } : null;

    return res.status(200).json({ success: true, beneficiary: enriched });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`lookupBeneficiary failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to look up beneficiary.' });
  }
}

/**
 * GET /acct-requisitions/beneficiary-suggestions?prefix=...&limit=...&search_by=...
 * Live typeahead for the line-item entry row's A/C No. or beneficiary name field
 */
async function searchBeneficiariesByAcNo(req, res) {
  const prefix = (req.query?.prefix || '').trim().replace(/[%_]/g, '');
  if (prefix.length < 3) {
    return res.status(200).json({ success: true, beneficiaries: [] });
  }
  const limit = Math.min(parseInt(req.query?.limit) || 8, 20);
  const searchBy = req.query?.search_by;

  try {
    let query = supabase
      .from('beneficiary_master')
      .select('id, account_number, ifsc, beneficiary_name, beneficiary_bank_name, beneficiary_bank_id, indian_bank_master:beneficiary_bank_id (id, bank_name)');
    query = searchBy === 'name'
      ? query.ilike('beneficiary_name', `%${prefix}%`)
      : query.like('account_number', `${prefix}%`);
    const { data, error } = await query.order('last_used_at', { ascending: false, nullsFirst: false }).limit(limit);
    if (error) throw error;

    const enriched = (data || []).map(b => ({
      id: b.id,
      account_number: b.account_number,
      ifsc: b.ifsc,
      beneficiary_name: b.beneficiary_name,
      beneficiary_bank_id: b.beneficiary_bank_id,
      beneficiary_bank: b.indian_bank_master ? {
        id: b.indian_bank_master.id,
        bank_name: b.indian_bank_master.bank_name
      } : null,
      beneficiary_bank_name: b.indian_bank_master?.bank_name || b.beneficiary_bank_name
    }));

    return res.status(200).json({ success: true, beneficiaries: enriched });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`searchBeneficiariesByAcNo failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to search beneficiaries.' });
  }
}

/**
 * PUT /acct-requisitions/beneficiary
 */
async function upsertBeneficiary(req, res) {
  if (!validate(req, res, upsertBeneficiarySchema)) return;
  const { account_number, ifsc, beneficiary_name, beneficiary_bank_name, beneficiary_bank_id } = req.body;

  const { bankId: resolvedBankId, bankName: resolvedBankName, error: bankErr } = await resolveBeneficiaryBankFields(
    beneficiary_bank_id,
    beneficiary_bank_name
  );
  if (bankErr) {
    return res.status(bankErr.status).json({ success: false, message: bankErr.message });
  }

  try {
    const { data, error } = await supabase
      .from('beneficiary_master')
      .upsert(
        {
          account_number,
          ifsc,
          beneficiary_name,
          beneficiary_bank_id: resolvedBankId,
          beneficiary_bank_name: resolvedBankName,
          last_used_at: new Date().toISOString(),
          created_by: req.user.mobile_number,
          updated_by: req.user.mobile_number
        },
        { onConflict: 'account_number,ifsc' }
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
    if (error?.code === 'PY409') return res.status(409).json({ success: false, code: 'PAYROLL_SOURCE_BUSY', message: error.message });
    console.error(`upsertBeneficiary failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to save beneficiary.' });
  }
}

// ============================================================================
// Master data — Account sub-titles
// ============================================================================

/**
 * GET /acct-requisitions/account-sub-titles
 */
async function getAccountSubTitles(req, res) {
  try {
    // Returns both active and inactive rows — the line-item dropdown
    // (LineItemRow.jsx) filters to active ones client-side where needed;
    // the sub-titles master page needs to see/reactivate inactive rows too.
    const { data, error } = await supabase
      .from('account_sub_title_master')
      .select('*')
      .order('title', { ascending: true });

    if (error) throw error;

    return res.status(200).json({ success: true, accountSubTitles: data || [] });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getAccountSubTitles failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve account sub-titles.' });
  }
}

/**
 * PUT /acct-requisitions/account-sub-titles
 */
async function upsertAccountSubTitle(req, res) {
  if (!validate(req, res, upsertAccountSubTitleSchema)) return;
  const { title, is_active } = req.body;

  try {
    const { data, error } = await supabase
      .from('account_sub_title_master')
      .upsert(
        {
          title,
          is_active: is_active !== undefined ? is_active : true,
          created_by: req.user.mobile_number,
          updated_by: req.user.mobile_number
        },
        { onConflict: 'title' }
      )
      .select()
      .single();

    if (error) throw error;

    return res.status(200).json({ success: true, accountSubTitle: data, message: 'Account sub-title saved.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`upsertAccountSubTitle failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to save account sub-title.' });
  }
}

// ============================================================================
// Master data — Particulars
// ============================================================================

/**
 * GET /acct-requisitions/particulars
 */
async function getParticulars(req, res) {
  try {
    // Returns both active and inactive rows — the line-item dropdown
    // (LineItemRow.jsx) filters to active ones client-side where needed;
    // the particulars master page needs to see/reactivate inactive rows too.
    const { data, error } = await supabase
      .from('particulars_master')
      .select('*')
      .order('title', { ascending: true });

    if (error) throw error;

    return res.status(200).json({ success: true, particulars: data || [] });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getParticulars failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve particulars.' });
  }
}

/**
 * PUT /acct-requisitions/particulars
 */
async function upsertParticular(req, res) {
  if (!validate(req, res, upsertParticularsSchema)) return;
  const { title, is_active } = req.body;

  try {
    const { data, error } = await supabase
      .from('particulars_master')
      .upsert(
        {
          title,
          is_active: is_active !== undefined ? is_active : true,
          created_by: req.user.mobile_number,
          updated_by: req.user.mobile_number
        },
        { onConflict: 'title' }
      )
      .select()
      .single();

    if (error) throw error;

    return res.status(200).json({ success: true, particular: data, message: 'Particular saved.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`upsertParticular failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to save particular.' });
  }
}

// ============================================================================
// Master data — Indian banks
// ============================================================================

/**
 * GET /acct-requisitions/indian-banks
 */
async function getIndianBanks(req, res) {
  try {
    if (req.query.active_only === 'true') {
      const activeBanks = await getActiveIndianBanks();
      return res.status(200).json({ success: true, indianBanks: activeBanks });
    }

    const { data, error } = await supabase
      .from('indian_bank_master')
      .select('*')
      .order('bank_name', { ascending: true });

    if (error) throw error;

    return res.status(200).json({ success: true, indianBanks: data || [] });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getIndianBanks failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve Indian banks.' });
  }
}

/**
 * PUT /acct-requisitions/indian-banks
 * Updates the DB row, then patches the in-memory INDIAN_BANKS_SET used by
 * beneficiary_bank_name's Zod validation (acctRequisition.schema.js) so a
 * newly-added/renamed bank is immediately usable without a server restart.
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

    // Full requery rather than a single add — table is tiny (~30-100 rows,
    // an admin-only write path) and this also correctly drops a bank from
    // validation the moment it's deactivated, which an add-only patch can't.
    await refreshIndianBanksCache();
    invalidateBankCache();

    return res.status(200).json({ success: true, indianBank: data, message: 'Indian bank saved.' });
  } catch (error) {
    if (error?.code === 'PY409') return res.status(409).json({ success: false, code: 'PAYROLL_SOURCE_BUSY', message: error.message });
    console.error(`upsertIndianBank failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to save Indian bank.' });
  }
}

// ============================================================================
// Bulk NEFT export
// ============================================================================

/**
 * POST /acct-requisitions/sheets/:sheetId/export-neft
 * §4c: 3 explicit validations before file generation (unchanged from the
 * prior session — do not modify; covered by Test 6 in
 * acctRequisitionLifecycle.test.js). Beyond those three, two more checks are
 * specific to *file generation* and were added this session: all selected
 * items must share one debit account (the letter states a single account in
 * prose — "our XXX A/c" — so a mixed-account batch can't be represented
 * faithfully), and that account must have account_number on file.
 * On success this streams the real 'Bulk Sheet 1'-format .xlsx
 * (bulkNeftExport.service.js) and marks neft_exported exactly as before.
 */
async function exportBulkNeft(req, res) {
  if (!validate(req, res, exportNeftSchema)) return;
  const { sheetId } = req.params;
  const { item_ids } = req.body;

  try {
    const { data: items, error: itemsErr } = await supabase
      .from('acct_requisition_line_items')
      .select('id, sheet_id, payment_mode, requisition_status, beneficiary_name, beneficiary_ac_no, beneficiary_ifsc, beneficiary_bank_name, ho_pass_amount, debit_bank_ac_type, payroll_row_id')
      .in('id', item_ids);

    if (itemsErr) throw itemsErr;

    if (!items || items.length !== item_ids.length) {
      return res.status(400).json({ success: false, message: 'One or more item_ids do not exist.' });
    }

    const wrongSheet = items.filter(i => i.sheet_id !== sheetId);
    if (wrongSheet.length > 0) {
      return res.status(400).json({ success: false, message: 'All item_ids must belong to the specified sheet.' });
    }

    const notBulkNeft = items.filter(i => i.payment_mode !== 'Bulk NEFT');
    if (notBulkNeft.length > 0) {
      return res.status(400).json({ success: false, message: 'All items must have payment_mode = Bulk NEFT.' });
    }

    const notApproved = items.filter(i => !['Approved', 'Partially Approved'].includes(i.requisition_status));
    if (notApproved.length > 0) {
      return res.status(400).json({ success: false, message: 'All items must be Approved or Partially Approved.' });
    }

    if (items.some(i => i.payroll_row_id && /^0(?:\.0+)?$/.test(String(i.ho_pass_amount)))) return res.status(400).json({success:false,message:'Zero-net salaries do not require a bank transfer or NEFT export.'});

    const payrollItemIds = items.filter(item => item.payroll_row_id).map(item => item.id);
    if (payrollItemIds.length > 0) {
      const { data: paidItems, error: paidItemsError } = await supabase
        .from('payroll_payment_confirmations')
        .select('delivery_id, payroll_accounts_deliveries!inner(item_id)')
        .in('payroll_accounts_deliveries.item_id', payrollItemIds)
        .limit(1);
      if (paidItemsError) throw paidItemsError;
      if (paidItems.length > 0) {
        return res.status(409).json({
          success: false,
          code: 'PAYROLL_ALREADY_PAID',
          message: 'A selected salary already has a recorded payment. Refresh the sheet before exporting.'
        });
      }
    }

    const debitAccounts = new Set(items.map(i => i.debit_bank_ac_type));
    if (debitAccounts.size !== 1) {
      return res.status(400).json({ success: false, message: 'All selected items must debit the same bank account to generate a single Bulk NEFT letter.' });
    }
    const debitBankAcType = items[0].debit_bank_ac_type;

    const { data: bankBalance, error: bbErr } = await supabase
      .from('bank_balance_master')
      .select('account_number')
      .eq('bank_name', debitBankAcType)
      .maybeSingle();

    if (bbErr) throw bbErr;
    if (!bankBalance?.account_number) {
      return res.status(422).json({
        success: false,
        message: `No account number on file for ${debitBankAcType}. Set it via Bank Balance Master before exporting.`
      });
    }

    const workbook = buildBulkNeftWorkbook({
      items: items.map(i => ({
        beneficiary_name: i.beneficiary_name,
        beneficiary_ac_no: i.beneficiary_ac_no,
        beneficiary_bank_name: i.beneficiary_bank_name,
        beneficiary_ifsc: i.beneficiary_ifsc,
        amount: i.ho_pass_amount
      })),
      debitBankAcType,
      debitAccountNumber: bankBalance.account_number
    });

    const { error: updateErr } = await supabase
      .from('acct_requisition_line_items')
      .update({
        neft_exported: true,
        neft_exported_at: new Date().toISOString(),
        neft_exported_by: req.user.mobile_number
      })
      .in('id', item_ids);

    if (updateErr) throw updateErr;

    const { notifyAcctBulkNeftExported } = require('../services/telegram.service');
    const totalAmount = items.reduce((sum, i) => sum + Number(i.ho_pass_amount || 0), 0);
    notifyAcctBulkNeftExported(sheetId, items.length, totalAmount, req.user.mobile_number).catch(err => {
      console.error(`[ACCT NEFT] Telegram notification failed: ${err.message}`);
    });

    const buffer = await workbook.xlsx.writeBuffer();
    const filename = `Bulk_NEFT_${sheetId}_${Date.now()}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.end(Buffer.from(buffer));
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`exportBulkNeft failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to export Bulk NEFT.' });
  }
}

/**
 * GET /acct-requisitions/logs
 * Paginated status-change history for requisition line items, sourced from
 * audit_log (module_name = 'Acct Requisition Line Item', written by the
 * audit_acct_line_item_events trigger in 021_create_accounts_ho_approval.sql).
 * This is the real history view — getLineItems/"Requisition Details" only
 * shows current state. Optional ?record_identifier= (line item id) and
 * ?date_from=/?date_to= filters, same pattern as getBankBalanceLedger.
 */
async function getRequisitionLogs(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
    const offset = (page - 1) * limit;

    let query = supabase
      .from('audit_log')
      .select('*', { count: 'exact' })
      .eq('module_name', 'Acct Requisition Line Item');

    if (req.query.record_identifier) {
      query = query.eq('record_identifier', req.query.record_identifier);
    }
    if (req.query.date_from) {
      query = query.gte('timestamp', req.query.date_from);
    }
    if (req.query.date_to) {
      query = query.lte('timestamp', `${req.query.date_to}T23:59:59.999`);
    }

    const { data, error, count } = await query
      .order('timestamp', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;

    const userIds = [...new Set((data || []).map(log => log.user_id).filter(Boolean))];
    let userMap = {};
    if (userIds.length > 0) {
      const { data: users } = await supabase
        .from('authorised_users')
        .select('mobile_number, display_name')
        .in('mobile_number', userIds);
      (users || []).forEach(u => { userMap[u.mobile_number] = u.display_name; });
    }

    // Enrich with the line item's identifying details (sub-title, beneficiary,
    // amount, sheet number) so entries are readable without a separate lookup
    // — line items are never hard-deleted (append-only, enforced by
    // prevent_acct_sheet_hard_delete in 030), so record_identifier always resolves.
    const itemIds = [...new Set((data || []).map(log => log.record_identifier).filter(Boolean))];
    let itemMap = {};
    if (itemIds.length > 0) {
      const { data: items } = await supabase
        .from('acct_requisition_line_items')
        .select('id, sheet_id, account_sub_title_text, beneficiary_ac_no, req_amount')
        .in('id', itemIds);

      const sheetIds = [...new Set((items || []).map(i => i.sheet_id).filter(Boolean))];
      let sheetMap = {};
      if (sheetIds.length > 0) {
        const { data: sheets } = await supabase
          .from('acct_requisition_sheets')
          .select('id, sheet_number')
          .in('id', sheetIds);
        (sheets || []).forEach(s => { sheetMap[s.id] = s.sheet_number; });
      }

      (items || []).forEach(i => {
        itemMap[i.id] = {
          account_sub_title_text: i.account_sub_title_text,
          beneficiary_ac_no: i.beneficiary_ac_no,
          req_amount: i.req_amount,
          sheet_number: sheetMap[i.sheet_id] || null
        };
      });
    }

    const entries = (data || []).map(log => ({
      ...log,
      user_name: userMap[log.user_id] || log.user_id || 'System',
      line_item: itemMap[log.record_identifier] || null
    }));

    return res.status(200).json({
      success: true,
      entries,
      totalCount: count || 0,
      page,
      totalPages: Math.ceil((count || 0) / limit)
    });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getRequisitionLogs failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve requisition logs.' });
  }
}

// ============================================================================
// Credit Ledger (042_credit_purchases_and_ledger.sql)
// ============================================================================

/**
 * GET /acct-requisitions/credit-ledger
 * ?status=Open (default) | Settled. Optional beneficiary name/date-range
 * filters. Open entries are the "importable" list a future installment can
 * be pulled from; Settled entries are history — same table, just a status
 * filter, not two separate lists.
 */
async function getCreditLedger(req, res) {
  try {
    const query = req.query || {};
    const status = query.status === 'Settled' ? 'Settled' : 'Open';
    const page = Math.max(parseInt(query.page) || 1, 1);
    let limit = parseInt(query.limit) || 20;
    if (limit < 1) limit = 20;
    limit = Math.min(limit, 100);
    const offset = (page - 1) * limit;

    let dbQuery = supabase
      .from('credit_ledger')
      .select('*', { count: 'exact' })
      .eq('ledger_status', status);

    if (query.date_from) dbQuery = dbQuery.gte('created_at', query.date_from);
    if (query.date_to) dbQuery = dbQuery.lte('created_at', `${query.date_to}T23:59:59.999`);

    dbQuery = dbQuery.order('created_at', { ascending: false }).range(offset, offset + limit - 1);

    const { data: ledgerRows, count, error } = await dbQuery;
    if (error) throw error;

    const beneficiaryIds = [...new Set((ledgerRows || []).map(r => r.beneficiary_id))];
    const sourceItemIds = [...new Set((ledgerRows || []).map(r => r.source_line_item_id))];

    let beneficiaryMap = {};
    if (beneficiaryIds.length > 0) {
      const { data: beneficiaries } = await supabase
        .from('beneficiary_master')
        .select('id, beneficiary_name, account_number, ifsc, beneficiary_bank_name')
        .in('id', beneficiaryIds);
      // Dealer-name filter applied post-fetch rather than a DB-side .ilike on
      // a joined table — Supabase JS can't filter on a related table's
      // column in one query without a Postgres view/RPC, and this table is
      // small enough per page that filtering post-fetch is fine.
      beneficiaryMap = (beneficiaries || []).reduce((acc, b) => { acc[b.id] = b; return acc; }, {});
    }

    let sourceItemMap = {};
    if (sourceItemIds.length > 0) {
      const { data: sourceItems } = await supabase
        .from('acct_requisition_line_items')
        .select('id, sheet_id, particulars')
        .in('id', sourceItemIds);
      const sheetIds = [...new Set((sourceItems || []).map(i => i.sheet_id))];
      let sheetMap = {};
      if (sheetIds.length > 0) {
        const { data: sheets } = await supabase.from('acct_requisition_sheets').select('id, sheet_number').in('id', sheetIds);
        sheetMap = (sheets || []).reduce((acc, s) => { acc[s.id] = s.sheet_number; return acc; }, {});
      }
      sourceItemMap = (sourceItems || []).reduce((acc, i) => {
        acc[i.id] = { particulars: i.particulars, sheet_number: sheetMap[i.sheet_id] || null };
        return acc;
      }, {});
    }

    let enrichedRows = (ledgerRows || []).map(row => ({
      ...row,
      beneficiary: beneficiaryMap[row.beneficiary_id] || null,
      source: sourceItemMap[row.source_line_item_id] || null
    }));

    if (query.dealer) {
      const term = query.dealer.toLowerCase();
      enrichedRows = enrichedRows.filter(r => r.beneficiary?.beneficiary_name?.toLowerCase().includes(term));
    }

    return res.status(200).json({
      success: true,
      entries: enrichedRows,
      pagination: { page, limit, total: count || 0, totalPages: Math.max(Math.ceil((count || 0) / limit), 1) }
    });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getCreditLedger failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve credit ledger.' });
  }
}

/**
 * POST /acct-requisitions/credit-ledger/:ledgerId/import
 * body: { target_sheet_id }
 * Creates a new line item on the target Open sheet, prefilled with the
 * dealer's identity plus the original purchase's Particulars/Account
 * Sub-title (import_credit_installment_transact, 042 + 043) — Accounts
 * fills in only the actual installment amount, a real debit bank, and
 * payment mode, which vary per installment. Unlike importLineItem
 * (Hold/Reject/Pending Review), the source credit_ledger row is untouched by
 * this call — it stays importable again next time, until its own balance is
 * driven to zero by a later approval.
 */
async function importCreditInstallment(req, res) {
  const { ledgerId } = req.params;
  const { target_sheet_id } = req.body;

  try {
    const { data, error: rpcErr } = await supabase.rpc('import_credit_installment_transact', {
      p_ledger_id: ledgerId,
      p_target_sheet_id: target_sheet_id,
      p_imported_by: req.user.mobile_number
    });

    if (rpcErr) {
      const mapped = mapAcctRpcError(rpcErr);
      if (mapped) return res.status(mapped.status).json({ success: false, message: mapped.message });
      throw rpcErr;
    }

    return res.status(201).json({ success: true, item: data, message: 'Installment line item created.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`importCreditInstallment failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to import credit installment.' });
  }
}

/**
 * PATCH /acct-requisitions/credit-ledger/:ledgerId/adjust
 * body: { new_remaining_balance, remarks }
 * HO-only manual correction of an Open credit ledger entry's remaining
 * balance (adjust_credit_ledger_balance_transact, 044) — e.g. reconciling
 * against what the dealer/subcontractor actually reports. paid_total is
 * recomputed to keep paid_total + remaining_balance = opening_balance, and
 * the entry flips to Settled if adjusted down to exactly zero. Remarks are
 * required and audited (audit_log, HO_ADJUSTED_CREDIT_BALANCE).
 */
async function adjustCreditLedgerBalance(req, res) {
  const { ledgerId } = req.params;
  const { new_remaining_balance, remarks } = req.body;

  try {
    const { data, error: rpcErr } = await supabase.rpc('adjust_credit_ledger_balance_transact', {
      p_ledger_id: ledgerId,
      p_new_remaining_balance: new_remaining_balance,
      p_remarks: remarks.trim(),
      p_actioned_by: req.user.mobile_number
    });

    if (rpcErr) {
      const mapped = mapAcctRpcError(rpcErr);
      if (mapped) return res.status(mapped.status).json({ success: false, message: mapped.message });
      throw rpcErr;
    }

    return res.status(200).json({ success: true, entry: data, message: 'Credit ledger balance adjusted.' });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`adjustCreditLedgerBalance failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to adjust credit ledger balance.' });
  }
}

/**
 * GET /acct-requisitions/payment-requisitions
 * Read-only intake list of Payment Requisitions routed to Accounts (§27-28 of
 * the routing spec) - a distinct source domain from the Hold/Rejected/Pending
 * Review import queue (getImportEligibleItems). Model A means the Accounts
 * line item already exists the moment routing succeeds, so this is browse-only:
 * no import action, just traceability back to the originating requisition.
 */
async function getPaymentRequisitions(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
    const offset = (page - 1) * limit;

    const { data: reqs, count, error } = await supabase
      .from('requisitions')
      .select('requisition_id, requisition_no, work_order_no, material_main_head, expen_head_remarks, beneficiary_name, approved_amount, accounts_line_item_id, accounts_sent_by, accounts_sent_at', { count: 'exact' })
      .eq('payment_destination', 'ACCOUNTS')
      .order('accounts_sent_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;

    const lineItemIds = [...new Set((reqs || []).map(r => r.accounts_line_item_id).filter(Boolean))];
    let sheetByLineItem = {};
    if (lineItemIds.length > 0) {
      const { data: lineItems } = await supabase
        .from('acct_requisition_line_items')
        .select('id, sheet_id, acct_requisition_sheets(id, sheet_number)')
        .in('id', lineItemIds);
      sheetByLineItem = (lineItems || []).reduce((acc, li) => {
        acc[li.id] = li.acct_requisition_sheets || null;
        return acc;
      }, {});
    }

    const sentByIds = [...new Set((reqs || []).map(r => r.accounts_sent_by).filter(Boolean))];
    let userMap = {};
    if (sentByIds.length > 0) {
      const { data: users } = await supabase
        .from('authorised_users')
        .select('mobile_number, display_name')
        .in('mobile_number', sentByIds);
      (users || []).forEach(u => { userMap[u.mobile_number] = u.display_name; });
    }

    const items = (reqs || []).map(r => ({
      ...r,
      accounts_sent_by_name: userMap[r.accounts_sent_by] || r.accounts_sent_by || null,
      sheet: sheetByLineItem[r.accounts_line_item_id] || null
    }));

    const total = count || 0;
    return res.status(200).json({
      success: true,
      items,
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) }
    });
  } catch (error) {
    if (error.code === 'PY409') return res.status(409).json({success:false,message:error.message});
    console.error(`getPaymentRequisitions failed: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Failed to retrieve Payment Requisitions.' });
  }
}

module.exports = {
  createSheet, getSheets, getSheetById, getLineItems, deleteSheetIfEmpty,
  addLineItem, updateLineItem, deleteLineItem, submitSheet,
  actOnLineItem, actOnLineItemsBatch, closeSheetReview, resubmitLineItem,
  getImportEligibleItems, importLineItem, dismissImportEligibleItem, restoreFundRequestImport,
  getBankBalances, upsertBankBalance, getBankBalanceLedger,
  lookupBeneficiary, searchBeneficiariesByAcNo, upsertBeneficiary, getBeneficiaries,
  getAccountSubTitles, upsertAccountSubTitle,
  getParticulars, upsertParticular,
  getIndianBanks, upsertIndianBank,
  exportBulkNeft,
  getRequisitionLogs,
  getCreditLedger, importCreditInstallment, adjustCreditLedgerBalance,
  getPaymentRequisitions
};
