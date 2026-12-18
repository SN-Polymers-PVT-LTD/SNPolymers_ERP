import { describe, expect, test, beforeAll, afterAll } from 'vitest';
const crypto = require('crypto');
const { createPgClient } = require('../../../scripts/lib/pg-connect');

const DB_URL = process.env.SUPABASE_TEST_DB_URI;

async function fixture(client, suffix) {
  const actor = `p6${suffix}01`;
  const workOrderNo = `WO-P6-${suffix}`;
  await client.query(`INSERT INTO public.authorised_users (mobile_number, display_name, role, is_active) VALUES ($1, $2, 'admin', true)`, [actor, `P6 ${suffix}`]);
  await client.query(`INSERT INTO public.projects_master (work_order_no, estimate_no, site_details, state, district, zone, department, created_by, edited_by, work_order_value, status) VALUES ($1, $2, 'P6 site', 'State', 'District', 'Zone', 'Dept', $3, $3, 100000, 'Running')`, [workOrderNo, `EST-P6-${suffix}`, actor]);
  const { rows: works } = await client.query(`INSERT INTO public.subcontract_work_master (sub_head, material_details, unit, created_by) VALUES ($1, $2, 'Mtr', $3) RETURNING id`, [`P6 Work ${suffix}`, `P6 Details ${suffix}`, actor]);
  const { rows: contractors } = await client.query(`INSERT INTO public.subcontractor_master (subcontractor_name, created_by) VALUES ($1, $2) RETURNING id`, [`P6 Contractor ${suffix}`, actor]);
  const workId = works[0].id;
  const contractorId = contractors[0].id;
  const { rows: ce } = await client.query(`INSERT INTO public.project_cost_estimates (work_order_no, estimate_no, area_code, zonal_office_no, estimate_amount, estimate_status, created_by, last_modified_by) VALUES ($1, $2, 'P6', 'P6-ZO', 1000, 'Final Approved', $3, $3) RETURNING estimate_id`, [workOrderNo, `CE-P6-${suffix}`, actor]);
  await client.query(`SELECT set_config('app.phase5_sync', 'on', false)`);
  await client.query(`INSERT INTO public.project_cost_estimate_items (estimate_id, material_main_head, material_sub_head, material_details, unit, qty, rate, amount, source_type, subcontract_work_id) VALUES ($1, 'Sub Contractor', $2, $3, 'Mtr', 10, 100, 1000, 'SUBCONTRACT_ESTIMATE', $4)`, [ce[0].estimate_id, `P6 Work ${suffix}`, `P6 Details ${suffix}`, workId]);
  const { rows: se } = await client.query(`INSERT INTO public.project_subcontract_estimates (work_order_no, estimate_revision, estimate_amount, estimate_status, created_by, last_modified_by) VALUES ($1, 0, 1000, 'Final Approved', $2, $2) RETURNING subcontract_estimate_id`, [workOrderNo, actor]);
  await client.query(`INSERT INTO public.project_subcontract_estimate_lines (subcontract_estimate_id, subcontractor_id, subcontract_work_id, qty, rate, amount, entry_kind, zo_office_approve, ho_office_approve, final_approved_revision, final_approved_at, final_approved_by, created_by) VALUES ($1, $2, $3, 10, 100, 1000, 'BASE', 'Approve', 'Approve', 0, now(), $4, $4)`, [se[0].subcontract_estimate_id, contractorId, workId, actor]);
  return { actor, workOrderNo, workId, contractorId, ceId: ce[0].estimate_id, seId: se[0].subcontract_estimate_id, extraContractorIds: [] };
}

async function requisition(client, f, number, amount, contractorId = f.contractorId) {
  const { rows } = await client.query(`INSERT INTO public.requisitions (requester_user_id, work_order_no, estimate_no, estimate_amount, state, district, area_code, department, site_details, requisition_no, material_main_head, material_sub_head, material_details, requisition_pdf_url, requisition_amount, gst_bill, bank_details, requisition_status, created_by, subcontractor_id, subcontract_work_id) VALUES ($1, $2, 'CE', 1000, 'State', 'District', 'P6', 'Dept', 'P6 site', $3, 'Sub Contractor', 'P6 Work', 'P6 Details', 'p6.pdf', $4, 'No', 'P6 Bank', 'Pending', $1, $5, $6) RETURNING requisition_id`, [f.actor, f.workOrderNo, number, amount, contractorId, f.workId]);
  return rows[0].requisition_id;
}

async function cleanup(client, f) {
  await client.query("SET session_replication_role = 'replica'");
  await client.query('DELETE FROM public.subcontractor_ledger WHERE work_order_no = $1', [f.workOrderNo]);
  await client.query('DELETE FROM public.requisitions WHERE work_order_no = $1', [f.workOrderNo]);
  await client.query('DELETE FROM public.requisition_attachments WHERE requisition_id IN (SELECT requisition_id FROM public.requisitions WHERE work_order_no = $1) OR uploaded_by = $2', [f.workOrderNo, f.actor]);
  await client.query('DELETE FROM public.subcontractor_balances WHERE work_order_no = $1', [f.workOrderNo]);
  await client.query('DELETE FROM public.project_cost_estimate_items WHERE estimate_id = $1', [f.ceId]);
  await client.query('DELETE FROM public.project_cost_estimates WHERE estimate_id = $1', [f.ceId]);
  await client.query('DELETE FROM public.project_subcontract_estimate_lines WHERE subcontract_estimate_id = $1', [f.seId]);
  await client.query('DELETE FROM public.project_subcontract_estimates WHERE subcontract_estimate_id = $1', [f.seId]);
  await client.query('DELETE FROM public.subcontractor_master WHERE id = $1', [f.contractorId]);
  for (const id of f.extraContractorIds || []) await client.query('DELETE FROM public.subcontractor_master WHERE id = $1', [id]);
  await client.query('DELETE FROM public.subcontract_work_master WHERE id = $1', [f.workId]);
  await client.query('DELETE FROM public.projects_master WHERE work_order_no = $1', [f.workOrderNo]);
  await client.query('DELETE FROM public.authorised_users WHERE mobile_number = $1', [f.actor]);
  await client.query("SET session_replication_role = 'origin'");
}

