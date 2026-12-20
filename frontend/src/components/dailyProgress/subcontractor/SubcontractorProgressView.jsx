import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getSubcontractorDailyEntry,
  getSubcontractorDailyHistory,
  saveSubcontractorDailyEntry
} from '../../../api/dailyProgressApi';
import {
  exportSubcontractorDailyWorkToExcel,
  fetchAllSubcontractorDailyHistory
} from '../../../utils/subcontractDailyExport';
import {
  Badge,
  Button,
  Input,
  Modal,
  Select
} from '../../ui';
import SubcontractorEntryTable from './SubcontractorEntryTable';
import SubcontractorHistoryTab from './SubcontractorHistoryTab';
import SubcontractorWorkOrderCards from './SubcontractorWorkOrderCards';
import {
  getRowPairKey,
  getTodayIstDateString,
  isFutureIstDate,
  isValidCalendarDate,
  normalizeQtyString
} from './subcontractQtyMath';

function isRowRevertedToBase(rawValue, baseRow) {
  const trimmed = String(rawValue ?? '').trim();
  if (baseRow?.on_date_qty === null || baseRow?.on_date_qty === undefined) {
    return trimmed === '';
  }
  if (trimmed === '') return false;
  return normalizeQtyString(trimmed) === normalizeQtyString(baseRow.on_date_qty);
}

