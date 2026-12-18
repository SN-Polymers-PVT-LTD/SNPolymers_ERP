import {
  addScaled,
  formatScaledQty,
  getTodayIstDateString,
  toScaledInt
} from '../components/dailyProgress/subcontractor/subcontractQtyMath';

function safeFilenamePart(value) {
  return String(value || 'WorkOrder')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 80);
}

function formatIstDateTime(value) {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return String(value);
  }
}

function excelQtyValue(qtyStr) {
  if (qtyStr === null || qtyStr === undefined || qtyStr === '') return '';
  const trimmed = String(qtyStr).trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return trimmed;
  const [intPart] = (trimmed.startsWith('-') ? trimmed.slice(1) : trimmed).split('.');
  // Keep very large (>14 integer digit) exact values as text so Excel floats don't round them
  if (intPart.length > 13) return trimmed;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : trimmed;
}

/**
 * Fetches every paged Subcontractor Daily Work history record across all dates
 * for a given Work Order (date_from/date_to intentionally omitted).
 */
export async function fetchAllSubcontractorDailyHistory(fetchPage, workOrderNo) {
  const baseParams = {
    work_order_no: workOrderNo,
    page: 1,
    limit: 100
  };
  const firstResponse = await fetchPage(baseParams);
  const allRows = [...(firstResponse?.data?.rows || [])];
  const pagination = firstResponse?.data?.pagination || {};
  const totalPages = pagination.totalPages || 1;

  for (let nextPage = 2; nextPage <= totalPages; nextPage += 1) {
    const response = await fetchPage({ ...baseParams, page: nextPage });
    allRows.push(...(response?.data?.rows || []));
  }

  const uniqueRows = [...new Map(allRows.map((row) => [row.id, row])).values()];
  if (Number.isInteger(pagination.total) && uniqueRows.length < pagination.total) {
    throw new Error('Subcontractor daily work history changed during export. Please retry.');
  }

  return uniqueRows;
}

/**
 * Exports all Subcontractor Daily Work entries across all dates for a Work Order to Excel (.xlsx).
 */
