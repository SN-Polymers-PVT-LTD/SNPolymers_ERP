import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, fireEvent, act } from '@testing-library/react';
import SubcontractorLedger from './SubcontractorLedger';
import {
  renderPage,
  describePageContract,
  mockApiScenario,
  withFakeTimers
} from '../test';
import authApi from '../api/authApi';

vi.mock('../api/authApi', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    interceptors: { response: { use: vi.fn() } }
  }
}));

describe('SubcontractorLedger Page', () => {
  describePageContract({
    title: 'SubcontractorLedger Page Contract',
    pageName: 'SubcontractorLedger',
    PageUnderContract: SubcontractorLedger,
    route: '/subcontractor-ledger',
    routePath: '/subcontractor-ledger',
    requiredRole: 'je',
    headingText: 'Subcontractor Ledger',
    emptyScenarioText: 'No subcontractor ledger records found.',
    actionControlText: 'Back to Requisitions',
    initialScenario: {
      subcontractorLedger: [
        {
          subcontractor_id: 'sub-1',
          subcontractor_name: 'Apex Infra Solutions',
          total_approved: 450000,
          total_reserved: 50000,
          total_paid: 200000,
          total_remaining: 200000,
          work_orders: [
            {
              work_order_no: 'WO-101',
              approved_scope: 450000,
              reserved: 50000,
              paid: 200000,
              remaining: 200000
            }
          ]
        }
      ]
    },
    emptyScenario: {
      subcontractorLedger: []
    }
  });

  it('renders contractor summary card and navigations', async () => {
    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: {
        subcontractorLedger: [
          {
            subcontractor_id: 'sub-1',
            subcontractor_name: 'Apex Infra Solutions',
            total_approved: 450000,
            total_reserved: 50000,
            total_paid: 200000,
            total_remaining: 200000,
            work_orders: [
              {
                work_order_no: 'WO-101',
                approved_scope: 450000,
                reserved: 50000,
                paid: 200000,
                remaining: 200000
              }
            ]
          }
        ]
      }
    });

    renderPage(<SubcontractorLedger />, {
      role: 'je',
      initialUrl: '/subcontractor-ledger',
      routePath: '/subcontractor-ledger',
    });

    await waitFor(() => {
      expect(screen.getByText('Apex Infra Solutions')).toBeInTheDocument();
    });

    expect(screen.getByText('← Back to Requisitions')).toBeInTheDocument();
  });
});

