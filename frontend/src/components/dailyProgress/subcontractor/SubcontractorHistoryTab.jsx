import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSubcontractorDailyHistory } from '../../../api/dailyProgressApi';
import {
  Badge,
  Button,
  Input,
  Pagination,
  Select,
  SkeletonTable,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow
} from '../../ui';
import {
  diffDaysUtc,
  formatScaledQty,
  getMonthRange,
  isValidCalendarDate,
  toScaledInt
} from './subcontractQtyMath';

function formatIstTimestamp(isoString) {
  if (!isoString) return '—';
  try {
    return new Date(isoString).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return isoString;
  }
}

const SubcontractorHistoryTab = ({
  workOrderNo,
  selectedWorkDate,
  page,
  onPageChange,
  onSelectDateRow
}) => {
  const defaultMonth = useMemo(() => getMonthRange(selectedWorkDate), [selectedWorkDate]);

  // Explicit mode: 'month' (selected month) | 'all' (neither date sent) | 'custom'
  const [dateMode, setDateMode] = useState('month');
  const [dateFrom, setDateFrom] = useState(defaultMonth.dateFrom);
  const [dateTo, setDateTo] = useState(defaultMonth.dateTo);
  const [subcontractorId, setSubcontractorId] = useState('');
  const [subcontractWorkId, setSubcontractWorkId] = useState('');

  // Keep Selected Month synced with selectedWorkDate when user hasn't switched to Custom or Show All Dates
  useEffect(() => {
    if (dateMode === 'month') {
      setDateFrom(defaultMonth.dateFrom);
      setDateTo(defaultMonth.dateTo);
    }
  }, [dateMode, defaultMonth]);

  // Client validation mirroring backend constraints
  const rangeError = useMemo(() => {
    if (dateMode === 'all') return '';
    const hasFrom = Boolean(dateFrom);
    const hasTo = Boolean(dateTo);
    if (hasFrom !== hasTo) {
      return 'Provide both From Date and To Date, or switch to Show All Dates.';
    }
    if (hasFrom && hasTo) {
      if (!isValidCalendarDate(dateFrom) || !isValidCalendarDate(dateTo)) {
        return 'Enter valid YYYY-MM-DD dates.';
      }
      if (dateFrom > dateTo) {
        return 'From Date cannot be after To Date.';
      }
      if (diffDaysUtc(dateFrom, dateTo) > 366) {
        return 'Date range cannot exceed 366 days. Use Show All Dates to browse multi-year history.';
      }
    }
    return '';
  }, [dateMode, dateFrom, dateTo]);

  const queryParams = useMemo(() => {
    const params = {
      work_order_no: workOrderNo,
      page,
      limit: 20
    };
    if (dateMode !== 'all' && dateFrom && dateTo && !rangeError) {
      params.date_from = dateFrom;
      params.date_to = dateTo;
    }
    if (subcontractorId) params.subcontractor_id = subcontractorId;
    if (subcontractWorkId) params.subcontract_work_id = subcontractWorkId;
    return params;
  }, [workOrderNo, page, dateMode, dateFrom, dateTo, rangeError, subcontractorId, subcontractWorkId]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['subcontractor-daily-history', queryParams],
    queryFn: async () => {
      const res = await getSubcontractorDailyHistory(queryParams);
      return res.data;
    },
    enabled: Boolean(workOrderNo) && !rangeError,
    staleTime: 20 * 1000
  });

  const rows = data?.rows || [];
  const filterOptions = data?.filter_options || { contractors: [], works: [] };
  const pagination = data?.pagination || { page: 1, totalPages: 1, total: 0 };

  const handleUseSelectedMonth = () => {
    setDateMode('month');
    setDateFrom(defaultMonth.dateFrom);
    setDateTo(defaultMonth.dateTo);
    onPageChange(1);
  };

  const handleShowAllDates = () => {
    setDateMode('all');
    setDateFrom('');
    setDateTo('');
    onPageChange(1);
  };

  const handleCustomDateFrom = (val) => {
    setDateMode('custom');
    setDateFrom(val);
    onPageChange(1);
  };

  const handleCustomDateTo = (val) => {
    setDateMode('custom');
    setDateTo(val);
    onPageChange(1);
  };

  const handleContractorChange = (val) => {
    setSubcontractorId(val);
    onPageChange(1);
  };

  const handleWorkChange = (val) => {
    setSubcontractWorkId(val);
    onPageChange(1);
  };

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="glass-panel p-5 rounded-3xl border border-white/5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={dateMode === 'month' ? 'amber' : 'glass'}
              size="xs"
              onClick={handleUseSelectedMonth}
            >
              Selected Month ({defaultMonth.dateFrom.slice(0, 7)})
            </Button>
            <Button
              variant={dateMode === 'all' ? 'amber' : 'glass'}
              size="xs"
              onClick={handleShowAllDates}
            >
              Show All Dates
            </Button>
          </div>
          {dateMode === 'all' && (
            <Badge variant="indigo" showDot={false}>
              Showing All Dates · Paginated Across Years
            </Badge>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Input
            type="date"
            label="From Date"
            size="sm"
            value={dateMode === 'all' ? '' : dateFrom}
            disabled={dateMode === 'all'}
            onChange={(e) => handleCustomDateFrom(e.target.value)}
          />
          <Input
            type="date"
            label="To Date"
            size="sm"
            value={dateMode === 'all' ? '' : dateTo}
            disabled={dateMode === 'all'}
            onChange={(e) => handleCustomDateTo(e.target.value)}
          />
          <Select
            label="Subcontractor"
            size="sm"
            value={subcontractorId}
            onChange={(e) => handleContractorChange(e.target.value)}
          >
            <option value="">All Subcontractors</option>
            {(filterOptions.contractors || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select
            label="Work Item"
            size="sm"
            value={subcontractWorkId}
            onChange={(e) => handleWorkChange(e.target.value)}
          >
            <option value="">All Work Items</option>
            {(filterOptions.works || []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.sub_head}{w.unit ? ` (${w.unit})` : ''}
              </option>
            ))}
          </Select>
        </div>

        {rangeError && (
          <div role="alert" className="text-xs font-semibold text-red-400">
            {rangeError}
          </div>
        )}
      </div>

      {/* History Results Table */}
      <div className="glass-panel rounded-3xl border border-white/5 overflow-hidden">
        {isLoading ? (
          <SkeletonTable rows={6} cols={7} />
        ) : error ? (
          <div role="alert" className="p-6 text-xs text-red-300 space-y-1">
            <div className="font-bold uppercase tracking-wider">Failed to Load History</div>
            <p>{error?.response?.data?.message || error.message || 'Unable to load subcontractor work history.'}</p>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-bold text-slate-200">
              No Subcontractor Progress Entries Found
            </p>
            <p className="text-xs text-slate-400">
              {dateMode === 'all'
                ? 'No daily work entries have been recorded for this Work Order under the active filters.'
                : 'No entries match this date window and filters.'}
            </p>
            {dateMode !== 'all' && (
              <Button variant="secondary" size="sm" onClick={handleShowAllDates}>
                Show All Dates
              </Button>
            )}
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <tr>
                  <TableCell isHeader>Work Date</TableCell>
                  <TableCell isHeader>Subcontractor</TableCell>
                  <TableCell isHeader>Work Item</TableCell>
                  <TableCell isHeader>Unit</TableCell>
                  <TableCell isHeader align="right">Qty Completed</TableCell>
                  <TableCell isHeader>Updated By</TableCell>
                  <TableCell isHeader>Scope Status</TableCell>
                </tr>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow
                    key={row.id}
                    interactive
                    onClick={() => onSelectDateRow(row.work_date)}
                    title={`Open ${row.work_date} in Daily Entry`}
                  >
                    <TableCell className="font-mono font-bold text-amber-400 whitespace-nowrap">
                      {row.work_date}
                    </TableCell>
                    <TableCell className="font-semibold text-slate-100">
                      {row.subcontractor_name}
                    </TableCell>
                    <TableCell>
                      <div className="font-bold text-slate-100">{row.sub_head}</div>
                      {row.material_details && (
                        <div className="text-[11px] text-slate-400">{row.material_details}</div>
                      )}
                    </TableCell>
                    <TableCell className="font-mono uppercase text-slate-300">
                      {row.unit}
                    </TableCell>
                    <TableCell align="right" className="font-mono font-bold text-slate-100">
                      {formatScaledQty(toScaledInt(row.completed_qty))}
                    </TableCell>
                    <TableCell className="text-[11px] text-slate-400">
                      <div className="text-slate-200 font-semibold">
                        {row.updated_by_name || row.updated_by || '—'}
                      </div>
                      <div className="font-mono text-[10px]">{formatIstTimestamp(row.updated_at)}</div>
                    </TableCell>
                    <TableCell>
                      {row.in_current_scope ? (
                        <Badge variant="emerald" showDot={false}>
                          Active Scope
                        </Badge>
                      ) : (
                        <div className="space-y-0.5">
                          <Badge variant="slate" showDot={false}>
                            Out of Scope
                          </Badge>
                          <div className="text-[10px] font-mono text-slate-400">
                            Saved Rev {row.last_saved_cost_estimate_revision ?? '—'}
                          </div>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <Pagination
              currentPage={pagination.page || page}
              totalPages={pagination.totalPages || 1}
              totalRecords={pagination.total}
              showLabel
              onPageChange={onPageChange}
            />
          </>
        )}
      </div>
    </div>
  );
};

export default SubcontractorHistoryTab;
