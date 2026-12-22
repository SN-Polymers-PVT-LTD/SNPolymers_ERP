import { afterEach, describe, expect, it, vi } from 'vitest';

const { supabase } = require('../../../src/db/supabase');
const { getMaterials } = require('../../../src/controllers/materials.controller');

describe('Material Master pagination', () => {
  afterEach(() => vi.restoreAllMocks());

  it('uses stable ordering and returns the final page with the existing visibility rules', async () => {
    const materials = Array.from({ length: 63 }, (_, index) => ({ id: index }));
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: materials, count: 2063, error: null })
    };
    vi.spyOn(supabase, 'from').mockReturnValue(query);
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };

    await getMaterials({
      query: { page: '3', limit: '1000', sortBy: 'Material_Details', sortOrder: 'desc' },
      user: { role: 'je' }
    }, res);

    expect(query.eq).toHaveBeenCalledWith('is_active', true);
    expect(query.order.mock.calls).toEqual([
      ['Material_Details', { ascending: false }],
      ['id', { ascending: true }]
    ]);
    expect(query.range).toHaveBeenCalledWith(2000, 2999);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      materials,
      pagination: { totalItems: 2063, page: 3, limit: 1000, totalPages: 3 }
    });
  });
});