const SubcontractorProgressView = ({
  projects,
  loadingProjects = false,
  activeWONo,
  workDate,
  subTab,
  subPage,
  userRole,
  onSelectWO,
  onChangeWorkDate,
  onOpenEntryForDate,
  onChangeSubTab,
  onChangeSubPage,
  registerNavigationGuard
}) => {
  const queryClient = useQueryClient();
  const contextKey = `${activeWONo}::${workDate}`;

  const [dateInputError, setDateInputError] = useState('');
  const [draftSession, setDraftSession] = useState(null);
  const [explicitConflict, setExplicitConflict] = useState(null);
  const [saveFeedback, setSaveFeedback] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportFeedback, setExportFeedback] = useState(null);
  const [pendingTransition, setPendingTransition] = useState(null);
  const [revokedWorkOrder, setRevokedWorkOrder] = useState(null);
  const accessRevoked = revokedWorkOrder === activeWONo;

  // Reset local draft/conflict state only when contextKey legitimately changes after user confirmation
  useEffect(() => {
    setDraftSession((prev) => (prev && prev.contextKey === contextKey ? prev : null));
    setExplicitConflict(null);
    setSaveFeedback(null);
    setExportFeedback(null);
    setDateInputError('');
  }, [contextKey]);

  const projectOptions = useMemo(() => {
    const list = Array.isArray(projects) ? [...projects] : [];
    if (activeWONo && !list.some((p) => p.work_order_no === activeWONo)) {
      list.unshift({ work_order_no: activeWONo, zone: '', status: '' });
    }
    return list;
  }, [projects, activeWONo]);

  const entryQueryKey = useMemo(
    () => ['subcontractor-daily-entry', activeWONo, workDate],
    [activeWONo, workDate]
  );

  const {
    data: cachedEntry,
    isLoading,
    isFetching,
    error: entryError
  } = useQuery({
    queryKey: entryQueryKey,
    queryFn: async () => {
      const res = await getSubcontractorDailyEntry({
        work_order_no: activeWONo,
        work_date: workDate
      });
      return res.data?.entry ?? null;
    },
    enabled: Boolean(activeWONo && workDate && !accessRevoked),
    staleTime: 20 * 1000
  });
  const accessDenied = accessRevoked || entryError?.response?.status === 403;
  const serverEntry = accessDenied ? null : cachedEntry;

  const activeDraftSession =
    draftSession && draftSession.contextKey === contextKey ? draftSession : null;
  const draftValues = activeDraftSession?.values || {};
  const hasDirtyDrafts = Object.keys(draftValues).length > 0;

  // Detect any background drift (scope revision or row version bump) & orphaned drafts without altering draftSession
  const { conflictSummary, orphanedDrafts } = useMemo(() => {
    if (!activeDraftSession || !serverEntry) {
      return {
        conflictSummary: { hasScopeConflict: false, rowConflicts: [] },
        orphanedDrafts: []
      };
    }

    const latestCEId = serverEntry.cost_estimate?.estimate_id ?? null;
    const latestCERev = serverEntry.cost_estimate?.estimate_revision ?? null;
    const hasScopeConflict =
      activeDraftSession.baseEstimateId !== latestCEId ||
      activeDraftSession.baseEstimateRevision !== latestCERev;

    const latestByPair = new Map(
      (serverEntry.rows || []).map((r) => [
        getRowPairKey(r.subcontractor_id, r.subcontract_work_id),
        r
      ])
    );

    const unavailableByWorkId = new Map(
      (serverEntry.unavailable_items || []).map((item) => [item.subcontract_work_id, item])
    );

    const rowConflicts = [];
    const orphans = [];

    for (const [pairKey, draftValue] of Object.entries(activeDraftSession.values)) {
      const baseRow = activeDraftSession.baseRows?.[pairKey];
      const latestRow = latestByPair.get(pairKey);

      if (!latestRow) {
        const [, subcontractWorkId] = pairKey.split('|');
        const unavail = unavailableByWorkId.get(subcontractWorkId);
        orphans.push({
          pairKey,
          draftValue,
          subcontractorName: baseRow?.subcontractor_name || 'Subcontractor',
          workTitle: baseRow?.sub_head || unavail?.sub_head || 'Work Item',
          unit: baseRow?.unit_snapshot || baseRow?.unit || unavail?.unit || '',
          reason:
            unavail?.reason ||
            (serverEntry.unavailable_reason === 'ESTIMATE_REOPENED'
              ? 'Cost Estimate was reopened.'
              : 'Removed from Final Approved Cost Estimate scope or inactive master link.')
        });
        continue;
      }

      if (
        baseRow &&
        (latestRow.row_version !== baseRow.row_version ||
          latestRow.approved_qty !== baseRow.approved_qty ||
          latestRow.before_qty !== baseRow.before_qty)
      ) {
        rowConflicts.push({
          pairKey,
          label: `${latestRow.subcontractor_name} · ${latestRow.sub_head}`,
          baseVersion: baseRow.row_version,
          baseQty: baseRow.on_date_qty,
          baseApprovedQty: baseRow.approved_qty,
          latestVersion: latestRow.row_version,
          latestQty: latestRow.on_date_qty,
          latestApprovedQty: latestRow.approved_qty,
          latestUpdatedBy: latestRow.updated_by_name
        });
      }
    }

    return {
      conflictSummary: { hasScopeConflict, rowConflicts },
      orphanedDrafts: orphans
    };
  }, [activeDraftSession, serverEntry]);

  const handleCellChange = useCallback((row, nextRawValue) => {
    const pairKey = getRowPairKey(row.subcontractor_id, row.subcontract_work_id);
    setSaveFeedback(null);

    setDraftSession((prev) => {
      const current =
        prev && prev.contextKey === contextKey
          ? prev
          : {
              contextKey,
              baseEstimateId: serverEntry?.cost_estimate?.estimate_id ?? null,
              baseEstimateRevision: serverEntry?.cost_estimate?.estimate_revision ?? null,
              baseRows: {},
              values: {}
            };

      const baseRow = current.baseRows[pairKey] || row;
      const nextBaseRows = { ...current.baseRows, [pairKey]: baseRow };
      const nextValues = { ...current.values };

      if (isRowRevertedToBase(nextRawValue, baseRow)) {
        delete nextValues[pairKey];
        delete nextBaseRows[pairKey];
      } else {
        nextValues[pairKey] = nextRawValue;
      }

      if (Object.keys(nextValues).length === 0) {
        return null;
      }

      return {
        ...current,
        baseRows: nextBaseRows,
        values: nextValues
      };
    });
  }, [contextKey, serverEntry]);

  const handleDismissOrphanDraft = useCallback((pairKey) => {
    setDraftSession((prev) => {
      if (!prev || prev.contextKey !== contextKey) return prev;
      const nextValues = { ...prev.values };
      const nextBaseRows = { ...prev.baseRows };
      delete nextValues[pairKey];
      delete nextBaseRows[pairKey];
      if (Object.keys(nextValues).length === 0) {
        setExplicitConflict(null);
        return null;
      }
      return {
        ...prev,
        values: nextValues,
        baseRows: nextBaseRows
      };
    });
  }, [contextKey]);

  const handleAdoptLatestBaseline = useCallback(() => {
    if (!serverEntry) return;
    const latestByPair = new Map(
      (serverEntry.rows || []).map((r) => [
        getRowPairKey(r.subcontractor_id, r.subcontract_work_id),
        r
      ])
    );

    setDraftSession((prev) => {
      if (!prev || prev.contextKey !== contextKey) return prev;
      const nextValues = {};
      const nextBaseRows = {};

      for (const [pairKey, val] of Object.entries(prev.values)) {
        const latestRow = latestByPair.get(pairKey);
        if (!latestRow) {
          // Keep orphaned drafts explicitly surfaced rather than losing them
          nextValues[pairKey] = val;
          if (prev.baseRows[pairKey]) nextBaseRows[pairKey] = prev.baseRows[pairKey];
        } else {
          nextValues[pairKey] = val;
          nextBaseRows[pairKey] = latestRow;
        }
      }

      return {
        contextKey,
        baseEstimateId: serverEntry.cost_estimate?.estimate_id ?? null,
        baseEstimateRevision: serverEntry.cost_estimate?.estimate_revision ?? null,
        baseRows: nextBaseRows,
        values: nextValues
      };
    });

    setExplicitConflict(null);
    setSaveFeedback(null);
  }, [contextKey, serverEntry]);

  const handleDiscardDrafts = useCallback(() => {
    setDraftSession(null);
    setExplicitConflict(null);
    setSaveFeedback(null);
    queryClient.invalidateQueries({ queryKey: entryQueryKey });
  }, [entryQueryKey, queryClient]);

  const saveMutation = useMutation({
    mutationFn: (entriesBatch) =>
      saveSubcontractorDailyEntry({
        work_order_no: activeWONo,
        work_date: workDate,
        expected_cost_estimate_id:
          activeDraftSession?.baseEstimateId ?? serverEntry?.cost_estimate?.estimate_id,
        expected_cost_estimate_revision:
          activeDraftSession?.baseEstimateRevision ?? serverEntry?.cost_estimate?.estimate_revision,
        entries: entriesBatch
      }),
    onSuccess: (res) => {
      const updatedEntry = res.data?.entry;
      if (updatedEntry) {
        queryClient.setQueryData(entryQueryKey, updatedEntry);
      } else {
        queryClient.invalidateQueries({ queryKey: entryQueryKey });
      }
      queryClient.invalidateQueries({ queryKey: ['subcontractor-daily-history'] });
      setDraftSession(null);
      setExplicitConflict(null);
      setSaveFeedback({
        success: res.data?.message || 'Subcontractor daily progress saved.'
      });
    },
    onError: (err) => {
      const status = err?.response?.status;
      const data = err?.response?.data || {};
      if (status === 403) {
        setRevokedWorkOrder(activeWONo);
      }
      if (status === 409 && data.code === 'SDW14') {
        if (data.latest_entry) {
          queryClient.setQueryData(entryQueryKey, data.latest_entry);
        } else {
          queryClient.invalidateQueries({ queryKey: entryQueryKey });
        }
      }
      if (status === 409 && (data.code === 'SDW10' || data.code === 'SDW13' || !data.code)) {
        const snapshot = data.latest_entry ?? null;
        if (snapshot) {
          queryClient.setQueryData(entryQueryKey, snapshot);
        } else {
          queryClient.invalidateQueries({ queryKey: entryQueryKey });
        }
        setExplicitConflict({
          code: data.code || 'CONFLICT',
          message:
            data.message ||
            'Server data changed in another session. Review the changes against your preserved drafts below.',
          hasSnapshot: Boolean(snapshot)
        });
        setSaveFeedback(null);
        return;
      }

      setSaveFeedback({
        error: data.message || err.message || 'Failed to save subcontractor daily progress.'
      });
    }
  });

  // Unsaved-changes guard wrapper for any navigation transition
  const guardTransition = useCallback((label, actionFn) => {
    if (saveMutation.isPending) return;
    if (!hasDirtyDrafts) {
      actionFn();
      return;
    }
    setPendingTransition({ label, actionFn });
  }, [hasDirtyDrafts, saveMutation.isPending]);

  useEffect(() => {
    if (!registerNavigationGuard) return undefined;
    registerNavigationGuard(() => hasDirtyDrafts, guardTransition);
    return () => registerNavigationGuard(null, null);
  }, [hasDirtyDrafts, guardTransition, registerNavigationGuard]);

  const handleWorkDateChange = (rawNextDate) => {
    if (!rawNextDate) return;
    if (!isValidCalendarDate(rawNextDate)) {
      setDateInputError('Enter a valid calendar date in YYYY-MM-DD format.');
      return;
    }
    if (isFutureIstDate(rawNextDate)) {
      setDateInputError('Future dates are not allowed (Asia/Kolkata). Select today or an earlier date.');
      return;
    }
    setDateInputError('');
    if (rawNextDate === workDate) return;
    guardTransition(`change entry date to ${rawNextDate}`, () => {
      onChangeWorkDate(rawNextDate);
    });
  };

  const handleExportExcel = async () => {
    if (!activeWONo || exporting) return;
    setExporting(true);
    setExportFeedback(null);
    try {
      const historyRows = await fetchAllSubcontractorDailyHistory(
        getSubcontractorDailyHistory,
        activeWONo
      );
      const result = await exportSubcontractorDailyWorkToExcel({
        workOrderNo: activeWONo,
        historyRows,
        entryContext: serverEntry
      });
      setExportFeedback({
        success: `Exported ${result.exportedCount} daily work row${result.exportedCount === 1 ? '' : 's'} across all dates for ${activeWONo}.`
      });
    } catch (err) {
      setExportFeedback({
        error: err?.response?.data?.message || err?.message || 'Failed to export subcontractor daily work.'
      });
    } finally {
      setExporting(false);
    }
  };

  const todayIst = getTodayIstDateString();
  const ceInfo = serverEntry?.cost_estimate || serverEntry?.latest_cost_estimate;

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Top WO Selector, Date Picker & Metadata Strip */}
      <div className="glass-panel p-5 rounded-3xl border border-white/5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-5">
            <Select
              label="Work Order"
              size="md"
              value={activeWONo}
              onChange={(e) => {
                const nextWo = e.target.value;
                if (nextWo === activeWONo) return;
                guardTransition(`switch Work Order to ${nextWo || 'none'}`, () => {
                  onSelectWO(nextWo);
                });
              }}
            >
              <option value="">Select Work Order</option>
              {projectOptions.map((p) => (
                <option key={p.work_order_no} value={p.work_order_no}>
                  {p.work_order_no}
                  {p.zone ? ` (${p.zone})` : ''}
                  {p.status && p.status !== 'Running' ? ` — ${p.status}` : ''}
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-3">
            <Input
              type="date"
              label="Work Date (IST)"
              size="md"
              max={todayIst}
              value={workDate}
              error={dateInputError}
              onChange={(e) => handleWorkDateChange(e.target.value)}
            />
          </div>

          <div className="md:col-span-4 flex flex-wrap md:justify-end gap-2">
            {activeWONo && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  guardTransition('return to Work Orders list', () => {
                    onSelectWO('');
                  });
                }}
              >
                All Work Orders
              </Button>
            )}
            <Button
              variant="glass"
              size="sm"
              disabled={!activeWONo}
              onClick={() => handleWorkDateChange(todayIst)}
            >
              Today (IST)
            </Button>
            {activeWONo && !accessDenied && (
              <Button
                variant="success"
                size="sm"
                loading={exporting}
                disabled={exporting}
                onClick={handleExportExcel}
                title="Export all subcontractor daily work across all dates for this Work Order"
              >
                Export Excel
              </Button>
            )}
          </div>
        </div>

        {/* Metadata Context Strip (Cost Estimate View convention) */}
        {activeWONo && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-4 rounded-2xl border border-white/5 bg-white/[0.02] text-xs">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Work Order
              </span>
              <div className="font-mono font-bold text-slate-100 mt-1">{activeWONo}</div>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Project Status
              </span>
              <div className="mt-1">
                <Badge
                  variant={serverEntry?.project_status === 'Running' ? 'emerald' : 'red'}
                  showDot
                >
                  {serverEntry?.project_status || 'Loading…'}
                </Badge>
              </div>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Cost Estimate
              </span>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {ceInfo ? (
                  <>
                    <span className="font-mono font-bold text-slate-100">
                      Rev {ceInfo.estimate_revision}
                    </span>
                    <Badge
                      variant={
                        ceInfo.estimate_status === 'Final Approved'
                          ? 'emerald'
                          : ceInfo.estimate_status === 'Estimate Reopened'
                            ? 'amber'
                            : 'slate'
                      }
                      showDot={false}
                    >
                      {serverEntry?.using_retained_scope ? 'Last Approved Scope' : ceInfo.estimate_status}
                    </Badge>
                  </>
                ) : (
                  <span className="text-slate-400 font-semibold">None Approved</span>
                )}
              </div>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Entry Permission
              </span>
              <div className="mt-1">
                {serverEntry?.can_write ? (
                  <Badge variant="emerald" showDot>Editable (Mapped JE)</Badge>
                ) : (
                  <Badge variant="blue" showDot={false}>
                    Read-Only ({(userRole || 'Viewer').toUpperCase()})
                  </Badge>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {exportFeedback?.error && (
        <div
          role="alert"
          className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-200 flex items-center justify-between gap-2.5"
        >
          <span>{exportFeedback.error}</span>
          <Button variant="ghost" size="xs" onClick={() => setExportFeedback(null)}>
            Dismiss
          </Button>
        </div>
      )}
      {exportFeedback?.success && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200 flex items-center justify-between gap-2.5"
        >
          <span>{exportFeedback.success}</span>
          <Button variant="ghost" size="xs" onClick={() => setExportFeedback(null)}>
            Dismiss
          </Button>
        </div>
      )}

      {!activeWONo ? (
        <SubcontractorWorkOrderCards
          projects={projects}
          workDate={workDate}
          isLoading={loadingProjects}
          onSelectWO={(nextWo) => onSelectWO(nextWo)}
        />
      ) : accessDenied ? (
        <div className="glass-panel rounded-3xl p-6 space-y-3">
          <p role="alert">You no longer have access to this work order.</p>
          {hasDirtyDrafts && (
            <>
              <p>Unsaved quantities for {workDate}</p>
              <ul>
                {Object.entries(draftValues).map(([key, value]) => {
                  const row = activeDraftSession.baseRows[key];
                  return <li key={key}>{row.subcontractor_name} · {row.sub_head} · {value} {row.unit}</li>;
                })}
              </ul>
              <Button variant="ghost" onClick={handleDiscardDrafts}>Discard Changes</Button>
            </>
          )}
        </div>
      ) : (
        <>
          {/* Underline Sub-Tabs (SubcontractEstimateView pattern) */}
          <div className="flex gap-6 border-b border-white/5">
            <button
              type="button"
              onClick={() => {
                if (subTab === 'entry') return;
                onChangeSubTab('entry');
              }}
              className={`pb-3 text-xs font-extrabold uppercase tracking-wider border-b-2 transition-all duration-200 ${
                subTab === 'entry'
                  ? 'border-amber-500 text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              Daily Entry ({workDate})
            </button>
            <button
              type="button"
              onClick={() => {
                if (subTab === 'history') return;
                guardTransition('switch to the History tab', () => {
                  onChangeSubTab('history');
                });
              }}
              className={`pb-3 text-xs font-extrabold uppercase tracking-wider border-b-2 transition-all duration-200 ${
                subTab === 'history'
                  ? 'border-amber-500 text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              History
            </button>
          </div>

          {subTab === 'entry' ? (
            <SubcontractorEntryTable
              entry={serverEntry}
              workDate={workDate}
              isLoading={isLoading}
              isFetching={isFetching}
              errorMessage={
                entryError?.response?.data?.message || entryError?.message || ''
              }
              userRole={userRole}
              draftValues={draftValues}
              baseEstimate={
                activeDraftSession
                  ? {
                      cost_estimate_id: activeDraftSession.baseEstimateId,
                      cost_estimate_revision: activeDraftSession.baseEstimateRevision
                    }
                  : null
              }
              baseRows={activeDraftSession?.baseRows}
              explicitConflict={explicitConflict}
              conflictSummary={conflictSummary}
              orphanedDrafts={orphanedDrafts}
              onCellChange={handleCellChange}
              onAdoptLatestBaseline={handleAdoptLatestBaseline}
              onDismissOrphanDraft={handleDismissOrphanDraft}
              onDiscardDrafts={handleDiscardDrafts}
              onSave={(batch) => saveMutation.mutate(batch)}
              isSaving={saveMutation.isPending}
              saveFeedback={saveFeedback}
            />
          ) : (
            <SubcontractorHistoryTab
              workOrderNo={activeWONo}
              selectedWorkDate={workDate}
              page={subPage}
              onPageChange={onChangeSubPage}
              onSelectDateRow={(rowDate) => {
                guardTransition(`open Daily Entry for ${rowDate}`, () => {
                  onOpenEntryForDate(rowDate);
                });
              }}
            />
          )}
        </>
      )}

      {/* Unsaved Changes Confirmation Modal */}
      <Modal
        isOpen={Boolean(pendingTransition)}
        onClose={() => setPendingTransition(null)}
        title="Unsaved Subcontractor Changes"
        subtitle="Confirm Navigation"
        size="sm"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <Button variant="ghost" size="sm" onClick={() => setPendingTransition(null)}>
              Keep Editing
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                const action = pendingTransition?.actionFn;
                setDraftSession(null);
                setExplicitConflict(null);
                setSaveFeedback(null);
                setPendingTransition(null);
                action?.();
              }}
            >
              Discard & Continue
            </Button>
          </div>
        }
      >
        <p className="text-xs text-slate-300 leading-relaxed">
          You have unsaved subcontractor quantity edits. If you{' '}
          <span className="font-semibold text-slate-100">
            {pendingTransition?.label || 'leave this view'}
          </span>
          , those unsaved edits will be discarded.
        </p>
      </Modal>
    </div>
  );
};

export default SubcontractorProgressView;
