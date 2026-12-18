export async function exportToExcel(estimate, items) {
  if (!estimate || !items || items.length === 0) {
    alert('No items to export.');
    return;
  }

  const XLSX = await import('xlsx');

  // Format line items
  const formattedRows = items.map((item, index) => ({
    "Sl. No.": index + 1,
    "Work Order No.": estimate.work_order_no || '',
    "Estimate No.": estimate.estimate_no || '',
    "Area Code": estimate.area_code || '',
    "Estimate Status": estimate.estimate_status || '',
    "Main Head": item.material_main_head || '',
    "Sub Head": item.material_sub_head || '',
    "Material Details": item.material_details || '',
    "Unit": item.unit || '',
    "Quantity": item.qty || 0,
    "Rate (INR)": item.rate || 0,
    "Amount (INR)": item.amount || 0,
    "ZO Approve Status": item.zo_office_approve || 'Pending',
    "ZO Remarks": item.zo_remarks || '',
    "HO Approve Status": item.ho_office_approve || 'Pending',
    "HO Remarks": item.ho_remarks || '',
    "Source of Purchase": item.purchase_data?.name || item.source_of_purchase || 'N/A'
  }));

  // Create worksheet and workbook
  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Line Items");

  // Save workbook
  const filename = `Estimate_${estimate.estimate_no || 'Draft'}_Rev_${estimate.estimate_revision || 0}.xlsx`;
  XLSX.writeFile(workbook, filename);
}

export async function exportToPDF(elementId, estimateNo) {
  const element = document.getElementById(elementId);
  if (!element) {
    alert('Print area element not found.');
    return;
  }

  const html2pdfModule = await import('html2pdf.js');
  const html2pdf = html2pdfModule.default || html2pdfModule;

  const options = {
    margin: [10, 10, 10, 10],
    filename: `Estimate_${estimateNo || 'Draft'}.pdf`,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
  };

  html2pdf().set(options).from(element).save();
}

export async function exportMaterialsToExcel(materials) {
  if (!materials || materials.length === 0) {
    alert('No materials to export.');
    return;
  }

  const XLSX = await import('xlsx');

  const formattedRows = materials.map((m, index) => ({
    "Sl. No.": index + 1,
    "Main Head": m.Material_Main_Head || '',
    "Sub Head": m.Material_Sub_Head || '',
    "Material Details": m.Material_Details || '',
    "Unit": m.M_Unit || '',
    "Status": m.is_active ? 'Active' : 'Inactive'
  }));

  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Material Master");

  XLSX.writeFile(workbook, `Material_Master_${new Date().toISOString().split('T')[0]}.xlsx`);
}

export async function exportBeneficiariesToExcel(beneficiaries) {
  if (!beneficiaries || beneficiaries.length === 0) {
    alert('No beneficiaries to export.');
    return;
  }

  const XLSX = await import('xlsx');

  const formattedRows = beneficiaries.map((b, index) => ({
    "Sl. No.": index + 1,
    "Account Number": b.account_number || '',
    "IFSC": b.ifsc || '',
    "Beneficiary Name": b.beneficiary_name || '',
    "Bank": b.beneficiary_bank?.bank_name || b.beneficiary_bank_name || '',
    "Last Used": b.last_used_at ? new Date(b.last_used_at).toLocaleDateString('en-IN') : '',
    "Created": b.created_at ? new Date(b.created_at).toLocaleDateString('en-IN') : ''
  }));

  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Beneficiary Master");

  XLSX.writeFile(workbook, `Beneficiary_Master_${new Date().toISOString().split('T')[0]}.xlsx`);
}

export async function exportProjectsToExcel(projects) {
  if (!projects || projects.length === 0) {
    alert('No projects to export.');
    return;
  }

  const XLSX = await import('xlsx');

  const formattedRows = projects.map((p, index) => ({
    "Sl. No.": index + 1,
    "Work Order No.": p.work_order_no || '',
    "Estimate No.": p.estimate_no || '',
    "Work Order Value (INR)": p.work_order_value || 0,
    "EMD Amount (INR)": p.earnest_money_deposit || 0,
    "Site Details": p.site_details || '',
    "State": p.state || '',
    "District": p.district || '',
    "Zone": p.zone || '',
    "Assigned ZO": p.zo_user?.display_name || p.zo_user_id || '',
    "Department": p.department || '',
    "Status": p.status || '',
    "Latitude": p.site_latitude || '',
    "Longitude": p.site_longitude || '',
    "Start Date": p.project_start_date || '',
    "End Date": p.project_end_date || ''
  }));

  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Projects Master");

  XLSX.writeFile(workbook, `Projects_Master_${new Date().toISOString().split('T')[0]}.xlsx`);
}

export async function exportFundRequestsToExcel(requests, dateRange) {
  let list = [...requests];

  if (dateRange) {
    const { start, end } = dateRange;
    if (start) {
      const startDate = new Date(start);
      startDate.setHours(0, 0, 0, 0);
      list = list.filter(r => {
        const d = new Date(r.approve_ho_date || r.zo_date || r.created_at);
        return d >= startDate;
      });
    }
    if (end) {
      const endDate = new Date(end);
      endDate.setHours(23, 59, 59, 999);
      list = list.filter(r => {
        const d = new Date(r.approve_ho_date || r.zo_date || r.created_at);
        return d <= endDate;
      });
    }
  }

  if (list.length === 0) {
    alert('No requests found within the selected date range.');
    return;
  }

  const XLSX = await import('xlsx');

  const formattedRows = list.map((r, index) => ({
    "Sl. No.": index + 1,
    "Fund Request No.": r.zo_fr_no || '',
    "Requested Amount (INR)": r.zo_fr_amount || 0,
    "Approved Amount (INR)": r.approve_ho_amount || 0,
    "Request Date": r.zo_date ? new Date(r.zo_date).toLocaleDateString('en-IN') : '',
    "Approved Date": r.approve_ho_date ? new Date(r.approve_ho_date).toLocaleDateString('en-IN') : 'N/A',
    "Requester": r.zo_user_id || '',
    "Status": r.request_status || '',
    "Requester Remarks": r.zo_remarks || '',
    "Authority Remarks": r.remarks_approved_authority || '',
    "Created At": r.created_at ? new Date(r.created_at).toLocaleString('en-IN') : ''
  }));

  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Fund Requests");

  XLSX.writeFile(workbook, `Fund_Requests_${new Date().toISOString().split('T')[0]}.xlsx`);
}

export async function exportAuditLogToExcel(logs) {
  if (!logs || logs.length === 0) {
    alert('No audit logs to export.');
    return;
  }

  const XLSX = await import('xlsx');

  const formattedRows = logs.map((log, index) => ({
    "Sl. No.": index + 1,
    "Timestamp": log.timestamp ? new Date(log.timestamp).toLocaleString('en-IN') : '',
    "User ID (Mobile)": log.user_id || '',
    "User Name": log.user_name || 'N/A',
    "Action": log.action || '',
    "Module": log.module_name || '',
    "Record Identifier": log.record_identifier || '',
    "Old Value": log.old_value ? JSON.stringify(log.old_value) : '',
    "New Value": log.new_value ? JSON.stringify(log.new_value) : ''
  }));
  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Audit Logs");
  XLSX.writeFile(workbook, `Audit_Logs_${new Date().toISOString().split('T')[0]}.xlsx`);
}