describe('Phase 6 canonical subcontract finance', () => {
  let client;
  let f;

  beforeAll(async () => {
    client = await createPgClient(DB_URL);
    await client.connect();
    f = await fixture(client, crypto.randomUUID().slice(0, 8));
  }, 120000);

  afterAll(async () => {
    if (f) await cleanup(client, f);
    await client?.end();
  });

  test('stores separate work allocations under one requisition and enforces per-line amounts', async () => {
    await client.query('BEGIN');
    try {
      const id = await requisition(client, f, `REQ-P6-LINES-${crypto.randomUUID()}`, 300);
      const { rows: [otherWork] } = await client.query(
        `INSERT INTO public.subcontract_work_master (sub_head, material_details, unit, created_by)
         VALUES ($1, 'Second work for allocation test', 'Job', $2) RETURNING id`,
        [`P6 Allocation ${id}`, f.actor]
      );
      const insertLine = `INSERT INTO public.subcontract_requisition_work_lines
        (requisition_id, subcontract_work_id, requested_amount, approved_amount, paid_amount)
        VALUES ($1, $2, $3, $4, $5)`;
      await client.query(insertLine, [id, f.workId, 200, 180, 120]);
      await client.query(insertLine, [id, otherWork.id, 100, 90, 80]);

      const { rows: [totals] } = await client.query(
        `SELECT count(*)::int AS lines, sum(requested_amount)::text AS requested,
           sum(approved_amount)::text AS approved, sum(paid_amount)::text AS paid
         FROM public.subcontract_requisition_work_lines WHERE requisition_id = $1`, [id]
      );
      expect(totals).toEqual({ lines: 2, requested: '300.00', approved: '270.00', paid: '200.00' });

      await client.query('SAVEPOINT invalid_line');
      await expect(client.query(insertLine, [id, f.workId, 100, null, null]))
        .rejects.toMatchObject({ code: '23505' });
      await client.query('ROLLBACK TO SAVEPOINT invalid_line');

      for (const [approved, paid] of [[201, 120], [180, 181], [null, 120]]) {
        await client.query('SAVEPOINT invalid_amount');
        await expect(client.query(
          `UPDATE public.subcontract_requisition_work_lines SET approved_amount = $3, paid_amount = $4
           WHERE requisition_id = $1 AND subcontract_work_id = $2`, [id, f.workId, approved, paid]
        )).rejects.toMatchObject({ code: '23514' });
        await client.query('ROLLBACK TO SAVEPOINT invalid_amount');
      }

      const { rows: [grants] } = await client.query(
        `SELECT has_table_privilege('authenticated', 'public.subcontract_requisition_work_lines', 'SELECT') AS client_read,
           has_table_privilege('service_role', 'public.subcontract_requisition_work_lines', 'INSERT') AS service_write`
      );
      expect(grants).toEqual({ client_read: false, service_write: false });
    } finally {
      await client.query('ROLLBACK');
    }
  });

  test('creates one combined parent, reserves per work, and settles a partial allocation', async () => {
    await client.query('BEGIN');
    try {
      const combined = await fixture(client, crypto.randomUUID().slice(0, 8));
      const { rows: [other] } = await client.query(
        `INSERT INTO public.subcontract_work_master (sub_head, material_details, unit, created_by)
         VALUES ($1, 'Combined work', 'Job', $2) RETURNING id`,
        [`Combined ${combined.workOrderNo}`, combined.actor]
      );
      const number = `REQ-COMBINED-${crypto.randomUUID()}`;
      const create = () => client.query(
        `SELECT * FROM public.create_multi_work_subcontract_requisition(
          $1,$2,'CE',1000,'State','District','P6','Dept','Site',$3,
          'Sub Contractor','combined.pdf','combined.pdf',300,'No',NULL,'Bank','Remarks','Pending',$1,
          p_material_sub_head => 'Combined works', p_material_details => 'Combined subcontract requisition',
          p_subcontractor_id => $4, p_work_lines => $5
        )`,
        [combined.actor, combined.workOrderNo, number, combined.contractorId, JSON.stringify([
          { subcontract_work_id: combined.workId, requested_amount: 200, claimed_work_qty: 1.25 },
          { subcontract_work_id: other.id, requested_amount: 100 }
        ])]
      );
      const link = () => client.query(
        `INSERT INTO public.cost_estimate_subcontract_contributions
          (cost_estimate_item_id, subcontract_estimate_line_id, qty_contribution, amount_contribution, created_by)
         SELECT i.item_id, l.line_id, l.qty, l.amount, $3
         FROM public.project_cost_estimate_items i
         JOIN public.project_subcontract_estimate_lines l
           ON l.subcontract_work_id = i.subcontract_work_id
         WHERE i.estimate_id = $1 AND l.subcontract_estimate_id = $2
         ON CONFLICT (cost_estimate_item_id, subcontract_estimate_line_id) DO NOTHING`,
        [combined.ceId, combined.seId, combined.actor]
      );
      await link();
      await client.query('SAVEPOINT missing_scope');
      await expect(create()).rejects.toMatchObject({ code: 'P6F01' });
      await client.query('ROLLBACK TO SAVEPOINT missing_scope');
      const { rows: [{ count }] } = await client.query(
        'SELECT count(*)::int AS count FROM public.requisitions WHERE requisition_no = $1', [number]
      );
      expect(count).toBe(0);

      await client.query(
        `INSERT INTO public.project_subcontract_estimate_lines
          (subcontract_estimate_id, subcontractor_id, subcontract_work_id, qty, rate, amount, entry_kind,
           zo_office_approve, ho_office_approve, final_approved_revision, final_approved_at, final_approved_by, created_by)
         VALUES ($1,$2,$3,5,100,500,'BASE','Approve','Approve',0,now(),$4,$4)`,
        [combined.seId, combined.contractorId, other.id, combined.actor]
      );
      await client.query(
        `INSERT INTO public.project_cost_estimate_items
          (estimate_id, material_main_head, material_sub_head, material_details, unit, qty, rate, amount, source_type, subcontract_work_id)
         VALUES ($1,'Sub Contractor','Second work','Combined work','Job',5,100,500,'SUBCONTRACT_ESTIMATE',$2)`,
        [combined.ceId, other.id]
      );
      await link();

      const { rows: [header] } = await create();
      expect(Number(header.requisition_amount)).toBe(300);
      const { rows: lines } = await client.query(
        `SELECT subcontract_work_id, requested_amount::text, measurement
         FROM public.subcontract_requisition_work_lines WHERE requisition_id = $1
         ORDER BY requested_amount DESC`, [header.requisition_id]
      );
      expect(lines).toMatchObject([
        { subcontract_work_id: combined.workId, requested_amount: '200.00',
          measurement: { unit: 'Mtr', claimed_work_qty: '1.2500' } },
        { subcontract_work_id: other.id, requested_amount: '100.00',
          measurement: { unit: 'Job', claimed_work_qty: null } }
      ]);

      const { rows: workLines } = await client.query(
        `SELECT id FROM public.subcontract_requisition_work_lines
         WHERE requisition_id = $1 ORDER BY requested_amount DESC`, [header.requisition_id]
      );
      const allocate = (amounts, phase) => client.query(
        'SELECT public.apply_subcontract_requisition_work_allocations($1,$2,$3,$4)::text AS total',
        [header.requisition_id, JSON.stringify(Object.fromEntries(
          workLines.map(({ id }, index) => [id, amounts[index]])
        )), combined.actor, phase]
      );
      await client.query('SAVEPOINT legacy_approval');
      await expect(client.query(
        'SELECT public.approve_requisition_transact($1,270,$2,$3)', [header.requisition_id, combined.actor, 'Legacy approval']
      )).rejects.toMatchObject({ code: 'SDW15' });
      await client.query('ROLLBACK TO SAVEPOINT legacy_approval');
      const { rows: [approved] } = await client.query(
        'SELECT * FROM public.approve_multi_work_subcontract_requisition($1,$2,$3,$4)',
        [header.requisition_id, JSON.stringify({ [workLines[0].id]: 180, [workLines[1].id]: 90 }),
          combined.actor, 'Combined approval']
      );
      expect(Number(approved.approved_amount)).toBe(270);

      await client.query('SAVEPOINT invalid_payment');
      await expect(allocate([120, 91], 'settle')).rejects.toMatchObject({ code: 'SDW15' });
      await client.query('ROLLBACK TO SAVEPOINT invalid_payment');
      const { rows: [unsettled] } = await client.query(
        'SELECT count(paid_amount)::int AS paid_lines FROM public.subcontract_requisition_work_lines WHERE requisition_id = $1',
        [header.requisition_id]
      );
      expect(unsettled.paid_lines).toBe(0);
      await client.query('SAVEPOINT partial_settlement');
      expect((await allocate([120, 80], 'settle')).rows[0].total).toBe('200');

      const { rows: ledger } = await client.query(
        `SELECT transaction_type, settlement_status, amount::text FROM public.subcontractor_ledger
         WHERE reference_id = $1 ORDER BY transaction_type`, [workLines[0].id]
      );
      expect(ledger).toEqual([
        { transaction_type: 'REQUISITION_APPROVAL', settlement_status: 'SETTLED', amount: '-180.00' },
        { transaction_type: 'REQUISITION_PAYMENT', settlement_status: 'SETTLED', amount: '-120.00' },
        { transaction_type: 'REQUISITION_RELEASE', settlement_status: 'RELEASED', amount: '60.00' }
      ]);
      const { rows: [capacity] } = await client.query(
        'SELECT * FROM public.get_subcontract_finance_capacity($1,$2,$3)',
        [combined.workOrderNo, combined.contractorId, combined.workId]
      );
      expect(Number(capacity.reserved_amount)).toBe(0);
      expect(Number(capacity.paid_or_settled_amount)).toBe(120);
      const { rows: statement } = await client.query(
        `SELECT entry FROM public.get_canonical_subcontractor_ledger_entries($1,$2,$3,$4)`,
        [combined.contractorId, combined.workOrderNo, combined.workId, number]
      );
      expect(statement).toMatchObject([{ entry: {
        reference_id: header.requisition_id, requisition_no: number,
        requisition_amount: 200, approved_amount: 180, paid_amount: 120
      } }]);
      await client.query('ROLLBACK TO SAVEPOINT partial_settlement');
      const zo = `${combined.actor}zo`;
      await client.query(
        "INSERT INTO public.authorised_users (mobile_number, display_name, role) VALUES ($1, 'Combined ZO', 'zo')", [zo]
      );
      await client.query('UPDATE public.zo_balances SET available_balance = 500 WHERE zo_user_id = $1', [zo]);
      await client.query(
        "UPDATE public.requisitions SET zo_user_id = $2, payment_status = 'AWAITING_PAYMENT_ROUTE' WHERE requisition_id = $1",
        [header.requisition_id, zo]
      );
      await client.query('SAVEPOINT zo_route');
      const { rows: [routed] } = await client.query(
        'SELECT * FROM public.select_zo_balance_payment_transact($1,$2)', [header.requisition_id, zo]
      );
      expect(routed.payment_destination).toBe('ZO_BALANCE');
      expect(Number(routed.paid_amount)).toBe(270);
      const { rows: routedLines } = await client.query(
        `SELECT paid_amount::text FROM public.subcontract_requisition_work_lines
         WHERE requisition_id = $1 ORDER BY requested_amount DESC`, [header.requisition_id]
      );
      expect(routedLines).toEqual([{ paid_amount: '180.00' }, { paid_amount: '90.00' }]);
      const { rows: [remaining] } = await client.query('SELECT available_balance FROM public.zo_balances WHERE zo_user_id = $1', [zo]);
      expect(Number(remaining.available_balance)).toBe(230);
      await client.query('ROLLBACK TO SAVEPOINT zo_route');
      await client.query('SELECT public.route_requisition_to_accounts_transact($1,$2)', [header.requisition_id, zo]);
      const { rows: [sheet] } = await client.query(
        "INSERT INTO public.acct_requisition_sheets (sheet_number, sheet_status, created_by) VALUES ($1, 'Open', $2) RETURNING id",
        [`P6-COMBINED-${crypto.randomUUID()}`, combined.actor]
      );
      const { rows: [{ imported }] } = await client.query(
        'SELECT public.import_payment_requisition_to_acct_sheet_transact($1,$2,$3) AS imported',
        [header.requisition_id, sheet.id, combined.actor]
      );
      const lineId = imported.line_item.id;
      const bank = `P6 Bank ${crypto.randomUUID()}`;
      await client.query(
        `INSERT INTO public.bank_balance_master (bank_name,balance_date,available_balance,created_by,updated_by)
         VALUES ($1,current_date,500,$2,$2)`, [bank, combined.actor]
      );
      await client.query(
        "UPDATE public.acct_requisition_line_items SET requisition_status = 'Pending HO Review', debit_bank_ac_type = $2 WHERE id = $1",
        [lineId, bank]
      );
      const ho = (amount) => client.query(
        'SELECT * FROM public.approve_acct_subcontract_work_split($1,$2,$3,$4)',
        [lineId, amount, combined.actor, JSON.stringify({ [workLines[0].id]: 120, [workLines[1].id]: 80 })]
      );
      await client.query('SAVEPOINT mismatched_ho_split');
      await expect(ho(201)).rejects.toMatchObject({ code: 'SDW15' });
      await client.query('ROLLBACK TO SAVEPOINT mismatched_ho_split');
      const { rows: [bankBefore] } = await client.query(
        'SELECT available_balance FROM public.bank_balance_master WHERE bank_name = $1', [bank]
      );
      expect(Number(bankBefore.available_balance)).toBe(500);
      const { rows: [{ decisions }] } = await client.query(
        'SELECT public.act_acct_line_items_batch_transact($1,$2) AS decisions',
        [JSON.stringify([{ line_item_id: lineId, action: 'PartiallyApprove', ho_pass_amount: 200,
          work_amounts: { [workLines[0].id]: 120, [workLines[1].id]: 80 } }]), combined.actor]
      );
      expect(decisions).toMatchObject([{ line_item_id: lineId, success: true }]);
      const { rows: [source] } = await client.query(
        'SELECT payment_status, paid_amount FROM public.requisitions WHERE requisition_id = $1', [header.requisition_id]
      );
      expect(source).toEqual({ payment_status: 'PARTIALLY_PAID', paid_amount: '200.00' });
      const { rows: [bankAfter] } = await client.query(
        'SELECT available_balance FROM public.bank_balance_master WHERE bank_name = $1', [bank]
      );
      expect(Number(bankAfter.available_balance)).toBe(300);
      const { rows: releases } = await client.query(
        `SELECT reference_id, amount::text FROM public.subcontractor_ledger
         WHERE reference_id = ANY($1::uuid[]) AND transaction_type = 'REQUISITION_RELEASE' ORDER BY amount DESC`,
        [workLines.map(({ id }) => id)]
      );
      expect(releases).toEqual([
        { reference_id: workLines[0].id, amount: '60.00' }, { reference_id: workLines[1].id, amount: '10.00' }
      ]);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  test('returns contractor and pooled CE capacity from one primitive', async () => {
    const { rows } = await client.query('SELECT * FROM public.get_subcontract_finance_capacity($1, $2, $3)', [f.workOrderNo, f.contractorId, f.workId]);
    expect(Number(rows[0].approved_capacity)).toBe(1000);
    expect(Number(rows[0].available_cost_estimate_capacity)).toBe(1000);
    expect(Number(rows[0].effective_available_capacity)).toBe(1000);
  });

  test('canonical approval reserves without subcontractor_balances and reduces capacity', async () => {
    const id = await requisition(client, f, `REQ-P6-${crypto.randomUUID()}`, 600);
    await client.query('SELECT public.approve_requisition_transact($1, 600, $2, $3)', [id, f.actor, 'P6 approved']);
    const { rows } = await client.query('SELECT * FROM public.get_subcontract_finance_capacity($1, $2, $3)', [f.workOrderNo, f.contractorId, f.workId]);
    expect(Number(rows[0].reserved_amount)).toBe(600);
    expect(Number(rows[0].consumed_amount)).toBe(600);
    expect(Number(rows[0].effective_available_capacity)).toBe(400);
    const ledger = await client.query("SELECT COUNT(*)::int AS n FROM public.subcontractor_ledger WHERE reference_id = $1 AND transaction_type = 'REQUISITION_APPROVAL'", [id]);
    expect(ledger.rows[0].n).toBe(1);
  });

  test('pooled CE capacity rejects a second contractor above the shared ceiling', async () => {
    const { rows: contractors } = await client.query(`INSERT INTO public.subcontractor_master (subcontractor_name, created_by) VALUES ($1, $2) RETURNING id`, [`P6 Second ${f.workOrderNo}`, f.actor]);
    const secondId = contractors[0].id;
    f.extraContractorIds.push(secondId);
    await client.query(`INSERT INTO public.project_subcontract_estimate_lines (subcontract_estimate_id, subcontractor_id, subcontract_work_id, qty, rate, amount, entry_kind, zo_office_approve, ho_office_approve, final_approved_revision, final_approved_at, final_approved_by, created_by) VALUES ($1, $2, $3, 10, 100, 1000, 'BASE', 'Approve', 'Approve', 0, now(), $4, $4)`, [f.seId, secondId, f.workId, f.actor]);
    const id = await requisition(client, f, `REQ-P6-SECOND-${crypto.randomUUID()}`, 500, secondId);
    await expect(client.query('SELECT public.approve_requisition_transact($1, 500, $2, $3)', [id, f.actor, 'P6 pooled overflow'])).rejects.toMatchObject({ code: 'P6F04' });
  });

  test('creation rejects a contractor whose effective approved scope is zero', async () => {
    const { rows: contractors } = await client.query(
      `INSERT INTO public.subcontractor_master (subcontractor_name, created_by)
       VALUES ($1, $2) RETURNING id`,
      [`P6 Zero ${f.workOrderNo}`, f.actor]
    );
    const zeroContractorId = contractors[0].id;
    f.extraContractorIds.push(zeroContractorId);
    const { rows: base } = await client.query(
      `INSERT INTO public.project_subcontract_estimate_lines
        (subcontract_estimate_id, subcontractor_id, subcontract_work_id, qty, rate,
         amount, entry_kind, zo_office_approve, ho_office_approve,
         final_approved_revision, final_approved_at, final_approved_by, created_by)
       VALUES ($1, $2, $3, 1, 100, 100, 'BASE', 'Approve', 'Approve', 0, now(), $4, $4)
       RETURNING line_id`,
      [f.seId, zeroContractorId, f.workId, f.actor]
    );
    await client.query(
      `INSERT INTO public.project_subcontract_estimate_lines
        (subcontract_estimate_id, subcontractor_id, subcontract_work_id, qty, rate,
         amount, entry_kind, adjusts_line_id, zo_office_approve, ho_office_approve,
         final_approved_revision, final_approved_at, final_approved_by, created_by)
       VALUES ($1, $2, $3, -1, 100, -100, 'ADJUSTMENT', $4, 'Approve', 'Approve', 0, now(), $5, $5)`,
      [f.seId, zeroContractorId, f.workId, base[0].line_id, f.actor]
    );

    await expect(client.query(
      `SELECT * FROM public.create_subcontract_requisition_secure(
        $1, $2, 'CE', 1000, 'State', 'District', 'P6', 'Dept', 'P6 site', $3,
        'Sub Contractor', 'p6-zero.pdf', 'p6-zero.pdf', 100, 'No', NULL,
        'P6 bank', 'P6 remarks', 'Pending', $1, 'P6 Work', 'P6 Details',
        NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, $4, $5
      )`,
      [f.actor, f.workOrderNo, `REQ-P6-ZERO-${crypto.randomUUID()}`, zeroContractorId, f.workId]
    )).rejects.toMatchObject({ code: 'P6F01' });
  });

  test('payment replaces reservation in consumption instead of double counting', async () => {
    const { rows } = await client.query("SELECT requisition_id FROM public.requisitions WHERE work_order_no = $1 AND requisition_status = 'Approved' LIMIT 1", [f.workOrderNo]);
    await client.query('SELECT public.mark_subcontractor_requisition_settled($1, now(), $2)', [rows[0].requisition_id, f.actor]);
    await client.query('SELECT public.record_subcontractor_payment($1, 600, now(), $2)', [rows[0].requisition_id, f.actor]);
    const { rows: capacity } = await client.query('SELECT * FROM public.get_subcontract_finance_capacity($1, $2, $3)', [f.workOrderNo, f.contractorId, f.workId]);
    expect(Number(capacity[0].consumed_amount)).toBe(600);
    expect(Number(capacity[0].reserved_amount)).toBe(0);
    expect(Number(capacity[0].paid_or_settled_amount)).toBe(600);
  });

  test('canonical create preserves requisition-level beneficiary selection', async () => {
    const { rows } = await client.query(`SELECT * FROM public.create_subcontract_requisition_secure($1, $2, 'CE', 1000, 'State', 'District', 'P6', 'Dept', 'P6 site', $3, 'Sub Contractor', 'p6-create.pdf', 'p6-create.pdf', 100, 'No', NULL, 'P6 bank', 'P6 remarks', 'Pending', $1, 'P6 Work', 'P6 Details', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, $4, $5)`, [f.actor, f.workOrderNo, `REQ-P6-CREATE-${crypto.randomUUID()}`, f.contractorId, f.workId]);
    expect(rows[0].beneficiary_id).toBeNull();
    expect(rows[0].subcontractor_id).toBe(f.contractorId);
    expect(rows[0].subcontract_work_id).toBe(f.workId);
    expect(rows[0].subcontract_measurement).toBeNull();
  });

  test('captures an optional measurement once and preserves it through approval and settlement', async () => {
    await client.query('BEGIN');
    try {
      const measured = await fixture(client, crypto.randomUUID().slice(0, 8));
      const zoneOfficer = `${measured.actor}zo`;
      await client.query(
        "INSERT INTO public.authorised_users (mobile_number, display_name, role) VALUES ($1, 'Measurement ZO', 'zo')",
        [zoneOfficer]
      );
      await client.query(
        'INSERT INTO public.zo_balances (zo_user_id, available_balance) VALUES ($1, 200) ON CONFLICT (zo_user_id) DO UPDATE SET available_balance = EXCLUDED.available_balance',
        [zoneOfficer]
      );
      const scope = [measured.workOrderNo, measured.contractorId, measured.workId];
      const period = ['2000-01-02', '2000-01-02'];
      const context = async () => (await client.query(
        'SELECT public.get_subcontract_requisition_progress($1,$2,$3,$4,$5) AS progress', [...scope, ...period]
      )).rows[0].progress;
      expect(await context()).toMatchObject({
        scope_unavailable_reason: 'INVALID_CONTRIBUTION_LINKS',
        approved_qty: null,
        effective_unit_rate: null, total_logged_value: null,
        period_logged_qty: '0.0000'
      });
      await client.query(
        `INSERT INTO public.cost_estimate_subcontract_contributions
          (cost_estimate_item_id, subcontract_estimate_line_id, qty_contribution, amount_contribution, created_by)
         SELECT i.item_id, l.line_id, l.qty, l.amount, $3
         FROM public.project_cost_estimate_items i
         CROSS JOIN public.project_subcontract_estimate_lines l
         WHERE i.estimate_id = $1 AND l.subcontract_estimate_id = $2`,
        [measured.ceId, measured.seId, measured.actor]
      );
      await client.query("SELECT set_config('app.subcontract_daily_work_write', 'on', true)");
      await client.query(
        `INSERT INTO public.subcontract_daily_work_entries
          (work_order_no, subcontractor_id, subcontract_work_id, work_date, completed_qty, unit_snapshot,
           last_saved_cost_estimate_id, last_saved_cost_estimate_revision, created_by, updated_by)
         VALUES ($1, $2, $3, '2000-01-01', 2, 'Mtr', $4, 0, $5, $5),
                ($1, $2, $3, '2000-01-02', 3.125, 'Mtr', $4, 0, $5, $5)`,
        [...scope, measured.ceId, measured.actor]
      );
      const creation = `SELECT * FROM public.create_subcontract_requisition_with_measurement_secure(
        $1, $2, 'CE', 1000, 'State', 'District', 'P6', 'Dept', 'P6 site', $3,
        'Sub Contractor', 'p6-measured.pdf', 'p6-measured.pdf', 100, 'No', NULL,
        'P6 bank', 'P6 remarks', 'Pending', $1, 'P6 Work', 'P6 Details',
        NULL, NULL, NULL, NULL, NULL, NULL, $9, NULL, NULL, $4, $5, $6, $7, $8
      )`;
      const { rows: [request] } = await client.query(creation, [
        measured.actor, measured.workOrderNo, `REQ-P6-MEAS-${crypto.randomUUID()}`,
        measured.contractorId, measured.workId, ...period, '3.2500', zoneOfficer
      ]);
      const snapshot = request.subcontract_measurement;
      expect(snapshot).toMatchObject({
        work_period_from: period[0], work_period_to: period[1], claimed_work_qty: '3.2500',
        unit: 'Mtr', approved_qty: '10.0000', total_logged_qty: '5.1250', period_logged_qty: '3.1250',
        effective_unit_rate: '100.00', total_logged_value: '512.50', period_logged_value: '312.50',
        cost_estimate_id: measured.ceId, cost_estimate_revision: 0, captured_at: expect.any(String)
      });

      const { rows: [{ progress: emptyDay }] } = await client.query(
        'SELECT public.get_subcontract_requisition_progress($1,$2,$3,$4,$4) AS progress',
        [...scope, '2000-01-03']
      );
      expect(emptyDay).toMatchObject({
        period_logged_qty: '0.0000', period_logged_value: '0.00', total_logged_qty: '5.1250'
      });

      await client.query(
        `UPDATE public.subcontract_daily_work_entries SET completed_qty = 4
         WHERE work_order_no = $1 AND work_date = $2`, [measured.workOrderNo, period[0]]
      );
      expect(await context()).toMatchObject({ total_logged_qty: '6.0000', period_logged_qty: '4.0000', total_logged_value: '600.00' });

      await client.query('SAVEPOINT bad_snapshot');
      await expect(client.query(
        'UPDATE public.requisitions SET subcontract_measurement = NULL WHERE requisition_id = $1',
        [request.requisition_id]
      )).rejects.toMatchObject({ code: 'SDW15' });
      await client.query('ROLLBACK TO SAVEPOINT bad_snapshot');

      await client.query("UPDATE public.requisitions SET requisition_status = 'Hold' WHERE requisition_id = $1", [request.requisition_id]);
      await client.query("SELECT public.approve_requisition_transact($1, 100, $2, 'Approved')", [request.requisition_id, measured.actor]);
      await client.query('SELECT public.select_zo_balance_payment_transact($1, $2)', [request.requisition_id, zoneOfficer]);
      const { rows: [settled] } = await client.query(
        'SELECT payment_status, subcontract_measurement FROM public.requisitions WHERE requisition_id = $1',
        [request.requisition_id]
      );
      expect(settled.payment_status).toBe('PAID');
      expect(settled.subcontract_measurement).toEqual(snapshot);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  test('canonical create atomically commits requisition and pending attachments', async () => {
    const requisitionPath = `p6-attachments/${crypto.randomUUID()}.pdf`;
    const gstPath = `p6-attachments/${crypto.randomUUID()}-gst.pdf`;
    const { rows: attachments } = await client.query(
      `INSERT INTO public.requisition_attachments
        (bucket, storage_path, kind, uploaded_by, status)
       VALUES
        ('requisition-pdfs', $1, 'requisition_pdf', $3, 'pending'),
        ('gst-bills', $2, 'gst_bill', $3, 'pending')
       RETURNING attachment_id`,
      [requisitionPath, gstPath, f.actor]
    );
    const requisitionNo = `REQ-P6-ATTACH-${crypto.randomUUID()}`;
    const { rows } = await client.query(
      `SELECT * FROM public.create_subcontract_requisition_secure(
        $1, $2, 'CE', 1000, 'State', 'District', 'P6', 'Dept', 'P6 site', $3,
        'Sub Contractor', $4, 'p6-attach.pdf', 100, 'Yes', $5,
        'P6 bank', 'P6 remarks', 'Pending', $1, 'P6 Work', 'P6 Details',
        NULL, NULL, NULL, NULL, NULL, NULL, NULL, $6, $7, $8, $9
      )`,
      [f.actor, f.workOrderNo, requisitionNo, requisitionPath, gstPath,
        attachments[0].attachment_id, attachments[1].attachment_id, f.contractorId, f.workId]
    );
    expect(rows[0].requisition_id).toBeTruthy();
    const claimed = await client.query(
      `SELECT attachment_id, requisition_id, status, committed_at
       FROM public.requisition_attachments
       WHERE attachment_id = ANY($1::uuid[]) ORDER BY attachment_id`,
      [attachments.map(row => row.attachment_id)]
    );
    expect(claimed.rows).toHaveLength(2);
    expect(claimed.rows.every(row => row.requisition_id === rows[0].requisition_id)).toBe(true);
    expect(claimed.rows.every(row => row.status === 'committed' && row.committed_at)).toBe(true);
  });

  test('legacy release rejects missing or insufficient reserved balance atomically', async () => {
    const materialSubHead = `P6 Legacy Head ${crypto.randomUUID()}`;
    const materialDetails = `P6 Legacy Details ${crypto.randomUUID()}`;
    await client.query(
      `INSERT INTO public.subcontractor_balances
        (work_order_no, material_main_head, material_sub_head, material_details,
         estimated_total, paid_total, available_balance)
       VALUES ($1, 'Sub Contractor', $2, $3, 100, 50, 50)`,
      [f.workOrderNo, materialSubHead, materialDetails]
    );
    const { rows } = await client.query(
      `INSERT INTO public.requisitions
        (requester_user_id, work_order_no, estimate_no, estimate_amount, state,
         district, area_code, department, site_details, requisition_no,
         material_main_head, material_sub_head, material_details,
         requisition_pdf_url, requisition_amount, gst_bill, bank_details,
         requisition_status, approved_amount, approved_balance_amount, created_by)
       VALUES ($1, $2, 'CE', 1000, 'State', 'District', 'P6', 'Dept', 'P6 site', $3,
               'Sub Contractor', $4, $5, 'p6-legacy.pdf', 80, 'No', 'P6 bank',
               'Approved', 50, 30, $1)
       RETURNING requisition_id`,
      [f.actor, f.workOrderNo, `REQ-P6-LEGACY-${crypto.randomUUID()}`, materialSubHead, materialDetails]
    );
    await expect(client.query(
      'SELECT public.release_requisition_commitment_transact($1, 80, $2)',
      [rows[0].requisition_id, f.actor]
    )).rejects.toMatchObject({ code: 'BAL01' });
    const ledger = await client.query(
      `SELECT COUNT(*)::int AS count FROM public.subcontractor_ledger
       WHERE reference_id = $1 AND transaction_type = 'REQUISITION_RELEASE'`,
      [rows[0].requisition_id]
    );
    expect(ledger.rows[0].count).toBe(0);
  });

  test('canonical release restores capacity and is idempotent', async () => {
    const id = await requisition(client, f, `REQ-P6-REL-${crypto.randomUUID()}`, 300);
    await client.query('SELECT public.approve_requisition_transact($1, 300, $2, $3)', [id, f.actor, 'P6 approved for release']);

    const { rows: afterApprove } = await client.query('SELECT * FROM public.get_subcontract_finance_capacity($1, $2, $3)', [f.workOrderNo, f.contractorId, f.workId]);
    expect(Number(afterApprove[0].reserved_amount)).toBe(300);
    expect(Number(afterApprove[0].effective_available_capacity)).toBe(100);

    const first = await client.query('SELECT public.release_requisition_commitment_transact($1, 300, $2)', [id, f.actor]);
    expect(first.rows[0].release_requisition_commitment_transact).toBe(true);

    const ledger = await client.query(
      'SELECT transaction_type, reference_type, reference_id, amount, settlement_status FROM public.subcontractor_ledger WHERE reference_id = $1 ORDER BY transaction_type',
      [id]
    );
    expect(ledger.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ transaction_type: 'REQUISITION_APPROVAL', settlement_status: 'RELEASED' }),
      expect.objectContaining({ transaction_type: 'REQUISITION_RELEASE', settlement_status: 'RELEASED' })
    ]));

    const { rows: afterRelease } = await client.query('SELECT * FROM public.get_subcontract_finance_capacity($1, $2, $3)', [f.workOrderNo, f.contractorId, f.workId]);
    expect(Number(afterRelease[0].reserved_amount)).toBe(0);
    expect(Number(afterRelease[0].consumed_amount)).toBe(600);
    expect(Number(afterRelease[0].effective_available_capacity)).toBe(400);

    const second = await client.query('SELECT public.release_requisition_commitment_transact($1, 300, $2)', [id, f.actor]);
    expect(second.rows[0].release_requisition_commitment_transact).toBe(false);

    const { rows: afterRetry } = await client.query('SELECT * FROM public.get_subcontract_finance_capacity($1, $2, $3)', [f.workOrderNo, f.contractorId, f.workId]);
    expect(Number(afterRetry[0].reserved_amount)).toBe(0);
    expect(Number(afterRetry[0].effective_available_capacity)).toBe(400);
  });
});

describe('Phase 6 pooled subcontract finance concurrency', () => {
  test('two contractors cannot concurrently consume the same pooled CE capacity', async () => {
    const setup = await createPgClient(DB_URL);
    const clientA = await createPgClient(DB_URL);
    const clientB = await createPgClient(DB_URL);
    await setup.connect();
    await clientA.connect();
    await clientB.connect();
    const f = await fixture(setup, crypto.randomUUID().slice(0, 8));
    try {
      const { rows: contractors } = await setup.query(
        `INSERT INTO public.subcontractor_master (subcontractor_name, created_by)
         VALUES ($1, $2) RETURNING id`,
        [`P6 Concurrent Second ${f.workOrderNo}`, f.actor]
      );
      const secondContractorId = contractors[0].id;
      f.extraContractorIds.push(secondContractorId);
      await setup.query(
        `INSERT INTO public.project_subcontract_estimate_lines
          (subcontract_estimate_id, subcontractor_id, subcontract_work_id, qty, rate,
           amount, entry_kind, zo_office_approve, ho_office_approve,
           final_approved_revision, final_approved_at, final_approved_by, created_by)
         VALUES ($1, $2, $3, 10, 100, 1000, 'BASE', 'Approve', 'Approve', 0, now(), $4, $4)`,
        [f.seId, secondContractorId, f.workId, f.actor]
      );
      const firstReq = await requisition(setup, f, `REQ-P6-CONCURRENT-A-${crypto.randomUUID()}`, 700);
      const secondReq = await requisition(setup, f, `REQ-P6-CONCURRENT-B-${crypto.randomUUID()}`, 700, secondContractorId);

      await clientA.query('BEGIN');
      // Hold the same production pooled lock so the second real approval call
      // is guaranteed to overlap and wait, without leaving the test itself
      // waiting for a transaction that cannot commit until the wait finishes.
      await clientA.query(
        'SELECT public.lock_subcontract_financial_scope_pooled($1, $2)',
        [f.workOrderNo, f.workId]
      );
      const firstApproval = clientA.query(
        'SELECT public.approve_requisition_transact($1, 700, $2, $3)',
        [firstReq, f.actor, 'Concurrent A']
      );
      await new Promise(resolve => setTimeout(resolve, 50));
      await clientB.query('BEGIN');
      const secondApproval = clientB.query(
        'SELECT public.approve_requisition_transact($1, 700, $2, $3)',
        [secondReq, f.actor, 'Concurrent B']
      );
      await new Promise(resolve => setTimeout(resolve, 100));
      await clientA.query('COMMIT');
      const outcomes = await Promise.allSettled([firstApproval, secondApproval]);
      const successes = outcomes.filter(result => result.status === 'fulfilled');
      const failures = outcomes.filter(result => result.status === 'rejected');
      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
      expect(failures[0].reason).toMatchObject({ code: 'P6F04' });
      await clientB.query('ROLLBACK');
      const ledger = await setup.query(
        `SELECT COUNT(*)::int AS count, COALESCE(SUM(abs(amount)), 0)::numeric AS total
         FROM public.subcontractor_ledger
         WHERE work_order_no = $1 AND transaction_type = 'REQUISITION_APPROVAL'`,
        [f.workOrderNo]
      );
      expect(ledger.rows[0]).toMatchObject({ count: 1, total: '700.00' });
      const requisitions = await setup.query(
        `SELECT requisition_id, requisition_status FROM public.requisitions
         WHERE requisition_id IN ($1, $2) ORDER BY requisition_id`,
        [firstReq, secondReq]
      );
      expect(requisitions.rows.filter(row => row.requisition_status === 'Approved')).toHaveLength(1);
      expect(requisitions.rows.filter(row => row.requisition_status === 'Pending')).toHaveLength(1);
    } finally {
      await clientA.query('ROLLBACK').catch(() => {});
      await clientB.query('ROLLBACK').catch(() => {});
      await cleanup(setup, f);
      await setup.end();
      await clientA.end();
      await clientB.end();
    }
  }, 120000);
});
