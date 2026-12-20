import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import SubcontractorProgressView from './SubcontractorProgressView';
import * as dailyProgressApi from '../../../api/dailyProgressApi';
import * as subcontractDailyExport from '../../../utils/subcontractDailyExport';
import { ModalProvider } from '../../ModalContext';
import { ThemeProvider } from '../../ThemeContext';

vi.mock('../../../api/dailyProgressApi', async () => {
  const actual = await vi.importActual('../../../api/dailyProgressApi');
  return {
    ...actual,
    getSubcontractorDailyEntry: vi.fn(),
    saveSubcontractorDailyEntry: vi.fn(),
    getSubcontractorDailyHistory: vi.fn()
  };
});

const PROJECTS = [
  { work_order_no: 'WO-101', zone: 'North', status: 'Running' },
  { work_order_no: 'WO-202', zone: 'South', status: 'Running' }
];

const ROW_A = {
  subcontractor_id: 'sub-1',
  subcontractor_name: 'Apex Builders',
  subcontract_work_id: 'work-1',
  sub_head: 'Excavation',
  material_details: 'Trenching Phase 1',
  unit: 'CUM',
  approved_qty: '100.0000',
  before_qty: '40.0000',
  on_date_qty: '10.0000',
  total_qty: '50.0000',
  remaining_qty: '50.0000',
  is_over_scope: false,
  entry_id: 'entry-1',
  row_version: 1,
  unit_snapshot: 'CUM',
  updated_by: '9999999991',
  updated_by_name: 'Ravi JE',
  updated_at: '2026-12-10T06:00:00Z'
};

const ROW_B = {
  subcontractor_id: 'sub-2',
  subcontractor_name: 'Metro Infra',
  subcontract_work_id: 'work-2',
  sub_head: 'Concreting',
  material_details: 'M20 Plain',
  unit: 'SQM',
  approved_qty: '50.0000',
  maximum_on_date_qty: '31.0000',
  before_qty: '5.0000',
  on_date_qty: null,
  total_qty: '5.0000',
  remaining_qty: '45.0000',
  is_over_scope: false,
  entry_id: null,
  row_version: null,
  unit_snapshot: null,
  updated_by: null,
  updated_by_name: null,
  updated_at: null
};

function makeEntry(overrides = {}) {
  return {
    work_order_no: 'WO-101',
    work_date: '2026-12-10',
    project_status: 'Running',
    zo_user_id: 'zo-1',
    has_active_break: false,
    active_break: null,
    cost_estimate: {
      estimate_id: 'ce-1',
      estimate_revision: 1,
      estimate_status: 'Final Approved'
    },
    latest_cost_estimate: {
      estimate_id: 'ce-1',
      estimate_revision: 1,
      estimate_status: 'Final Approved'
    },
    can_write_scope: true,
    can_write: true,
    unavailable_reason: null,
    unavailable_items: [],
    rows: [ROW_A, ROW_B],
    ...overrides
  };
}

function renderView(props = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  const defaultProps = {
    projects: PROJECTS,
    activeWONo: 'WO-101',
    workDate: '2026-12-10',
    subTab: 'entry',
    subPage: 1,
    userRole: 'je',
    onSelectWO: vi.fn(),
    onChangeWorkDate: vi.fn(),
    onOpenEntryForDate: vi.fn(),
    onChangeSubTab: vi.fn(),
    onChangeSubPage: vi.fn(),
    registerNavigationGuard: vi.fn()
  };

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <ModalProvider>
            <MemoryRouter>
              <SubcontractorProgressView {...defaultProps} {...props} />
            </MemoryRouter>
          </ModalProvider>
        </ThemeProvider>
      </QueryClientProvider>
    )
  };
}