describe('SubcontractorLedger URL State, Aliases, Modals & Debounce', () => {
  const ledgerFixture = [
    {
      subcontractor_id: 'sub-1',
      subcontractor_name: 'Apex Infra Solutions',
      total_approved: 450000,
      total_reserved: 50000,
      total_paid: 200000,
      total_remaining: 200000,
      work_orders: [
        {
          work_order_no: 'WO-101',
          approved_scope: 450000,
          reserved: 50000,
          paid: 200000,
          remaining: 200000
        }
      ]
    }
  ];

  it('hydrates legacy search alias and writes canonical q while resetting page', async () => {
    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    const { readLocation } = renderPage(<SubcontractorLedger />, {
      role: 'je',
      initialUrl: '/subcontractor-ledger?search=Apex&page=3',
      routePath: '/subcontractor-ledger',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/Search contractor, work type, or WO/i)).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText(/Search contractor, work type, or WO/i);
    expect(searchInput).toHaveValue('Apex');

    fireEvent.change(searchInput, { target: { value: 'Delta' } });

    await waitFor(() => {
      const loc = readLocation();
      expect(loc).toContain('q=Delta');
      expect(loc).not.toContain('search=');
      expect(loc).not.toContain('page=3');
    });
  });

  it('preserves active filters, pagination, and unrelated parameters when opening and closing modal', async () => {
    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    const { readLocation } = renderPage(<SubcontractorLedger />, {
      role: 'je',
      initialUrl: '/subcontractor-ledger?wo=WO-101&q=Apex&page=2&source=bookmark&modal=entries&subcontractor_id=sub-1&modal_wo=WO-101',
      routePath: '/subcontractor-ledger',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    await waitFor(() => {
      expect(screen.getByTitle('Close')).toBeInTheDocument();
    });

    const closeBtn = screen.getByTitle('Close');
    fireEvent.click(closeBtn);

    await waitFor(() => {
      const loc = readLocation();
      expect(loc).not.toContain('modal=entries');
      expect(loc).toContain('wo=WO-101');
      expect(loc).toContain('q=Apex');
      expect(loc).toContain('page=2');
      expect(loc).toContain('source=bookmark');
    });
  });

  it('filter reset button removes managed filter keys while preserving unrelated query params', async () => {
    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    const { readLocation } = renderPage(<SubcontractorLedger />, {
      role: 'je',
      initialUrl: '/subcontractor-ledger?wo=WO-101&q=Apex&page=2&source=bookmark',
      routePath: '/subcontractor-ledger',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    const resetBtn = await screen.findByRole('button', { name: /Reset Filters/i });
    fireEvent.click(resetBtn);

    await waitFor(() => {
      const loc = readLocation();
      expect(loc).not.toContain('wo=WO-101');
      expect(loc).not.toContain('q=Apex');
      expect(loc).not.toContain('page=2');
      expect(loc).toContain('source=bookmark');
    });
  });

  it('handles invalid IDs and malformed modal payloads safely without crashing', async () => {
    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    renderPage(<SubcontractorLedger />, {
      role: 'je',
      initialUrl: '/subcontractor-ledger?modal=nonexistent_modal&subcontractor_id=&page=-99',
      routePath: '/subcontractor-ledger',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /Subcontractor Ledger/i })).toBeInTheDocument();
    });

    // Modal should stay closed and not render dialog
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/Ledger Entry Details/i)).not.toBeInTheDocument();
  });

  it('debounces search input by 300ms using withFakeTimers', async () => {
    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    await withFakeTimers(async ({ advanceTimers }) => {
      const { readLocation } = renderPage(<SubcontractorLedger />, {
        role: 'je',
        initialUrl: '/subcontractor-ledger',
        routePath: '/subcontractor-ledger',
        overrides: { subcontractorLedger: ledgerFixture }
      });

      const searchInput = screen.getByPlaceholderText(/Search contractor, work type, or WO/i);
      fireEvent.change(searchInput, { target: { value: 'Buildcon' } });

      // Before 300ms, URL should not have updated
      await act(async () => {
        advanceTimers(150);
      });
      expect(readLocation()).not.toContain('q=Buildcon');

      // At 300ms, debounce fires and updates URL
      await act(async () => {
        advanceTimers(160);
      });
      expect(readLocation()).toContain('q=Buildcon');
    });
  });

  it('persists only final typed value when typing rapidly before debounce expiry', async () => {
    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    await withFakeTimers(async ({ advanceTimers }) => {
      const { readLocation } = renderPage(<SubcontractorLedger />, {
        role: 'je',
        initialUrl: '/subcontractor-ledger',
        routePath: '/subcontractor-ledger',
        overrides: { subcontractorLedger: ledgerFixture }
      });

      const searchInput = screen.getByPlaceholderText(/Search contractor, work type, or WO/i);
      fireEvent.change(searchInput, { target: { value: 'B' } });
      await act(async () => { advanceTimers(100); });
      fireEvent.change(searchInput, { target: { value: 'Build' } });
      await act(async () => { advanceTimers(100); });
      fireEvent.change(searchInput, { target: { value: 'Buildcon' } });

      // Before 300ms after last stroke
      expect(readLocation()).not.toContain('q=');

      await act(async () => { advanceTimers(310); });
      const loc = readLocation();
      expect(loc).toContain('q=Buildcon');
      expect(loc).not.toContain('q=Build&');
      expect(loc).not.toContain('q=B&');
    });
  });

  it('cancels pending debounce when input is cleared before expiry', async () => {
    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    await withFakeTimers(async ({ advanceTimers }) => {
      const { readLocation } = renderPage(<SubcontractorLedger />, {
        role: 'je',
        initialUrl: '/subcontractor-ledger',
        routePath: '/subcontractor-ledger',
        overrides: { subcontractorLedger: ledgerFixture }
      });

      const searchInput = screen.getByPlaceholderText(/Search contractor, work type, or WO/i);
      fireEvent.change(searchInput, { target: { value: 'Temporary' } });
      await act(async () => { advanceTimers(150); });

      // Clear before expiry
      fireEvent.change(searchInput, { target: { value: '' } });
      await act(async () => { advanceTimers(310); });

      expect(readLocation()).not.toContain('q=Temporary');
    });
  });

  it('safely handles unmount before debounce expiry without error', async () => {
    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: { subcontractorLedger: ledgerFixture }
    });

    await withFakeTimers(async ({ advanceTimers }) => {
      const { unmount } = renderPage(<SubcontractorLedger />, {
        role: 'je',
        initialUrl: '/subcontractor-ledger',
        routePath: '/subcontractor-ledger',
        overrides: { subcontractorLedger: ledgerFixture }
      });

      const searchInput = screen.getByPlaceholderText(/Search contractor, work type, or WO/i);
      fireEvent.change(searchInput, { target: { value: 'UnmountingSoon' } });

      unmount();

      // Advancing timers should not throw an uncaught error
      await act(async () => {
        advanceTimers(400);
      });
    });
  });

  it('displays individual work items on multi-work requisitions and renders REQUISITION_RELEASE accurately in transaction modal', async () => {
    const multiWorkRequisitions = [
      {
        requisition_id: 'req-multi-1',
        requisition_no: 'REQ_MULTI_123',
        work_order_no: 'SK_GAN_201',
        material_main_head: 'Sub Contractor',
        material_sub_head: 'Multiple subcontract works',
        material_details: '2 subcontract work items',
        subcontractor_id: 'sub-1',
        subcontractor_name: 'Apex Infra Solutions',
        subcontractor: { id: 'sub-1', subcontractor_name: 'Apex Infra Solutions' },
        work_lines: [
          {
            id: 'wl-1',
            subcontract_work_id: 'work-1',
            requested_amount: 8000,
            approved_amount: 7000,
            subcontract_work_master: { sub_head: 'Building', material_details: 'Construction Work', unit: 'Job' }
          },
          {
            id: 'wl-2',
            subcontract_work_id: 'work-2',
            requested_amount: 4000,
            approved_amount: 4000,
            subcontract_work_master: { sub_head: 'CPVC Pipe Plumbing', material_details: 'CPVC Pipe Line Work', unit: 'Job' }
          }
        ],
        requisition_amount: 12000,
        approved_amount: 11000,
        requisition_status: 'Approved',
        payment_status: 'PENDING',
        payment_destination: 'HEAD_OFFICE',
        requester_name: 'JE Alpha',
        created_at: '2026-12-15T10:00:00Z'
      }
    ];

    const entriesFixture = [
      {
        ledger_id: 'entry-pay-1',
        transaction_type: 'REQUISITION_PAYMENT',
        requisition_no: 'REQ_MULTI_123',
        remarks: 'Paid tranche 1',
        debit_amount: 7000,
        credit_amount: 0,
        amount: -7000,
        cumulative_paid: 7000,
        created_by_name: 'HO User',
        created_at: '2026-12-15T11:00:00Z'
      },
      {
        ledger_id: 'entry-rel-1',
        transaction_type: 'REQUISITION_RELEASE',
        requisition_no: 'REQ_MULTI_123',
        remarks: 'Released remaining reservation',
        debit_amount: 0,
        credit_amount: 4000,
        amount: 4000,
        cumulative_paid: 7000,
        created_by_name: 'HO User',
        created_at: '2026-12-16T11:00:00Z'
      }
    ];

    const ledgerWithWorks = [
      {
        ...ledgerFixture[0],
        scopes: [
          {
            work_order_no: 'WO-101',
            department: 'PWD',
            works: [
              {
                subcontract_work_id: 'work-1',
                sub_head: 'Building',
                material_details: 'Construction Work',
                approved_scope: 450000,
                reserved: 50000,
                paid: 200000,
                remaining: 200000
              }
            ]
          }
        ]
      }
    ];

    const scenarioOverrides = {
      subcontractorLedger: ledgerWithWorks,
      subcontractorRequisitions: multiWorkRequisitions,
      subcontractorLedgerEntries: entriesFixture
    };

    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: scenarioOverrides
    });

    renderPage(<SubcontractorLedger />, {
      role: 'je',
      initialUrl: '/subcontractor-ledger',
      routePath: '/subcontractor-ledger',
      overrides: scenarioOverrides
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Requisitions by Contractor' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Requisitions by Contractor' }));

    await waitFor(() => {
      expect(screen.getByText('REQ_MULTI_123')).toBeInTheDocument();
    });

    expect(screen.getByText('Building — Construction Work')).toBeInTheDocument();
    expect(screen.getByText('CPVC Pipe Plumbing — CPVC Pipe Line Work')).toBeInTheDocument();
    expect(screen.queryByText('2 subcontract work items')).not.toBeInTheDocument();

    // Switch back to Contractor Ledger, expand contractor, and open View Transactions modal
    fireEvent.click(screen.getByRole('button', { name: 'Contractor Ledger' }));
    await waitFor(() => {
      expect(screen.getByText('Apex Infra Solutions')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Apex Infra Solutions'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'View Transactions' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'View Transactions' }));
    await waitFor(() => {
      expect(screen.getByText('Paid tranche 1')).toBeInTheDocument();
    });

    expect(screen.getByText('+₹ 7,000.00')).toBeInTheDocument();
    expect(screen.getByText('Released ₹ 4,000.00')).toBeInTheDocument();
    expect(screen.queryByText('+₹ 4,000.00')).not.toBeInTheDocument();
  });
});
