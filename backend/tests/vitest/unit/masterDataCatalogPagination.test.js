import { afterEach, describe, expect, it, vi } from 'vitest';

const { supabase } = require('../../../src/db/supabase');
const { getMasterDataCatalog } = require('../../../src/controllers/masterData.controller');
const mockRes = require('../../helpers/mockRes');

function mockCatalogQueries(rows, failPage = false) {
  const range = vi.fn().mockImplementation(async (start, end) => (
    failPage && start === 1000
      ? { error: new Error('Page unavailable') }
      : { data: rows.slice(start, end + 1), error: null }
  ));
  const catalogQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range
  };
  vi.spyOn(supabase, 'from').mockImplementation(table => ({
    select: (columns, options) => {
      if (options?.head) return Promise.resolve({ count: rows.length });
      if (columns === 'created_at' || columns === 'edited_at') {
        const versionQuery = {
          not: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [] })
        };
        return versionQuery;
      }
      if (table === 'material_master') return catalogQuery;
      return { eq: vi.fn().mockResolvedValue({ data: [], error: null }) };
    }
  }));
  return catalogQuery;
}

describe('Cost Estimate master data catalog pagination', () => {
  afterEach(() => vi.restoreAllMocks());

  const rows = Array.from({ length: 2063 }, (_, index) => ({
    id: String(index).padStart(5, '0'),
    Material_Main_Head: index < 2000 ? 'Electrical' : 'Pipes',
    Material_Sub_Head: 'Sub Head',
    Material_Details: `Material ${index}`,
    M_Unit: 'Nos'
  }));

  it('includes all material IDs and the main head on the final page', async () => {
    const query = mockCatalogQueries(rows);
    const res = mockRes();
    await getMasterDataCatalog({}, res);

    expect(res.statusCode).toBe(200);
    expect(query.range.mock.calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    expect(query.eq).toHaveBeenCalledWith('is_active', true);
    expect(query.order).toHaveBeenCalledWith('id', { ascending: true });
    const categories = res.jsonData.categories;
    expect(categories.map(category => category.name)).toEqual(['Electrical', 'Pipes']);
    expect(categories.flatMap(category => category.subHeads.flatMap(sub => sub.materials.map(material => material.id))))
      .toEqual(rows.map(row => row.id));
  });

  it('preserves all 15 main heads and 2063 materials from the import-ready catalog', async () => {
    const ExcelJS = require('exceljs');
    const path = require('node:path');
    const workbook = new ExcelJS.Workbook();
    const sheet = await workbook.csv.readFile(path.resolve(__dirname, '../../../../supabase/imports/material_master_import_ready.csv'));
    const imported = [];
    sheet.eachRow((row, index) => {
      if (index === 1) return;
      const [, mainHead, subHead, details, unit] = row.values;
      imported.push({
        id: String(index).padStart(5, '0'),
        Material_Main_Head: mainHead,
        Material_Sub_Head: subHead,
        Material_Details: details,
        M_Unit: unit
      });
    });
    mockCatalogQueries(imported);
    const res = mockRes();
    await getMasterDataCatalog({}, res);

    expect(res.statusCode).toBe(200);
    expect(imported).toHaveLength(2063);
    expect(res.jsonData.categories).toHaveLength(15);
    const actual = res.jsonData.categories.flatMap(category =>
      category.subHeads.flatMap(sub => sub.materials.map(material => ({
        id: material.id,
        Material_Main_Head: category.name,
        Material_Sub_Head: sub.name,
        Material_Details: material.name,
        M_Unit: material.unit
      })))
    );
    expect(actual.sort((a, b) => a.id.localeCompare(b.id))).toEqual(imported);
  });

  it('fails the catalog request when a later page fails', async () => {
    mockCatalogQueries(rows, true);
    const res = mockRes();
    await getMasterDataCatalog({}, res);
    expect(res.statusCode).toBe(500);
    expect(res.jsonData.success).toBe(false);
    expect(res.jsonData.categories).toBeUndefined();
  });
});
