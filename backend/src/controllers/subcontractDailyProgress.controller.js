'use strict';

const { supabase } = require('../db/supabase');
const { PG_INT4_MAX } = require('../validation/dailyProgress.schema');

const SQLSTATE_TO_HTTP = {
  SDW01: 422,
  SDW02: 422,
  SDW03: 403,
  SDW04: 404,
  SDW05: 409,
  SDW06: 403,
  SDW07: 409,
  SDW08: 409,
  SDW09: 409,
  SDW10: 409,
  SDW11: 422,
  SDW12: 422,
  SDW13: 409,
  SDW14: 409
};

const CONFLICT_SNAPSHOT_CODES = new Set(['SDW10', 'SDW13', 'SDW14']);

/**
 * Authorizes read access for a work order based on canonical project and mapping rules:
 * - ho / admin: any existing work order
 * - zo: projects_master.zo_user_id === user.mobile_number
 * - je: active row in work_order_mappings
 */
async function assertCanReadWorkOrder(workOrderNo, user) {
  const normalizedWo = String(workOrderNo || '').trim();
  const { data: project, error: projectErr } = await supabase
    .from('projects_master')
    .select('work_order_no, status, zo_user_id')
    .eq('work_order_no', normalizedWo)
    .maybeSingle();

  if (projectErr) throw projectErr;
  if (!project) {
    return { ok: false, status: 404, message: 'Work order not found.' };
  }

  if (user.role === 'admin' || user.role === 'ho') {
    return { ok: true, project };
  }

  if (user.role === 'zo') {
    if (project.zo_user_id !== user.mobile_number) {
      return {
        ok: false,
        status: 403,
        message: 'Access denied. This Work Order is outside your zone.'
      };
    }
    return { ok: true, project };
  }

  if (user.role === 'je') {
    const { data: mapping, error: mapErr } = await supabase
      .from('work_order_mappings')
      .select('id')
      .eq('work_order_no', project.work_order_no)
      .eq('je_user_id', user.mobile_number)
      .eq('is_active', true)
      .maybeSingle();

    if (mapErr) throw mapErr;
    if (!mapping) {
      return {
        ok: false,
        status: 403,
        message: 'Access denied. You are not mapped to this Work Order.'
      };
    }
    return { ok: true, project };
  }

  return { ok: false, status: 403, message: 'Access denied.' };
}

/**
 * Resolves display names on entry rows best-effort so a lookup failure after
 * a successful save never masks a committed write.
 */
async function enrichEntryRowsBestEffort(entry) {
  if (!entry || !Array.isArray(entry.rows) || entry.rows.length === 0) {
    return entry;
  }

  const mobiles = Array.from(new Set(entry.rows.map((r) => r.updated_by).filter(Boolean)));
  if (mobiles.length === 0) {
    return entry;
  }

  try {
    const { data: users, error } = await supabase
      .from('authorised_users')
      .select('mobile_number, display_name')
      .in('mobile_number', mobiles);

    if (error || !users) {
      if (error) {
        console.warn(`[SUBCONTRACT DAILY PROGRESS] Display-name lookup failed: ${error.message}`);
      }
      return {
        ...entry,
        rows: entry.rows.map((row) => ({
          ...row,
          updated_by_name: row.updated_by_name || row.updated_by || null
        }))
      };
    }

    const nameMap = {};
    users.forEach((u) => {
      nameMap[u.mobile_number] = u.display_name;
    });

    return {
      ...entry,
      rows: entry.rows.map((row) => ({
        ...row,
        updated_by_name: row.updated_by
          ? (nameMap[row.updated_by] || row.updated_by)
          : null
      }))
    };
  } catch (err) {
    console.warn(`[SUBCONTRACT DAILY PROGRESS] Display-name lookup error: ${err.message}`);
    return {
      ...entry,
      rows: entry.rows.map((row) => ({
        ...row,
        updated_by_name: row.updated_by_name || row.updated_by || null
      }))
    };
  }
}

function attachReadWriteFlags(entry, role) {
  if (!entry) return entry;
  return {
    ...entry,
    can_write: role === 'je' && Boolean(entry.can_write_scope)
  };
}

/**
 * Fetches latest entry snapshot on conflict only if caller still holds read access.
 */
async function fetchConflictSnapshotIfAuthorized(workOrderNo, workDate, user) {
  try {
    const access = await assertCanReadWorkOrder(workOrderNo, user);
    if (!access.ok) return null;

    const { data, error } = await supabase.rpc('get_subcontract_daily_entry_scope', {
      p_work_order_no: access.project.work_order_no,
      p_work_date: workDate
    });
    if (error || !data) return null;

    const enriched = await enrichEntryRowsBestEffort(data);
    return attachReadWriteFlags(enriched, user.role);
  } catch {
    return null;
  }
}

function mapRpcError(error) {
  const code = error?.code || '';
  const status = SQLSTATE_TO_HTTP[code];
  if (!status) return null;
  return {
    status,
    code,
    message: error.message || 'Subcontract daily work operation failed.'
  };
}

/**
 * GET /api/v1/auth/daily-progress/subcontractor/entry
 */
