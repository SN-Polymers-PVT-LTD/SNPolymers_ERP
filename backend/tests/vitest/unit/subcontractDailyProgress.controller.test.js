import { describe, it, expect, beforeEach, vi } from 'vitest';
const http = require('http');
const jwt = require('jsonwebtoken');

const app = require('../../../src/app');
const { supabase } = require('../../../src/db/supabase');
const { JWT_SECRET } = require('../../../src/services/session.service');
const {
  getSubcontractDailyEntry,
  saveSubcontractDailyEntry,
  getSubcontractDailyHistory
} = require('../../../src/controllers/subcontractDailyProgress.controller');
const {
  getSubcontractDailyEntrySchema,
  saveSubcontractDailyEntrySchema,
  getSubcontractDailyHistorySchema,
  getTodayIstDateString
} = require('../../../src/validation/dailyProgress.schema');
const validate = require('../../../src/validation/validate');
const mockRes = require('../../helpers/mockRes');

const WO = 'TRN/PWD/26/042';
const CE_ID = '11111111-1111-4111-8111-111111111111';
const CONTRACTOR_ID = '22222222-2222-4222-8222-222222222222';
const WORK_ID = '33333333-3333-4333-8333-333333333333';
const WORK_ID_2 = '44444444-4444-4444-8444-444444444444';

function requestJson(method, path, { cookie, body } = {}) {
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

function makeJwtCookie({ userId = 'u-1', mobile = '919999000001', role = 'je', sessionId = 's-1' } = {}) {
  const token = jwt.sign(
    { user_id: userId, mobile_number: mobile, role, session_id: sessionId, permissions: {} },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  return `accessToken=${token}`;
}

function makeChain(result) {
  const chain = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue(result),
    maybeSingle: vi.fn().mockResolvedValue(result),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject)
  };
  return chain;
}

