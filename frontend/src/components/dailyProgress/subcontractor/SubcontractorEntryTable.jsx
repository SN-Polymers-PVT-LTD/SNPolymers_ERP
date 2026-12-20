import React, { useMemo, useRef } from 'react';
import {
  Badge,
  Button,
  Input,
  SkeletonTable,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow
} from '../../ui';
import {
  addScaled,
  formatScaledQty,
  getRowPairKey,
  subScaled,
  toScaledInt,
  validateQtyInput
} from './subcontractQtyMath';

const UNAVAILABLE_REASON_COPY = {
  PROJECT_NOT_RUNNING: {
    tone: 'red',
    title: 'Project Is Not Running',
    detail: (entry) =>
      `Project status is "${entry?.project_status || 'Unknown'}". Subcontractor daily entries are read-only unless the project is Running.`
  },
  ESTIMATE_REOPENED: {
    tone: 'amber',
    title: 'Cost Estimate Reopened',
    detail: (entry) => {
      const rev = entry?.latest_cost_estimate?.estimate_revision;
      return `Cost Estimate${rev != null ? ` (Rev ${rev})` : ''} is currently in "Estimate Reopened" status. No retained approved scope is available. Quantity saves resume when the estimate is Final Approved.`;
    }
  },
  NO_FINAL_APPROVED_ESTIMATE: {
    tone: 'slate',
    title: 'No Final Approved Cost Estimate',
    detail: () =>
      'Subcontractor daily entries become available once a Cost Estimate containing subcontract work items is Final Approved.'
  },
  ESTIMATE_NOT_FINAL_APPROVED: {
    tone: 'amber',
    title: 'Cost Estimate Not Final Approved',
    detail: (entry) => {
      const status = entry?.latest_cost_estimate?.estimate_status;
      return `Latest Cost Estimate${status ? ` is "${status}"` : ' is awaiting approval'}. Only Final Approved estimates unlock daily quantity entry.`;
    }
  },
  ACTIVITY_BREAK_ACTIVE: {
    tone: 'red',
    title: 'Activity Break Active on Selected Date',
    detail: (entry) => {
      const brk = entry?.active_break;
      if (!brk) return 'An approved Activity Break covers this date. Daily entry is locked.';
      const dates = brk.start_date && brk.end_date ? ` (${brk.start_date} to ${brk.end_date})` : '';
      return `An active ${brk.break_type || 'Activity'} break${dates} is blocking writes on this date${brk.reason ? `: ${brk.reason}` : '.'}`;
    }
  }
};