export async function exportArchiveToZip(estimate, items, quotations) {
  if (!estimate || !items || items.length === 0) {
    alert('No items to export.');
    return;
  }

  const JSZip = (await import('jszip')).default;
  const XLSX = await import('xlsx');
  const zip = new JSZip();

  // Format line items
  const formattedRows = items.map((item, index) => ({
    "Sl. No.": index + 1,
    "Work Order No.": estimate.work_order_no || '',
    "Estimate No.": estimate.estimate_no || '',
    "Area Code": estimate.area_code || '',
    "Estimate Status": estimate.estimate_status || '',
    "Main Head": item.material_main_head || '',
    "Sub Head": item.material_sub_head || '',
    "Material Details": item.material_details || '',
    "Unit": item.unit || '',
    "Quantity": item.qty || 0,
    "Rate (INR)": item.rate || 0,
    "Amount (INR)": item.amount || 0,
    "ZO Approve Status": item.zo_office_approve || 'Pending',
    "ZO Remarks": item.zo_remarks || '',
    "HO Approve Status": item.ho_office_approve || 'Pending',
    "HO Remarks": item.ho_remarks || '',
    "Source of Purchase": item.purchase_data?.name || item.source_of_purchase || 'N/A'
  }));

  // Create worksheet and workbook
  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Line Items");

  // Write workbook to buffer
  const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  const baseFilename = `Estimate_${estimate.estimate_no || 'Draft'}_Rev_${estimate.estimate_revision || 0}`;
  
  // Add Excel to ZIP
  zip.file(`${baseFilename}.xlsx`, excelBuffer);

  // Fetch and Add active PDF Quotations
  for (const q of quotations) {
    if (!q.is_deleted && q.quotation_signed_url) {
      try {
        const response = await fetch(q.quotation_signed_url);
        if (!response.ok) throw new Error(`HTTP error ${response.status}`);
        const pdfBlob = await response.blob();
        zip.file(q.original_filename, pdfBlob);
      } catch (err) {
        console.error(`Failed to fetch quotation PDF: ${q.original_filename}`, err);
      }
    }
  }

  // Generate ZIP and download
  const content = await zip.generateAsync({ type: 'blob' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(content);
  link.download = `${baseFilename}_Archive.zip`;
  link.click();
}

import { formatPaymentOffice, getRequisitionFinancialState } from './requisitionUtils';

export function expandCompletedFundReturn(returnRow, projectByWorkOrder = new Map()) {
  if (!returnRow || returnRow.status !== 'Completed') return [];
  const total = Number(returnRow.requested_amount);
  const breakdown = Array.isArray(returnRow.breakdown) ? returnRow.breakdown : [];
  let allocations = breakdown;
  if (breakdown.length === 0 && returnRow.work_order_no && Number.isFinite(total) && total > 0) {
    allocations = [{ work_order_no: returnRow.work_order_no, amount: total }];
  }
  const valid = Number.isFinite(total) && total > 0 && allocations.length > 0 &&
    allocations.every(b => b && b.work_order_no && Number.isFinite(Number(b.amount)) && Number(b.amount) > 0) &&
    Math.abs(allocations.reduce((sum, b) => sum + Number(b.amount), 0) - total) < 0.01;
  if (!valid) return [];
  return allocations.map(b => {
    const wo = String(b.work_order_no).trim();
    const project = projectByWorkOrder.get(wo.toLowerCase());
    return {
      transactionType: 'EXCESS_FUND_RETURN', date: returnRow.completed_at || returnRow.accepted_at || returnRow.updated_at,
      referenceNo: '', jeName: '', zoName: returnRow.zo_name || returnRow.zo_user_id || '', pdfName: '',
      mainHead: 'Excess Fund Return', secondField: '', thirdField: '',
      remarks: returnRow.remarks_zo || returnRow.remarks_ho || 'Fund returned to HO', amount: Number(b.amount),
      paymentOffice: formatPaymentOffice(returnRow.payment_destination, 'ZO Office'), beneficiaryName: 'Head Office', accountNo: '', ifscCode: '', bankName: '',
      workOrder: wo, workOrderDetails: project?.site_details || ''
    };
  });
}

function formatSubcontractorExportName(r = {}) {
  return r.subcontractor?.subcontractor_name || r.subcontractor_name || r.material_details || '';
}

function formatSubcontractorExportSubHead(r = {}) {
  if (Array.isArray(r.work_lines) && r.work_lines.length > 0) {
    const workLabels = r.work_lines
      .map((wl) => {
        const subHead = wl.subcontract_work_master?.sub_head || wl.sub_head || '';
        const details = wl.subcontract_work_master?.material_details || wl.material_details || '';
        if (subHead && details && subHead !== details) return `${subHead} (${details})`;
        return subHead || details || '';
      })
      .filter(Boolean);
    if (workLabels.length > 0) return workLabels.join(', ');
  }
  if (r.subcontract_work?.sub_head) {
    const subHead = r.subcontract_work.sub_head;
    const details = r.subcontract_work.material_details;
    return details && details !== subHead ? `${subHead} (${details})` : subHead;
  }
  return r.material_sub_head || '';
}

function formatClaimedQuantity(quantity, unit) {
  if (quantity == null || quantity === '') return '';
  return [quantity, unit].filter((part) => part != null && part !== '').join(' ');
}

function formatRequisitionClaims(requisition) {
  if (!requisition.work_lines?.length) {
    const measurement = requisition.subcontract_measurement;
    return formatClaimedQuantity(measurement?.claimed_work_qty, measurement?.unit);
  }
  return requisition.work_lines.flatMap((line) => {
    const quantity = formatClaimedQuantity(line.measurement?.claimed_work_qty, line.measurement?.unit);
    const work = line.subcontract_work_master;
    const label = [work?.sub_head, work?.material_details].filter(Boolean).join(' — ') || line.subcontract_work_id;
    return quantity ? [`${label}: ${quantity}`] : [];
  }).join(', ');
}

export async function exportSubcontractorRequisitionsToExcel(requisitions, metadata = {}) {
  if (!requisitions || requisitions.length === 0) {
    alert('No requisitions to export.');
    return;
  }

  const XLSX = await import('xlsx');

  const totalActive = requisitions.filter(r => getRequisitionFinancialState(r).financiallyActive).length;
  const totalInactive = requisitions.length - totalActive;

  const headerRows = [
    ["Subcontractor Requisitions Report — SN Polymers"],
    ["Generated At (IST):", new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
    ["Work Order Filter:", metadata.workOrderFilter || 'All'],
    ["Search Filter:", metadata.searchFilter || 'None'],
    ["Date Basis:", metadata.dateBasis === 'approved' ? 'Approval Date' : 'Creation Date'],
    ["Date Range:", (metadata.dateFrom || 'Start') + ' to ' + (metadata.dateTo || 'End')],
    ["Total Records:", requisitions.length, "Active Records:", totalActive, "Cancelled / Rejected:", totalInactive],
    []
  ];

  const tableHeaders = [
    "Sl. No.",
    "Subcontractor",
    "Sub Head",
    "Work Order No.",
    "Requisition No.",
    "Authorization Status",
    "Payment Status",
    "Payment Office",
    "Requested Amount (INR)",
    "Approved Amount (INR)",
    "Effective Liability (INR)",
    "Paid Amount (INR)",
    "Requested By",
    "Approved By",
    "Creation Date",
    "Approved On",
    "Paid On",
    "Claimed Quantity"
  ];

  const dataRows = requisitions.map((r, index) => {
    const reqAmt = Number(r.requisition_amount || 0);
    const appAmt = Number(r.approved_amount || 0);
    const financial = getRequisitionFinancialState(r);

    return [
      index + 1,
      formatSubcontractorExportName(r),
      formatSubcontractorExportSubHead(r),
      r.work_order_no || '',
      r.requisition_no || '',
      r.requisition_status || '',
      r.payment_status || '',
      formatPaymentOffice(r.payment_destination, ''),
      reqAmt,
      appAmt,
      financial.effectiveLiability,
      financial.paidAmount,
      r.requester_name || r.requester_user_id || '',
      r.approved_name || r.approved_user_id || '',
      r.created_at ? new Date(r.created_at).toLocaleDateString('en-IN') : '',
      r.zo_actioned_at ? new Date(r.zo_actioned_at).toLocaleDateString('en-IN') : '',
      r.payment_date ? new Date(r.payment_date).toLocaleDateString('en-IN') : '',
      formatRequisitionClaims(r)
    ];
  });

  const worksheet = XLSX.utils.aoa_to_sheet([...headerRows, tableHeaders, ...dataRows]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Subcontractor Requisitions");

  XLSX.writeFile(workbook, `Subcontractor_Requisitions_${new Date().toISOString().split('T')[0]}.xlsx`);
}

export async function exportSubcontractorBalancesToExcel(balances, metadata = {}) {
  if (!balances || balances.length === 0) {
    alert('No subcontractor balances to export.');
    return;
  }

  const XLSX = await import('xlsx');

  const headerRows = [
    ["Subcontractor Balances Summary — SN Polymers"],
    ["Generated At (IST):", new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
    ["Work Order Filter:", metadata.workOrderFilter || 'All'],
    ["Search Filter:", metadata.searchFilter || 'None'],
    ["Total Subcontractors:", balances.length],
    []
  ];

  const tableHeaders = [
    "Sl. No.",
    "Subcontractor",
    "Work Order No.",
    "Department",
    "Site Details",
    "Sub Head",
    "Work Type / Details",
    "Approved Scope (INR)",
    "Reserved (INR)",
    "Paid So Far (INR)",
    "Remaining Balance (INR)",
    "Utilization (%)"
  ];

  const dataRows = balances.map((b, index) => {
    const est = Number(b.approved_scope ?? b.estimated_total ?? 0);
    const reserved = Number(b.reserved_amount ?? b.reserved ?? 0);
    const paid = Number(b.paid ?? b.paid_total ?? b.total_paid ?? 0);
    const rem = Number(b.remaining ?? b.remaining_balance ?? b.available_balance ?? 0);
    const util = est > 0 ? (((paid + reserved) / est) * 100).toFixed(1) + '%' : '0.0%';

    return [
      index + 1,
      b.subcontractor_name || b.material_details || '—',
      b.work_order_no || '',
      b.department || b.project?.department || '',
      b.site_details || b.project?.site_details || '',
      b.material_sub_head || '',
      b.material_details || '',
      est,
      reserved,
      paid,
      rem,
      util
    ];
  });

  const worksheet = XLSX.utils.aoa_to_sheet([...headerRows, tableHeaders, ...dataRows]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Subcontractor Balances");

  XLSX.writeFile(workbook, `Subcontractor_Balances_${new Date().toISOString().split('T')[0]}.xlsx`);
}

export async function exportRequisitionDetailsToExcel(items) {
  if (!items || items.length === 0) {
    alert('No requisition details to export.');
    return;
  }

  const XLSX = await import('xlsx');

  const formattedRows = items.map((item, index) => ({
    "Sl. No.": index + 1,
    "Sheet Number": item.sheet_number || '',
    "Date": item.created_at ? new Date(item.created_at).toLocaleDateString('en-IN') : '',
    "Account Sub-title": item.account_sub_title_text || '',
    "Particulars": item.particulars || '',
    "Beneficiary A/c No.": item.beneficiary_ac_no || '',
    "Beneficiary Name": item.beneficiary_name || '',
    "Beneficiary IFSC": item.beneficiary_ifsc || '',
    "Beneficiary Bank": item.beneficiary_bank_name || '',
    "Debit Bank Account": item.debit_bank_ac_type || '',
    "WO. No.": item.work_order_no || '',
    "Req. Amount (INR)": item.req_amount || 0,
    "Payment Mode": item.payment_mode || '',
    "Remarks": item.remarks || '',
    "Requisition Status": item.requisition_status || '',
    "HO Pass Amount (INR)": item.ho_pass_amount || 0,
    "HO Remarks": item.ho_remarks || ''
  }));

  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Requisition Details");

  XLSX.writeFile(workbook, `Requisition_Details_${new Date().toISOString().split('T')[0]}.xlsx`);
}

const TX_TYPE_LABELS = {
  ESTIMATE_ITEM_APPROVAL: 'Credit (Estimate Item Approval)',
  ESTIMATE_ITEM_REVERSAL: 'Reversal (Estimate Rejected)',
  REQUISITION_APPROVAL: 'Reservation (Internal)',
  REQUISITION_PAYMENT: 'Debit (Paid)',
  REQUISITION_RELEASE: 'Release (Internal)',
  ADMIN_ADJUSTMENT: 'Admin Balance Adjustment'
};

export const fullLedgerRequisitionHeaders = [
  "Sl. No.",
  "Requisition No.",
  "Work Order No.",
  "Subcontractor",
  "Material Sub Head",
  "Authorization Status",
  "Payment Status",
  "Payment Office",
  "Requested Amount (INR)",
  "Approved Amount (INR)",
  "Effective Liability (INR)",
  "Paid Amount (INR)",
  "Requested By",
  "Creation Date",
  "Approved On",
  "Paid On",
    "Claimed Quantity"
];

export function buildFullLedgerRequisitionRow(r = {}, index = 0) {
  const financial = getRequisitionFinancialState(r);
  return [
    index + 1,
    r.requisition_no || '',
    r.work_order_no || '',
    formatSubcontractorExportName(r),
    formatSubcontractorExportSubHead(r),
    r.requisition_status || '',
    r.payment_status || '',
    formatPaymentOffice(r.payment_destination, ''),
    Number(r.requisition_amount || 0),
    Number(r.approved_amount || 0),
    financial.effectiveLiability,
    financial.paidAmount,
    r.requester_name || r.requester_user_id || '',
    r.created_at ? new Date(r.created_at).toLocaleDateString('en-IN') : '',
    r.zo_actioned_at ? new Date(r.zo_actioned_at).toLocaleDateString('en-IN') : '',
    r.payment_date ? new Date(r.payment_date).toLocaleDateString('en-IN') : '',
      formatRequisitionClaims(r)
  ];
}

/**
 * Exports a comprehensive statement of account (Ledger) for a specific Subcontractor.
 * Includes:
 *  - Sheet 1: "Ledger Statement" with metadata header, chronological transactions,
 *    document references (e.g. Requisition No), Credit (+), Debit (-), and Running Balance.
 *  - Sheet 2: "Requisitions Breakdown" with all requisitions raised against this subcontractor.
 */
export async function exportSubcontractorLedgerStatementToExcel({
  subcontractor,
  subHead,
  workOrder,
  balance,
  entries = [],
  requisitions = []
}) {
  const XLSX = await import('xlsx');

  const totalPaid = entries.reduce((sum, e) => {
    const d = Number(e.debit_amount || 0) || (Number(e.amount) < 0 ? Math.abs(Number(e.amount)) : 0);
    return sum + d;
  }, 0);

  const approvedScope = balance?.approved_scope ?? balance?.estimated_total ?? '—';
  const reservedTotal = balance?.reserved ?? balance?.reserved_total ?? '—';
  const settledTotal = balance?.paid ?? balance?.settled_total ?? totalPaid;
  const availableCapacity = balance?.remaining ?? balance?.available_capacity ?? balance?.available_balance ?? '—';

  const workbook = XLSX.utils.book_new();

  // Sheet 1: Statement of Account / Payment Statement
  const statementHeader = [
    ["SN POLYMERS PVT. LTD. — SUBCONTRACTOR PAYMENT STATEMENT"],
    ["Generated At (IST):", new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
    [],
    ["Subcontractor Name:", subcontractor || '—', "", "Work Order No.:", workOrder || 'All'],
    ["Material Sub Head:", subHead || '—', "", "Department:", balance?.department || balance?.project?.department || '—'],
    ["Approved Scope (INR):", approvedScope, "", "Reserved / Pending (INR):", reservedTotal],
    ["Actually Paid (INR):", settledTotal, "", "Remaining Capacity (INR):", availableCapacity],
    ["Total Cumulative Paid (INR):", totalPaid],
    []
  ];

  const ledgerTableHeaders = [
    "Sl. No.",
    "Payment Date (IST)",
    "Transaction Type",
    "Doc / Reference No.",
    "Description / Remarks",
    "Paid Amount (INR)",
    "Cumulative Paid (INR)",
    "Actioned By",
    "Work Order No.",
    "Work Item",
    "Claimed Quantity"
  ];

  // In standard statements, show transactions chronologically (oldest to newest)
  const entriesAsc = [...entries].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

  let runningCumulative = 0;
  const ledgerDataRows = entriesAsc.map((e, index) => {
    const isRelease = e.transaction_type === 'REQUISITION_RELEASE';
    const paid = isRelease
      ? 0
      : (e.debit_amount != null
          ? Number(e.debit_amount)
          : (Number(e.amount) < 0 ? Math.abs(Number(e.amount)) : 0));
    runningCumulative = e.cumulative_paid != null ? Number(e.cumulative_paid) : Number((runningCumulative + paid).toFixed(2));

    const docNo = e.requisition_no 
      ? `Req: ${e.requisition_no}` 
      : (e.reference_doc_no || (e.reference_type ? `${e.reference_type}: ${String(e.reference_id || '').slice(0, 8)}` : '—'));

    return [
      index + 1,
      e.created_at ? new Date(e.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—',
      TX_TYPE_LABELS[e.transaction_type] || e.transaction_type,
      docNo,
      e.remarks || e.item_description || '—',
      paid,
      runningCumulative,
      e.created_by_name || e.created_by || '—',
      e.work_order_no || '',
      [e.sub_head || e.material_sub_head, e.material_details].filter(Boolean).join(' — '),
      formatClaimedQuantity(e.claimed_work_qty, e.claimed_work_unit)
    ];
  });

  const summaryRow = [
    "TOTAL",
    "",
    "",
    "",
    "",
    totalPaid,
    totalPaid,
    ""
  ];

  const ledgerWorksheet = XLSX.utils.aoa_to_sheet([...statementHeader, ledgerTableHeaders, ...ledgerDataRows, [], summaryRow]);
  ledgerWorksheet['!cols'] = [
    { wch: 8 },  // Sl No
    { wch: 22 }, // Date
    { wch: 30 }, // Type
    { wch: 20 }, // Doc No
    { wch: 35 }, // Remarks
    { wch: 18 }, // Paid Amount
    { wch: 22 }, // Cumulative Paid
    { wch: 18 }, // Actioned By
    { wch: 18 }, { wch: 35 }, { wch: 22 }
  ];

  XLSX.utils.book_append_sheet(workbook, ledgerWorksheet, "Ledger Statement");

  // Sheet 2: Requisitions Breakdown (if requisitions provided)
  if (requisitions && requisitions.length > 0) {
    const reqHeader = [
      ["Subcontractor Requisitions Breakdown — " + (subcontractor || '')],
      ["Work Order:", workOrder || 'All', "Sub Head:", subHead || '—'],
      ["Total Requisitions:", requisitions.length],
      []
    ];

    const reqTableHeaders = [
      "Sl. No.",
      "Requisition No.",
      "Work Order No.",
      "Authorization Status",
      "Payment Status",
      "Payment Office",
      "Requested Amount (INR)",
      "Approved Amount (INR)",
      "Effective Liability (INR)",
      "Paid Amount (INR)",
      "Requested By",
      "Creation Date",
      "Approved On",
      "Paid On",
      "Remarks"
    ];

    const reqDataRows = requisitions.map((r, index) => {
      const financial = getRequisitionFinancialState(r);

      return [
        index + 1,
        r.requisition_no || '',
        r.work_order_no || '',
        r.requisition_status || '', r.payment_status || '', formatPaymentOffice(r.payment_destination, ''),
        Number(r.requisition_amount || 0), Number(r.approved_amount || 0),
        financial.effectiveLiability,
        financial.paidAmount,
        r.requester_name || r.requester_user_id || '',
        r.created_at ? new Date(r.created_at).toLocaleDateString('en-IN') : '',
        r.zo_actioned_at ? new Date(r.zo_actioned_at).toLocaleDateString('en-IN') : '',
        r.payment_date ? new Date(r.payment_date).toLocaleDateString('en-IN') : '',
        r.remarks_approved_authority || r.remarks || ''
      ];
    });

    const reqWorksheet = XLSX.utils.aoa_to_sheet([...reqHeader, reqTableHeaders, ...reqDataRows]);
    reqWorksheet['!cols'] = [
      { wch: 8 },  // Sl No
      { wch: 18 }, // Req No
      { wch: 16 }, // WO
      { wch: 14 }, // Status
      { wch: 16 }, // Payment Office
      { wch: 18 }, // Req Amt
      { wch: 18 }, // App Amt
      { wch: 20 }, // Eff Liability
      { wch: 18 }, // Requester
      { wch: 14 }, // Created
      { wch: 14 }, // Approved On
      { wch: 30 }  // Remarks
    ];
    XLSX.utils.book_append_sheet(workbook, reqWorksheet, "Requisitions Breakdown");
  }

  const cleanName = (subcontractor || 'Subcontractor').replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(workbook, `Subcontractor_Ledger_${cleanName}_${new Date().toISOString().split('T')[0]}.xlsx`);
}

/**
 * Exports a full, multi-sheet Subcontractor Ledger workbook across all filtered subcontractors.
 * Includes:
 *  - Sheet 1: "Ledger Transactions" (all transactions, chronological running balances)
 *  - Sheet 2: "Balances Summary" (estimated total, paid, remaining balance, utilization)
 *  - Sheet 3: "Requisitions" (detailed requisitions history)
 */
export async function exportAllSubcontractorLedgersToExcel(entries = [], balances = [], requisitions = [], metadata = {}) {
  const XLSX = await import('xlsx');

  const workbook = XLSX.utils.book_new();

  // Sheet 1: All Ledger Transactions
  const ledgerHeader = [
    ["Subcontractor Full Ledger Report — SN Polymers"],
    ["Generated At (IST):", new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
    ["Work Order Filter:", metadata.workOrderFilter || 'All'],
    ["Search Filter:", metadata.searchFilter || 'None'],
    ["Total Transactions:", entries.length],
    []
  ];

  const ledgerTableHeaders = [
    "Sl. No.",
    "Transaction Date (IST)",
    "Subcontractor",
    "Material Sub Head",
    "Work Order No.",
    "Transaction Type",
    "Doc / Reference No.",
    "Description / Remarks",
    "Paid Amount (INR)",
    "Cumulative Paid (INR)",
    "Actioned By",
    "Work Item",
    "Claimed Quantity"
  ];

  const ledgerDataRows = entries.map((e, index) => {
    const paid = Number(e.debit_amount || 0) || (Number(e.amount) < 0 ? Math.abs(Number(e.amount)) : (Number(e.amount) > 0 ? Number(e.amount) : 0));
    const cumPaid = e.cumulative_paid != null ? Number(e.cumulative_paid) : (e.running_balance != null ? Math.abs(Number(e.running_balance)) : paid);
    const docNo = e.requisition_no 
      ? `Req: ${e.requisition_no}` 
      : (e.reference_doc_no || (e.reference_type ? `${e.reference_type}: ${String(e.reference_id || '').slice(0, 8)}` : '—'));

    return [
      index + 1,
      e.created_at ? new Date(e.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—',
      e.subcontractor_name || e.material_details || '—',
      e.material_sub_head || e.sub_head || '—',
      e.work_order_no || '—',
      TX_TYPE_LABELS[e.transaction_type] || e.transaction_type,
      docNo,
      e.remarks || e.item_description || '—',
      paid,
      cumPaid,
      e.created_by_name || e.created_by || '—',
      e.material_details || e.sub_head || '',
      formatClaimedQuantity(e.claimed_work_qty, e.claimed_work_unit)
    ];
  });

  const ledgerWorksheet = XLSX.utils.aoa_to_sheet([...ledgerHeader, ledgerTableHeaders, ...ledgerDataRows]);
  ledgerWorksheet['!cols'] = [
    { wch: 8 },  // Sl No
    { wch: 22 }, // Date
    { wch: 25 }, // Subcontractor
    { wch: 22 }, // Sub Head
    { wch: 16 }, // Work Order
    { wch: 28 }, // Type
    { wch: 18 }, // Doc No
    { wch: 30 }, // Remarks
    { wch: 18 }, // Paid Amount
    { wch: 22 }, // Cumulative Paid
    { wch: 16 }, // Actioned By
    { wch: 35 }, { wch: 22 }
  ];
  XLSX.utils.book_append_sheet(workbook, ledgerWorksheet, "Ledger Transactions");

  // Sheet 2: Balances Summary
  if (balances && balances.length > 0) {
    const balHeader = [
      ["Subcontractor Balances Summary"],
      ["Total Subcontractor Scopes:", balances.length],
      []
    ];
    const balTableHeaders = [
      "Sl. No.",
      "Work Order No.",
      "Department",
      "Subcontractor",
      "Material Sub Head",
      "Work Type / Details",
      "Approved Scope (INR)",
      "Reserved (INR)",
      "Paid So Far (INR)",
      "Remaining Balance (INR)",
      "Utilization (%)"
    ];
    const balDataRows = balances.map((b, index) => {
      const contractorName = b.subcontractor_name || b.material_details || '—';
      const subHead = b.material_sub_head || b.sub_head || '—';
      const details = b.subcontract_work_name || b.material_details || '—';
      const est = Number(b.approved_scope ?? b.estimated_total ?? 0);
      const reserved = Number(b.reserved ?? b.reserved_amount ?? 0);
      const paid = Number(b.paid ?? b.paid_total ?? 0);
      const rem = Number(b.remaining ?? b.available_balance ?? 0);
      const util = est > 0 ? (((paid + reserved) / est) * 100).toFixed(1) + '%' : '0.0%';
      return [
        index + 1,
        b.work_order_no || '',
        b.department || b.project?.department || '',
        contractorName,
        subHead,
        details,
        est,
        reserved,
        paid,
        rem,
        util
      ];
    });
    const balWorksheet = XLSX.utils.aoa_to_sheet([...balHeader, balTableHeaders, ...balDataRows]);
    balWorksheet['!cols'] = [
      { wch: 8 }, { wch: 16 }, { wch: 16 }, { wch: 25 }, { wch: 22 }, { wch: 25 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 20 }, { wch: 14 }
    ];
    XLSX.utils.book_append_sheet(workbook, balWorksheet, "Balances Summary");
  }

  // Sheet 3: Requisitions
  if (requisitions && requisitions.length > 0) {
    const reqHeader = [
      ["Subcontractor Requisitions Breakdown"],
      ["Total Requisitions:", requisitions.length],
      []
    ];
    const reqTableHeaders = fullLedgerRequisitionHeaders;
    const reqDataRows = requisitions.map(buildFullLedgerRequisitionRow);
    const reqWorksheet = XLSX.utils.aoa_to_sheet([...reqHeader, reqTableHeaders, ...reqDataRows]);
    reqWorksheet['!cols'] = [
      { wch: 8 }, { wch: 18 }, { wch: 16 }, { wch: 25 }, { wch: 22 }, { wch: 18 }, { wch: 18 }, { wch: 16 },
      { wch: 18 }, { wch: 18 }, { wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 38 }
    ];
    XLSX.utils.book_append_sheet(workbook, reqWorksheet, "Requisitions");
  }

  XLSX.writeFile(workbook, `Subcontractor_Full_Ledger_${new Date().toISOString().split('T')[0]}.xlsx`);
}

/**
 * Exports a combined Inflow (Fund Requests) vs Outflow (Payment Requisitions)
 * Expenditure Sheet matching Modify_Exp_Sheet_Sep26.xlsx format.
 *
 * Layout:
 *  - Left side (Cols A-C): Approved Fund Requests (Inflows)
 *  - Col D: 'P' Divider
 *  - Right side (Cols E-Q): Payment Requisitions (Outflows)
 *  - Dynamic 2nd & 3rd fields for Sub Contractor requisitions
 *  - Structured Beneficiary Name, Account Number, IFSC, and Bank Name
 */
export async function exportCombinedExpenditureSheet({
  fundRequests = [],
  requisitions = [],
  fundReturns = [],
  projects = [],
  metadata = {},
  dateRange
} = {}) {
  const XLSX = await import('xlsx');

  // Filter fund requests and requisitions by workOrder & dateRange
  let filteredFrs = [...fundRequests];
  let filteredReqs = [...requisitions];
  const projectByWorkOrder = new Map(projects.map(p => [String(p.work_order_no || '').trim().toLowerCase(), p]));

  const returnRows = fundReturns
    .filter(r => r.status === 'Completed')
    .flatMap(r => {
      const rows = expandCompletedFundReturn(r, projectByWorkOrder);
      if (rows.length === 0) {
        console.warn('Skipping malformed completed excess fund return:', r.id);
        return [];
      }
      return rows;
    });

  if (metadata.workOrderFilter && metadata.workOrderFilter !== 'All') {
    const wo = metadata.workOrderFilter.trim().toLowerCase();
    filteredFrs = filteredFrs.filter(f => (f.work_order_no || '').toLowerCase() === wo);
    filteredReqs = filteredReqs.filter(r => (r.work_order_no || '').toLowerCase() === wo);
  }

  if (dateRange) {
    const start = dateRange.start || dateRange.startDate;
    const end = dateRange.end || dateRange.endDate;
    if (start) {
      const startDate = new Date(start);
      startDate.setHours(0, 0, 0, 0);
      filteredFrs = filteredFrs.filter(f => {
        const d = new Date(f.approve_ho_date || f.zo_date || f.created_at);
        return d >= startDate;
      });
      filteredReqs = filteredReqs.filter(r => {
        const d = new Date(r.payment_date || r.created_at || r.login_date);
        return d >= startDate;
      });
    }
    if (end) {
      const endDate = new Date(end);
      endDate.setHours(23, 59, 59, 999);
      filteredFrs = filteredFrs.filter(f => {
        const d = new Date(f.approve_ho_date || f.zo_date || f.created_at);
        return d <= endDate;
      });
      filteredReqs = filteredReqs.filter(r => {
        const d = new Date(r.payment_date || r.created_at || r.login_date);
        return d <= endDate;
      });
    }
    // Return rows are already expanded, so apply the date range to the transaction date.
    // (Work-order filtering is applied below at allocation-row level.)
  }

  let filteredReturns = returnRows;
  if (metadata.workOrderFilter && metadata.workOrderFilter !== 'All') {
    const wo = metadata.workOrderFilter.trim().toLowerCase();
    filteredReturns = filteredReturns.filter(r => r.workOrder.toLowerCase() === wo);
  }
  if (dateRange) {
    const start = dateRange.start || dateRange.startDate;
    const end = dateRange.end || dateRange.endDate;
    if (start) filteredReturns = filteredReturns.filter(r => new Date(r.date) >= new Date(new Date(start).setHours(0, 0, 0, 0)));
    if (end) filteredReturns = filteredReturns.filter(r => new Date(r.date) <= new Date(new Date(end).setHours(23, 59, 59, 999)));
  }
  const rightSideTransactions = [
    ...filteredReqs.map(r => ({ transactionType: 'PAYMENT_REQUISITION', date: r.payment_date || r.zo_actioned_at || r.created_at || r.login_date, req: r })),
    ...filteredReturns
  ].sort((a, b) => new Date(a.date) - new Date(b.date));

  if (filteredFrs.length === 0 && rightSideTransactions.length === 0) {
    alert('No fund requests, payment requisitions, or excess fund returns found matching the selected criteria.');
    return;
  }

  // Row 1: Empty row
  const row1 = Array(23).fill('');

  // Row 2: Note merged over M2:N2 (col index 12 and 13 - 2nd Field & 3rd Field)
  const row2 = Array(23).fill('');
  row2[12] = 'If Material Main Head is “Sub Contractor” \nthe selected 2nd and 3rd dropdown values should be displayed in the 2nd and 3rd fields.';

  // Row 3: 23 Headers matching modified management specification
  const row3 = [
    'Date',
    'Approved amount of the ZO → HO Fund Request.',
    'ZO Name',
    'HO Name',
    'HO Approved Amount',
    'P',
    'Date',
    'JE Requisition No',
    'JE Name',
    'ZO Name',
    'Requisition PDF Name',
    'Material Main Head',
    '2nd Field',
    '3rd Field',
    'Remarks',
    'ZO Approved Amount',
    'Payment Status',
    'Paid Amount',
    'Payment Office',
    'Beneficiary Name',
    'Account No',
    'IFSC Code',
    'Bank Name',
    'Work_Order',
    'Work Order Details'
  ];

  const maxRows = Math.max(filteredFrs.length, rightSideTransactions.length);
  const dataRows = [];

  const formatDateVal = (dateStr) => {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' });
    } catch {
      return '';
    }
  };

  for (let i = 0; i < maxRows; i++) {
    const fr = filteredFrs[i] || null;
    const outflow = rightSideTransactions[i] || null;
    const req = outflow?.transactionType === 'PAYMENT_REQUISITION' ? outflow.req : null;
    const ret = outflow?.transactionType === 'EXCESS_FUND_RETURN' ? outflow : null;

    // Left Side: Inflow (ZO -> HO Fund Request)
    const frDate = fr ? formatDateVal(fr.approve_ho_date || fr.zo_date || fr.created_at) : '';
    const frDesc = fr ? (fr.transfer_from_account ? `Received from SNP (${fr.transfer_from_account})` : 'Received from SNP (NEFT)') : '';
    const frZoName = fr ? (fr.zo_name || fr.zo_user_id || '') : '';
    const frHoName = fr ? (fr.approve_ho_name || fr.approve_ho_user_id || '') : '';
    const frAmount = fr ? (Number(fr.approve_ho_amount || fr.zo_fr_amount || 0)) : null;

    // Right Side: Outflow (Payment Requisition)
    const reqDate = outflow ? formatDateVal(outflow.date) : '';
    const reqNo = req ? (req.requisition_no || '') : '';
    const jeName = req ? (req.requester_name || req.requester_user_id || '') : '';
    const zoName = req ? (req.approved_name || req.zo_name || req.zo_user_id || '') : (ret?.zoName || '');
    const reqPdfName = req ? (req.original_filename || (req.requisition_pdf_url ? req.requisition_pdf_url.split('/').pop() : '') || '') : '';
    const mainHead = req ? (req.material_main_head || '') : (ret?.mainHead || '');
    const isSubContractor = (mainHead || '').trim() === 'Sub Contractor';
    const secondField = req && isSubContractor ? (req.material_sub_head || '') : (ret?.secondField || '');
    const thirdField = req && isSubContractor ? (req.material_details || '') : (ret?.thirdField || '');
    const remarks = req ? (req.remarks_approved_authority || req.expen_head_remarks || '') : (ret?.remarks || '');
    const zoApprovedAmount = req ? Number(req.approved_amount ?? req.requisition_amount ?? 0) : (ret ? ret.amount : null);
    const paymentStatus = req ? (req.payment_status || '') : '';
    const paidAmount = req ? getRequisitionFinancialState(req).paidAmount : (ret ? zoApprovedAmount : null);
    const paymentOffice = req ? formatPaymentOffice(req.payment_destination, '') : (ret?.paymentOffice || (ret ? 'ZO Office' : ''));
    const beneficiaryName = req ? (req.beneficiary_name || (isSubContractor ? req.material_details : '') || '') : (ret?.beneficiaryName || '');
    const accountNo = req ? (req.beneficiary_ac_no || '') : (ret?.accountNo || '');
    const ifscCode = req ? (req.beneficiary_ifsc || '') : '';
    const bankName = req ? (req.beneficiary_bank_name || '') : '';
    const workOrder = req ? (req.work_order_no || '') : (ret?.workOrder || '');
    const workOrderDetails = req ? (req.site_details || '') : (ret?.workOrderDetails || '');

    dataRows.push([
      frDate,
      frDesc,
      frZoName,
      frHoName,
      frAmount,
      '', // Column F (P)
      reqDate,
      reqNo,
      jeName,
      zoName,
      reqPdfName,
      mainHead,
      secondField,
      thirdField,
      remarks,
      zoApprovedAmount,
      paymentStatus,
      paidAmount,
      paymentOffice,
      beneficiaryName,
      accountNo,
      ifscCode,
      bankName,
      workOrder,
      workOrderDetails
    ]);
  }

  const aoa = [row1, row2, row3, ...dataRows];
  const worksheet = XLSX.utils.aoa_to_sheet(aoa);

  // Column widths matching expanded 23-column specification
  worksheet['!cols'] = [
    { wch: 12 }, // A: Date
    { wch: 45 }, // B: Approved amount of ZO -> HO Fund Request
    { wch: 22 }, // C: ZO Name
    { wch: 22 }, // D: HO Name
    { wch: 22 }, // E: HO Approved Amount
    { wch: 10 }, // F: P
    { wch: 12 }, // G: Date
    { wch: 18 }, // H: JE Requisition No
    { wch: 22 }, // I: JE Name
    { wch: 22 }, // J: ZO Name
    { wch: 28 }, // K: Requisition PDF Name
    { wch: 20 }, // L: Material Main Head
    { wch: 24 }, // M: 2nd Field
    { wch: 22 }, // N: 3rd Field
    { wch: 16 }, // O: Remarks
    { wch: 22 }, // P: ZO Approved Amount
    { wch: 22 }, // Q: Payment Status
    { wch: 16 }, // R: Paid Amount
    { wch: 16 }, // S: Payment Office
    { wch: 30 }, // T: Beneficiary Name
    { wch: 20 }, // U: Account No
    { wch: 15 }, // V: IFSC Code
    { wch: 18 }, // W: Bank Name
    { wch: 16 }, // X: Work_Order
    { wch: 25 }  // Y: Work Order Details
  ];

  // Merge M2:N2 (col index 12 to 13 in 0-indexed coords for 2nd Field & 3rd Field)
  worksheet['!merges'] = [
    { s: { r: 1, c: 12 }, e: { r: 1, c: 13 } }
  ];

  // Number formatting for Column E (HO Approved Amount), P (ZO Approved Amount), and R (Paid Amount)
  for (let r = 3; r < aoa.length; r++) {
    const eRef = XLSX.utils.encode_cell({ r, c: 4 });
    if (worksheet[eRef] && typeof worksheet[eRef].v === 'number') {
      worksheet[eRef].z = '#,##0.00';
    }
    const pRef = XLSX.utils.encode_cell({ r, c: 15 });
    if (worksheet[pRef] && typeof worksheet[pRef].v === 'number') {
      worksheet[pRef].z = '#,##0.00';
    }
    const paidRef = XLSX.utils.encode_cell({ r, c: 17 });
    if (worksheet[paidRef] && typeof worksheet[paidRef].v === 'number') {
      worksheet[paidRef].z = '#,##0.00';
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Sheet1");

  const dateSuffix = new Date().toISOString().split('T')[0];
  const cleanWo = (metadata.workOrderFilter && metadata.workOrderFilter !== 'All') ? `_${metadata.workOrderFilter.replace(/[^a-zA-Z0-9_-]/g, '_')}` : '';
  const filename = `Expenditure_Sheet${cleanWo}_${dateSuffix}.xlsx`;
  XLSX.writeFile(workbook, filename);
}

// Keep bank account numbers as text so Excel preserves leading zeros and precision.
const employeeBeneficiaryColumns = employee => ({
  "Beneficiary Name": employee.beneficiary?.beneficiary_name || '',
  "Beneficiary Account Number": employee.beneficiary?.account_number || '',
  "Beneficiary IFSC": employee.beneficiary?.ifsc || '',
  "Beneficiary Bank": employee.beneficiary?.beneficiary_bank_name || employee.beneficiary?.beneficiary_bank?.bank_name || '',
});

/**
 * Exports Employee & Worker Master directory records to Excel.
 * Includes linked beneficiary details after the employee directory columns.
 *
 * @param {Array} employees
 */
export async function exportEmployeesToExcel(employees) {
  if (!employees || employees.length === 0) {
    alert('No employee records to export.');
    return;
  }

  const XLSX = await import('xlsx');

  const formattedRows = employees.map((emp, index) => {
    const erpUser = emp.erp_user;
    const erpRole = erpUser?.role || emp.erp_role || (erpUser ? erpUser.role : 'No ERP account');
    const erpAccount = erpUser
      ? (erpUser.display_name ? `${erpUser.display_name} (${erpUser.role || ''})` : (erpUser.email || 'ERP User'))
      : 'No ERP account';

    return {
      "Sl. No.": index + 1,
      "Employee ID": emp.employee_code || '',
      "Employee Name": emp.employee_name || '',
      "Employee Category": emp.employee_category || '',
      "Department / Function": emp.department || '',
      "Contact Number": emp.contact_number || '—',
      "Existing ERP Role": erpRole || 'No ERP account',
      "Existing ERP Account": erpAccount,
      "Joining Date": emp.joining_date || '',
      "Active Status": emp.active_status || 'Active',
      ...employeeBeneficiaryColumns(emp)
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Employee & Worker Master");

  const dateSuffix = new Date().toISOString().split('T')[0];
  XLSX.writeFile(workbook, `Employee_Master_${dateSuffix}.xlsx`);
}

/**
 * Exports Permanent Employee Pay Structure records to Excel.
 * Follows the approved 11-field specification order.
 *
 * @param {Array} payRecords Array of permanent employees with active pay structures
 */
export async function exportPermanentPayStructuresToExcel(payRecords) {
  if (!payRecords || payRecords.length === 0) {
    alert('No permanent employee pay structure records to export.');
    return;
  }

  const XLSX = await import('xlsx');

  const formattedRows = payRecords.map((item, index) => {
    const emp = item.employee || item;
    const active = item.active_structure
      || (Array.isArray(item.pay_structures) ? (item.pay_structures.find(p => p.status === 'Active') || item.pay_structures[0]) : null);

    return {
      "Sl. No.": index + 1,
      "Employee ID": emp.employee_code || '',
      "Employee Name": emp.employee_name || '',
      "Permanent Employee Category": emp.employee_category || '',
      "Pay Basis": active?.pay_basis || '—',
      "Guaranteed Monthly Gross (₹)": active?.guaranteed_monthly_gross != null ? Number(active.guaranteed_monthly_gross) : 0,
      "EPF Enrolment": active ? (active.epf_enrolment ? 'Enrolled' : 'Not enrolled') : '—',
      "ESI Enrolment": active ? (active.esi_enrolment ? 'Enrolled' : 'Not enrolled') : '—',
      "Pay Structure Status": active?.status || 'No Pay Structure'
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Permanent Pay Structure");

  const dateSuffix = new Date().toISOString().split('T')[0];
  XLSX.writeFile(workbook, `Permanent_Pay_Structures_${dateSuffix}.xlsx`);
}

/**
 * Exports the revision history of a specific permanent employee to Excel.
 *
 * @param {Object} employee
 * @param {Array} revisions
 */
export async function exportEmployeeRevisionsToExcel(employee, revisions) {
  if (!revisions || revisions.length === 0) {
    alert('No pay revisions found to export for this employee.');
    return;
  }

  const XLSX = await import('xlsx');

  const formattedRows = revisions.map((rev, index) => ({
    "Sl. No.": index + 1,
    "Employee ID": employee?.employee_code || '',
    "Employee Name": employee?.employee_name || '',
    "Permanent Employee Category": employee?.employee_category || '',
    "Revision": `Rev #${rev.revision_number}`,
    "Pay Basis": rev.pay_basis || '',
    "Guaranteed Monthly Gross (₹)": rev.guaranteed_monthly_gross != null ? Number(rev.guaranteed_monthly_gross) : 0,
    "EPF Enrolment": rev.epf_enrolment ? 'Enrolled' : 'Not enrolled',
    "ESI Enrolment": rev.esi_enrolment ? 'Enrolled' : 'Not enrolled',
    "Status": rev.status || '',
    "Updated Date": rev.updated_at ? new Date(rev.updated_at).toLocaleDateString('en-IN') : ''
  }));

  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, `Revisions - ${employee?.employee_code || 'EMP'}`);

  const dateSuffix = new Date().toISOString().split('T')[0];
  XLSX.writeFile(workbook, `Pay_Revisions_${employee?.employee_code || 'EMP'}_${dateSuffix}.xlsx`);
}

/**
 * Exports both Employee Master and Permanent Pay Structure sheets in a single Excel workbook.
 *
 * @param {Array} employees
 * @param {Array} payRecords
 */
export async function exportAllEmployeeSheetsToExcel(employees, payRecords) {
  if ((!employees || employees.length === 0) && (!payRecords || payRecords.length === 0)) {
    alert('No employee data available to export.');
    return;
  }

  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();

  // Sheet 1: Employee & Worker Master
  if (employees && employees.length > 0) {
    const empRows = employees.map((emp, index) => {
      const erpUser = emp.erp_user;
      const erpRole = erpUser?.role || emp.erp_role || (erpUser ? erpUser.role : 'No ERP account');
      const erpAccount = erpUser
        ? (erpUser.display_name ? `${erpUser.display_name} (${erpUser.role || ''})` : (erpUser.email || 'ERP User'))
        : 'No ERP account';

      return {
        "Sl. No.": index + 1,
        "Employee ID": emp.employee_code || '',
        "Employee Name": emp.employee_name || '',
        "Employee Category": emp.employee_category || '',
        "Department / Function": emp.department || '',
        "Contact Number": emp.contact_number || '—',
        "Existing ERP Role": erpRole || 'No ERP account',
        "Existing ERP Account": erpAccount,
        "Joining Date": emp.joining_date || '',
        "Active Status": emp.active_status || 'Active',
        ...employeeBeneficiaryColumns(emp)
      };
    });
    const empSheet = XLSX.utils.json_to_sheet(empRows);
    XLSX.utils.book_append_sheet(workbook, empSheet, "Employee & Worker Master");
  }

  // Sheet 2: Permanent Employee Pay Structure
  if (payRecords && payRecords.length > 0) {
    const payRows = payRecords.map((item, index) => {
      const emp = item.employee || item;
      const active = item.active_structure
        || (Array.isArray(item.pay_structures) ? (item.pay_structures.find(p => p.status === 'Active') || item.pay_structures[0]) : null);

      return {
        "Sl. No.": index + 1,
        "Employee ID": emp.employee_code || '',
        "Employee Name": emp.employee_name || '',
        "Permanent Employee Category": emp.employee_category || '',
        "Pay Basis": active?.pay_basis || '—',
        "Guaranteed Monthly Gross (₹)": active?.guaranteed_monthly_gross != null ? Number(active.guaranteed_monthly_gross) : 0,
        "EPF Enrolment": active ? (active.epf_enrolment ? 'Enrolled' : 'Not enrolled') : '—',
        "ESI Enrolment": active ? (active.esi_enrolment ? 'Enrolled' : 'Not enrolled') : '—',
        "Pay Structure Status": active?.status || 'No Pay Structure'
      };
    });
    const paySheet = XLSX.utils.json_to_sheet(payRows);
    XLSX.utils.book_append_sheet(workbook, paySheet, "Permanent Pay Structure");
  }

  const dateSuffix = new Date().toISOString().split('T')[0];
  XLSX.writeFile(workbook, `SN_Polymers_Employee_Master_and_Pay_${dateSuffix}.xlsx`);
}
