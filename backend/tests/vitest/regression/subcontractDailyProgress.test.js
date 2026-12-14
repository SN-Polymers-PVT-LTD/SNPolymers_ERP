import { describe, test, expect, beforeAll } from 'vitest';
const http = require('http');
const crypto = require('crypto');

const app = require('../../../src/app');
const { supabase } = require('../../../src/db/supabase');
const { createPgClient } = require('../../../scripts/lib/pg-connect');
const { requireLocalSupabase } = require('../../helpers/requireLocalSupabase');
const { loginTestUser } = require('../../helpers/authFlow');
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

  test('blocks saves on non-Running project, mixed invalid batch, active break, and reopened estimate while keeping history readable', async () => {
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

    // Reopen Cost Estimate -> ESTIMATE_REOPENED & SDW08, history still readable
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
    expect(reopenedGet.body.entry.can_write).toBe(false);
    expect(reopenedGet.body.entry.unavailable_reason).toBe('ESTIMATE_REOPENED');

    const reopenedPut = await requestAppJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
      cookie: `accessToken=${je2.cookies.accessToken}`,
      body: {
        work_order_no: woMain,
        work_date: dJan15,
        expected_cost_estimate_id: costEstimateId,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: contractorBId, subcontract_work_id: workMainId, completed_qty: '50', expected_row_version: null }]
      }
    });
    expect(reopenedPut.statusCode).toBe(409);
    expect(reopenedPut.body.code).toBe('SDW08');

    const histStillReadable = await requestAppJson(
      'GET',
      `/api/v1/auth/daily-progress/subcontractor/history?work_order_no=${encodeURIComponent(woMain)}`,
      { cookie: `accessToken=${zo1.cookies.accessToken}` }
    );
    expect(histStillReadable.statusCode).toBe(200);
    expect(histStillReadable.body.pagination.total).toBe(4);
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
});
