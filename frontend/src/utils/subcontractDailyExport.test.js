import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  exportSubcontractorDailyWorkToExcel,
  fetchAllSubcontractorDailyHistory
} from './subcontractDailyExport';

const writeFileSpy = vi.fn();
const sheetAppendSpy = vi.fn();
const aoaToSheetSpy = vi.fn((aoa) => ({ aoa }));

vi.mock('xlsx', () => ({
  utils: {
    book_new: () => ({ SheetNames: [], Sheets: {} }),
    aoa_to_sheet: (...args) => aoaToSheetSpy(...args),
    book_append_sheet: (...args) => sheetAppendSpy(...args)
  },
  writeFile: (...args) => writeFileSpy(...args)
}));

describe('subcontractDailyExport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches all history pages across all dates with date bounds omitted and deduplicates rows', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          rows: [{ id: 'r-1', work_date: '2026-12-10' }],
          pagination: { page: 1, totalPages: 2, total: 2 }
        }
      })
      .mockResolvedValueOnce({
        data: {
          rows: [{ id: 'r-2', work_date: '2025-05-01' }],
          pagination: { page: 2, totalPages: 2, total: 2 }
        }
      });

    const rows = await fetchAllSubcontractorDailyHistory(fetchPage, 'WO-101');

    expect(fetchPage).toHaveBeenNthCalledWith(1, { work_order_no: 'WO-101', page: 1, limit: 100 });
    expect(fetchPage).toHaveBeenNthCalledWith(2, { work_order_no: 'WO-101', page: 2, limit: 100 });
    expect(rows).toHaveLength(2);
  });

  it('throws if pagination total indicates rows changed during multi-page fetch', async () => {
    const fetchPage = vi.fn().mockResolvedValue({
      data: {
        rows: [{ id: 'r-1' }],
        pagination: { page: 1, totalPages: 1, total: 3 }
      }
    });

    await expect(fetchAllSubcontractorDailyHistory(fetchPage, 'WO-101')).rejects.toThrow(
      /changed during export/i
    );
  });

  it('generates workbook with Daily Work Entries (chronological) and Summary sheets across all dates', async () => {
    const result = await exportSubcontractorDailyWorkToExcel({
      workOrderNo: 'SK_GAN_201',
      historyRows: [
        {
          id: 'e-2',
          work_order_no: 'SK_GAN_201',
          work_date: '2026-12-13',
          subcontractor_id: 'sub-a',
          subcontractor_name: 'subcontractor A',
          subcontract_work_id: 'work-1',
          sub_head: 'CPVC Pipe Line Work',
          material_details: 'CPVC Pipe Plumbing',
          unit: 'JOB',
          completed_qty: '10.2500',
          in_current_scope: true,
          current_approved_qty: '36.0000',
          last_saved_cost_estimate_revision: 1,
          updated_by_name: 'JE_1',
          updated_at: '2026-12-13T10:00:00Z'
        },
        {
          id: 'e-1',
          work_order_no: 'SK_GAN_201',
          work_date: '2025-11-02',
          subcontractor_id: 'sub-a',
          subcontractor_name: 'subcontractor A',
          subcontract_work_id: 'work-1',
          sub_head: 'CPVC Pipe Line Work',
          material_details: 'CPVC Pipe Plumbing',
          unit: 'JOB',
          completed_qty: '5.5000',
          in_current_scope: true,
          current_approved_qty: '36.0000',
          last_saved_cost_estimate_revision: 1,
          updated_by_name: 'JE_1',
          updated_at: '2025-11-02T09:00:00Z'
        }
      ],
      entryContext: {
        project_status: 'Running',
        cost_estimate: { estimate_revision: 1, estimate_status: 'Final Approved' },
        rows: [
          {
            subcontractor_id: 'sub-a',
            subcontractor_name: 'subcontractor A',
            subcontract_work_id: 'work-2',
            sub_head: 'Construction Work',
            material_details: 'Building',
            unit: 'JOB',
            approved_qty: '12.0000'
          }
        ]
      }
    });

    expect(result.exportedCount).toBe(2);
    expect(sheetAppendSpy).toHaveBeenCalledTimes(2);
    expect(sheetAppendSpy.mock.calls[0][2]).toBe('Daily Work Entries');
    expect(sheetAppendSpy.mock.calls[1][2]).toBe('Summary');

    // Sorted chronologically: 2025-11-02 comes before 2026-12-13
    const entriesAoa = aoaToSheetSpy.mock.calls[0][0];
    expect(entriesAoa[1][2]).toBe('2025-11-02');
    expect(entriesAoa[2][2]).toBe('2026-12-13');

    // Summary cumulative total for CPVC Pipe Line Work = 5.5 + 10.25 = 15.75, Remaining = 20.25
    const summaryAoa = aoaToSheetSpy.mock.calls[1][0];
    const cpvcSummaryRow = summaryAoa.find((r) => r[1] === 'CPVC Pipe Line Work');
    expect(cpvcSummaryRow[6]).toBe(15.75);
    expect(cpvcSummaryRow[7]).toBe(20.25);

    expect(writeFileSpy).toHaveBeenCalledTimes(1);
    expect(writeFileSpy.mock.calls[0][1]).toMatch(/^Subcontractor_Daily_Work_SK_GAN_201_All_Dates_\d{4}-\d{2}-\d{2}\.xlsx$/);
  });
});