function istDateOffset(days) {
  const today = getTodayIstDateString();
  const [y, m, d] = today.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

describe('subcontractDailyProgress — routes, validation, auth, and error mapping', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Express routing & role guards', () => {
    it('matches /subcontractor/entry before /:id and rejects missing work_order_no with 400 (not invalid report ID)', async () => {
      vi.spyOn(supabase, 'from').mockImplementation((table) => {
        if (table === 'sessions') return makeChain({ data: { is_active: true }, error: null });
        if (table === 'authorised_users') return makeChain({ data: { is_active: true, display_name: 'JE', role: 'je' }, error: null });
        return makeChain({ data: null, error: null });
      });

      const res = await requestJson('GET', '/api/v1/auth/daily-progress/subcontractor/entry', {
        cookie: makeJwtCookie({ role: 'je' })
      });

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toMatch(/work_order_no/i);
    });

    it('matches /subcontractor/history before /:id', async () => {
      vi.spyOn(supabase, 'from').mockImplementation((table) => {
        if (table === 'sessions') return makeChain({ data: { is_active: true }, error: null });
        if (table === 'authorised_users') return makeChain({ data: { is_active: true, display_name: 'HO', role: 'ho' }, error: null });
        return makeChain({ data: null, error: null });
      });

      const res = await requestJson('GET', '/api/v1/auth/daily-progress/subcontractor/history', {
        cookie: makeJwtCookie({ role: 'ho' })
      });

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toMatch(/work_order_no/i);
    });

    it('rejects non-JE roles (zo, ho, admin, accounts) on PUT /subcontractor/entry with 403', async () => {
      for (const role of ['zo', 'ho', 'admin', 'accounts']) {
        vi.spyOn(supabase, 'from').mockImplementation((table) => {
          if (table === 'sessions') return makeChain({ data: { is_active: true }, error: null });
          if (table === 'authorised_users') return makeChain({ data: { is_active: true, display_name: role, role }, error: null });
          return makeChain({ data: null, error: null });
        });

        const res = await requestJson('PUT', '/api/v1/auth/daily-progress/subcontractor/entry', {
          cookie: makeJwtCookie({ role }),
          body: {}
        });

        expect(res.statusCode).toBe(403);
      }
    });

    it('rejects accounts role on GET /subcontractor/entry and /subcontractor/history with 403', async () => {
      vi.spyOn(supabase, 'from').mockImplementation((table) => {
        if (table === 'sessions') return makeChain({ data: { is_active: true }, error: null });
        if (table === 'authorised_users') return makeChain({ data: { is_active: true, display_name: 'Accts', role: 'accounts' }, error: null });
        return makeChain({ data: null, error: null });
      });

      const entryRes = await requestJson('GET', `/api/v1/auth/daily-progress/subcontractor/entry?work_order_no=${encodeURIComponent(WO)}`, {
        cookie: makeJwtCookie({ role: 'accounts' })
      });
      const histRes = await requestJson('GET', `/api/v1/auth/daily-progress/subcontractor/history?work_order_no=${encodeURIComponent(WO)}`, {
        cookie: makeJwtCookie({ role: 'accounts' })
      });

      expect(entryRes.statusCode).toBe(403);
      expect(histRes.statusCode).toBe(403);
    });
  });

  describe('Zod schema validation', () => {
    it('defaults omitted work_date on GET /entry to today in Asia/Kolkata and rejects future/invalid dates', () => {
      const okReq = { query: { work_order_no: WO } };
      const okRes = mockRes();
      expect(validate(okReq, okRes, getSubcontractDailyEntrySchema)).toBe(true);
      expect(okReq.query.work_date).toBe(getTodayIstDateString());

      for (const badDate of [istDateOffset(1), '2026-02-31', 'not-a-date']) {
        const badReq = { query: { work_order_no: WO, work_date: badDate } };
        const badRes = mockRes();
        expect(validate(badReq, badRes, getSubcontractDailyEntrySchema)).toBe(false);
        expect(badRes.statusCode).toBe(400);
      }
    });

    it('rejects non-string qty, >4 decimals, negative qty, duplicate pairs, future date, and >200 items on PUT /entry', () => {
      const today = getTodayIstDateString();
      const baseBody = {
        work_order_no: WO,
        work_date: today,
        expected_cost_estimate_id: CE_ID,
        expected_cost_estimate_revision: 4,
        entries: [{ subcontractor_id: CONTRACTOR_ID, subcontract_work_id: WORK_ID, completed_qty: '10.1234', expected_row_version: null }]
      };

      expect(validate({ body: baseBody }, mockRes(), saveSubcontractDailyEntrySchema)).toBe(true);
      expect(validate(
        { body: { ...baseBody, expected_cost_estimate_revision: 2147483647 } },
        mockRes(),
        saveSubcontractDailyEntrySchema
      )).toBe(true);

      const badCases = [
        { ...baseBody, expected_cost_estimate_revision: 2147483648 },
        { ...baseBody, work_date: istDateOffset(1) },
        { ...baseBody, entries: [{ subcontractor_id: CONTRACTOR_ID, subcontract_work_id: WORK_ID, completed_qty: 10 }] },
        { ...baseBody, entries: [{ subcontractor_id: CONTRACTOR_ID, subcontract_work_id: WORK_ID, completed_qty: '10.12345' }] },
        { ...baseBody, entries: [{ subcontractor_id: CONTRACTOR_ID, subcontract_work_id: WORK_ID, completed_qty: '-1' }] },
        {
          ...baseBody,
          entries: [
            { subcontractor_id: CONTRACTOR_ID, subcontract_work_id: WORK_ID, completed_qty: '1' },
            { subcontractor_id: CONTRACTOR_ID, subcontract_work_id: WORK_ID, completed_qty: '2' }
          ]
        },
        { ...baseBody, entries: [] },
        {
          ...baseBody,
          entries: Array.from({ length: 201 }, (_, i) => ({
            subcontractor_id: CONTRACTOR_ID,
            subcontract_work_id: `${String(i).padStart(8, '0')}-3333-4333-8333-333333333333`,
            completed_qty: '1'
          }))
        }
      ];

      for (const badBody of badCases) {
        const res = mockRes();
        expect(validate({ body: badBody }, res, saveSubcontractDailyEntrySchema)).toBe(false);
        expect(res.statusCode).toBe(400);
      }
    });

    it('validates history date ranges: allows both omitted, rejects single-sided, rejects >366 days, allows <=366 days', () => {
      expect(validate({ query: { work_order_no: WO } }, mockRes(), getSubcontractDailyHistorySchema)).toBe(true);
      expect(validate({ query: { work_order_no: WO, date_from: '2026-01-01', date_to: '2027-01-02' } }, mockRes(), getSubcontractDailyHistorySchema)).toBe(true);

      for (const badQuery of [
        { work_order_no: WO, date_from: '2026-01-01' },
        { work_order_no: WO, date_to: '2026-01-31' },
        { work_order_no: WO, date_from: '2026-02-01', date_to: '2026-01-01' },
        { work_order_no: WO, date_from: '2025-01-01', date_to: '2026-01-03' }
      ]) {
        const res = mockRes();
        expect(validate({ query: badQuery }, res, getSubcontractDailyHistorySchema)).toBe(false);
        expect(res.statusCode).toBe(400);
      }
    });
  });

  describe('Controller authorization, offset guard, enrichment & conflicts', () => {
    it('allows own-zone ZO read access even with zero mapped JEs (can_write=false) and denies out-of-zone ZO', async () => {
      vi.spyOn(supabase, 'from').mockImplementation((table) => {
        if (table === 'projects_master') {
          return makeChain({ data: { work_order_no: WO, status: 'Running', zo_user_id: '9100000001' }, error: null });
        }
        return makeChain({ data: [], error: null });
      });
      const rpcSpy = vi.spyOn(supabase, 'rpc').mockResolvedValue({
        data: { work_order_no: WO, work_date: '2026-12-14', can_write_scope: true, rows: [] },
        error: null
      });

      const ownZoRes = mockRes();
      await getSubcontractDailyEntry(
        { query: { work_order_no: WO, work_date: '2026-12-14' }, user: { role: 'zo', mobile_number: '9100000001' } },
        ownZoRes
      );
      expect(ownZoRes.statusCode).toBe(200);
      expect(ownZoRes.jsonData.entry.can_write).toBe(false);
      expect(rpcSpy).toHaveBeenCalledTimes(1);

      const otherZoRes = mockRes();
      await getSubcontractDailyEntry(
        { query: { work_order_no: WO, work_date: '2026-12-14' }, user: { role: 'zo', mobile_number: '9100000002' } },
        otherZoRes
      );
      expect(otherZoRes.statusCode).toBe(403);
      expect(rpcSpy).toHaveBeenCalledTimes(1);
    });

    it('exposes the retained approved revision to mapped JEs and read-only reviewers', async () => {
      vi.spyOn(supabase, 'from').mockImplementation((table) => makeChain({
        data: table === 'projects_master'
          ? { work_order_no: WO, status: 'Running', zo_user_id: '9100000001' }
          : { id: 'active-mapping' },
        error: null
      }));
      const retained = {
        using_retained_scope: true, can_write_scope: true, rows: [],
        cost_estimate: { estimate_id: CE_ID, estimate_revision: 3, estimate_status: 'Final Approved' },
        latest_cost_estimate: { estimate_id: CE_ID, estimate_revision: 4, estimate_status: 'Estimate Reopened' }
      };
      vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: retained, error: null });
      for (const [role, can_write] of [['je', true], ['zo', false], ['ho', false], ['admin', false]]) {
        const res = mockRes();
        await getSubcontractDailyEntry({
          query: { work_order_no: WO, work_date: '2026-12-14' },
          user: { role, mobile_number: '9100000001' }
        }, res);
        expect(res.statusCode).toBe(200);
        expect(res.jsonData.entry).toMatchObject({ ...retained, can_write });
      }
    });

    it('returns 422 when history page overflows PostgreSQL int4 offset without hitting DB', async () => {
      const fromSpy = vi.spyOn(supabase, 'from');
      const rpcSpy = vi.spyOn(supabase, 'rpc');

      const res = mockRes();
      await getSubcontractDailyHistory(
        {
          query: { work_order_no: WO, page: 107374184, limit: 20 },
          user: { role: 'ho', mobile_number: '9100000009' }
        },
        res
      );

      expect(res.statusCode).toBe(422);
      expect(res.jsonData.code).toBe('SDW01');
      expect(fromSpy).not.toHaveBeenCalled();
      expect(rpcSpy).not.toHaveBeenCalled();
    });

    it('still returns 200 with saved quantities when display-name enrichment fails after save', async () => {
      vi.spyOn(supabase, 'rpc').mockResolvedValue({
        data: {
          saved_rows: [{ id: 'row-1', completed_qty: '10.0000' }],
          entry: {
            work_order_no: WO,
            can_write_scope: true,
            rows: [{ subcontractor_id: CONTRACTOR_ID, subcontract_work_id: WORK_ID, updated_by: '919999000001', on_date_qty: '10.0000' }]
          }
        },
        error: null
      });
      vi.spyOn(supabase, 'from').mockImplementation((table) => {
        if (table === 'authorised_users') {
          return makeChain({ data: null, error: { message: 'Temporary directory timeout' } });
        }
        return makeChain({ data: null, error: null });
      });

      const res = mockRes();
      await saveSubcontractDailyEntry(
        {
          body: {
            work_order_no: WO,
            work_date: '2026-12-14',
            expected_cost_estimate_id: CE_ID,
            expected_cost_estimate_revision: 4,
            entries: [{ subcontractor_id: CONTRACTOR_ID, subcontract_work_id: WORK_ID, completed_qty: '10', expected_row_version: null }]
          },
          user: { role: 'je', mobile_number: '919999000001' }
        },
        res
      );

      expect(res.statusCode).toBe(200);
      expect(res.jsonData.success).toBe(true);
      expect(res.jsonData.saved_rows).toHaveLength(1);
      expect(res.jsonData.entry.rows[0].updated_by_name).toBe('919999000001');
    });

    it('includes latest_entry on SDW10/SDW13 only when caller still holds read access, and omits it when access is lost', async () => {
      const savePayload = {
        body: {
          work_order_no: WO,
          work_date: '2026-12-14',
          expected_cost_estimate_id: CE_ID,
          expected_cost_estimate_revision: 4,
          entries: [{ subcontractor_id: CONTRACTOR_ID, subcontract_work_id: WORK_ID, completed_qty: '12', expected_row_version: 1 }]
        },
        user: { role: 'je', mobile_number: '919999000001' }
      };

      // Case 1: JE still mapped -> latest_entry attached
      vi.spyOn(supabase, 'rpc').mockImplementation((fn) => {
        if (fn === 'save_subcontract_daily_work_entries') {
          return Promise.resolve({ data: null, error: { code: 'SDW13', message: 'Row version conflict' } });
        }
        return Promise.resolve({
          data: { work_order_no: WO, work_date: '2026-12-14', can_write_scope: true, rows: [] },
          error: null
        });
      });
      vi.spyOn(supabase, 'from').mockImplementation((table) => {
        if (table === 'projects_master') {
          return makeChain({ data: { work_order_no: WO, status: 'Running', zo_user_id: '9100000001' }, error: null });
        }
        if (table === 'work_order_mappings') {
          return makeChain({ data: { id: 'map-1' }, error: null });
        }
        return makeChain({ data: [], error: null });
      });

      const mappedRes = mockRes();
      await saveSubcontractDailyEntry(savePayload, mappedRes);
      expect(mappedRes.statusCode).toBe(409);
      expect(mappedRes.jsonData.code).toBe('SDW13');
      expect(mappedRes.jsonData.latest_entry).toBeDefined();
      expect(mappedRes.jsonData.latest_entry.can_write).toBe(true);

      // Case 2: JE unmapped before conflict snapshot -> 409 without latest_entry
      vi.spyOn(supabase, 'from').mockImplementation((table) => {
        if (table === 'projects_master') {
          return makeChain({ data: { work_order_no: WO, status: 'Running', zo_user_id: '9100000001' }, error: null });
        }
        if (table === 'work_order_mappings') {
          return makeChain({ data: null, error: null });
        }
        return makeChain({ data: [], error: null });
      });

      const unmappedRes = mockRes();
      await saveSubcontractDailyEntry(savePayload, unmappedRes);
      expect(unmappedRes.statusCode).toBe(409);
      expect(unmappedRes.jsonData.code).toBe('SDW13');
      expect(unmappedRes.jsonData.latest_entry).toBeUndefined();
    });

    it('maps all SDW SQLSTATE codes to expected 4xx HTTP status codes', async () => {
      const expectedStatuses = {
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

      vi.spyOn(supabase, 'from').mockImplementation(() => makeChain({ data: null, error: null }));

      for (const [code, expectedStatus] of Object.entries(expectedStatuses)) {
        vi.spyOn(supabase, 'rpc').mockResolvedValueOnce({
          data: null,
          error: { code, message: `Error ${code}` }
        });

        const res = mockRes();
        await saveSubcontractDailyEntry(
          {
            body: {
              work_order_no: WO,
              work_date: '2026-12-14',
              expected_cost_estimate_id: CE_ID,
              expected_cost_estimate_revision: 4,
              entries: [{ subcontractor_id: CONTRACTOR_ID, subcontract_work_id: WORK_ID, completed_qty: '5', expected_row_version: null }]
            },
            user: { role: 'je', mobile_number: '919999000001' }
          },
          res
        );

        expect(res.statusCode).toBe(expectedStatus);
        expect(res.jsonData.code).toBe(code);
      }
    });
  });
});
