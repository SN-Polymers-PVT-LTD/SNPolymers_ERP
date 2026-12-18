import { describe, expect, test, beforeEach, vi } from 'vitest';
import {
  expandCompletedFundReturn,
  fullLedgerRequisitionHeaders,
  buildFullLedgerRequisitionRow
} from './exportHelpers';

describe('expandCompletedFundReturn', () => {
  test('falls back to the single work order when breakdown is absent', () => {
    const rows = expandCompletedFundReturn({ status: 'Completed', work_order_no: 'WO-1', requested_amount: 1250 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workOrder: 'WO-1', amount: 1250 });
  });

  test('expands and preserves a valid multi-work-order breakdown', () => {
    const rows = expandCompletedFundReturn({
      status: 'Completed', requested_amount: 300,
      breakdown: [{ work_order_no: 'WO-1', amount: 100 }, { work_order_no: 'WO-2', amount: 200 }]
    });
    expect(rows.map(row => row.amount)).toEqual([100, 200]);
  });

  test('does not hide a malformed non-empty breakdown behind the fallback', () => {
    expect(expandCompletedFundReturn({ status: 'Completed', work_order_no: 'WO-1', requested_amount: 300, breakdown: [{ work_order_no: 'WO-1', amount: 100 }] })).toEqual([]);
  });

  test('defaults paymentOffice to ZO Office when payment_destination is absent', () => {
    const rows = expandCompletedFundReturn({ status: 'Completed', work_order_no: 'WO-1', requested_amount: 500 });
    expect(rows).toHaveLength(1);
    expect(rows[0].paymentOffice).toBe('ZO Office');
  });

  test('formats paymentOffice according to payment_destination when present', () => {
    const rows = expandCompletedFundReturn({ status: 'Completed', work_order_no: 'WO-1', requested_amount: 500, payment_destination: 'ACCOUNTS' });
    expect(rows).toHaveLength(1);
    expect(rows[0].paymentOffice).toBe('HO Office');
  });
});

describe('full subcontractor ledger requisition export contract', () => {
  test('keeps headers aligned with financial row values', () => {
    const row = buildFullLedgerRequisitionRow({
      requisition_no: 'REQ-001',
      work_order_no: 'WO-001',
      material_details: 'Vendor A',
      material_sub_head: 'Civil',
      requisition_status: 'Approved',
      payment_status: 'PARTIALLY_PAID',
      payment_destination: 'ACCOUNTS',
      requisition_amount: 50000,
      approved_amount: 45000,
      paid_amount: 30000,
      requester_name: 'JE'
    });

    expect(fullLedgerRequisitionHeaders.length).toBe(row.length);
    expect(row[fullLedgerRequisitionHeaders.indexOf('Payment Status')]).toBe('PARTIALLY_PAID');
    expect(row[fullLedgerRequisitionHeaders.indexOf('Payment Office')]).toBe('HO Office');
    expect(row[fullLedgerRequisitionHeaders.indexOf('Effective Liability (INR)')]).toBe(30000);
    expect(row[fullLedgerRequisitionHeaders.indexOf('Paid Amount (INR)')]).toBe(30000);
  });
});

const mockAppendSheet = vi.fn();
const mockWriteFile = vi.fn();
const mockJsonToSheet = vi.fn((json) => ({ json }));

vi.mock('xlsx', () => ({
  utils: {
    book_new: () => ({ SheetNames: [], Sheets: {} }),
    aoa_to_sheet: (aoa) => ({ aoa }),
    json_to_sheet: (json) => mockJsonToSheet(json),
    book_append_sheet: (...args) => mockAppendSheet(...args)
  },
  writeFile: (...args) => mockWriteFile(...args)
}));

