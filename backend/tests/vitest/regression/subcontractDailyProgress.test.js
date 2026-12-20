import { describe, test, expect, beforeAll } from 'vitest';
const http = require('http');
const crypto = require('crypto');

const app = require('../../../src/app');
const { supabase } = require('../../../src/db/supabase');
const { createPgClient } = require('../../../scripts/lib/pg-connect');
const { requireLocalSupabase } = require('../../helpers/requireLocalSupabase');
const { loginTestUser } = require('../../helpers/authFlow');
const { getActiveTestBankId, validRequisitionBeneficiary } = require('../../helpers/requisitionTestFixtures');
const { getTodayIstDateString } = require('../../../src/validation/dailyProgress.schema');

function requestAppJson(method, path, { cookie, body } = {}) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const payload = body !== undefined ? JSON.stringify(body) : null;
      const headers = {};
      if (cookie) headers.Cookie = cookie;
      if (payload !== null) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(payload);
      }

      const req = http.request(
        { hostname: '127.0.0.1', port, path, method, headers },
        (res) => {
          let raw = '';
          res.on('data', (chunk) => { raw += chunk; });
          res.on('end', () => {
            server.close((err) => {
              if (err) return reject(err);
              let parsed = raw;
              try {
                parsed = raw ? JSON.parse(raw) : null;
              } catch {
                // keep raw string
              }
              resolve({ statusCode: res.statusCode, body: parsed });
            });
          });
        }
      );
      req.on('error', (err) => server.close(() => reject(err)));
      if (payload !== null) req.write(payload);
      req.end();
    });
    server.on('error', reject);
  });
}

