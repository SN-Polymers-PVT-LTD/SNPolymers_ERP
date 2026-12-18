import { describe, test, expect, vi, afterEach } from 'vitest';
const { supabase } = require('../../../src/db/supabase');
const { getSubcontractorRequisitions } = require('../../../src/controllers/requisitions.controller');
const mockRes = require('../../helpers/mockRes');

const WORK_1_ID = '11111111-1111-4111-8111-111111111111';
const WORK_2_ID = '22222222-2222-4222-8222-222222222222';
const WORK_3_ID = '33333333-3333-4333-8333-333333333333';
const SUB_1_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeRequisitionFixtures() {
  return [
    {
      requisition_id: 'req-multi-1',
      requisition_no: 'REQ-MULTI-001',
      work_order_no: 'WO-101',
      material_main_head: 'Sub Contractor',
      material_sub_head: 'Multiple subcontract works',
      material_details: '2 subcontract work items',
      subcontractor_id: SUB_1_ID,
      subcontract_work_id: WORK_1_ID,
      subcontractor: { id: SUB_1_ID, subcontractor_name: 'Apex Infra Solutions' },
      subcontract_work: { id: WORK_1_ID, sub_head: 'Civil', material_details: 'Excavation', unit: 'Cum' },
      requisition_amount: 15000,
      approved_amount: 12000,
      requester_user_id: '9999000001',
      approved_user_id: '9999000002',
      created_at: '2026-12-10T10:00:00Z'
    },
    {
      requisition_id: 'req-single-2',
      requisition_no: 'REQ-SINGLE-002',
      work_order_no: 'WO-101',
      material_main_head: 'Sub Contractor',
      material_sub_head: 'Plumbing',
      material_details: 'CPVC Piping',
      subcontractor_id: SUB_1_ID,
      subcontract_work_id: WORK_3_ID,
      subcontractor: { id: SUB_1_ID, subcontractor_name: 'Apex Infra Solutions' },
      subcontract_work: { id: WORK_3_ID, sub_head: 'Plumbing', material_details: 'CPVC Piping', unit: 'Rmt' },
      requisition_amount: 5000,
      approved_amount: 5000,
      requester_user_id: '9999000001',
      approved_user_id: '9999000002',
      created_at: '2026-12-09T10:00:00Z'
    }
  ];
}

function makeWorkLineFixtures() {
  return [
    {
      id: 'wl-1',
      requisition_id: 'req-multi-1',
      subcontract_work_id: WORK_1_ID,
      requested_amount: 9000,
      approved_amount: 7000,
      subcontract_work_master: { sub_head: 'Civil', material_details: 'Excavation', unit: 'Cum' }
    },
    {
      id: 'wl-2',
      requisition_id: 'req-multi-1',
      subcontract_work_id: WORK_2_ID,
      requested_amount: 6000,
      approved_amount: 5000,
      subcontract_work_master: { sub_head: 'Electrical', material_details: 'Cable Laying', unit: 'Rmt' }
    },
    {
      id: 'wl-3',
      requisition_id: 'req-single-2',
      subcontract_work_id: WORK_3_ID,
      requested_amount: 5000,
      approved_amount: 5000,
      subcontract_work_master: { sub_head: 'Plumbing', material_details: 'CPVC Piping', unit: 'Rmt' }
    }
  ];
}