describe('exportAllSubcontractorLedgersToExcel', () => {
  beforeEach(() => {
    mockAppendSheet.mockClear();
    mockWriteFile.mockClear();
    mockJsonToSheet.mockClear();
  });

  test('includes Requisitions sheet when requisitions array is non-empty', async () => {
    const { exportAllSubcontractorLedgersToExcel } = await import('./exportHelpers');

    await exportAllSubcontractorLedgersToExcel(
      [{ ledger_id: 1, work_order_no: 'WO-001', amount: -1000 }],
      [{ work_order_no: 'WO-001', approved_scope: 10000 }],
      [{
        requisition_no: 'REQ-001',
        work_order_no: 'WO-001',
        material_details: 'Vendor A',
        material_sub_head: 'Civil',
        requisition_status: 'Approved',
        payment_status: 'PAID',
        requisition_amount: 1000,
        approved_amount: 1000,
        paid_amount: 1000
      }]
    );

    const sheetNames = mockAppendSheet.mock.calls.map((call) => call[2]);
    expect(sheetNames).toContain('Ledger Transactions');
    expect(sheetNames).toContain('Balances Summary');
    expect(sheetNames).toContain('Requisitions');
    expect(mockWriteFile).toHaveBeenCalledTimes(1);
  });

  test('omits Requisitions sheet when requisitions array is empty', async () => {
    const { exportAllSubcontractorLedgersToExcel } = await import('./exportHelpers');

    await exportAllSubcontractorLedgersToExcel(
      [{ ledger_id: 1, work_order_no: 'WO-001', amount: -1000 }],
      [{ work_order_no: 'WO-001', approved_scope: 10000 }],
      []
    );

    const sheetNames = mockAppendSheet.mock.calls.map((call) => call[2]);
    expect(sheetNames).toContain('Ledger Transactions');
    expect(sheetNames).toContain('Balances Summary');
    expect(sheetNames).not.toContain('Requisitions');
    expect(mockWriteFile).toHaveBeenCalledTimes(1);
  });
});

describe('subcontractor multi-work requisition and release ledger export contracts', () => {
  beforeEach(() => {
    mockAppendSheet.mockClear();
    mockWriteFile.mockClear();
    mockJsonToSheet.mockClear();
  });

  test('buildFullLedgerRequisitionRow uses canonical subcontractor_name and individual work_lines instead of placeholder strings', async () => {
    const { buildFullLedgerRequisitionRow } = await import('./exportHelpers');
    const row = buildFullLedgerRequisitionRow({
      requisition_no: 'REQ-MULTI-01',
      work_order_no: 'WO-101',
      material_sub_head: 'Multiple subcontract works',
      material_details: '2 subcontract work items',
      subcontractor: { subcontractor_name: 'Apex Infra Solutions' },
      work_lines: [
        { subcontract_work_master: { sub_head: 'Civil', material_details: 'Excavation' },
          measurement: { claimed_work_qty: '3.1250', unit: 'm³' } },
        { subcontract_work_master: { sub_head: 'Plumbing', material_details: 'CPVC Pipe' } }
      ],
      requisition_status: 'Approved',
      payment_status: 'PENDING',
      payment_destination: 'HEAD_OFFICE',
      requisition_amount: 15000,
      approved_amount: 12000
    }, 0);

    expect(row[3]).toBe('Apex Infra Solutions');
    expect(row[4]).toBe('Civil (Excavation), Plumbing (CPVC Pipe)');
    expect(row[fullLedgerRequisitionHeaders.indexOf('Claimed Quantity')]).toBe('Civil — Excavation: 3.1250 m³');
  });

  test('exportSubcontractorRequisitionsToExcel writes canonical subcontractor name and work_lines scope', async () => {
    const { exportSubcontractorRequisitionsToExcel } = await import('./exportHelpers');
    await exportSubcontractorRequisitionsToExcel([
      {
        requisition_no: 'REQ-MULTI-01',
        work_order_no: 'WO-101',
        material_sub_head: 'Multiple subcontract works',
        material_details: '2 subcontract work items',
        subcontractor_name: 'Apex Infra Solutions',
        work_lines: [
          { subcontract_work_master: { sub_head: 'Civil', material_details: 'Excavation' } },
          { subcontract_work_master: { sub_head: 'Electrical', material_details: 'Wiring' } }
        ],
        requisition_status: 'Pending',
        payment_status: 'PENDING',
        requisition_amount: 10000
      }
    ]);

    expect(mockAppendSheet).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'Subcontractor Requisitions');
    expect(mockWriteFile).toHaveBeenCalledTimes(1);
  });

  test('exportSubcontractorLedgerStatementToExcel exports cleanly when entries contain REQUISITION_RELEASE credits', async () => {
    const { exportSubcontractorLedgerStatementToExcel } = await import('./exportHelpers');
    await exportSubcontractorLedgerStatementToExcel({
      subcontractor: 'Apex Infra Solutions',
      subHead: 'Civil',
      workOrder: 'WO-101',
      balance: { approved_scope: 50000, reserved: 0, paid: 10000, remaining: 40000 },
      entries: [
        {
          ledger_id: 'l-pay',
          transaction_type: 'REQUISITION_PAYMENT',
          debit_amount: 10000,
          credit_amount: 0,
          amount: -10000,
          cumulative_paid: 10000,
          created_at: '2026-12-10T10:00:00Z'
        },
        {
          ledger_id: 'l-rel',
          transaction_type: 'REQUISITION_RELEASE',
          debit_amount: 0,
          credit_amount: 5000,
          amount: 5000,
          cumulative_paid: 10000,
          created_at: '2026-12-11T10:00:00Z'
        }
      ]
    });

    expect(mockAppendSheet).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'Ledger Statement');
    expect(mockWriteFile).toHaveBeenCalledTimes(1);
  });
});