function istDateOffset(days) {
  const today = getTodayIstDateString();
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

describe('Regression — Subcontractor Daily Work Entry API & DB Integration', () => {
  let suffix;
  let je1;
  let je2;
  let je3;
  let jeUnrelated;
  let zo1;
  let zo2;
  let ho1;
  let admin1;

  let woMain;
  let woZeroJeZone;
  let woNonRunning;

  let contractorAId;
  let contractorBId;
  let workMainId;
  let workBrokenId;
  let costEstimateId;
  let mapJe1Id;

  const dDec10 = istDateOffset(-10);
  const dDec11 = istDateOffset(-9);
  const dDec12 = istDateOffset(-8);
  const dJan15 = istDateOffset(-2);

  beforeAll(async () => {
    await requireLocalSupabase();
    suffix = crypto.randomUUID().slice(0, 8);

    je1 = await loginTestUser({ displayName: `SDW JE1 ${suffix}`, role: 'je' });
    je2 = await loginTestUser({ displayName: `SDW JE2 ${suffix}`, role: 'je' });
    je3 = await loginTestUser({ displayName: `SDW JE3 ${suffix}`, role: 'je' });
    jeUnrelated = await loginTestUser({ displayName: `SDW JE Unrel ${suffix}`, role: 'je' });
    zo1 = await loginTestUser({ displayName: `SDW ZO1 ${suffix}`, role: 'zo' });
    zo2 = await loginTestUser({ displayName: `SDW ZO2 ${suffix}`, role: 'zo' });
    ho1 = await loginTestUser({ displayName: `SDW HO ${suffix}`, role: 'ho' });
    admin1 = await loginTestUser({ displayName: `SDW Admin ${suffix}`, role: 'admin' });

    woMain = `WO-SDW-MAIN-${suffix}`;
    woZeroJeZone = `WO-SDW-NOJE-${suffix}`;
    woNonRunning = `WO-SDW-PAUSED-${suffix}`;

    const client = await createPgClient(process.env.SUPABASE_TEST_DB_URI);
    await client.connect();
    try {
      await client.query('BEGIN');

      await client.query(
        `INSERT INTO public.projects_master
          (work_order_no, estimate_no, site_details, state, district, zone, department, status, created_by, edited_by, work_order_value, zo_user_id)
         VALUES
          ($1, $2, 'Main Site', 'Assam', 'Kamrup', 'Z1', 'PWD', 'Running', $4, $4, 5000000, $5),
          ($3, $6, 'Zero JE Site', 'Assam', 'Kamrup', 'Z1', 'PWD', 'Running', $4, $4, 1000000, $5),
          ($7, $8, 'Closed Site', 'Assam', 'Kamrup', 'Z1', 'PWD', 'Closed', $4, $4, 1000000, $5)`,
        [
          woMain, `EST-SDW-M-${suffix}`,
          woZeroJeZone, ho1.mobile.canonical, zo1.mobile.canonical, `EST-SDW-Z-${suffix}`,
          woNonRunning, `EST-SDW-P-${suffix}`
        ]
      );

      await client.query(
        `INSERT INTO public.je_zo_mappings (je_user_id, zo_user_id, is_active, assigned_by) VALUES
          ($1, $5, true, $6),
          ($2, $5, true, $6),
          ($3, $5, true, $6),
          ($4, $7, true, $6)`,
        [
          je1.mobile.canonical, je2.mobile.canonical, je3.mobile.canonical, jeUnrelated.mobile.canonical,
          zo1.mobile.canonical, admin1.mobile.canonical, zo2.mobile.canonical
        ]
      );

      const { rows: mapRows } = await client.query(
        `INSERT INTO public.work_order_mappings (work_order_no, je_user_id, is_active, reason, assigned_by, zo_user_id) VALUES
          ($1, $2, true, 'Assigned', $5, $6),
          ($1, $3, true, 'Assigned', $5, $6),
          ($1, $4, true, 'Assigned', $5, $6),
          ($7, $2, true, 'Assigned', $5, $6)
         RETURNING id, je_user_id, work_order_no`,
        [woMain, je1.mobile.canonical, je2.mobile.canonical, je3.mobile.canonical, admin1.mobile.canonical, zo1.mobile.canonical, woNonRunning]
      );
      mapJe1Id = mapRows.find((r) => r.work_order_no === woMain && r.je_user_id === je1.mobile.canonical).id;

      const { rows: cRows } = await client.query(
        `INSERT INTO public.subcontractor_master (subcontractor_name, is_active, created_by)
         VALUES ($1, true, $3), ($2, true, $3) RETURNING id`,
        [`SDW Contractor A ${suffix}`, `SDW Contractor B ${suffix}`, admin1.mobile.canonical]
      );
      contractorAId = cRows[0].id;
      contractorBId = cRows[1].id;

      const { rows: wRows } = await client.query(
        `INSERT INTO public.subcontract_work_master (sub_head, material_details, unit, is_active, created_by)
         VALUES ($1, $2, 'm', true, $5), ($3, $4, 'cum', true, $5) RETURNING id`,
        [`Water Supply ${suffix}`, `Pipeline laying ${suffix}`, `Civil ${suffix}`, `Broken work ${suffix}`, admin1.mobile.canonical]
      );
      workMainId = wRows[0].id;
      workBrokenId = wRows[1].id;

      const { rows: seRows } = await client.query(
        `INSERT INTO public.project_subcontract_estimates
          (work_order_no, estimate_revision, estimate_amount, estimate_status, created_by, last_modified_by, je_user_id, zo_approved_by, ho_approved_by)
         VALUES ($1, 1, 150000, 'Final Approved', $2, $4, $2, $3, $4)
         RETURNING subcontract_estimate_id`,
        [woMain, je1.mobile.canonical, zo1.mobile.canonical, ho1.mobile.canonical]
      );
      const seId = seRows[0].subcontract_estimate_id;

      const { rows: selRows } = await client.query(
        `INSERT INTO public.project_subcontract_estimate_lines
          (subcontract_estimate_id, subcontractor_id, subcontract_work_id, qty, rate, amount, entry_kind, adjusts_line_id,
           zo_office_approve, ho_office_approve, final_approved_revision, final_approved_at, final_approved_by, created_by)
         VALUES
          ($1, $2, $4, 800, 100, 80000, 'BASE', NULL, 'Approve', 'Approve', 1, now(), $6, $5),
          ($1, $2, $4, 300, 100, 30000, 'ADDITION', NULL, 'Approve', 'Approve', 1, now(), $6, $5),
          ($1, $3, $4, 500, 100, 50000, 'BASE', NULL, 'Approve', 'Approve', 1, now(), $6, $5)
         RETURNING line_id`,
        [seId, contractorAId, contractorBId, workMainId, je1.mobile.canonical, ho1.mobile.canonical]
      );

      const { rows: adjRows } = await client.query(
        `INSERT INTO public.project_subcontract_estimate_lines
          (subcontract_estimate_id, subcontractor_id, subcontract_work_id, qty, rate, amount, entry_kind, adjusts_line_id,
           zo_office_approve, ho_office_approve, final_approved_revision, final_approved_at, final_approved_by, created_by)
         VALUES ($1, $2, $3, -100, 100, -10000, 'ADJUSTMENT', $4, 'Approve', 'Approve', 1, now(), $6, $5)
         RETURNING line_id`,
        [seId, contractorAId, workMainId, selRows[0].line_id, je1.mobile.canonical, ho1.mobile.canonical]
      );

      const { rows: ceRows } = await client.query(
        `INSERT INTO public.project_cost_estimates
          (work_order_no, estimate_no, area_code, estimate_revision, zonal_office_no, estimate_amount, estimate_status, created_by, last_modified_by)
         VALUES ($1, $2, 'Z1', 4, 'ZO-1', 150000, 'Final Approved', $3, $4)
         RETURNING estimate_id`,
        [woMain, `EST-SDW-M-${suffix}`, je1.mobile.canonical, ho1.mobile.canonical]
      );
      costEstimateId = ceRows[0].estimate_id;

      await client.query(`SELECT set_config('app.phase5_sync', 'on', true)`);
      const { rows: ceItemRows } = await client.query(
        `INSERT INTO public.project_cost_estimate_items
          (estimate_id, material_main_head, material_sub_head, material_details, unit, qty, rate, amount, source_type, subcontract_work_id)
         VALUES
          ($1, 'Sub Contractor', 'Water Supply', 'Pipeline laying', 'm', 1500, 100, 150000, 'SUBCONTRACT_ESTIMATE', $2),
          ($1, 'Sub Contractor', 'Civil', 'Broken work', 'cum', 50, 200, 10000, 'SUBCONTRACT_ESTIMATE', $3)
         RETURNING item_id`,
        [costEstimateId, workMainId, workBrokenId]
      );

      await client.query(
        `INSERT INTO public.cost_estimate_subcontract_contributions
          (cost_estimate_item_id, subcontract_estimate_line_id, qty_contribution, amount_contribution, created_by)
         VALUES
          ($1, $2, 800, 80000, $6),
          ($1, $3, 300, 30000, $6),
          ($1, $4, -100, -10000, $6),
          ($1, $5, 500, 50000, $6)`,
        [ceItemRows[0].item_id, selRows[0].line_id, selRows[1].line_id, adjRows[0].line_id, selRows[2].line_id, ho1.mobile.canonical]
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      await client.end();
    }
  }, 60000);

  test('own-zone ZO can read a work order with zero mapped JEs; out-of-zone ZO is denied', async () => {
    const okRes = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/entry?work_order_no=${encodeURIComponent(woZeroJeZone)}&work_date=${dDec12}`,
      { cookie: `accessToken=${zo1.cookies.accessToken}` }
    );
    expect(okRes.statusCode).toBe(200);
    expect(okRes.body.entry.can_write).toBe(false);
    expect(okRes.body.entry.unavailable_reason).toBe('NO_FINAL_APPROVED_ESTIMATE');

    const histRes = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/history?work_order_no=${encodeURIComponent(woZeroJeZone)}`,
      { cookie: `accessToken=${zo1.cookies.accessToken}` }
    );
    expect(histRes.statusCode).toBe(200);
    expect(histRes.body.rows).toEqual([]);

    const deniedRes = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/entry?work_order_no=${encodeURIComponent(woZeroJeZone)}&work_date=${dDec12}`,
      { cookie: `accessToken=${zo2.cookies.accessToken}` }
    );
    expect(deniedRes.statusCode).toBe(403);
  });

  test('splits 1,500 m scope into 1,000 m and 500 m contractor rows and flags missing contribution links', async () => {
    const res = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/entry?work_order_no=${encodeURIComponent(woMain)}&work_date=${dDec12}`,
      { cookie: `accessToken=${je1.cookies.accessToken}` }
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.entry.can_write).toBe(true);
    expect(res.body.entry.cost_estimate.estimate_revision).toBe(4);
    expect(res.body.entry.unavailable_items).toHaveLength(1);
    expect(res.body.entry.unavailable_items[0].subcontract_work_id).toBe(workBrokenId);
    expect(res.body.entry.rows).toHaveLength(2);

    const rowA = res.body.entry.rows.find((r) => r.subcontractor_id === contractorAId);
    const rowB = res.body.entry.rows.find((r) => r.subcontractor_id === contractorBId);
    expect(rowA.approved_qty).toBe('1000.0000');
    expect(rowB.approved_qty).toBe('500.0000');
  });

  test('saves entries, retries idempotently, supports multi-JE corrections & backdating, and returns conflict snapshots only to authorized readers', async () => {
    // 1. Worked example saves across Dec 10, Dec 11, Dec 12, Jan 15
    for (const [dt, qty] of [[dDec10, '8'], [dDec11, '12'], [dDec12, '10'], [dJan15, '25']]) {
      const saveRes = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
        cookie: `accessToken=${je1.cookies.accessToken}`,
        body: {
          work_order_no: woMain,
          work_date: dt,
          expected_cost_estimate_id: costEstimateId,
          expected_cost_estimate_revision: 4,
          entries: [{ subcontractor_id: contractorAId, subcontract_work_id: workMainId, completed_qty: qty, expected_row_version: null }]
        }
      });
      expect(saveRes.statusCode).toBe(200);
    }

    // 2. Idempotent retry of Dec 12 initial save -> no duplicate row or audit event
    const retryRes = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${je1.cookies.accessToken}`,
      body: {
        work_order_no: woMain,
        work_date: dDec12,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorAId, subcontract_work_id: workMainId, completed_qty: '10.0000', expected_row_version: null }]
      }
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.body.saved_rows[0].row_version).toBe(1);
    const dec12EntryId = retryRes.body.saved_rows[0].id;

    // 3. Second mapped JE corrects Dec 12 from 10 to 12; third JE corrects to 14; Jan 15 stays 25 and total becomes 59
    const corrJe2 = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${je2.cookies.accessToken}`,
      body: {
        work_order_no: woMain,
        work_date: dDec12,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorAId, subcontract_work_id: workMainId, completed_qty: '12', expected_row_version: 1 }]
      }
    });
    expect(corrJe2.statusCode).toBe(200);
    expect(corrJe2.body.saved_rows[0].created_by).toBe(je1.mobile.canonical);
    expect(corrJe2.body.saved_rows[0].updated_by).toBe(je2.mobile.canonical);
    expect(corrJe2.body.saved_rows[0].row_version).toBe(2);

    const corrJe3 = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${je3.cookies.accessToken}`,
      body: {
        work_order_no: woMain,
        work_date: dDec12,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorAId, subcontract_work_id: workMainId, completed_qty: '14', expected_row_version: 2 }]
      }
    });
    expect(corrJe3.statusCode).toBe(200);
    expect(corrJe3.body.saved_rows[0].row_version).toBe(3);

    const janCheck = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/entry?work_order_no=${encodeURIComponent(woMain)}&work_date=${dJan15}`,
      { cookie: `accessToken=${je1.cookies.accessToken}` }
    );
    expect(janCheck.statusCode).toBe(200);
    const janRowA = janCheck.body.entry.rows.find((r) => r.subcontractor_id === contractorAId);
    expect(janRowA.on_date_qty).toBe('25.0000');
    expect(janRowA.before_qty).toBe('34.0000');
    expect(janRowA.total_qty).toBe('59.0000');

    // 4. Stale save by authorized JE2 gets 409 SDW13 WITH latest_entry snapshot
    const staleJe2 = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${je2.cookies.accessToken}`,
      body: {
        work_order_no: woMain,
        work_date: dDec12,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorAId, subcontract_work_id: workMainId, completed_qty: '99', expected_row_version: 1 }]
      }
    });
    expect(staleJe2.statusCode).toBe(409);
    expect(staleJe2.body.code).toBe('SDW13');
    expect(staleJe2.body.latest_entry).toBeDefined();
    expect(staleJe2.body.latest_entry.can_write).toBe(true);

    // 5. Audit log count matches actual changes (no duplicate from retry)
    const { data: auditRows, error: auditErr } = await supabase
      .from('audit_log')
      .select('user_id, action')
      .eq('module_name', 'Subcontractor Daily Work')
      .eq('record_identifier', dec12EntryId)
      .order('timestamp', { ascending: true });
    expect(auditErr).toBeNull();
    expect(auditRows.map((a) => [a.action, a.user_id])).toEqual([
      ['CREATE', je1.mobile.canonical],
      ['UPDATE', je2.mobile.canonical],
      ['UPDATE', je3.mobile.canonical]
    ]);

    // 6. Deactivate JE1 mapping -> JE1 loses GET & PUT access; unrelated JE is denied; ZO/HO can read history
    const { error: deactErr } = await supabase.rpc('deactivate_work_order_mapping_transact', {
      p_id: mapJe1Id,
      p_reason: 'Transferred',
      p_actor: admin1.mobile.canonical
    });
    expect(deactErr).toBeNull();

    const je1AfterTransfer = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${je1.cookies.accessToken}`,
      body: {
        work_order_no: woMain,
        work_date: dDec12,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorAId, subcontract_work_id: workMainId, completed_qty: '15', expected_row_version: 3 }]
      }
    });
    expect(je1AfterTransfer.statusCode).toBe(403);
    expect(je1AfterTransfer.body.code).toBe('SDW06');
    expect(je1AfterTransfer.body.latest_entry).toBeUndefined();

    const je1GetAfter = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/entry?work_order_no=${encodeURIComponent(woMain)}&work_date=${dDec12}`,
      { cookie: `accessToken=${je1.cookies.accessToken}` }
    );
    expect(je1GetAfter.statusCode).toBe(403);

    const unrelRes = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${jeUnrelated.cookies.accessToken}`,
      body: {
        work_order_no: woMain,
        work_date: dDec12,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorAId, subcontract_work_id: workMainId, completed_qty: '15', expected_row_version: 3 }]
      }
    });
    expect(unrelRes.statusCode).toBe(403);

    const hoHist = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/history?work_order_no=${encodeURIComponent(woMain)}&page=1&limit=2`,
      { cookie: `accessToken=${ho1.cookies.accessToken}` }
    );
    expect(hoHist.statusCode).toBe(200);
    expect(hoHist.body.pagination.total).toBe(4);
    expect(hoHist.body.rows).toHaveLength(2);
    expect(hoHist.body.rows[0].work_date).toBe(dJan15);
  });

  test('blocks non-Running, invalid batches and active breaks, but retains approved scope on reopen', async () => {
    const nonRunRes = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${je2.cookies.accessToken}`,
      body: {
        work_order_no: woNonRunning,
        work_date: dDec12,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorBId, subcontract_work_id: workMainId, completed_qty: '5', expected_row_version: null }]
      }
    });
    expect(nonRunRes.statusCode).toBe(409);
    expect(nonRunRes.body.code).toBe('SDW05');

    // Mixed invalid batch rolls back valid contractor B row
    const mixedRes = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${je2.cookies.accessToken}`,
      body: {
        work_order_no: woMain,
        work_date: dJan15,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [
          { subcontractor_id: contractorBId, subcontract_work_id: workMainId, completed_qty: '50', expected_row_version: null },
          { subcontractor_id: contractorAId, subcontract_work_id: workBrokenId, completed_qty: '5', expected_row_version: null }
        ]
      }
    });
    expect(mixedRes.statusCode).toBe(422);
    expect(mixedRes.body.code).toBe('SDW11');

    const { data: bRows } = await supabase
      .from('subcontract_daily_work_entries')
      .select('id')
      .eq('work_order_no', woMain)
      .eq('subcontractor_id', contractorBId);
    expect(bRows).toEqual([]);

    // Active break blocks save (SDW07)
    const { data: brk, error: brkErr } = await supabase
      .from('work_order_activity_breaks')
      .insert([{
        work_order_no: woMain,
        status: 'Active',
        start_date: dDec11,
        expected_end_date: dJan15,
        je_user_id: je2.mobile.canonical,
        je_remarks: 'Rain'
      }])
      .select('id')
      .single();
    expect(brkErr).toBeNull();

    const brkRes = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${je2.cookies.accessToken}`,
      body: {
        work_order_no: woMain,
        work_date: dJan15,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorBId, subcontract_work_id: workMainId, completed_qty: '50', expected_row_version: null }]
      }
    });
    expect(brkRes.statusCode).toBe(409);
    expect(brkRes.body.code).toBe('SDW07');

    await supabase.from('work_order_activity_breaks').update({ status: 'Ended' }).eq('id', brk.id);

    // Reopen Cost Estimate -> retained approved scope, history still readable
    await supabase
      .from('project_cost_estimates')
      .update({ estimate_status: 'Estimate Reopened' })
      .eq('estimate_id', costEstimateId);

    const reopenedGet = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/entry?work_order_no=${encodeURIComponent(woMain)}&work_date=${dJan15}`,
      { cookie: `accessToken=${je2.cookies.accessToken}` }
    );
    expect(reopenedGet.statusCode).toBe(200);
    expect(reopenedGet.body.entry).toMatchObject({ can_write: true, using_retained_scope: true, unavailable_reason: null });

    const reopenedPut = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${je2.cookies.accessToken}`,
      body: {
        work_order_no: woMain,
        work_date: dJan15,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorAId, subcontract_work_id: workMainId, completed_qty: '26', expected_row_version: 1 }]
      }
    });
    expect(reopenedPut.statusCode).toBe(200);
    expect(reopenedPut.body.saved_rows[0]).toMatchObject({ completed_qty: '26.0000', last_saved_cost_estimate_revision: 4 });

    const histStillReadable = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/history?work_order_no=${encodeURIComponent(woMain)}`,
      { cookie: `accessToken=${zo1.cookies.accessToken}` }
    );
    expect(histStillReadable.statusCode).toBe(200);
    expect(histStillReadable.body.pagination.total).toBe(4);
  });

  test('does not authorize quantities on a reopened legacy estimate without a retained baseline', async () => {
    const client = await createPgClient(process.env.SUPABASE_TEST_DB_URI);
    await client.connect();
    try {
      await client.query('BEGIN');
      const { rows: [estimate] } = await client.query(
        `INSERT INTO public.project_cost_estimates
          (work_order_no, estimate_no, area_code, estimate_revision, zonal_office_no,
           estimate_status, created_by, last_modified_by)
         VALUES ($1, $2, 'Z1', 1, 'ZO-1', 'Estimate Reopened', $3, $3)
         RETURNING estimate_id`,
        [woZeroJeZone, 'EST-SDW-LEGACY-' + suffix, ho1.mobile.canonical]
      );
      const { rows: [{ scope }] } = await client.query(
        'SELECT public.get_subcontract_daily_entry_scope($1, $2) AS scope', [woZeroJeZone, dJan15]
      );
      expect(scope).toMatchObject({ can_write_scope: false, using_retained_scope: false,
        unavailable_reason: 'ESTIMATE_REOPENED', cost_estimate: null, rows: [] });
      const { rows: [{ allowed }] } = await client.query(
        "SELECT has_table_privilege('service_role', 'public.subcontract_daily_approved_scope', 'INSERT') AS allowed"
      );
      expect(allowed).toBe(false);
      expect(estimate.estimate_id).toBeTruthy();
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });

  test('overflowing history page returns 422', async () => {
    const res = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/history?work_order_no=${encodeURIComponent(woMain)}&page=107374184&limit=20`,
      { cookie: `accessToken=${ho1.cookies.accessToken}` }
    );
    expect(res.statusCode).toBe(422);
    expect(res.body.code).toBe('SDW01');
  });

  test('enforces quantity across dates, rolls back a rejected batch, and permits reducing a legacy overrun', async () => {
    const early = istDateOffset(-30);
    const later = istDateOffset(-29);
    const base = {
      work_order_no: woMain,
      expected_cost_estimate_id: costEstimateId,
      expected_cost_estimate_revision: 4
    };
    const row = (completed_qty, expected_row_version = null, subcontractor_id = contractorBId) => ({
      subcontractor_id,
      subcontract_work_id: workMainId,
      completed_qty,
      expected_row_version
    });
    const save = (work_date, entries, user = je2) => requestAppJson(
      'PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
        cookie: `accessToken=${user.cookies.accessToken}`,
        body: { ...base, work_date, entries }
      }
    );

    const { error } = await supabase.from('project_cost_estimates')
      .update({ estimate_status: 'Final Approved' }).eq('estimate_id', costEstimateId);
    expect(error).toBeNull();

    expect((await save(later, [row('5')])).statusCode).toBe(200);
    const rejected = await save(early, [row('1', null, contractorAId), row('496')]);
    expect(rejected.statusCode).toBe(409);
    expect(rejected.body.code).toBe('SDW14');
    expect(rejected.body.message).toContain('495.0000 m');
    expect(rejected.body.latest_entry.rows.find((item) => item.subcontractor_id === contractorBId))
      .toMatchObject({ before_qty: '0.0000', on_date_qty: null, maximum_on_date_qty: '495.0000' });
    const { data: rolledBack } = await supabase.from('subcontract_daily_work_entries')
      .select('id').eq('work_order_no', woMain).eq('work_date', early);
    expect(rolledBack).toEqual([]);

    expect((await save(early, [row('495')])).statusCode).toBe(200);
    expect((await save(early, [row('495')])).body.saved_rows[0].row_version).toBe(1);

    // Simulate data recorded before the hard limit was introduced.
    const client = await createPgClient(process.env.SUPABASE_TEST_DB_URI);
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.subcontract_daily_work_write', 'on', true)");
      await client.query(
        `UPDATE public.subcontract_daily_work_entries SET completed_qty = 497
          WHERE work_order_no = $1 AND work_date = $2 AND subcontractor_id = $3`,
        [woMain, early, contractorBId]
      );
      await client.query('COMMIT');
    } finally {
      await client.end();
    }
    expect((await save(early, [row('498', 1)])).body.code).toBe('SDW14');
    const reduced = await save(early, [row('496', 1)]);
    expect(reduced.statusCode).toBe(200);
    expect(reduced.body.entry.rows.find((item) => item.subcontractor_id === contractorBId))
      .toMatchObject({ on_date_qty: '496.0000', is_over_scope_all_dates: true });
    expect((await save(early, [row('496', 1)])).body.saved_rows[0].row_version).toBe(2);

    // Both requests individually fit Contractor A, but together exceed 1,000.
    const competing = await Promise.all([
      save(early, [row('900', null, contractorAId)]),
      save(later, [row('900', null, contractorAId)], je3)
    ]);
    expect(competing.map((res) => res.statusCode).sort()).toEqual([200, 409]);
    expect(competing.find((res) => res.statusCode === 409).body.code).toBe('SDW14');
  });
  test('enforces the 36 JOB boundary through approved additions, reductions, and scope removal', async () => {
    const workOrder = `WO-SDW-LIFECYCLE-${suffix}`;
    const earlier = istDateOffset(-3);
    const later = istDateOffset(-2);
    // The valid batch row sorts first in the save RPC, so the later failure
    // proves that a preceding update and its audit event roll back.
    const [otherContractor, cappedContractor] = [contractorAId, contractorBId].sort();

    const { error: projectError } = await supabase.from('projects_master').insert({
      work_order_no: workOrder, estimate_no: `EST-SDW-LIFECYCLE-${suffix}`,
      site_details: 'Lifecycle Test Site', state: 'Assam', district: 'Kamrup',
      zone: 'Z1', department: 'PWD', status: 'Running', work_order_value: 5000000,
      created_by: ho1.mobile.canonical, edited_by: ho1.mobile.canonical, zo_user_id: zo1.mobile.canonical
    });
    expect(projectError).toBeNull();
    const { error: mappingError } = await supabase.from('work_order_mappings').insert({
      work_order_no: workOrder, je_user_id: je2.mobile.canonical, is_active: true,
      reason: 'Assigned', assigned_by: admin1.mobile.canonical, zo_user_id: zo1.mobile.canonical
    });
    expect(mappingError).toBeNull();
    const { data: work, error: workError } = await supabase.from('subcontract_work_master')
      .insert({ sub_head: 'Pipeline', material_details: `Lifecycle JOB ${suffix}`, unit: 'JOB', created_by: admin1.mobile.canonical })
      .select('id').single();
    expect(workError).toBeNull();

    const call = (method, path, user, body) => requestAppJson(method, `/api/v1/auth/${path}`, {
      cookie: `accessToken=${user.cookies.accessToken}`, body
    });
    const ok = async (method, path, user, body, status = 200) => {
      const response = await call(method, path, user, body);
      expect(response.statusCode, `${method} ${path}: ${JSON.stringify(response.body)}`).toBe(status);
      return response.body;
    };
    let subcontract = (await ok('POST', 'subcontract-estimates', je2, { work_order_no: workOrder }, 201)).estimate;
    const subcontractPath = `subcontract-estimates/${subcontract.subcontract_estimate_id}`;
    const workflow = async (action, user) => {
      subcontract = (await ok('POST', `${subcontractPath}/workflow`, user, {
        action, remarks: action === 'REOPEN' ? 'Revise approved scope' : undefined,
        expected_updated_at: subcontract.updated_at
      })).estimate;
    };
    const contribution = (qty, entry_kind, subcontractor_id = cappedContractor, adjusts_line_id = null) => ({
      qty, rate: 100, entry_kind, subcontractor_id, subcontract_work_id: work.id, adjusts_line_id
    });
    const author = async (lines) => {
      subcontract = (await ok('PUT', `${subcontractPath}/lines`, je2, {
        lines, expected_updated_at: subcontract.updated_at
      })).estimate;
    };
    const approveSubcontract = async (submission) => {
      await workflow(submission, je2);
      for (const [stage, reviewer] of [['ZO', zo1], ['HO', ho1]]) {
        await workflow(`OPEN_${stage}_REVIEW`, reviewer);
        const approvals = subcontract.project_subcontract_estimate_lines
          .filter((line) => line.final_approved_revision == null)
          .map((line) => ({ line_id: line.line_id, approve_status: 'Approve' }));
        subcontract = (await ok('POST', `${subcontractPath}/review-rows`, reviewer, {
          stage, approvals, expected_updated_at: subcontract.updated_at
        })).estimate;
        await workflow(`${stage}_APPROVE`, reviewer);
      }
      expect(subcontract.estimate_status).toBe('Final Approved');
    };

    await author([contribution(36, 'BASE'), contribution(100, 'BASE', otherContractor)]);
    await approveSubcontract('SUBMIT');
    const baseLine = subcontract.project_subcontract_estimate_lines.find((line) => line.subcontractor_id === cappedContractor);
    const cost = (await ok('POST', 'estimates', je2, { work_order_no: workOrder, zonal_office_no: 'ZO-1' }, 201)).estimate;
    const costPath = `estimates/${cost.estimate_id}`;
    const approveCost = async (checkPending) => {
      await ok('POST', `${costPath}/submit`, je2);
      if (checkPending) await checkPending();
      const { data: items, error } = await supabase.from('project_cost_estimate_items')
        .select('item_id, qty').eq('estimate_id', cost.estimate_id);
      expect(error).toBeNull();
      const approvals = items.filter((item) => Number(item.qty) > 0)
        .map(({ item_id }) => ({ item_id, approve_status: 'Approve' }));
      for (const reviewer of [zo1, ho1]) {
        await ok('PATCH', `${costPath}/review`, reviewer);
        await ok('POST', `${costPath}/row-approvals`, reviewer, { approvals });
        await ok('POST', `${costPath}/submit-review`, reviewer);
        if (checkPending && reviewer === zo1) await checkPending();
      }
    };
    const reviseCost = async (checkPending) => {
      await ok('POST', `${costPath}/reopen`, zo1);
      if (checkPending) await checkPending();
      await approveCost(checkPending);
    };
    const dailyPath = 'daily-progress/subcontractor/entry';
    const getEntry = async (work_date = earlier) => (await ok('GET', `${dailyPath}?${new URLSearchParams({
      work_order_no: workOrder, work_date
    })}`, je2)).entry;
    const cappedRow = (entry) => entry.rows.find((item) => item.subcontractor_id === cappedContractor);
    const quantity = (completed_qty, expected_row_version = null, subcontractor_id = cappedContractor) => ({
      subcontractor_id, subcontract_work_id: work.id, completed_qty, expected_row_version
    });
    const save = (snapshot, entries) => call('PUT', dailyPath, je2, {
      work_order_no: workOrder, work_date: snapshot.work_date,
      expected_cost_estimate_id: cost.estimate_id,
      expected_cost_estimate_revision: snapshot.cost_estimate.estimate_revision,
      entries
    });

    await approveCost();
    expect((await save(await getEntry(later), [quantity('5')])).statusCode).toBe(200);
    const firstDay = await getEntry();
    expect(cappedRow(firstDay)).toMatchObject({ approved_qty: '36.0000', maximum_on_date_qty: '31.0000', unit: 'JOB' });
    const validPartner = (await save(firstDay, [quantity('1', null, otherContractor)])).body.saved_rows[0];
    const audit = async () => {
      const { data, error } = await supabase.from('audit_log').select('id, action')
        .eq('record_identifier', validPartner.id).order('id');
      expect(error).toBeNull();
      return data;
    };
    const auditBefore = await audit();
    expect(auditBefore).toHaveLength(1);
    const rejected = await save(firstDay, [quantity('2', 1, otherContractor), quantity('32')]);
    expect(rejected).toMatchObject({ statusCode: 409, body: { code: 'SDW14' } });
    const afterReject = await getEntry();
    expect(cappedRow(afterReject).on_date_qty).toBeNull();
    expect(afterReject.rows.find((item) => item.subcontractor_id === otherContractor))
      .toMatchObject({ on_date_qty: '1.0000', row_version: 1 });
    expect(await audit()).toEqual(auditBefore);
    expect((await save(afterReject, [quantity('31')])).statusCode).toBe(200);
    expect(cappedRow(await getEntry(later)).on_date_qty).toBe('5.0000');

    const update = [quantity('2', 1, otherContractor)];
    expect((await save(await getEntry(), update)).body.saved_rows[0].row_version).toBe(2);
    const auditAfterUpdate = await audit();
    expect(auditAfterUpdate).toHaveLength(2);
    expect((await save(await getEntry(), update)).body.saved_rows[0].row_version).toBe(2);
    expect(await audit()).toEqual(auditAfterUpdate);

    await workflow('REOPEN', zo1);
    await author([contribution(14, 'ADDITION')]);
    expect(cappedRow(await getEntry()).maximum_on_date_qty).toBe('31.0000');
    await approveSubcontract('SUBMIT_REOPENED');
    expect(cappedRow(await getEntry()).maximum_on_date_qty).toBe('31.0000');
    const addition = subcontract.project_subcontract_estimate_lines.find((line) => line.entry_kind === 'ADDITION');
    const checkPendingAddition = async () => {
      const pending = await getEntry();
      expect(pending).toMatchObject({ can_write: true, using_retained_scope: true });
      expect(cappedRow(pending)).toMatchObject({ approved_qty: '36.0000', maximum_on_date_qty: '31.0000' });
      expect((await save(pending, [quantity('32', 1)])).body.code).toBe('SDW14');
      expect((await save(pending, [quantity('31', 1)])).statusCode).toBe(200);
    };
    await reviseCost(checkPendingAddition);
    const enlarged = await getEntry();
    expect(enlarged.using_retained_scope).toBe(false);
    expect(cappedRow(enlarged)).toMatchObject({ approved_qty: '50.0000', maximum_on_date_qty: '45.0000' });
    expect(enlarged.rows.find((item) => item.subcontractor_id === otherContractor).approved_qty).toBe('100.0000');
    expect((await save(enlarged, [quantity('35', 1)])).statusCode).toBe(200);

    await workflow('REOPEN', zo1);
    await author([contribution(-14, 'ADJUSTMENT', cappedContractor, addition.line_id)]);
    await approveSubcontract('SUBMIT_REOPENED');
    await reviseCost(async () => {
      const pending = await getEntry();
      expect(pending.using_retained_scope).toBe(true);
      expect(cappedRow(pending)).toMatchObject({ approved_qty: '50.0000', on_date_qty: '35.0000' });
    });
    const reduced = await getEntry();
    expect(cappedRow(reduced)).toMatchObject({ approved_qty: '36.0000', on_date_qty: '35.0000', is_over_scope_all_dates: true });
    expect((await save(reduced, [quantity('36', 2)])).body.code).toBe('SDW14');
    expect((await save(reduced, [quantity('33', 2)])).statusCode).toBe(200);
    expect(cappedRow(await getEntry(later)).on_date_qty).toBe('5.0000');

    const stale = await getEntry();
    await workflow('REOPEN', zo1);
    await author([contribution(-36, 'ADJUSTMENT', cappedContractor, baseLine.line_id)]);
    await approveSubcontract('SUBMIT_REOPENED');
    await reviseCost();
    const removed = await getEntry();
    expect(cappedRow(removed)).toBeUndefined();
    expect((await save(stale, [quantity('32', 3)])).body.code).toBe('SDW10');
    expect((await save(removed, [quantity('32', 3)])).body.code).toBe('SDW12');
    const history = await ok('GET', `daily-progress/subcontractor/history?work_order_no=${workOrder}`, zo1);
    expect(history.rows.filter((item) => item.subcontractor_id === cappedContractor))
      .toEqual([
        expect.objectContaining({ completed_qty: '5.0000', in_current_scope: false }),
        expect.objectContaining({ completed_qty: '33.0000', in_current_scope: false })
      ]);
    expect((await save(removed, [quantity('3', 2, otherContractor)])).statusCode).toBe(200);
  }, 30000);

  test('serializes daily saves against estimate revision and JE transfer in both commit orders', async () => {
    const lockOwner = await createPgClient(process.env.SUPABASE_TEST_DB_URI);
    const waiter = await createPgClient(process.env.SUPABASE_TEST_DB_URI);
    await lockOwner.connect();
    await waiter.connect();

    const revision = ['UPDATE public.project_cost_estimates SET estimate_revision = 5 WHERE estimate_id = $1', [costEstimateId]];
    const transfer = [
      `SELECT public.deactivate_work_order_mapping_transact(id, 'Transferred', $3)
       FROM public.work_order_mappings WHERE work_order_no = $1 AND je_user_id = $2 AND is_active`,
      [woMain, je2.mobile.canonical, admin1.mobile.canonical]
    ];
    const save = (date) => [
      'SELECT public.save_subcontract_daily_work_entries($1, $2, $3, 4, $4::jsonb, $5)',
      [woMain, date, costEstimateId, JSON.stringify([{
        subcontractor_id: contractorAId,
        subcontract_work_id: workMainId,
        completed_qty: '1',
        expected_row_version: null
      }]), je2.mobile.canonical]
    ];

    async function commitInOrder(firstQuery, secondQuery, rejectedCode) {
      await lockOwner.query('BEGIN');
      await waiter.query('BEGIN');
      await waiter.query("SET LOCAL statement_timeout = '8s'");
      let pending;
      try {
        await lockOwner.query(...firstQuery);
        pending = waiter.query(...secondQuery).then(() => null, (error) => error);

        // Check actual lock contention before releasing either transaction.
        // This covers both commit orders without relying on a fixed sleep.
        let blocked = false;
        for (let attempt = 0; attempt < 80; attempt += 1) {
          const { rows: [row] } = await lockOwner.query(
            'SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked',
            [waiter.processID]
          );
          if (row.blocked) {
            blocked = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        expect(blocked).toBe(true);

        await lockOwner.query('COMMIT');
        const error = await pending;
        if (rejectedCode) {
          expect(error).toMatchObject({ code: rejectedCode });
          await waiter.query('ROLLBACK');
        } else {
          expect(error).toBeNull();
          await waiter.query('COMMIT');
        }
      } finally {
        await lockOwner.query('ROLLBACK');
        await pending;
        await waiter.query('ROLLBACK');
      }
    }

    try {
      const dates = [-43, -42, -41, -40, -39, -38].map(istDateOffset);
      await commitInOrder(revision, save(dates[0]), 'SDW10');
      await lockOwner.query('UPDATE public.project_cost_estimates SET estimate_revision = 4 WHERE estimate_id = $1', [costEstimateId]);
      await commitInOrder(save(dates[1]), revision);
      await lockOwner.query('UPDATE public.project_cost_estimates SET estimate_revision = 4 WHERE estimate_id = $1', [costEstimateId]);

      const reopen = ["UPDATE public.project_cost_estimates SET estimate_status = 'Estimate Reopened' WHERE estimate_id = $1", [costEstimateId]];
      await commitInOrder(reopen, save(dates[4]));
      await lockOwner.query("UPDATE public.project_cost_estimates SET estimate_status = 'Final Approved' WHERE estimate_id = $1", [costEstimateId]);
      await commitInOrder(save(dates[5]), reopen);
      await lockOwner.query("UPDATE public.project_cost_estimates SET estimate_status = 'Final Approved' WHERE estimate_id = $1", [costEstimateId]);

      await commitInOrder(transfer, save(dates[2]), 'SDW06');
      await lockOwner.query(
        `UPDATE public.work_order_mappings SET is_active = true, reason = 'Assigned',
           deactivated_at = NULL, deactivated_by = NULL, deactivated_by_name = NULL
         WHERE work_order_no = $1 AND je_user_id = $2`,
        [woMain, je2.mobile.canonical]
      );
      await commitInOrder(save(dates[3]), transfer);

      const { rows } = await lockOwner.query(
        `SELECT entry.work_date::text, entry.completed_qty::text, entry.row_version,
           (SELECT count(*)::integer FROM public.audit_log audit
            WHERE audit.record_identifier = entry.id::text
              AND audit.module_name = 'Subcontractor Daily Work') AS audit_events
         FROM public.subcontract_daily_work_entries entry
         WHERE entry.work_order_no = $1 AND entry.work_date = ANY($2::date[])
         ORDER BY entry.work_date`,
        [woMain, dates]
      );
      expect(rows).toEqual([dates[1], dates[3], dates[4], dates[5]].map((work_date) => ({
        work_date, completed_qty: '1.0000', row_version: 1, audit_events: 1
      })));
    } finally {
      await waiter.end();
      await lockOwner.end();
    }
  }, 30000);

  test('checks progress access and freezes the measurement through the requisition API', async () => {
    const date = '2000-01-02';
    const scope = { work_order_no: woMain, subcontractor_id: contractorAId, subcontract_work_id: workMainId };
    const period = { work_period_from: date, work_period_to: date };
    const cookieFor = (user) => `accessToken=${user.cookies.accessToken}`;
    const cookie = cookieFor(je3);
    const path = '/api/v1/auth/requisitions';
    const progressPath = `${path}/subcontract-work-context?${new URLSearchParams({ ...scope, ...period })}`;
    const saved = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie,
      body: {
        work_order_no: woMain, work_date: date,
        expected_cost_estimate_id: costEstimateId, expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorAId, subcontract_work_id: workMainId, completed_qty: '2.1250' }]
      }
    });
    expect(saved.statusCode).toBe(200);

    expect((await requestAppJson('GET', progressPath, { cookie: cookieFor(jeUnrelated) })).statusCode).toBe(403);
    const context = await requestAppJson('GET', progressPath, { cookie });
    expect(context.statusCode).toBe(200);
    expect(context.body.progress).toMatchObject({
      period_logged_qty: '2.1250', approved_qty: '1000.0000', unit: 'm', cost_estimate_revision: 4
    });

    const { data: attachment, error } = await supabase.from('requisition_attachments').insert({
      bucket: 'requisition-pdfs', storage_path: `measurement/${suffix}.pdf`,
      kind: 'requisition_pdf', status: 'pending', uploaded_by: je3.mobile.canonical
    }).select('attachment_id').single();
    expect(error).toBeNull();
    const body = {
      ...scope, ...period, requisition_no: `REQ-SDW-MEAS-${suffix}`,
      material_main_head: 'Sub Contractor', claimed_work_qty: '2.0000',
      requisition_pdf_attachment_id: attachment.attachment_id,
      original_filename: 'requisition.pdf', requisition_amount: 1, gst_bill: 'No',
      ...validRequisitionBeneficiary(await getActiveTestBankId(supabase))
    };
    for (const invalid of [
      { work_period_to: null },
      { claimed_work_qty: '2.00001' },
      { material_main_head: 'Electrical' }
    ]) {
      expect((await requestAppJson('POST', path, { cookie, body: { ...body, ...invalid } })).statusCode).toBe(400);
    }

    const created = await requestAppJson('POST', path, {
      cookie, body: { ...body, subcontract_measurement: { period_logged_qty: '9999' } }
    });
    expect(created.statusCode, JSON.stringify(created.body)).toBe(201);
    const { requisition } = created.body;
    expect(requisition.subcontract_measurement).toMatchObject({
      ...period, claimed_work_qty: '2.0000', period_logged_qty: '2.1250',
      total_logged_qty: context.body.progress.total_logged_qty, cost_estimate_id: costEstimateId
    });
    const { error: forgery } = await supabase.from('requisitions')
      .update({ subcontract_measurement: { period_logged_qty: '9999' } })
      .eq('requisition_id', requisition.requisition_id);
    expect(forgery?.code).toBe('SDW15');

    const details = await requestAppJson('GET', `${path}/${requisition.requisition_id}`, { cookie: cookieFor(zo1) });
    expect(details.statusCode).toBe(200);
    expect(details.body.requisition.subcontract_measurement).toEqual(requisition.subcontract_measurement);

    const { data: combinedAttachment, error: combinedAttachmentError } = await supabase.from('requisition_attachments').insert({
      bucket: 'requisition-pdfs', storage_path: `measurement/combined-${suffix}.pdf`,
      kind: 'requisition_pdf', status: 'pending', uploaded_by: je3.mobile.canonical
    }).select('attachment_id').single();
    expect(combinedAttachmentError).toBeNull();
    const combined = await requestAppJson('POST', path, {
      cookie, body: {
        ...body, requisition_no: `REQ-SDW-COMB-${suffix}`,
        subcontract_work_id: undefined, claimed_work_qty: undefined,
        requisition_pdf_attachment_id: combinedAttachment.attachment_id,
        work_lines: [{ subcontract_work_id: workMainId, requested_amount: '1.00' }]
      }
    });
    expect(combined.statusCode, JSON.stringify(combined.body)).toBe(201);
    const combinedId = combined.body.requisition.requisition_id;
    const combinedReview = await requestAppJson('GET', `${path}/${combinedId}/subcontract-review`, { cookie: cookieFor(zo1) });
    expect(combinedReview.statusCode).toBe(200);
    expect(combinedReview.body.work_lines).toMatchObject([
      { subcontract_work_id: workMainId, measurement: { period_logged_qty: '2.1250' } }
    ]);
    const action = await requestAppJson('PATCH', `${path}/${combinedId}/action`, {
      cookie: cookieFor(zo1), body: {
        action: 'Approve', approved_amount: 1, remarks_approved_authority: 'Approved work allocation',
        work_amounts: { [combinedReview.body.work_lines[0].id]: '1.00' }
      }
    });
    expect(action.statusCode, JSON.stringify(action.body)).toBe(200);

    const { data: mappings, error: mappingsError } = await supabase.from('work_order_mappings')
      .select('id').eq('work_order_no', woMain).eq('is_active', true);
    expect(mappingsError).toBeNull();
    expect(mappings.length).toBeGreaterThan(0);
    for (const mapping of mappings) {
      const { error: deactivateError } = await supabase.rpc('deactivate_work_order_mapping_transact', {
        p_id: mapping.id, p_reason: 'Removed', p_actor: zo1.mobile.canonical
      });
      expect(deactivateError).toBeNull();
    }
    expect((await requestAppJson('GET', progressPath, { cookie: cookieFor(zo1) })).statusCode).toBe(403);
    const reviewPath = `${path}/${requisition.requisition_id}/subcontract-review`;
    const review = await requestAppJson('GET', `${reviewPath}?work_period_from=2000-01-03`, { cookie: cookieFor(zo1) });
    expect(review.statusCode, JSON.stringify(review.body)).toBe(200);
    expect(review.body.progress).toMatchObject({ period_logged_qty: '2.1250' });
    expect(review.body.capacity).toHaveProperty('effective_available_capacity');
    expect((await requestAppJson('GET', reviewPath, { cookie: cookieFor(zo2) })).statusCode).toBe(404);
    expect((await requestAppJson('GET', reviewPath, { cookie })).statusCode).toBe(403);
  });

});