async function getSubcontractDailyEntry(req, res) {
  const { work_order_no, work_date } = req.query;

  try {
    const access = await assertCanReadWorkOrder(work_order_no, req.user);
    if (!access.ok) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    const { data, error } = await supabase.rpc('get_subcontract_daily_entry_scope', {
      p_work_order_no: access.project.work_order_no,
      p_work_date: work_date
    });

    if (error) {
      const mapped = mapRpcError(error);
      if (mapped) {
        return res.status(mapped.status).json({
          success: false,
          code: mapped.code,
          message: mapped.message
        });
      }
      throw error;
    }

    const enriched = await enrichEntryRowsBestEffort(data);
    return res.status(200).json({
      success: true,
      entry: attachReadWriteFlags(enriched, req.user.role)
    });
  } catch (error) {
    console.error(`getSubcontractDailyEntry failed: ${error.message}`);
    return res.status(500).json({
      success: false,
      message: 'Failed to load subcontractor daily work entry.'
    });
  }
}

/**
 * PUT /api/v1/auth/daily-progress/subcontractor/entry
 */
async function saveSubcontractDailyEntry(req, res) {
  const {
    work_order_no,
    work_date,
    expected_cost_estimate_id,
    expected_cost_estimate_revision,
    entries
  } = req.body;

  try {
    const { data, error } = await supabase.rpc('save_subcontract_daily_work_entries', {
      p_work_order_no: work_order_no,
      p_work_date: work_date,
      p_expected_cost_estimate_id: expected_cost_estimate_id,
      p_expected_cost_estimate_revision: expected_cost_estimate_revision,
      p_entries: entries,
      p_actor: req.user.mobile_number
    });

    if (error) {
      const mapped = mapRpcError(error);
      if (mapped) {
        const body = {
          success: false,
          code: mapped.code,
          message: mapped.message
        };

        if (CONFLICT_SNAPSHOT_CODES.has(mapped.code)) {
          const latestEntry = await fetchConflictSnapshotIfAuthorized(
            work_order_no,
            work_date,
            req.user
          );
          if (latestEntry) {
            body.latest_entry = latestEntry;
            if (mapped.code === 'SDW14') {
              try {
                const details = JSON.parse(error.details);
                const row = latestEntry.rows.find((item) =>
                  item.subcontractor_id === details.subcontractor_id &&
                  item.subcontract_work_id === details.subcontract_work_id
                );
                if (row) {
                  body.message = `${row.subcontractor_name} · ${row.sub_head}: approved scope across all dates would be exceeded. Maximum for this date is ${row.maximum_on_date_qty} ${row.unit}. If your existing entry is already over that maximum, you can reduce it.`;
                }
              } catch {
                // The general RPC message is sufficient if row details are unavailable.
              }
            }
          }
        }

        return res.status(mapped.status).json(body);
      }
      throw error;
    }

    const enrichedEntry = await enrichEntryRowsBestEffort(data?.entry || null);
    return res.status(200).json({
      success: true,
      saved_rows: data?.saved_rows || [],
      entry: attachReadWriteFlags(enrichedEntry, req.user.role),
      message: 'Subcontractor daily quantities saved successfully.'
    });
  } catch (error) {
    console.error(`saveSubcontractDailyEntry failed: ${error.message}`);
    return res.status(500).json({
      success: false,
      message: 'Failed to save subcontractor daily quantities.'
    });
  }
}

/**
 * GET /api/v1/auth/daily-progress/subcontractor/history
 */
async function getSubcontractDailyHistory(req, res) {
  const {
    work_order_no,
    date_from,
    date_to,
    subcontractor_id,
    subcontract_work_id,
    page,
    limit
  } = req.query;

  if (
    !Number.isSafeInteger(page) ||
    page > PG_INT4_MAX ||
    (page - 1) * limit > PG_INT4_MAX
  ) {
    return res.status(422).json({
      success: false,
      code: 'SDW01',
      message: 'Requested page exceeds maximum supported pagination offset.'
    });
  }

  try {
    const access = await assertCanReadWorkOrder(work_order_no, req.user);
    if (!access.ok) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    const { data, error } = await supabase.rpc('get_subcontract_daily_work_history', {
      p_work_order_no: access.project.work_order_no,
      p_date_from: date_from || null,
      p_date_to: date_to || null,
      p_subcontractor_id: subcontractor_id || null,
      p_subcontract_work_id: subcontract_work_id || null,
      p_page: page,
      p_limit: limit
    });

    if (error) {
      const mapped = mapRpcError(error);
      if (mapped) {
        return res.status(mapped.status).json({
          success: false,
          code: mapped.code,
          message: mapped.message
        });
      }
      throw error;
    }

    return res.status(200).json({
      success: true,
      ...data
    });
  } catch (error) {
    console.error(`getSubcontractDailyHistory failed: ${error.message}`);
    return res.status(500).json({
      success: false,
      message: 'Failed to load subcontractor daily work history.'
    });
  }
}

module.exports = {
  getSubcontractDailyEntry,
  saveSubcontractDailyEntry,
  getSubcontractDailyHistory
};