export async function exportSubcontractorDailyWorkToExcel({
  workOrderNo,
  historyRows = [],
  entryContext = null
}) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const todayIst = getTodayIstDateString();

  const sortedHistory = [...historyRows].sort((a, b) => {
    const dateCmp = String(a.work_date || '').localeCompare(String(b.work_date || ''));
    if (dateCmp !== 0) return dateCmp;
    const contractorCmp = String(a.subcontractor_name || '').localeCompare(String(b.subcontractor_name || ''));
    if (contractorCmp !== 0) return contractorCmp;
    return String(a.sub_head || '').localeCompare(String(b.sub_head || ''));
  });

  // Aggregate exact BigInt cumulative quantities across all dates per (contractor, work)
  const cumulativeByPair = new Map();
  for (const row of sortedHistory) {
    const key = `${row.subcontractor_id}|${row.subcontract_work_id}`;
    const prev = cumulativeByPair.get(key) || {
      subcontractor_name: row.subcontractor_name || '',
      sub_head: row.sub_head || '',
      material_details: row.material_details || '',
      unit: row.unit || '',
      in_current_scope: Boolean(row.in_current_scope),
      current_approved_qty: row.current_approved_qty,
      totalScaled: 0n,
      entryCount: 0,
      firstDate: row.work_date || '',
      lastDate: row.work_date || ''
    };
    const qtyScaled = toScaledInt(row.completed_qty) ?? 0n;
    cumulativeByPair.set(key, {
      ...prev,
      in_current_scope: Boolean(row.in_current_scope),
      current_approved_qty: row.current_approved_qty ?? prev.current_approved_qty,
      totalScaled: addScaled(prev.totalScaled, qtyScaled),
      entryCount: prev.entryCount + 1,
      firstDate: !prev.firstDate || (row.work_date && row.work_date < prev.firstDate) ? (row.work_date || prev.firstDate) : prev.firstDate,
      lastDate: !prev.lastDate || (row.work_date && row.work_date > prev.lastDate) ? (row.work_date || prev.lastDate) : prev.lastDate
    });
  }

  // Merge any active scope rows with 0 entries so Summary shows the complete WO subcontractor scope too
  for (const scopeRow of entryContext?.rows || []) {
    const key = `${scopeRow.subcontractor_id}|${scopeRow.subcontract_work_id}`;
    if (!cumulativeByPair.has(key)) {
      cumulativeByPair.set(key, {
        subcontractor_name: scopeRow.subcontractor_name || '',
        sub_head: scopeRow.sub_head || '',
        material_details: scopeRow.material_details || '',
        unit: scopeRow.unit_snapshot || scopeRow.unit || '',
        in_current_scope: true,
        current_approved_qty: scopeRow.approved_qty,
        totalScaled: 0n,
        entryCount: 0,
        firstDate: '',
        lastDate: ''
      });
    }
  }

  const ceInfo = entryContext?.cost_estimate || entryContext?.latest_cost_estimate;

  // Sheet 1: Daily Work Entries (All Dates)
  const detailHeaders = [
    'No.',
    'Work Order',
    'Work Date',
    'Subcontractor',
    'Work Item',
    'Material / Work Details',
    'Unit',
    'Qty Completed',
    'Scope Status',
    'Current Approved Est. Qty',
    'CE Revision Saved',
    'Updated By',
    'Updated At (IST)'
  ];

  const detailRows = sortedHistory.map((row, index) => [
    index + 1,
    row.work_order_no || workOrderNo,
    row.work_date || '',
    row.subcontractor_name || '',
    row.sub_head || '',
    row.material_details || '',
    row.unit || '',
    excelQtyValue(row.completed_qty),
    row.in_current_scope ? 'Active Scope' : 'Out of Scope',
    row.in_current_scope && row.current_approved_qty != null
      ? excelQtyValue(row.current_approved_qty)
      : '',
    row.last_saved_cost_estimate_revision ?? '',
    row.updated_by_name || row.updated_by || '',
    formatIstDateTime(row.updated_at)
  ]);

  const entriesSheet = XLSX.utils.aoa_to_sheet([detailHeaders, ...detailRows]);
  entriesSheet['!cols'] = [6, 18, 14, 24, 24, 30, 10, 16, 15, 22, 16, 22, 22].map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(workbook, entriesSheet, 'Daily Work Entries');

  // Sheet 2: Summary & Cumulative Scope
  const summaryMetaRows = [
    ['Subcontractor Daily Work Export (All Dates)'],
    ['Work Order', workOrderNo],
    ['Project Status', entryContext?.project_status || ''],
    [
      'Cost Estimate',
      ceInfo ? `Rev ${ceInfo.estimate_revision ?? '—'} (${ceInfo.estimate_status || ''})` : 'None Approved'
    ],
    ['Total Daily Entry Rows Exported', sortedHistory.length],
    ['Exported At (IST)', formatIstDateTime(new Date().toISOString())],
    [],
    [
      'Subcontractor',
      'Work Item',
      'Material / Work Details',
      'Unit',
      'Scope Status',
      'Approved Est. Qty',
      'Total Completed (All Dates)',
      'Remaining',
      'Days Logged',
      'First Entry Date',
      'Last Entry Date'
    ]
  ];

  const summaryTableRows = [...cumulativeByPair.values()]
    .sort((a, b) => {
      const cCmp = a.subcontractor_name.localeCompare(b.subcontractor_name);
      if (cCmp !== 0) return cCmp;
      return a.sub_head.localeCompare(b.sub_head);
    })
    .map((item) => {
      const approvedScaled = toScaledInt(item.current_approved_qty);
      const remainingText =
        approvedScaled !== null
          ? formatScaledQty(approvedScaled - item.totalScaled)
          : '';
      return [
        item.subcontractor_name,
        item.sub_head,
        item.material_details,
        item.unit,
        item.in_current_scope ? 'Active Scope' : 'Out of Scope',
        item.current_approved_qty != null ? excelQtyValue(item.current_approved_qty) : '',
        excelQtyValue(formatScaledQty(item.totalScaled)),
        remainingText !== '' ? excelQtyValue(remainingText) : '',
        item.entryCount,
        item.firstDate,
        item.lastDate
      ];
    });

  const summarySheet = XLSX.utils.aoa_to_sheet([...summaryMetaRows, ...summaryTableRows]);
  summarySheet['!cols'] = [24, 24, 30, 10, 15, 18, 24, 16, 12, 16, 16].map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Summary');

  const filename = `Subcontractor_Daily_Work_${safeFilenamePart(workOrderNo)}_All_Dates_${todayIst}.xlsx`;
  XLSX.writeFile(workbook, filename);
  return { filename, exportedCount: sortedHistory.length };
}

