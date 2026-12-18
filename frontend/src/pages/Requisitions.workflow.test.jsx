import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import Requisitions from './Requisitions';
import {
  renderPage,
  createDeferred,
  interceptApiCall,
  assertApiCalledWith
} from '../test';
import {
  requisitionsFixture,
  estimatesFixture,
  indianBanksFixture
} from '../test/fixtures/domainFixtures';
import authApi from '../api/authApi';

vi.mock('../api/authApi');

describe('Requisitions Workflow Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function fillJeRequisitionForm(materialHead = 'Electrical') {
    fireEvent.click(await screen.findByRole('button', { name: /New Requisition/i }));
    const modal = (await screen.findByRole('heading', { name: /Create Requisition/i })).closest('.glass-panel');
    fireEvent.click(within(modal).getByRole('button', { name: /Next Step/i }));
    fireEvent.change(within(modal).getByLabelText(/Work Order No/i), { target: { value: 'WO-101' } });
    fireEvent.click(within(modal).getByRole('button', { name: /Next Step/i }));
    fireEvent.change(within(modal).getByPlaceholderText('e.g. REQ-WO-001'), { target: { value: 'REQ-WO-99' } });
    await waitFor(() => expect(within(modal).getByLabelText(/Material Main Head/i).options.length).toBeGreaterThan(1));
    fireEvent.change(within(modal).getByLabelText(/Material Main Head/i), { target: { value: materialHead } });
    const upload = modal.querySelector('input[type="file"]');
    fireEvent.change(upload, { target: { files: [new File(['%PDF-1.4'], 'REQ-WO-99.pdf', { type: 'application/pdf' })] } });
    await within(modal).findByText('REQ-WO-99.pdf');
    fireEvent.change(within(modal).getByPlaceholderText('0.00'), { target: { value: '15000' } });
    fireEvent.change(within(modal).getByPlaceholderText(/Enter payee/i), { target: { value: 'Test Contractor' } });
    fireEvent.change(within(modal).getByPlaceholderText(/Enter bank account no/i), { target: { value: '123456789012' } });
    fireEvent.change(within(modal).getByPlaceholderText('e.g. SBIN0001234'), { target: { value: 'SBIN0001234' } });
    await waitFor(() => expect(within(modal).getByLabelText(/Indian Banks/i).options.length).toBeGreaterThan(1));
    fireEvent.change(within(modal).getByLabelText(/Indian Banks/i), { target: { value: 'bank-01' } });
    return modal;
  }

  it('JE creates a requisition, keeps the URL, and refreshes the list; a rejected retry stays editable', async () => {
    let listFetches = 0;
    const { readLocation } = renderPage(<Requisitions />, {
      role: 'je',
      initialUrl: '/requisitions?tab=pending&unrelated=keep',
      overrides: {
        '/estimates/est-cost-1': { success: true, items: estimatesFixture[0].items },
        '/estimates': { success: true, estimates: [estimatesFixture[0]] },
        '/requisitions/indian-banks': { success: true, indianBanks: indianBanksFixture },
        '/requisitions/capacity': { success: true, mainHeadEstimate: 500000, cumulativeApproved: 100000, remainingCapacity: 400000 },
        '/requisitions': (url) => {
          if (url === '/requisitions') {
            listFetches += 1;
            const rows = listFetches > 1 ? [{ ...requisitionsFixture[0], requisition_no: 'REQ-WO-99' }] : requisitionsFixture;
            return { success: true, requisitions: rows, data: rows };
          }
          return undefined;
        }
      }
    });
    const deferred = createDeferred();
    const createCall = interceptApiCall(authApi, 'post', (url) => url === '/requisitions', { deferred });
    const uploadCall = interceptApiCall(authApi, 'post', '/requisitions/upload/requisition-pdf', {
      response: { storagePath: 'test/path.pdf', attachmentId: 'attachment-99', signedUrl: 'https://example.test/path.pdf' }
    });
    const modal = await fillJeRequisitionForm();
    expect(uploadCall.calls).toHaveLength(1);
    fireEvent.submit(modal.querySelector('#requisition-creation-form'));
    expect(createCall.calls).toHaveLength(1);
    await waitFor(() => expect(within(modal).getByRole('button', { name: /Save Requisition/i })).toBeDisabled());
    assertApiCalledWith(createCall, {
      url: '/requisitions',
      partialBody: {
        work_order_no: 'WO-101', requisition_no: 'REQ-WO-99', material_main_head: 'Electrical',
        requisition_pdf_attachment_id: 'attachment-99', requisition_amount: 15000,
        beneficiary_name: 'Test Contractor', beneficiary_ac_no: '123456789012',
        beneficiary_ifsc: 'SBIN0001234', beneficiary_bank_id: 'bank-01'
      }
    });
    const error = new Error('Requisition rejected');
    error.response = { data: { message: 'Requisition rejected' } };
    await act(async () => { deferred.reject(error); });
    expect(within(modal).getByText('Requisition rejected')).toBeInTheDocument();
    expect(within(modal).getByRole('button', { name: /Save Requisition/i })).toBeEnabled();
    expect(readLocation()).toContain('unrelated=keep');
    expect(readLocation()).toContain('create=true');
    expect(listFetches).toBe(1);

    createCall.restore();
    const retry = interceptApiCall(authApi, 'post', (url) => url === '/requisitions', { response: { success: true } });
    fireEvent.submit(modal.querySelector('#requisition-creation-form'));
    await waitFor(() => {
      expect(retry.calls).toHaveLength(1);
      expect(screen.getByText(/REQ-WO-99 submitted successfully/i)).toBeInTheDocument();
      expect(listFetches).toBeGreaterThan(1);
    });
    await waitFor(() => {
      expect(modal).not.toBeInTheDocument();
      expect(readLocation()).toContain('unrelated=keep');
      expect(readLocation()).not.toContain('create=');
    });
  });

  it.each([
    ['shows logged period progress and submits the single-work measurement', false],
    ['submits checked subcontract works as one requisition', true]
  ])('%s', async (_description, combined) => {
    const estimate = estimatesFixture[0];
    renderPage(<Requisitions />, {
      role: 'je',
      overrides: {
        '/estimates/est-cost-1': { success: true, items: [{ ...estimate.items[0], material_main_head: 'Sub Contractor' }] },
        '/estimates': { success: true, estimates: [estimate] },
        '/requisitions/indian-banks': { success: true, indianBanks: indianBanksFixture },
        '/requisitions/subcontractor-ledger': { success: true, contractors: [{
          subcontractor_id: 'contractor-1', subcontractor_name: 'Pipeline Contractor',
          scopes: [{ work_order_no: 'WO-101', works: [{
            subcontract_work_id: 'work-1', sub_head: 'Pipeline', material_details: 'Laying', unit: 'm'
          }, { subcontract_work_id: 'work-2', sub_head: 'Chamber', material_details: 'Construction', unit: 'Job' }] }]
        }] },
        '/requisitions/subcontract-finance-capacity': { success: true, capacity: { effective_available_capacity: 400000 } },
        '/requisitions/subcontract-work-context': { success: true, progress: {
          unit: 'm', approved_qty: '36.0000', total_logged_qty: '16.0000', period_logged_qty: '5.0000',
          effective_unit_rate: '125.00', total_logged_value: '2000.00', period_logged_value: '625.00'
        } }
      }
    });
    interceptApiCall(authApi, 'post', '/requisitions/upload/requisition-pdf', {
      response: { storagePath: 'test/path.pdf', attachmentId: 'attachment-99', signedUrl: 'https://example.test/path.pdf' }
    });
    const create = interceptApiCall(authApi, 'post', (url) => url === '/requisitions', { response: { success: true } });
    const modal = await fillJeRequisitionForm('Sub Contractor');
    await within(modal).findByRole('option', { name: 'Pipeline Contractor' });
    fireEvent.change(within(modal).getByRole('combobox', { name: /^Subcontractor/ }), { target: { value: 'contractor-1' } });
    fireEvent.click(within(modal).getByRole('checkbox', { name: /Pipeline.*Laying/ }));
    fireEvent.change(await within(modal).findByLabelText('Work period from'), { target: { value: '2025-12-01' } });
    fireEvent.change(within(modal).getByLabelText('Work period to'), { target: { value: '2025-12-15' } });
    if (combined) {
      fireEvent.click(within(modal).getByRole('checkbox', { name: /Chamber.*Construction/ }));
      expect(await within(modal).findAllByText('Effective available for this work')).toHaveLength(2);
      await waitFor(() => expect(within(modal).getAllByText('Effective available for this work')
        .map((label) => label.textContent)).toEqual(Array(2).fill(expect.stringMatching(/₹\s*4,00,000\.00/))));
      const pipeline = await within(modal).findByRole('region', { name: 'Pipeline · Laying' });
      const chamber = await within(modal).findByRole('region', { name: 'Chamber · Construction' });
      expect(within(pipeline).getByText('₹625.00')).toBeInTheDocument();
      fireEvent.change(within(modal).getByRole('textbox', { name: /Claimed quantity for Pipeline/ }), {
        target: { value: '4' }
      });
      expect(within(modal).getByText(/Indicative claimed value ₹\s*500\.00/)).toBeInTheDocument();
      expect(within(chamber).getByText('5.00 m')).toBeInTheDocument();
      expect(within(modal).queryByRole('region', { name: 'Logged work progress' })).not.toBeInTheDocument();
      fireEvent.change(within(modal).getByLabelText(/Requested amount for Pipeline/), { target: { value: '200' } });
      fireEvent.change(within(modal).getByLabelText(/Requested amount for Chamber/), { target: { value: '100' } });
      fireEvent.submit(modal.querySelector('#requisition-creation-form'));
      assertApiCalledWith(create, {
        url: '/requisitions',
        partialBody: {
          requisition_amount: 300, subcontractor_id: 'contractor-1',
          work_period_from: '2025-12-01', work_period_to: '2025-12-15',
          work_lines: [
            { subcontract_work_id: 'work-1', requested_amount: '200', claimed_work_qty: '4' },
            { subcontract_work_id: 'work-2', requested_amount: '100' }
          ]
        }
      });
      return;
    }
    fireEvent.change(within(modal).getByLabelText('Claimed quantity'), { target: { value: '0' } });
    expect(await within(modal).findByText('5.00 m')).toBeInTheDocument();
    expect(within(modal).getByText('₹125.00 / m')).toBeInTheDocument();
    expect(within(modal).getByText('₹625.00')).toBeInTheDocument();
    expect(within(modal).getByText('₹2,000.00')).toBeInTheDocument();
    const claimed = within(modal).getByLabelText('Claimed quantity');
    fireEvent.change(claimed, { target: { value: '5.0000' } });
    expect(within(modal).queryByText(/Claimed quantity exceeds/)).not.toBeInTheDocument();
    fireEvent.change(claimed, { target: { value: '5.0001' } });
    expect(within(modal).getByText('Claimed quantity exceeds the 5 m logged for the selected dates.')).toBeInTheDocument();
    fireEvent.submit(modal.querySelector('#requisition-creation-form'));
    assertApiCalledWith(create, {
      url: '/requisitions',
      partialBody: {
        work_period_from: '2025-12-01', work_period_to: '2025-12-15', claimed_work_qty: '5.0001',
        subcontractor_id: 'contractor-1', subcontract_work_id: 'work-1'
      }
    });
  });

  it('shows the submitted measurement in workflow review and requisition details', async () => {
    const requisition = {
      ...requisitionsFixture[0], material_main_head: 'Sub Contractor',
      subcontract_measurement: {
        unit: 'm', work_period_from: '2025-12-01', work_period_to: '2025-12-15',
        claimed_work_qty: '3.1255', period_logged_qty: '4.0000', total_logged_qty: '7.0000',
        approved_qty: '36.0000', cost_estimate_revision: 2, captured_at: '2025-12-15T10:00:00Z'
      }
    };
    renderPage(<Requisitions />, {
      role: 'zo',
      overrides: {
        '/requisitions/req-501': { success: true, requisition },
        '/requisitions': (url) => url === '/requisitions' ? { success: true, requisitions: [requisition] } : undefined
      }
    });

    fireEvent.click(await screen.findByRole('button', { name: /Take Action/i }));
    const review = await screen.findByRole('region', { name: 'Submitted measurement' });
    expect(within(review).getByText('3.1255 m')).toBeInTheDocument();
    expect(within(review).getByText('7.00 m')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Close'));

    fireEvent.click(await screen.findByRole('button', { name: /View Details/i }));
    const details = await screen.findByRole('region', { name: 'Submitted measurement' });
    expect(within(details).getByText('2025-12-01 to 2025-12-15')).toBeInTheDocument();
    expect(within(details).getByText('4.00 m')).toBeInTheDocument();
  });

  it('shows the assigned ZO balance once alongside individual work capacities', async () => {
    const requisition = {
      ...requisitionsFixture[0], material_main_head: 'Sub Contractor',
      subcontractor_id: 'contractor-1', subcontract_work_id: 'work-1', zo_user_id: 'zo-1',
      subcontract_measurement: { unit: 'm', claimed_work_qty: '3.1255', captured_at: '2025-12-15T10:00:00Z' }
    };
    renderPage(<Requisitions />, {
      role: 'zo',
      overrides: {
        zonalBalances: [
          { zo_user_id: 'zo-other', available_balance: 9876 },
          { zo_user_id: 'zo-1', available_balance: 1234 }
        ],
        '/requisitions/req-501': { success: true, requisition },
        '/requisitions': (url) => url === '/requisitions' ? { success: true, requisitions: [requisition] } : undefined
      }
    });
    const deferred = createDeferred();
    interceptApiCall(authApi, 'get', '/requisitions/req-501/subcontract-review', { deferred });
    fireEvent.click(await screen.findByRole('button', { name: /Take Action/i }));
    expect(screen.queryByRole('region', { name: 'Submitted measurement' })).not.toBeInTheDocument();
    await act(async () => deferred.resolve({ data: { success: true, work_lines: [
          { id: 'line-1', requested_amount: 200, capacity: { effective_available_capacity: 500 },
            subcontract_work_master: { sub_head: 'Pipeline' } },
          { id: 'line-2', requested_amount: 100, capacity: { effective_available_capacity: 400 },
            subcontract_work_master: { sub_head: 'Chamber' } }
        ] } }));
    expect(screen.queryByText('3.1255 m')).not.toBeInTheDocument();
    await screen.findByRole('textbox', { name: /Approve Pipeline/ });
    expect(screen.getAllByText('Zonal Office Available Balance:')).toHaveLength(1);
    expect(screen.getByText(/₹\s*1,234\.00/)).toBeInTheDocument();
    expect(screen.queryByText(/₹\s*9,876\.00/)).not.toBeInTheDocument();
    expect(screen.getByText(/Effective available capacity ₹\s*500\.00/i)).toBeInTheDocument();
    expect(screen.getByText(/Effective available capacity ₹\s*400\.00/i)).toBeInTheDocument();
  });

  it('displays actual subcontractor name and individual work items on multi-work Requisition Details', async () => {
    const requisition = {
      ...requisitionsFixture[0],
      material_main_head: 'Sub Contractor',
      material_sub_head: 'Multiple subcontract works',
      material_details: '2 subcontract work items',
      subcontractor_id: 'contractor-1',
      subcontractor_name: 'subcontractor A',
      beneficiary_name: 'shreyan ghosh',
      beneficiary_ac_no: '234230283493808843',
      beneficiary_ifsc: 'HDFC0000012',
      beneficiary_bank_name: 'HDFC Bank',
      bank_details: 'shreyan ghosh | A/C: 234230283493808843 | IFSC: HDFC0000012 | Bank: HDFC Bank',
      work_lines: [
        {
          id: 'line-1',
          requested_amount: 5000,
          subcontract_work_master: { sub_head: 'Construction Work', material_details: 'Building', unit: 'JOB' },
          measurement: null
        },
        {
          id: 'line-2',
          requested_amount: 7000,
          subcontract_work_master: { sub_head: 'CPVC Pipe Line Work', material_details: 'CPVC Pipe Plumbing', unit: 'JOB' },
          measurement: null
        }
      ]
    };
    renderPage(<Requisitions />, {
      role: 'zo',
      overrides: {
        '/requisitions/req-501': { success: true, requisition },
        '/requisitions': (url) => (url === '/requisitions' ? { success: true, requisitions: [requisition] } : undefined)
      }
    });

    fireEvent.click(await screen.findByRole('button', { name: /View Details/i }));

    expect(await screen.findByText('subcontractor A')).toBeInTheDocument();
    expect(screen.getByText('Subcontract Works (2)')).toBeInTheDocument();
    expect(screen.getByText('Construction Work, CPVC Pipe Line Work')).toBeInTheDocument();
    expect(screen.getByText('Building (JOB)')).toBeInTheDocument();
    expect(screen.queryByText('2 subcontract work items')).not.toBeInTheDocument();
    expect(screen.getByText('HDFC0000012')).toBeInTheDocument();
    expect(screen.queryByText('Bank Details')).not.toBeInTheDocument();
  });

  it('shows canonical subcontract finance capacity, live progress, and advisory consumption warning in ActionModal', async () => {
    const requisition = {
      ...requisitionsFixture[0],
      requisition_amount: 1500,
      material_main_head: 'Sub Contractor',
      subcontractor_id: 'contractor-1',
      subcontract_work_id: 'work-1',
      subcontract_measurement: {
        unit: 'm',
        work_period_from: '2025-12-01',
        work_period_to: '2025-12-15',
        claimed_work_qty: '5.0000',
        period_logged_qty: '5.0000',
        total_logged_qty: '10.0000',
        approved_qty: '36.0000',
        cost_estimate_revision: 2,
        captured_at: '2025-12-15T10:00:00Z'
      }
    };

    const getSpy = vi.spyOn(authApi, 'get');
    renderPage(<Requisitions />, {
      role: 'zo',
      overrides: {
        '/requisitions/req-501/subcontract-review': {
          success: true,
          capacity: {
            approved_capacity: 4500,
            reserved_amount: 200,
            paid_or_settled_amount: 600,
            consumed_amount: 800,
            available_contractor_capacity: 3900,
            available_cost_estimate_capacity: 3800,
            effective_available_capacity: 3700
          },
          progress: {
            unit: 'm',
            approved_qty: '36.0000',
            total_logged_qty: '10.0000',
            period_logged_qty: '3.0000',
            effective_unit_rate: '100.00',
            total_logged_value: '1000.00',
            period_logged_value: '300.00'
          }
        },
        '/requisitions/req-501': { success: true, requisition },
        '/requisitions': (url) => (url === '/requisitions' ? { success: true, requisitions: [requisition] } : undefined)
      }
    });

    fireEvent.click(await screen.findByRole('button', { name: /Take Action/i }));

    expect(await screen.findByRole('region', { name: 'Current live work progress' })).toBeInTheDocument();
    expect(screen.getByText(/Logged work or approved scope has changed since this request was submitted/i)).toBeInTheDocument();
    expect(await screen.findByText(/Effective Available Capacity:/i)).toBeInTheDocument();
    expect(screen.getByText(/₹\s*3,700\.00/)).toBeInTheDocument();

    // consumed (800) + default req (1500) = 2300 > live logged value (1000) -> advisory shows
    expect(screen.getByText(/Advisory: Paid \/ Reserved/i)).toBeInTheDocument();

    // Entering explicit 0 preserves 0 rather than falling back to requisitionAmount (800 + 0 <= 1000)
    const amountInput = screen.getByPlaceholderText('0.00');
    fireEvent.change(amountInput, { target: { value: '0' } });
    expect(screen.queryByText(/Advisory: Paid \/ Reserved/i)).not.toBeInTheDocument();

    // Should use canonical capacity/context instead of coarse Main Head capacity
    expect(getSpy.mock.calls.some(([url]) => String(url).includes('/requisitions/capacity'))).toBe(false);
    expect(getSpy).toHaveBeenCalledWith('/requisitions/req-501/subcontract-review', {
      signal: expect.any(AbortSignal)
    });
    expect(getSpy.mock.calls.some(([url]) =>
      ['/requisitions/subcontract-finance-capacity', '/requisitions/subcontract-work-context'].includes(url)
    )).toBe(false);
    getSpy.mockRestore();
  });

  describe('ZO / HO Action Workflow (Approve & Hold)', () => {
    it('approves a pending requisition with deferred loading state, payload assertion, and success feedback', async () => {
      renderPage(<Requisitions />, {
        role: 'zo',
        initialUrl: '/requisitions?tab=pending'
      });

      const deferred = createDeferred();
      const actionInterceptor = interceptApiCall(authApi, 'patch', '/action', {
        deferred,
        response: { success: true, requisition: { ...requisitionsFixture[0], requisition_status: 'Approved' } }
      });

      await waitFor(() => {
        expect(screen.getByText('Requisition Management')).toBeInTheDocument();
      });

      const takeActionButtons = await screen.findAllByRole('button', { name: /Take Action/i });
      expect(takeActionButtons.length).toBeGreaterThan(0);
      fireEvent.click(takeActionButtons[0]);

      // Action modal should appear
      expect(await screen.findByRole('heading', { name: /Take Workflow Action/i })).toBeInTheDocument();

      // Enter approved amount and mandatory remarks
      const remarksInput = await screen.findByPlaceholderText(/Enter the reason/i);
      fireEvent.change(remarksInput, { target: { value: 'Verified and compliant for processing' } });

      const amountInput = screen.getByPlaceholderText('0.00');
      fireEvent.change(amountInput, { target: { value: '15000' } });

      // Submit form
      const form = document.getElementById('workflow-action-form');
      fireEvent.submit(form);

      // Verify in-flight pending state: submit button should show loading/disabled
      const approveSubmitBtn = screen.getByRole('button', { name: /Save Approval \(Approve\)/i });
      await waitFor(() => {
        expect(approveSubmitBtn).toBeDisabled();
      });

      // Assert intercepted call payload
      expect(actionInterceptor.calls.length).toBe(1);
      assertApiCalledWith(actionInterceptor, {
        url: '/action',
        partialBody: {
          action: 'Approve',
          remarks_approved_authority: 'Verified and compliant for processing',
          approved_amount: 15000
        }
      });

      // Resolve deferred promise to complete mutation
      await act(async () => {
        deferred.resolve({
          data: {
            success: true,
            requisition: { ...requisitionsFixture[0], requisition_status: 'Approved', payment_destination: 'ACCOUNTS' }
          }
        });
      });

      // Verify success feedback appears and modal closes
      await waitFor(() => {
        expect(screen.getByText(/Requisition successfully approved/i)).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: /Take Workflow Action/i })).not.toBeInTheDocument();
      });
    });

    it('places a requisition on hold with mandatory remarks', async () => {
      renderPage(<Requisitions />, {
        role: 'ho',
        initialUrl: '/requisitions?tab=pending'
      });

      const actionInterceptor = interceptApiCall(authApi, 'patch', '/action', {
        response: { success: true }
      });

      const takeActionButtons = await screen.findAllByRole('button', { name: /Take Action/i });
      fireEvent.click(takeActionButtons[0]);

      expect(await screen.findByRole('heading', { name: /Take Workflow Action/i })).toBeInTheDocument();

      // Switch to Hold action via select
      const actionSelect = await screen.findByRole('combobox', { name: /Action/i });
      fireEvent.change(actionSelect, { target: { value: 'Hold' } });

      // Enter remarks
      const remarksInput = screen.getByPlaceholderText(/Enter the reason/i);
      fireEvent.change(remarksInput, { target: { value: 'Awaiting site verification documents' } });

      // Submit form
      const form = document.getElementById('workflow-action-form');
      fireEvent.submit(form);

      await waitFor(() => {
        expect(actionInterceptor.calls.length).toBe(1);
      });

      assertApiCalledWith(actionInterceptor, {
        url: '/action',
        partialBody: {
          action: 'Hold',
          remarks_approved_authority: 'Awaiting site verification documents',
          approved_amount: null
        }
      });

      await waitFor(() => {
        expect(screen.getByText(/Requisition successfully placed on hold/i)).toBeInTheDocument();
      });
    });

    it('surfaces API errors gracefully without closing the action modal', async () => {
      renderPage(<Requisitions />, {
        role: 'zo',
        initialUrl: '/requisitions?tab=pending'
      });

      interceptApiCall(authApi, 'patch', '/action', {
        isError: true,
        status: 400,
        response: { message: 'Capacity check failed on server' }
      });

      const takeActionButtons = await screen.findAllByRole('button', { name: /Take Action/i });
      fireEvent.click(takeActionButtons[0]);

      const remarksInput = await screen.findByPlaceholderText(/Enter the reason/i);
      fireEvent.change(remarksInput, { target: { value: 'Approving' } });

      const amountInput = screen.getByPlaceholderText('0.00');
      fireEvent.change(amountInput, { target: { value: '10000' } });

      const form = document.getElementById('workflow-action-form');
      fireEvent.submit(form);

      // Error banner is surfaced on the page level by handleAct
      await waitFor(() => {
        expect(screen.getByText('Capacity check failed on server')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: /Take Workflow Action/i })).not.toBeInTheDocument();
      });
    });
  });

  describe('Role Permissions & Visibility', () => {
    it('restricts JE role from viewing or triggering Take Action controls', async () => {
      renderPage(<Requisitions />, {
        role: 'je',
        initialUrl: '/requisitions?tab=pending'
      });

      await waitFor(() => {
        expect(screen.getByText('Requisition Management')).toBeInTheDocument();
      });

      // Take action button should NOT exist for JE
      expect(screen.queryByRole('button', { name: /Take Action/i })).not.toBeInTheDocument();
      // But JE can View Details
      const detailButtons = await screen.findAllByRole('button', { name: /View Details/i });
      expect(detailButtons.length).toBeGreaterThan(0);
    });
  });

  describe('Cancellation Workflow', () => {
    it('cancels a requisition with confirmation modal, in-flight state, and feedback', async () => {
      renderPage(<Requisitions />, {
        role: 'admin',
        initialUrl: '/requisitions?tab=pending'
      });

      const deferred = createDeferred();
      const cancelInterceptor = interceptApiCall(authApi, 'patch', '/cancel', {
        deferred,
        response: { success: true }
      });

      await waitFor(() => {
        expect(screen.getByText('Requisition Management')).toBeInTheDocument();
      });

      const cancelButtons = await screen.findAllByRole('button', { name: /^Cancel$/i });
      expect(cancelButtons.length).toBeGreaterThan(0);
      fireEvent.click(cancelButtons[0]);

      // Cancel confirmation modal should open
      expect(await screen.findByRole('heading', { name: /Cancel Requisition/i })).toBeInTheDocument();
      expect(screen.getByText(/Irreversible Deletion Guard/i)).toBeInTheDocument();

      const confirmBtn = screen.getByRole('button', { name: /Confirm Cancellation/i });
      fireEvent.click(confirmBtn);

      // Verify in-flight loading state
      await waitFor(() => {
        expect(confirmBtn).toBeDisabled();
      });

      expect(cancelInterceptor.calls.length).toBe(1);
      expect(cancelInterceptor.calls[0].url).toContain('/cancel');

      // Resolve cancellation
      deferred.resolve({ data: { success: true } });

      await waitFor(() => {
        expect(screen.getByText(/cancelled successfully/i)).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: /Cancel Requisition/i })).not.toBeInTheDocument();
      });
    });
  });

  describe('Payment Route Workflow', () => {
    it('routes an approved requisition to Accounts', async () => {
      renderPage(<Requisitions />, {
        role: 'admin',
        initialUrl: '/requisitions?tab=approved'
      });

      const routeInterceptor = interceptApiCall(authApi, 'post', '/send-to-accounts', {
        response: { success: true }
      });

      await waitFor(() => {
        expect(screen.getByText('Requisition Management')).toBeInTheDocument();
      });

      // Find "Choose Payment Route"
      const routeBtns = await screen.findAllByRole('button', { name: /Choose Payment Route/i });
      expect(routeBtns.length).toBeGreaterThan(0);
      fireEvent.click(routeBtns[0]);

      expect(await screen.findByRole('heading', { name: /Choose Payment Route/i })).toBeInTheDocument();

      // Click "Send to Accounts" option
      const sendToAccountsOptionBtn = screen.getByRole('button', { name: /Send to Accounts/i });
      fireEvent.click(sendToAccountsOptionBtn);

      // Click "Confirm" button
      const confirmBtn = screen.getByRole('button', { name: /Confirm/i });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(routeInterceptor.calls.length).toBe(1);
      });

      expect(routeInterceptor.calls[0].url).toContain('/send-to-accounts');
      await waitFor(() => {
        expect(screen.getByText(/Requisition sent to Accounts/i)).toBeInTheDocument();
      });
    });
  });
});