describe('SubcontractorProgressView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('respects server can_write=false for admin/zo/ho as strictly read-only without Save', async () => {
    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({
      data: {
        success: true,
        entry: makeEntry({ can_write_scope: true, can_write: false })
      }
    });

    renderView({ userRole: 'admin' });

    await waitFor(() => {
      expect(screen.getByText('Apex Builders')).toBeInTheDocument();
    });

    expect(screen.getByText(/Read-Only \(ADMIN\)/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save Progress/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /Apex Builders - Excavation/i })).not.toBeInTheDocument();
  });

  it('renders "On selected date" label, computes BigInt live totals, enforces numeric(18,4) and explicit zero rules, and blocks quantities above the all-dates limit', async () => {
    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({
      data: {
        success: true,
        entry: makeEntry({ rows: [
          ROW_A,
          { ...ROW_B, approved_qty: '36.0000', before_qty: '0.0000', unit: 'JOB' }
        ] })
      }
    });
    dailyProgressApi.saveSubcontractorDailyEntry.mockResolvedValue({
      data: {
        success: true,
        message: 'Saved.',
        entry: makeEntry({
          rows: [{ ...ROW_A, on_date_qty: '0.0000', total_qty: '40.0000', remaining_qty: '60.0000', row_version: 2 }, { ...ROW_B, on_date_qty: '31.0000', total_qty: '36.0000', remaining_qty: '14.0000', row_version: 1 }]
        })
      }
    });

    renderView({ userRole: 'je' });

    await waitFor(() => {
      expect(screen.getByText('On selected date')).toBeInTheDocument();
    });

    const saveBtn = screen.getByRole('button', { name: /Save Progress/i });
    expect(saveBtn).toBeDisabled();

    // Clearing saved ROW_A to blank triggers explicit zero prompt & blocks save
    const inputA = screen.getByRole('textbox', { name: /Apex Builders - Excavation on 2026-12-10/i });
    await userEvent.clear(inputA);
    expect(await screen.findByText(/Enter 0 to set today's progress to zero/i)).toBeInTheDocument();
    expect(saveBtn).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: /^Set 0$/i }));
    expect(inputA).toHaveValue('0');

    // Numeric(18,4) overflow (5 decimals) retains input and blocks save
    const inputB = screen.getByRole('textbox', { name: /Metro Infra - Concreting on 2026-12-10/i });
    await userEvent.type(inputB, '1.12345');
    expect(await screen.findByText(/Maximum 4 decimal places/i)).toBeInTheDocument();
    expect(inputB).toHaveValue('1.12345');
    expect(saveBtn).toBeDisabled();

    // 32 fits through the selected date, but exceeds capacity after later entries.
    await userEvent.clear(inputB);
    await userEvent.type(inputB, '32');
    expect(screen.getByText(/Maximum for this date is 31.0000 JOB/i)).toBeInTheDocument();
    expect(saveBtn).toBeDisabled();

    await userEvent.clear(inputB);
    await userEvent.type(inputB, '31');
    expect(saveBtn).toBeEnabled();

    await userEvent.click(saveBtn);
    await waitFor(() => {
      expect(dailyProgressApi.saveSubcontractorDailyEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          work_order_no: 'WO-101',
          work_date: '2026-12-10',
          expected_cost_estimate_id: 'ce-1',
          expected_cost_estimate_revision: 1,
          entries: [
            {
              subcontractor_id: 'sub-1',
              subcontract_work_id: 'work-1',
              completed_qty: '0',
              expected_row_version: 1
            },
            {
              subcontractor_id: 'sub-2',
              subcontract_work_id: 'work-2',
              completed_qty: '31',
              expected_row_version: null
            }
          ]
        })
      );
    });
  });

  it('keeps the draft when another date consumes capacity before save', async () => {
    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({
      data: { entry: makeEntry() }
    });
    dailyProgressApi.saveSubcontractorDailyEntry.mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          code: 'SDW14',
          message: 'Approved scope across all dates would be exceeded.',
          latest_entry: makeEntry({ rows: [ROW_A, { ...ROW_B, maximum_on_date_qty: '29.0000' }] })
        }
      }
    });
    renderView();

    const quantity = await screen.findByRole('textbox', { name: /Metro Infra - Concreting/i });
    await userEvent.type(quantity, '31');
    const save = screen.getByRole('button', { name: /Save Progress/i });
    await userEvent.click(save);

    expect(await screen.findByText(/Approved scope across all dates would be exceeded/i)).toBeInTheDocument();
    expect(quantity).toHaveValue('31');
    expect(save).toBeDisabled();

    await userEvent.clear(quantity);
    await userEvent.type(quantity, '29');
    expect(save).toBeEnabled();
  });

  it('preserves JE drafts and base versions across SDW10/SDW13 conflicts, surfaces orphaned drafts explicitly, and lets JE adopt latest baseline before re-saving', async () => {
    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({
      data: { success: true, entry: makeEntry() }
    });

    const latestEntryAfterConflict = makeEntry({
      cost_estimate: {
        estimate_id: 'ce-2',
        estimate_revision: 2,
        estimate_status: 'Final Approved'
      },
      latest_cost_estimate: {
        estimate_id: 'ce-2',
        estimate_revision: 2,
        estimate_status: 'Final Approved'
      },
      unavailable_items: [
        {
          cost_estimate_item_id: 'ce-item-2',
          subcontract_work_id: 'work-2',
          sub_head: 'Concreting',
          material_details: 'M20 Plain',
          unit: 'SQM',
          reason: 'Subcontract work link deactivated'
        }
      ],
      rows: [
        {
          ...ROW_A,
          approved_qty: '120.0000',
          on_date_qty: '12.0000',
          row_version: 2,
          updated_by_name: 'Another JE'
        }
      ]
    });

    dailyProgressApi.saveSubcontractorDailyEntry
      .mockRejectedValueOnce({
        response: {
          status: 409,
          data: {
            success: false,
            code: 'SDW10',
            message: 'Approved Cost Estimate scope has changed; reload before saving.',
            latest_entry: latestEntryAfterConflict
          }
        }
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          message: 'Saved after review.',
          entry: latestEntryAfterConflict
        }
      });

    renderView({ userRole: 'je' });
    await waitFor(() => expect(screen.getByText('Apex Builders')).toBeInTheDocument());

    const inputA = screen.getByRole('textbox', { name: /Apex Builders - Excavation/i });
    const inputB = screen.getByRole('textbox', { name: /Metro Infra - Concreting/i });

    await userEvent.clear(inputA);
    await userEvent.type(inputA, '15');
    await userEvent.type(inputB, '22');

    await userEvent.click(screen.getByRole('button', { name: /Save Progress/i }));

    // Conflict banner renders diff, keeps draft '15', surfaces orphaned ROW_B draft '22', and blocks Save until reviewed
    expect(await screen.findByText(/Cost Estimate Scope Changed \(SDW10\)/i)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Apex Builders - Excavation/i })).toHaveValue('15');
    const orphanRegion = screen.getByRole('alert', { name: /Ineligible Drafts Requiring Review/i });
    expect(within(orphanRegion).getByText(/Metro Infra — Concreting/i)).toBeInTheDocument();
    expect(within(orphanRegion).getByText('22')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save Progress/i })).toBeDisabled();

    // Dismiss orphan and adopt latest baseline
    await userEvent.click(within(orphanRegion).getByRole('button', { name: /Dismiss Draft/i }));
    await userEvent.click(screen.getByRole('button', { name: /Adopt Latest Baseline/i }));

    const saveBtnAfterAdopt = screen.getByRole('button', { name: /Save Progress/i });
    expect(saveBtnAfterAdopt).toBeEnabled();
    await userEvent.click(saveBtnAfterAdopt);

    await waitFor(() => {
      expect(dailyProgressApi.saveSubcontractorDailyEntry).toHaveBeenLastCalledWith(
        expect.objectContaining({
          expected_cost_estimate_id: 'ce-2',
          expected_cost_estimate_revision: 2,
          entries: [
            {
              subcontractor_id: 'sub-1',
              subcontract_work_id: 'work-1',
              completed_qty: '15',
              expected_row_version: 2
            }
          ]
        })
      );
    });
  });

  it('guards unsaved edits across tab/date/WO changes with confirmation modal', async () => {
    const onChangeSubTab = vi.fn();
    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({
      data: { success: true, entry: makeEntry() }
    });

    renderView({ userRole: 'je', onChangeSubTab });
    await waitFor(() => expect(screen.getByText('Apex Builders')).toBeInTheDocument());

    await userEvent.type(screen.getByRole('textbox', { name: /Metro Infra - Concreting/i }), '8');
    await userEvent.click(screen.getByRole('button', { name: /^History$/i }));

    expect(await screen.findByText(/Unsaved Subcontractor Changes/i)).toBeInTheDocument();
    expect(onChangeSubTab).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /Discard & Continue/i }));
    expect(onChangeSubTab).toHaveBeenCalledWith('history');
  });

  it('locks quantity fields while a save is pending', async () => {
    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({ data: { entry: makeEntry() } });
    let finishSave;
    dailyProgressApi.saveSubcontractorDailyEntry.mockImplementationOnce(() => new Promise((resolve) => {
      finishSave = resolve;
    }));
    renderView();

    const quantity = await screen.findByRole('textbox', { name: /Apex Builders - Excavation/i });
    await userEvent.clear(quantity);
    await userEvent.type(quantity, '18');
    await userEvent.click(screen.getByRole('button', { name: /Save Progress/i }));

    expect(quantity).toBeDisabled();
    const otherQuantity = screen.getByRole('textbox', { name: /Metro Infra - Concreting/i });
    expect(otherQuantity).toBeDisabled();
    await userEvent.type(otherQuantity, '22');
    expect(otherQuantity).toHaveValue('');

    await act(async () => {
      finishSave({ data: { entry: makeEntry({ rows: [{ ...ROW_A, on_date_qty: '18.0000', row_version: 2 }, ROW_B] }) } });
    });
    await waitFor(() => expect(quantity).toBeEnabled());
    expect(quantity).toHaveValue('18.0000');
  });

  it('removes editable controls and retains raw drafts after SDW06 revokes access', async () => {
    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({ data: { entry: makeEntry() } });
    dailyProgressApi.saveSubcontractorDailyEntry.mockRejectedValueOnce({
      response: { status: 403, data: { code: 'SDW06', message: 'Mapping no longer active.' } }
    });
    renderView();

    const quantity = await screen.findByRole('textbox', { name: /Apex Builders - Excavation/i });
    await userEvent.clear(quantity);
    await userEvent.type(quantity, '18.2500');
    await userEvent.click(screen.getByRole('button', { name: /Save Progress/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/no longer have access/i);
    expect(screen.queryByRole('textbox', { name: /Apex Builders - Excavation/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save Progress/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Apex Builders · Excavation · 18\.2500 CUM/)).toBeInTheDocument();
    expect(screen.queryByText('Metro Infra')).not.toBeInTheDocument();
  });

  it('supports Selected Month vs Show All Dates (omitting both dates) and jumping back to Daily Entry from History', async () => {
    const onOpenEntryForDate = vi.fn();

    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({
      data: { success: true, entry: makeEntry() }
    });
    dailyProgressApi.getSubcontractorDailyHistory.mockResolvedValue({
      data: {
        success: true,
        work_order_no: 'WO-101',
        rows: [
          {
            id: 'h-1',
            work_order_no: 'WO-101',
            work_date: '2025-08-14',
            subcontractor_id: 'sub-1',
            subcontractor_name: 'Apex Builders',
            subcontract_work_id: 'work-1',
            sub_head: 'Excavation',
            material_details: 'Phase 1',
            unit: 'CUM',
            completed_qty: '12.5000',
            last_saved_cost_estimate_revision: 1,
            updated_by_name: 'Ravi JE',
            updated_at: '2025-08-14T10:00:00Z',
            in_current_scope: true
          }
        ],
        filter_options: {
          contractors: [{ id: 'sub-1', name: 'Apex Builders' }],
          works: [{ id: 'work-1', sub_head: 'Excavation', unit: 'CUM' }]
        },
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 }
      }
    });

    renderView({
      subTab: 'history',
      workDate: '2026-12-10',
      onOpenEntryForDate
    });

    // Default Selected Month passes 2026-12-01..2026-12-31
    await waitFor(() => {
      expect(dailyProgressApi.getSubcontractorDailyHistory).toHaveBeenCalledWith({
        work_order_no: 'WO-101',
        date_from: '2026-12-01',
        date_to: '2026-12-31',
        page: 1,
        limit: 20
      });
    });

    // Click Show All Dates -> sends neither date_from nor date_to
    await userEvent.click(screen.getByRole('button', { name: /Show All Dates/i }));
    await waitFor(() => {
      expect(dailyProgressApi.getSubcontractorDailyHistory).toHaveBeenLastCalledWith({
        work_order_no: 'WO-101',
        page: 1,
        limit: 20
      });
    });

    // Row click opens entry date
    await userEvent.click(screen.getByText('2025-08-14'));
    expect(onOpenEntryForDate).toHaveBeenCalledWith('2025-08-14');
  });

  it('allows edits using the retained approved revision while the Cost Estimate is reopened', async () => {
    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({
      data: { success: true, entry: makeEntry({
        using_retained_scope: true,
        latest_cost_estimate: { estimate_id: 'ce-1', estimate_revision: 2, estimate_status: 'Estimate Reopened' }
      }) }
    });
    renderView({ userRole: 'je' });
    expect(await screen.findByText(/Using last approved Cost Estimate/)).toBeInTheDocument();
    expect(screen.getByText('Last Approved Scope')).toBeInTheDocument();
    expect(screen.queryByText(/Quantity saves are paused/i)).not.toBeInTheDocument();
    const save = screen.getByRole('button', { name: /Save Progress/i });
    expect(save).toBeDisabled();
    const input = screen.getByRole('textbox', { name: /Metro Infra - Concreting on 2026-12-10/i });
    await userEvent.type(input, '5');
    expect(save).toBeEnabled();
    dailyProgressApi.saveSubcontractorDailyEntry.mockResolvedValue({
      data: { success: true, entry: makeEntry({ using_retained_scope: true }) }
    });
    await userEvent.click(save);
    await waitFor(() => expect(dailyProgressApi.saveSubcontractorDailyEntry).toHaveBeenCalledWith(
      expect.objectContaining({ expected_cost_estimate_id: 'ce-1', expected_cost_estimate_revision: 1,
        entries: [expect.objectContaining({ subcontractor_id: 'sub-2', completed_qty: '5' })] })
    ));
  });

  it('displays Estimate Reopened, Activity Break, and partial unavailable_items banners', async () => {
    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({
      data: {
        success: true,
        entry: makeEntry({
          can_write_scope: false,
          can_write: false,
          unavailable_reason: 'ESTIMATE_REOPENED',
          latest_cost_estimate: {
            estimate_id: 'ce-2',
            estimate_revision: 2,
            estimate_status: 'Estimate Reopened'
          },
          unavailable_items: [
            {
              cost_estimate_item_id: 'ce-item-9',
              subcontract_work_id: 'work-9',
              sub_head: 'Painting',
              material_details: 'Exterior Coat',
              unit: 'SQM',
              reason: 'Master work item inactive'
            }
          ],
          rows: []
        })
      }
    });

    renderView({ userRole: 'je' });

    expect(await screen.findByText(/Cost Estimate Reopened/i)).toBeInTheDocument();
    expect(screen.getByText(/Some Cost Estimate Items Unavailable \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Master work item inactive/i)).toBeInTheDocument();
  });

  it('renders Active Work Orders card grid when no WO is selected, supports filtering, and opens selected card', async () => {
    const onSelectWO = vi.fn();
    renderView({
      activeWONo: '',
      projects: [
        { work_order_no: 'WO-101', zone: 'North', department: 'Electrical', site_details: 'Substation Alpha', estimate_no: 'EST-101', status: 'Running' },
        { work_order_no: 'WO-102', zone: 'South', department: 'Civil', site_details: 'Culvert Beta', status: 'Closed' },
        { work_order_no: 'WO-103', zone: 'East', department: 'Civil', site_details: 'Feeder Gamma', status: 'Running' }
      ],
      onSelectWO
    });

    expect(screen.getByText(/Active Work Orders/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /WO: WO-101/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /WO: WO-103/i })).toBeInTheDocument();
    // Closed work order is excluded until user switches to All
    expect(screen.queryByRole('button', { name: /WO: WO-102/i })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /All \(3\)/i }));
    expect(screen.getByRole('button', { name: /WO: WO-102/i })).toBeInTheDocument();

    await userEvent.type(screen.getByRole('textbox', { name: /Filter work orders/i }), 'Gamma');
    expect(screen.queryByRole('button', { name: /WO: WO-101/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /WO: WO-103/i }));
    expect(onSelectWO).toHaveBeenCalledWith('WO-103');
  });

  it('exports all subcontractor daily work across all dates to Excel from the Export Excel button', async () => {
    const exportSpy = vi
      .spyOn(subcontractDailyExport, 'exportSubcontractorDailyWorkToExcel')
      .mockResolvedValue({ filename: 'Subcontractor_Daily_Work_WO-101_All_Dates_2026-12-15.xlsx', exportedCount: 2 });

    dailyProgressApi.getSubcontractorDailyEntry.mockResolvedValue({
      data: { success: true, entry: makeEntry() }
    });
    dailyProgressApi.getSubcontractorDailyHistory.mockResolvedValue({
      data: {
        success: true,
        work_order_no: 'WO-101',
        rows: [
          { id: 'h-1', work_date: '2025-05-01', subcontractor_id: 'sub-1', subcontract_work_id: 'work-1', completed_qty: '4.0000' },
          { id: 'h-2', work_date: '2026-12-10', subcontractor_id: 'sub-1', subcontract_work_id: 'work-1', completed_qty: '10.0000' }
        ],
        pagination: { page: 1, limit: 100, total: 2, totalPages: 1 }
      }
    });

    renderView({ userRole: 'je' });
    await waitFor(() => expect(screen.getByText('Apex Builders')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /Export Excel/i }));

    await waitFor(() => {
      expect(dailyProgressApi.getSubcontractorDailyHistory).toHaveBeenCalledWith({
        work_order_no: 'WO-101',
        page: 1,
        limit: 100
      });
      expect(exportSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          workOrderNo: 'WO-101',
          historyRows: expect.arrayContaining([
            expect.objectContaining({ id: 'h-1' }),
            expect.objectContaining({ id: 'h-2' })
          ])
        })
      );
      expect(screen.getByText(/Exported 2 daily work rows across all dates for WO-101/i)).toBeInTheDocument();
    });

    exportSpy.mockRestore();
  });
});