function formatIstTimestamp(isoString) {
  if (!isoString) return null;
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

const SubcontractorEntryTable = ({
  entry,
  workDate,
  isLoading,
  isFetching,
  errorMessage,
  userRole,
  draftValues,
  baseEstimate,
  baseRows,
  explicitConflict,
  conflictSummary,
  orphanedDrafts,
  onCellChange,
  onAdoptLatestBaseline,
  onDismissOrphanDraft,
  onDiscardDrafts,
  onSave,
  isSaving,
  saveFeedback
}) => {
  const inputRefs = useRef([]);

  const rows = useMemo(() => entry?.rows || [], [entry?.rows]);
  const unavailableItems = entry?.unavailable_items || [];
  const canWrite = Boolean(entry?.can_write);

  const rowEvaluations = useMemo(() => {
    const map = {};
    let changedCount = 0;
    let errorCount = 0;
    const validChangedEntries = [];

    for (const row of rows) {
      const pairKey = getRowPairKey(row.subcontractor_id, row.subcontract_work_id);
      const hasDraft = Object.prototype.hasOwnProperty.call(draftValues, pairKey);
      const serverQtyStr = row.on_date_qty ?? '';
      const rawValue = hasDraft ? draftValues[pairKey] : serverQtyStr;
      const baseRow = baseRows?.[pairKey] || row;
      const hadSavedValue = row.on_date_qty !== null || baseRow?.on_date_qty !== null;

      let validation = hasDraft
        ? validateQtyInput(rawValue, { hadSavedValue })
        : { valid: true, emptySaved: false, error: '' };

      const trimmed = String(rawValue ?? '').trim();
      const draftQty = validation.valid && trimmed !== '' ? toScaledInt(trimmed) : null;
      const savedQty = toScaledInt(row.on_date_qty) ?? 0n;
      const maximumQty = toScaledInt(row.maximum_on_date_qty);
      if (hasDraft && draftQty !== null && maximumQty !== null &&
        draftQty > maximumQty && draftQty > savedQty) {
        validation = {
          ...validation,
          valid: false,
          error: `Maximum for this date is ${formatScaledQty(maximumQty)} ${row.unit}. Existing overruns can be reduced.`
        };
      }

      if (!validation.valid) {
        errorCount += 1;
      }

      const isModified = hasDraft && (
        hadSavedValue
          ? trimmed === '' || toScaledInt(trimmed) !== toScaledInt(baseRow?.on_date_qty)
          : trimmed !== ''
      );

      if (isModified) {
        changedCount += 1;
        if (validation.valid && trimmed !== '') {
          validChangedEntries.push({
            subcontractor_id: row.subcontractor_id,
            subcontract_work_id: row.subcontract_work_id,
            completed_qty: trimmed,
            expected_row_version: baseRow?.row_version ?? row.row_version ?? null
          });
        }
      }

      // Compute exact BigInt Total After & Remaining
      const approvedScaled = toScaledInt(row.approved_qty) ?? 0n;
      const beforeScaled = toScaledInt(row.before_qty) ?? 0n;
      const enteredScaled =
        validation.valid && trimmed !== ''
          ? (toScaledInt(trimmed) ?? 0n)
          : (toScaledInt(row.on_date_qty) ?? 0n);
      const totalAfterScaled = addScaled(beforeScaled, enteredScaled);
      const remainingScaled = subScaled(approvedScaled, totalAfterScaled);
      const isOverScope = row.is_over_scope_all_dates || totalAfterScaled > approvedScaled;

      const serverChangedSinceBase = Boolean(
        baseRow &&
        (
          row.row_version !== baseRow.row_version ||
          row.before_qty !== baseRow.before_qty ||
          row.approved_qty !== baseRow.approved_qty
        )
      );

      map[pairKey] = {
        pairKey,
        hasDraft,
        rawValue,
        validation,
        isModified,
        hadSavedValue,
        totalAfterText: formatScaledQty(totalAfterScaled),
        remainingText: formatScaledQty(remainingScaled),
        isOverScope,
        serverChangedSinceBase
      };
    }

    return {
      map,
      changedCount,
      errorCount,
      validChangedEntries
    };
  }, [rows, draftValues, baseRows]);

  const hasConflictBlock = Boolean(
    explicitConflict ||
    conflictSummary?.hasScopeConflict ||
    (conflictSummary?.rowConflicts?.length ?? 0) > 0
  );

  const canSubmitSave =
    canWrite &&
    !isSaving &&
    !hasConflictBlock &&
    rowEvaluations.errorCount === 0 &&
    rowEvaluations.validChangedEntries.length > 0;

  const handleKeyDown = (e, rowIndex) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      const next = inputRefs.current[rowIndex + 1];
      if (next) {
        e.preventDefault();
        next.focus();
      }
    } else if (e.key === 'ArrowUp') {
      const prev = inputRefs.current[rowIndex - 1];
      if (prev) {
        e.preventDefault();
        prev.focus();
      }
    }
  };

  if (isLoading) {
    return (
      <div className="glass-panel rounded-3xl border border-white/5 overflow-hidden">
        <SkeletonTable rows={5} cols={9} />
      </div>
    );
  }

  if (errorMessage && !entry) {
    return (
      <div className="rounded-3xl border border-red-500/30 bg-red-500/10 p-6 text-xs text-red-300 space-y-2">
        <p className="font-bold uppercase tracking-wider">Unable to Load Subcontractor Daily Entry</p>
        <p>{errorMessage}</p>
      </div>
    );
  }

  const unavailableMeta = entry?.unavailable_reason
    ? UNAVAILABLE_REASON_COPY[entry.unavailable_reason]
    : null;

  return (
    <div className="space-y-4">
      {/* Contextual Status & Access Banners */}
      {entry?.using_retained_scope && (
        <div role="status" className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          <p className="font-bold">Using last approved Cost Estimate (Rev {entry.cost_estimate?.estimate_revision})</p>
          <p>Daily quantities use the last approved scope until the revised Cost Estimate is Final Approved.</p>
        </div>
      )}
      {unavailableMeta && (
        <div
          role="status"
          className={`rounded-2xl border p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            unavailableMeta.tone === 'red'
              ? 'border-red-500/30 bg-red-500/10 text-red-200'
              : unavailableMeta.tone === 'amber'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                : 'border-white/10 bg-white/[0.03] text-slate-300'
          }`}
        >
          <div className="space-y-1">
            <div className="font-bold uppercase tracking-wider text-[11px]">{unavailableMeta.title}</div>
            <p className="leading-relaxed opacity-90">{unavailableMeta.detail(entry)}</p>
          </div>
          <Badge
            variant={unavailableMeta.tone === 'red' ? 'red' : unavailableMeta.tone === 'amber' ? 'amber' : 'slate'}
            showDot
          >
            Read Only
          </Badge>
        </div>
      )}

      {!unavailableMeta && entry && !canWrite && (
        <div
          role="status"
          className="rounded-2xl border border-sky-500/30 bg-sky-500/10 p-4 text-xs text-sky-200 flex items-center justify-between gap-3"
        >
          <div className="space-y-0.5">
            <div className="font-bold uppercase tracking-wider text-[11px]">
              Read-Only Mode ({(userRole || 'Viewer').toUpperCase()})
            </div>
            <p className="opacity-90">
              {userRole === 'je'
                ? 'You do not currently have active write scope on this Work Order.'
                : 'Only an actively mapped Junior Engineer (JE) can enter or modify subcontractor daily quantities.'}
            </p>
          </div>
          <Badge variant="blue" showDot={false}>Inspector View</Badge>
        </div>
      )}

      {unavailableItems.length > 0 && (
        <div
          role="region"
          aria-label="Unavailable Work Items"
          className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold uppercase tracking-wider text-[11px]">
              Some Cost Estimate Items Unavailable ({unavailableItems.length})
            </span>
            <Badge variant="amber" showDot={false}>Blocked Links</Badge>
          </div>
          <p className="opacity-90">
            These subcontract items in the Cost Estimate cannot accept daily entries right now (missing or inactive master link, or zero approved quantity):
          </p>
          <ul className="list-disc pl-5 space-y-1">
            {unavailableItems.map((item) => (
              <li key={item.cost_estimate_item_id || `${item.subcontract_work_id}-${item.sub_head}`}>
                <span className="font-semibold">{item.sub_head}</span>
                {item.material_details ? ` — ${item.material_details}` : ''}
                {item.unit ? ` (${item.unit})` : ''}
                {item.reason ? `: ${item.reason}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Explicit SDW10 / SDW13 & Background Version Drift Conflict Banner */}
      {hasConflictBlock && (
        <div
          role="alert"
          className="rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-xs text-red-200 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-extrabold uppercase tracking-wider text-[11px]">
                {explicitConflict?.code === 'SDW10' || conflictSummary?.hasScopeConflict
                  ? 'Cost Estimate Scope Changed (SDW10)'
                  : 'Entry Version Conflict Detected (SDW13)'}
              </div>
              <p className="mt-1 leading-relaxed">
                {explicitConflict?.message ||
                  'Server data changed since you began editing. Your typed drafts and original versions are preserved below for review.'}
              </p>
            </div>
            <Badge variant="red" pulseDot>Action Required</Badge>
          </div>

          {conflictSummary?.hasScopeConflict && (
            <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-[11px]">
              Cost Estimate baseline changed from{' '}
              <span className="font-mono font-bold">
                Rev {baseEstimate?.cost_estimate_revision ?? '—'}
              </span>{' '}
              to{' '}
              <span className="font-mono font-bold">
                {entry?.cost_estimate
                  ? `Rev ${entry.cost_estimate.estimate_revision} (${entry.cost_estimate.estimate_status})`
                  : entry?.latest_cost_estimate
                    ? `${entry.latest_cost_estimate.estimate_status} (Rev ${entry.latest_cost_estimate.estimate_revision})`
                    : 'No Final Approved Estimate'}
              </span>.
            </div>
          )}

          {(conflictSummary?.rowConflicts?.length ?? 0) > 0 && (
            <div className="rounded-xl border border-white/10 bg-black/20 p-3 space-y-1.5 text-[11px]">
              <div className="font-bold uppercase tracking-wider text-[10px]">
                Changed Rows Compared Against Your Draft Baseline
              </div>
              <ul className="space-y-1">
                {conflictSummary.rowConflicts.map((rc) => (
                  <li key={rc.pairKey} className="font-mono">
                    {rc.label}: Base (v{rc.baseVersion ?? 'new'}, on-date {rc.baseQty ?? 'blank'}, approved {rc.baseApprovedQty})
                    {' → '}
                    Latest (v{rc.latestVersion ?? 'new'}, on-date {rc.latestQty ?? 'blank'}, approved {rc.latestApprovedQty}
                    {rc.latestUpdatedBy ? `, by ${rc.latestUpdatedBy}` : ''})
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {canWrite && rows.length > 0 && (!explicitConflict || explicitConflict.hasSnapshot !== false) && (
              <Button
                variant="amber"
                size="sm"
                onClick={onAdoptLatestBaseline}
              >
                Adopt Latest Baseline & Keep Eligible Drafts
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={onDiscardDrafts}
            >
              Discard All Drafts
            </Button>
          </div>
        </div>
      )}

      {/* Orphaned Drafts Warning (rows that disappeared / became ineligible after scope/master changes) */}
      {orphanedDrafts.length > 0 && (
        <div
          role="alert"
          aria-label="Ineligible Drafts Requiring Review"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-extrabold uppercase tracking-wider text-[11px]">
              Ineligible / Removed Rows With Unsaved Drafts ({orphanedDrafts.length})
            </span>
            <Badge variant="amber" showDot>Excluded from Save</Badge>
          </div>
          <p className="opacity-90">
            The rows below are no longer eligible on the server (moved to unavailable or removed from Cost Estimate scope). Your unsaved inputs are preserved here for reference and cannot be submitted:
          </p>
          <div className="space-y-2">
            {orphanedDrafts.map((orphan) => (
              <div
                key={orphan.pairKey}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/20 p-3"
              >
                <div className="space-y-0.5">
                  <div className="font-bold">
                    {orphan.subcontractorName} — {orphan.workTitle}
                  </div>
                  <div className="text-[11px] opacity-85">
                    Unsaved entry: <span className="font-mono font-bold">{orphan.draftValue || '(blank)'}</span>
                    {orphan.unit ? ` ${orphan.unit}` : ''}
                    {' · '}
                    Reason: {orphan.reason}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => onDismissOrphanDraft(orphan.pairKey)}
                >
                  Dismiss Draft
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Inline Save Validation / Server Error Feedback */}
      {saveFeedback?.error && (
        <div
          role="alert"
          className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-200 flex items-center gap-2.5"
        >
          <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
          <span>{saveFeedback.error}</span>
        </div>
      )}
      {saveFeedback?.success && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200 flex items-center gap-2.5"
        >
          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
          <span>{saveFeedback.success}</span>
        </div>
      )}

      {/* Main Entry Data Grid */}
      <div className="glass-panel rounded-3xl border border-white/5 overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-bold text-slate-200">
              No Subcontractor Daily Entry Rows Available
            </p>
            <p className="text-xs text-slate-400 max-w-lg mx-auto">
              {unavailableMeta
                ? unavailableMeta.detail(entry)
                : 'No active subcontractor-to-work-item links match a Final Approved Cost Estimate item for this Work Order.'}
            </p>
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <tr>
                  <TableCell isHeader>Subcontractor</TableCell>
                  <TableCell isHeader>Work Item</TableCell>
                  <TableCell isHeader>Unit</TableCell>
                  <TableCell isHeader align="right">Approved Est. Qty</TableCell>
                  <TableCell isHeader align="right">Before</TableCell>
                  <TableCell isHeader align="right">On selected date</TableCell>
                  <TableCell isHeader align="right">Total After</TableCell>
                  <TableCell isHeader align="right">Remaining</TableCell>
                  <TableCell isHeader>Last Updated</TableCell>
                </tr>
              </TableHeader>
              <TableBody>
                {rows.map((row, index) => {
                  const pairKey = getRowPairKey(row.subcontractor_id, row.subcontract_work_id);
                  const evalState = rowEvaluations.map[pairKey];
                  const ariaLabel = `${row.subcontractor_name} - ${row.sub_head} on ${workDate}`;
                  const formattedTs = formatIstTimestamp(row.updated_at);

                  return (
                    <TableRow
                      key={pairKey}
                      className={
                        evalState.serverChangedSinceBase
                          ? 'bg-red-500/10'
                          : evalState.isModified
                            ? 'bg-amber-500/[0.04]'
                            : ''
                      }
                    >
                      <TableCell className="font-semibold text-slate-100 min-w-[150px]">
                        <div>{row.subcontractor_name}</div>
                        {evalState.isModified && (
                          <span className="text-[10px] font-mono uppercase tracking-wider text-amber-400">
                            Unsaved edit
                          </span>
                        )}
                      </TableCell>

                      <TableCell className="min-w-[200px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-100">{row.sub_head}</span>
                          {evalState.isOverScope && (
                            <Badge variant="amber" showDot={false}>Over-scope</Badge>
                          )}
                          {evalState.serverChangedSinceBase && (
                            <Badge variant="red" showDot={false}>Changed on Server</Badge>
                          )}
                        </div>
                        {row.material_details && (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {row.material_details}
                          </div>
                        )}
                      </TableCell>

                      <TableCell className="font-mono text-slate-300 uppercase">
                        {row.unit_snapshot || row.unit}
                      </TableCell>

                      <TableCell align="right" className="font-mono text-slate-200">
                        {formatScaledQty(toScaledInt(row.approved_qty))}
                      </TableCell>

                      <TableCell align="right" className="font-mono text-slate-300">
                        {formatScaledQty(toScaledInt(row.before_qty))}
                      </TableCell>

                      <TableCell align="right" className="min-w-[165px]">
                        {canWrite ? (
                          <div className="space-y-1">
                            <Input
                              ref={(el) => {
                                inputRefs.current[index] = el;
                              }}
                              size="sm"
                              type="text"
                              inputMode="decimal"
                              aria-label={ariaLabel}
                              value={evalState.rawValue}
                              disabled={isSaving}
                              placeholder="0.0000"
                              onChange={(e) => onCellChange(row, e.target.value)}
                              onKeyDown={(e) => handleKeyDown(e, index)}
                              error={evalState.validation.error}
                              className="text-right font-mono"
                            />
                            {row.maximum_on_date_qty != null && (
                              <p className="text-[11px] text-slate-400">
                                Maximum for this date: {row.maximum_on_date_qty} {row.unit}
                              </p>
                            )}
                            {evalState.validation.emptySaved && (
                              <div className="flex justify-end">
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  disabled={isSaving}
                                  onClick={() => onCellChange(row, '0')}
                                >
                                  Set 0
                                </Button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="font-mono text-slate-200">
                            {row.on_date_qty !== null ? formatScaledQty(toScaledInt(row.on_date_qty)) : '—'}
                          </span>
                        )}
                      </TableCell>

                      <TableCell align="right" className="font-mono font-bold text-slate-100">
                        {evalState.totalAfterText}
                      </TableCell>

                      <TableCell
                        align="right"
                        className={`font-mono font-bold ${
                          evalState.isOverScope ? 'text-amber-400' : 'text-emerald-400'
                        }`}
                      >
                        {evalState.remainingText}
                      </TableCell>

                      <TableCell className="min-w-[160px] text-[11px] text-slate-400">
                        {row.updated_by_name ? (
                          <div>
                            <div className="text-slate-200 font-semibold">{row.updated_by_name}</div>
                            {formattedTs && <div className="font-mono text-[10px]">{formattedTs}</div>}
                          </div>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            {/* Footer Action Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-6 py-4 border-t border-white/5 bg-white/[0.02]">
              <div className="text-xs text-slate-400 space-y-0.5">
                {canWrite ? (
                  <>
                    <div>
                      {rowEvaluations.changedCount > 0 ? (
                        <span className="font-semibold text-amber-400">
                          {rowEvaluations.changedCount} modified row(s)
                        </span>
                      ) : (
                        <span>Enter quantities in &ldquo;On selected date&rdquo; and save.</span>
                      )}
                      {rowEvaluations.errorCount > 0 && (
                        <span className="text-red-400 font-semibold ml-2">
                          · {rowEvaluations.errorCount} validation error(s)
                        </span>
                      )}
                    </div>
                    <div className="text-[11px]">
                      The maximum includes quantities saved before and after the selected date.
                    </div>
                  </>
                ) : (
                  <div>
                    Viewing in read-only mode{isFetching ? ' · Refreshing…' : ''}.
                  </div>
                )}
              </div>

              {canWrite && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {rowEvaluations.changedCount > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isSaving}
                      onClick={onDiscardDrafts}
                    >
                      Discard Changes
                    </Button>
                  )}
                  <Button
                    variant="amber"
                    size="sm"
                    loading={isSaving}
                    disabled={!canSubmitSave}
                    onClick={() => onSave(rowEvaluations.validChangedEntries)}
                  >
                    Save Progress
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default SubcontractorEntryTable;