function mockDatabase({ requisitions = makeRequisitionFixtures(), workLines = makeWorkLineFixtures(), workLinesError = null } = {}) {
  const workLineInCalls = [];
  const requisitionEqFilters = [];

  vi.spyOn(supabase, 'from').mockImplementation((table) => {
    let range = [0, 999];
    let requisitionIds = [];
    const chain = {
      select: () => chain,
      eq: (col, val) => {
        if (table === 'requisitions') requisitionEqFilters.push([col, val]);
        return chain;
      },
      in: (col, vals) => {
        if (table === 'subcontract_requisition_work_lines') {
          requisitionIds = vals;
          workLineInCalls.push({ col, vals });
        }
        return chain;
      },
      not: () => chain,
      gte: () => chain,
      lte: () => chain,
      order: () => chain,
      range: (from, to) => { range = [from, to]; return chain; },
      then: (resolve, reject) => {
        let result = { data: [] };
        if (table === 'requisitions') {
          result = { data: requisitions.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)), error: null };
        } else if (table === 'subcontract_requisition_work_lines') {
          result = workLinesError
            ? { data: null, error: workLinesError }
            : { data: workLines.filter((line) => requisitionIds.includes(line.requisition_id))
              .slice(range[0], Math.min(range[1] + 1, range[0] + 1000)), error: null };
        } else if (table === 'authorised_users') {
          result = {
            data: [
              { mobile_number: '9999000001', display_name: 'JE Alpha' },
              { mobile_number: '9999000002', display_name: 'ZO Beta' }
            ],
            error: null
          };
        }
        return Promise.resolve(result).then(resolve, reject);
      }
    };
    return chain;
  });

  return { workLineInCalls, requisitionEqFilters };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('getSubcontractorRequisitions multi-work enrichment & filtering', () => {
  test('batch-fetches work_lines once and attaches subcontractor_name and all work_lines to requisitions', async () => {
    const { workLineInCalls } = mockDatabase();
    const res = mockRes();

    await getSubcontractorRequisitions({ user: { role: 'admin', mobile_number: '9000000001' }, query: {} }, res);

    expect(res.statusCode).toBe(200);
    expect(res.jsonData.success).toBe(true);
    expect(workLineInCalls).toEqual([{ col: 'requisition_id', vals: ['req-multi-1', 'req-single-2'] }]);

    const multi = res.jsonData.requisitions.find((r) => r.requisition_id === 'req-multi-1');
    expect(multi.subcontractor_name).toBe('Apex Infra Solutions');
    expect(multi.work_lines).toHaveLength(2);
    expect(multi.work_lines.map((wl) => wl.subcontract_work_master.sub_head)).toEqual(['Civil', 'Electrical']);
    expect(multi.requester_name).toBe('JE Alpha');
    expect(multi.approved_name).toBe('ZO Beta');
  });

  test('subcontract_work_id filter matches multi-work requisition via non-first work_lines without filtering them out at DB level', async () => {
    const { requisitionEqFilters } = mockDatabase();
    const res = mockRes();

    await getSubcontractorRequisitions(
      { user: { role: 'admin', mobile_number: '9000000001' }, query: { subcontract_work_id: WORK_2_ID } },
      res
    );

    expect(res.statusCode).toBe(200);
    expect(requisitionEqFilters.some(([col]) => col === 'subcontract_work_id')).toBe(false);
    expect(res.jsonData.requisitions.map((r) => r.requisition_id)).toEqual(['req-multi-1']);
  });

  test('search matches non-first work_lines sub_head and material_details cleanly', async () => {
    mockDatabase();
    const res = mockRes();

    await getSubcontractorRequisitions(
      { user: { role: 'admin', mobile_number: '9000000001' }, query: { search: 'cable laying' } },
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.jsonData.requisitions.map((r) => r.requisition_id)).toEqual(['req-multi-1']);
  });

  test('reads past capped requisition and work-line pages for export, search and work filters', async () => {
    const [template] = makeRequisitionFixtures();
    const requisitions = Array.from({ length: 1001 }, (_, index) => ({
      ...template, requisition_id: `req-${index}`
    }));
    const workLines = Array.from({ length: 1100 }, (_, index) => ({
      id: `line-${index}`, requisition_id: `req-${Math.floor(index / 11)}`,
      subcontract_work_id: WORK_1_ID
    }));
    workLines[1099] = {
      ...workLines[1099], subcontract_work_id: WORK_2_ID,
      subcontract_work_master: { sub_head: 'Cable Laying' }
    };
    workLines.push({ id: 'late-line', requisition_id: 'req-1000', subcontract_work_id: WORK_2_ID,
      subcontract_work_master: { sub_head: 'Cable Laying' } });
    mockDatabase({ requisitions, workLines });
    const read = async (query) => {
      const res = mockRes();
      await getSubcontractorRequisitions({ user: { role: 'admin' }, query }, res);
      expect(res.statusCode).toBe(200);
      return res.jsonData.requisitions;
    };
    const all = await read({});
    expect(new Set(all.map((r) => r.requisition_id)).size).toBe(1001);
    expect(all.flatMap((r) => r.work_lines)).toHaveLength(1101);
    for (const query of [{ search: 'cable laying' }, { subcontract_work_id: WORK_2_ID }]) {
      expect((await read(query)).map((r) => r.requisition_id)).toEqual(['req-99', 'req-1000']);
    }
  });

  test('returns 500 when batch work_lines lookup fails', async () => {
    mockDatabase({ workLinesError: { message: 'work_lines query failed' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = mockRes();

    await getSubcontractorRequisitions({ user: { role: 'admin', mobile_number: '9000000001' }, query: {} }, res);

    expect(res.statusCode).toBe(500);
    expect(res.jsonData.success).toBe(false);
  });
});