describe('employee and permanent pay structure export contracts', () => {
  beforeEach(() => {
    mockAppendSheet.mockClear();
    mockWriteFile.mockClear();
    mockJsonToSheet.mockClear();
  });

  test('exportEmployeesToExcel includes linked beneficiary details and preserves account text', async () => {
    const { exportEmployeesToExcel } = await import('./exportHelpers');
    await exportEmployeesToExcel([
      {
        employee_code: 'EMP-001',
        employee_name: 'John Doe',
        employee_category: 'HO Staff',
        department: 'Head Office',
        contact_number: '9876543210',
        erp_user: { role: 'admin', display_name: 'John Admin' },
        joining_date: '2026-01-01',
        active_status: 'Active',
        beneficiary: {beneficiary_name:'John Doe',account_number:'001234567890123456',ifsc:'TEST0000001',beneficiary_bank_name:'Test Bank'}
      }
    ]);

    expect(mockJsonToSheet).toHaveBeenCalledWith([
      {
        "Sl. No.": 1,
        "Employee ID": 'EMP-001',
        "Employee Name": 'John Doe',
        "Employee Category": 'HO Staff',
        "Department / Function": 'Head Office',
        "Contact Number": '9876543210',
        "Existing ERP Role": 'admin',
        "Existing ERP Account": 'John Admin (admin)',
        "Joining Date": '2026-01-01',
        "Active Status": 'Active',
        "Beneficiary Name": 'John Doe',
        "Beneficiary Account Number": '001234567890123456',
        "Beneficiary IFSC": 'TEST0000001',
        "Beneficiary Bank": 'Test Bank'
      }
    ]);
    expect(mockAppendSheet).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'Employee & Worker Master');
    expect(mockWriteFile).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/^Employee_Master_/));
  });

  test('exportPermanentPayStructuresToExcel exports gross-only pay fields to Permanent Pay Structure sheet', async () => {
    const { exportPermanentPayStructuresToExcel } = await import('./exportHelpers');
    await exportPermanentPayStructuresToExcel([
      {
        employee_code: 'EMP-001',
        employee_name: 'John Doe',
        employee_category: 'HO Staff',
        active_structure: {
          pay_basis: 'Special package',
          guaranteed_monthly_gross: 50000,
          basic_salary: 45000,
          staff_welfare: 5000,
          other_fixed_components: 0,
          epf_enrolment: true,
          esi_enrolment: false,
          status: 'Active'
        }
      }
    ]);

    expect(mockJsonToSheet).toHaveBeenCalledWith([
      {
        "Sl. No.": 1,
        "Employee ID": 'EMP-001',
        "Employee Name": 'John Doe',
        "Permanent Employee Category": 'HO Staff',
        "Pay Basis": 'Special package',
        "Guaranteed Monthly Gross (₹)": 50000,
        "EPF Enrolment": 'Enrolled',
        "ESI Enrolment": 'Not enrolled',
        "Pay Structure Status": 'Active'
      }
    ]);
    expect(mockAppendSheet).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'Permanent Pay Structure');
    expect(mockWriteFile).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/^Permanent_Pay_Structures_/));
  });

  test('exportAllEmployeeSheetsToExcel exports single workbook with both sheets', async () => {
    const { exportAllEmployeeSheetsToExcel } = await import('./exportHelpers');
    await exportAllEmployeeSheetsToExcel(
      [{ employee_code: 'EMP-001', employee_name: 'John Doe', employee_category: 'HO Staff', active_status: 'Active' }],
      [{ employee_code: 'EMP-001', employee_name: 'John Doe', employee_category: 'HO Staff', active_structure: { guaranteed_monthly_gross: 50000, status: 'Active' } }]
    );

    const sheetNames = mockAppendSheet.mock.calls.map(c => c[2]);
    expect(sheetNames).toContain('Employee & Worker Master');
    expect(mockJsonToSheet.mock.calls[0][0][0]).toMatchObject({
      'Beneficiary Name':'','Beneficiary Account Number':'','Beneficiary IFSC':'','Beneficiary Bank':''
    });
    expect(sheetNames).toContain('Permanent Pay Structure');
    expect(mockWriteFile).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/^SN_Polymers_Employee_Master_and_Pay_/));
  });
});
