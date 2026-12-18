import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../components/AuthContext';
import { Button, SkeletonPage, Badge, Modal, Table, TableHeader, TableBody, TableRow, TableCell, SuccessPopup, ErrorPopup, PremiumSuccessModal } from '../components/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import LineItemRow from '../components/acctRequisition/LineItemRow';
import PayrollAccountsSheet from '../components/payroll/PayrollAccountsSheet';
import HoDecisionPanel from '../components/acctRequisition/HoDecisionPanel';
import BankBalanceBanner from '../components/acctRequisition/BankBalanceBanner';
import BulkNeftExportButton from '../components/acctRequisition/BulkNeftExportButton';
import ExportCsvStatusModal from '../components/acctRequisition/ExportCsvStatusModal';

import {
  getSheetById, actOnLineItemsBatch, closeSheetReview, getBankBalances, getIndianBanks, getParticulars
} from '../api/acctRequisitionsApi';
import { buildSheetCsv } from '../utils/acctSheetCsv';

// No "Actions" column — HO's rows are never editable (no Save/Add/Delete),
// so that column was always empty here, just dead space next to the Status
// column making the whole area look unbalanced.
const TABLE_HEADERS = [
  'Particulars', 'Account Sub-title', 'WO. No.', 'Beneficiary', 'Debit Bank',
  'Requested Amount', 'Payment Mode', 'Remarks', 'Status', 'Decision'
];

// "Already Decided" items (Approved / Partially Approved / Returned) have
// nothing left to stage — HoDecisionPanel renders nothing for them, so the
// Decision column here was always dead space too. Approved Amount and HO
// Remarks are actually useful to see at a glance for a sheet that's done.
const DECIDED_TABLE_HEADERS = [
  'Particulars', 'Account Sub-title', 'WO. No.', 'Beneficiary', 'Debit Bank',
  'Requested Amount', 'Approved Amount', 'Payment Mode', 'Remarks', 'Status', 'HO Remarks'
];

const getStatusBadgeVariant = (status) => (status === 'Reviewed' ? 'emerald' : 'blue');

// Preview label for a staged-but-not-yet-submitted decision — the Status
// column otherwise keeps showing the item's real (pre-decision) DB status
// while HO is mid-review, which reads as if picking "Hold" did nothing.
const ACTION_TO_STATUS_LABEL = {
  Approve: 'Approved',
  PartiallyApprove: 'Partially Approved',
  CreditApprove: 'Credit Approved',
  Hold: 'On Hold',
  Return: 'Returned for Correction',
  Reject: 'Rejected'
};

// Mirrors AcctRequisitionSheetView.jsx's layout (full-width header, one bank
// balance card per bank, a real <Table>) rather than squeezing the review
// table into a side column — that's what previously made it render as
// stacked form fields instead of table columns.
const AcctHoSheetView = () => {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [premiumSuccess, setPremiumSuccess] = useState(null);
  // Decisions staged in local state (mirrors the cost-estimate HO review's
  // rowDecisions) — no network call until "Save Draft"/"Submit Decisions"
  // batches every staged row into one request, instead of one PATCH per row
  // per click.
  const [decisions, setDecisions] = useState({});
  const [batchErrors, setBatchErrors] = useState({});
  const [submittingDecisions, setSubmittingDecisions] = useState(false);
  const [showRejected, setShowRejected] = useState(false);
  const [showPendingReview, setShowPendingReview] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [closingReview, setClosingReview] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);

  const isHoUser = user?.role === 'ho' || user?.role === 'admin';

  const { data: sheetDetail, isLoading: loadingDetail } = useQuery({
    queryKey: ['acctSheet', id],
    queryFn: async () => (await getSheetById(id)).data?.sheet,
    enabled: !!id && isHoUser
  });

  const { data: bankBalances = [] } = useQuery({
    queryKey: ['acctBankBalances'],
    queryFn: async () => (await getBankBalances()).data?.bankBalances ?? [],
    staleTime: 60 * 1000,
    enabled: isHoUser
  });

  const { data: indianBanksRaw = [] } = useQuery({
    queryKey: ['acctIndianBanks'],
    queryFn: async () => (await getIndianBanks()).data?.indianBanks ?? [],
    staleTime: 60 * 1000,
    enabled: isHoUser
  });
  const indianBanks = indianBanksRaw.filter(b => b.is_active);

  const { data: particularsRaw = [] } = useQuery({
    queryKey: ['acctParticulars'],
    queryFn: async () => (await getParticulars()).data?.particulars ?? [],
    staleTime: 60 * 1000,
    enabled: isHoUser
  });
  const particulars = particularsRaw.filter(p => p.is_active);

  // AcctHoQueue's list query is keyed ['acctSheets', 'submitted' | 'reviewed']
  // depending on the active tab — invalidating just the 'submitted' variant
  // (as this used to) means finishing a review (Submitted -> Reviewed) never
  // refreshes the Reviewed tab, so the sheet that just got reviewed doesn't
  // show up there until an unrelated refetch happens to occur. The bare
  // ['acctSheets'] prefix (same pattern AcctRequisitionSheetView.jsx and
  // AcctRequisitions.jsx already use) matches every variant at once.
  const invalidateSheet = () => {
    queryClient.invalidateQueries({ queryKey: ['acctSheets'] });
    queryClient.invalidateQueries({ queryKey: ['acctSheet', id] });
  };

  const handleDecisionChange = (itemId, decision) => {
    setDecisions((prev) => ({ ...prev, [itemId]: decision }));
    setBatchErrors((prev) => {
      if (!prev[itemId]) return prev;
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  // Same client-side checks HoDecisionPanel used to run before its own
  // per-row submit (ho_pass_amount required for PartiallyApprove, ho_remarks
  // required for Hold/Return/Reject) — done here, before the batch call,
  // because the backend validates the whole actions array as one unit: one
  // malformed staged row would 400 the entire batch rather than failing
  // just that row. Filtering invalid rows out client-side keeps everyone
  // else's valid decisions submittable.
  const handleSubmitDecisions = async (isFinal = false) => {
    setError('');
    setSuccess('');
    setPremiumSuccess(null);
    const nextBatchErrors = {};
    const actions = [];

    for (const [itemId, decision] of Object.entries(decisions)) {
      if (!decision?.action) continue;
      if (decision.action === 'PartiallyApprove' && !decision.ho_pass_amount) {
        nextBatchErrors[itemId] = 'Pass amount is required for Partially Approve.';
        continue;
      }
      if (['Hold', 'Return', 'Reject'].includes(decision.action) && !decision.ho_remarks?.trim()) {
        nextBatchErrors[itemId] = 'Remarks are required for this decision.';
        continue;
      }
      actions.push({
        line_item_id: itemId,
        action: decision.action,
        ho_pass_amount: decision.action === 'PartiallyApprove' ? Number(decision.ho_pass_amount) : undefined,
        ...(decision.action === 'PartiallyApprove' && decision.work_amounts && { work_amounts: decision.work_amounts }),
        ho_remarks: decision.ho_remarks?.trim() || undefined
      });
    }

    if (actions.length === 0) {
      setBatchErrors(nextBatchErrors);
      if (Object.keys(nextBatchErrors).length === 0) {
        setError('Stage at least one decision before submitting.');
      } else {
        setError('Please fix validation errors on your staged decisions (e.g. required remarks or pass amount).');
      }
      return false;
    }

    setSubmittingDecisions(true);
    try {
      const res = await actOnLineItemsBatch(id, actions);
      const results = res.data?.results || [];
      const nextDecisions = { ...decisions };
      for (const r of results) {
        if (r.success) {
          delete nextDecisions[r.line_item_id];
        } else {
          nextBatchErrors[r.line_item_id] = r.error_message || 'Failed to apply this decision.';
        }
      }
      setDecisions(nextDecisions);
      setBatchErrors(nextBatchErrors);
      invalidateSheet();

      const failedCount = results.filter((r) => !r.success).length;
      if (failedCount > 0) {
        setError(`${failedCount} of ${results.length} decision(s) failed — check the errors below.`);
      } else if (isFinal) {
        setPremiumSuccess({
          title: 'Review Submitted',
          message: 'Your decisions have been recorded for this sheet.',
          details: [
            { label: 'Req. No.', value: sheetDetail.sheet_number },
            { label: 'Decisions Applied', value: results.length },
            { label: 'New Status', value: 'Reviewed', pill: true }
          ]
        });
      } else {
        setSuccess(`${results.length} decision(s) applied.`);
      }
      return failedCount === 0;
    } catch (err) {
      setBatchErrors(nextBatchErrors);
      setError(err.response?.data?.message || 'Failed to submit decisions.');
      return false;
    } finally {
      setSubmittingDecisions(false);
    }
  };

  // Ends the review session early. Any staged-but-unsubmitted decisions are
  // persisted first — a decision only staged in local state and never sent
  // would otherwise get silently swept into 'Pending Review' by the RPC
  // below, since it only sees DB state, not this component's local state.
  // If one of those staged decisions fails to apply (e.g. insufficient bank
  // balance or missing required remarks), handleSubmitDecisions surfaces it
  // via batchErrors/error state but doesn't throw — so its own return value
  // (false on any failure) is what stops the close here.
  const handleCloseReview = async () => {
    setError('');
    setSuccess('');
    setClosingReview(true);
    try {
      if (stagedCount > 0) {
        const allApplied = await handleSubmitDecisions(false);
        if (!allApplied) {
          setShowCloseConfirm(false);
          setError(
            'Cannot close review yet: Some staged decisions have validation errors (e.g. missing required remarks or pass amount). Please fix them or reset their dropdown to "Select a decision..." first.'
          );
          setClosingReview(false);
          return;
        }
      }
      await closeSheetReview(id);
      setShowCloseConfirm(false);
      setPremiumSuccess({
        title: 'Review Closed',
        message: 'Remaining undecided items have moved to the pending queue for a future sheet.',
        details: [
          { label: 'Req. No.', value: sheetDetail.sheet_number },
          { label: 'New Status', value: 'Reviewed', pill: true }
        ]
      });
      invalidateSheet();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to close review.');
    } finally {
      setClosingReview(false);
    }
  };

  const renderDecision = (item) => (
    <HoDecisionPanel
      item={item}
      decision={decisions[item.id]}
      onDecisionChange={handleDecisionChange}
      disabled={submittingDecisions}
      error={batchErrors[item.id]}
    />
  );

  const handleBackToQueue = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/acct-requisitions/ho-queue');
    }
  };

  if (!isHoUser) {
    return <div className="p-8 text-center text-slate-400 text-sm">Access denied.</div>;
  }

  if (loadingDetail) {
    return <SkeletonPage />;
  }

  if (!sheetDetail) {
    return (
      <div className="flex-grow flex items-center justify-center p-12 text-xs uppercase font-extrabold tracking-widest text-slate-400">
        Requisition sheet not found.
      </div>
    );
  }

  const items = sheetDetail.items || [];
  // On Hold is terminal on this sheet now (037_terminal_hold_and_rejected.sql)
  // — nothing further to stage, so it's folded into "Already Decided" below
  // alongside Approved/Partially Approved, not the actionable table.
  const actionableItems = items.filter(i => i.requisition_status === 'Pending HO Review');
  // Pending Review items were swept aside by Close Review, not decided —
  // they get their own section below, not "Already Decided" (037/041).
  const otherItems = items.filter(i => !['Pending HO Review', 'Rejected', 'Pending Review'].includes(i.requisition_status));
  const rejectedItems = items.filter(i => i.requisition_status === 'Rejected');
  const pendingReviewItems = items.filter(i => i.requisition_status === 'Pending Review');
  const eligibleNeftItems = items
    .filter(i => i.payment_mode === 'Bulk NEFT' && ['Approved', 'Partially Approved'].includes(i.requisition_status))
    .map(i => ({ id: i.id, debit_bank_ac_type: i.debit_bank_ac_type }));

  const handleExportCsv = (status) => {
    const exportItems = status === 'All' ? items : items.filter(i => i.requisition_status === status);
    const csv = buildSheetCsv(sheetDetail, exportItems);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${sheetDetail.sheet_number}${status === 'All' ? '' : `-${status.replace(/\s+/g, '-')}`}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const stagedCount = Object.values(decisions).filter((d) => d?.action).length;
  // "Save Draft" persists whatever's staged so far, complete or not — useful
  // incremental progress on a large sheet. "Submit Decisions" is the same
  // underlying batch call, but only unlocks once every actionable row has a
  // decision, so it reads as the deliberate "I'm done reviewing this sheet"
  // action rather than something you could click by accident mid-review.
  const allDecided = actionableItems.length > 0 && actionableItems.every((item) => decisions[item.id]?.action);

  // Client-side-only preview: sums staged Approve/Partially Approve amounts
  // per bank, before "Submit Decisions" is clicked — never sent anywhere,
  // just lets HO see the effect of decisions still being made.
  const stagedDebitsByBank = items.reduce((acc, item) => {
    const decision = decisions[item.id];
    if (decision?.action !== 'Approve' && decision?.action !== 'PartiallyApprove') return acc;
    const amount = decision.action === 'Approve'
      ? Number(item.req_amount || 0)
      : Number(decision.ho_pass_amount || 0);
    const bank = item.debit_bank_ac_type;
    if (!bank) return acc;
    acc[bank] = (acc[bank] || 0) + amount;
    return acc;
  }, {});

  const renderTable = (rows, { decided = false } = {}) => (
    <div className="glass-panel rounded-3xl border border-white/5 overflow-hidden">
      <Table containerClassName="min-w-[1180px]">
        <TableHeader>
          <TableRow hover={false}>
            {(decided ? DECIDED_TABLE_HEADERS : TABLE_HEADERS).map((h) => (
              <TableCell key={h} isHeader align={h === 'Requested Amount' || h === 'Approved Amount' ? 'right' : 'left'}>{h}</TableCell>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(item => (
            <LineItemRow
              key={item.id}
              item={item}
              sheetStatus={sheetDetail.sheet_status}
              bankBalances={bankBalances}
              indianBanks={indianBanks}
              particulars={particulars}
              showActionsCell={false}
              renderExtraCell={decided ? undefined : renderDecision}
              showApprovedAmountColumn={decided}
              showHoRemarksColumn={decided}
              statusOverride={ACTION_TO_STATUS_LABEL[decisions[item.id]?.action]}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );

  if(sheetDetail.payroll_run_id)return <PayrollAccountsSheet sheetId={id} ho/>;
  return (
    <>
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-6 mb-8 pb-6 border-b border-white/5">
        <div>
          <span className="text-[10px] uppercase font-bold tracking-widest text-amber-500 font-mono">
            HO · Accounts Requisition Review
          </span>
          <div className="flex items-center gap-3 mt-1">
            <h1 className="text-3xl font-extrabold tracking-tight text-slate-100">{sheetDetail.sheet_number}</h1>
            <Badge variant={getStatusBadgeVariant(sheetDetail.sheet_status)} showDot={false}>{sheetDetail.sheet_status}</Badge>
          </div>
          <p className="text-xs text-slate-400 font-medium mt-1.5">Review and action every line item on this submitted sheet.</p>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="glass" size="sm" onClick={handleBackToQueue}>
            ← Back to Queue
          </Button>
          <Button variant="glass" size="sm" onClick={() => navigate('/acct-requisitions/bank-balances')}>
            View Bank Balances
          </Button>
          {items.length > 0 && (
            <Button variant="glass" size="sm" onClick={() => setShowExportModal(true)}>
              Export to CSV
            </Button>
          )}
          <BulkNeftExportButton sheetId={id} items={eligibleNeftItems} />
          {actionableItems.length > 0 && (
            <>
              <Button variant="glass" size="sm" onClick={() => handleSubmitDecisions(false)} loading={submittingDecisions} disabled={stagedCount === 0}>
                Save Draft{stagedCount > 0 ? ` (${stagedCount})` : ''}
              </Button>
              <Button
                variant="amber"
                onClick={() => handleSubmitDecisions(true)}
                loading={submittingDecisions}
                disabled={!allDecided}
                title={!allDecided ? 'Stage a decision for every row before finishing review' : undefined}
              >
                Submit Decisions
              </Button>
              <Button
                variant="glass"
                size="sm"
                onClick={() => setShowCloseConfirm(true)}
                title="Close this review now — any undecided items move to the pending queue"
              >
                Close Review
              </Button>
            </>
          )}
        </div>
      </div>

      {bankBalances.length > 0 && (
        <div className="glass-panel p-5 rounded-2xl mb-8 border border-white/10 bg-gradient-to-r from-white/[0.02] to-amber-500/[0.02]">
          <div className="flex flex-wrap gap-4">
            {bankBalances.filter(b => !b.is_virtual).map((bank) => (
              <BankBalanceBanner
                key={bank.bank_name}
                bankBalance={bank}
                lineItems={items}
                stagedDebit={stagedDebitsByBank[bank.bank_name] || 0}
              />
            ))}
          </div>
        </div>
      )}

      {actionableItems.length === 0 && otherItems.length === 0 && rejectedItems.length === 0 && pendingReviewItems.length === 0 ? (
        <p className="text-xs text-slate-500 text-center p-12 glass-panel rounded-3xl border border-white/5">No line items on this sheet.</p>
      ) : (
        <>
          {actionableItems.length > 0 && renderTable(actionableItems)}

          {otherItems.length > 0 && (
            <div className="flex flex-col gap-2 mt-6">
              <span className="text-[10px] uppercase font-bold tracking-widest text-slate-500">
                Already Decided
              </span>
              {renderTable(otherItems, { decided: true })}
            </div>
          )}

          {rejectedItems.length > 0 && (
            <div className="flex flex-col gap-2 mt-6">
              <button
                type="button"
                onClick={() => setShowRejected((v) => !v)}
                className="flex items-center gap-2 text-[10px] uppercase font-bold tracking-widest text-slate-500 hover:text-slate-300 transition-colors w-fit"
              >
                <span className={`transition-transform ${showRejected ? 'rotate-90' : ''}`}>▸</span>
                {rejectedItems.length} Rejected {rejectedItems.length === 1 ? 'item' : 'items'} (click to {showRejected ? 'hide' : 'view'})
              </button>
              {showRejected && renderTable(rejectedItems, { decided: true })}
            </div>
          )}

          {pendingReviewItems.length > 0 && (
            <div className="flex flex-col gap-2 mt-6">
              <button
                type="button"
                onClick={() => setShowPendingReview((v) => !v)}
                className="flex items-center gap-2 text-[10px] uppercase font-bold tracking-widest text-slate-500 hover:text-slate-300 transition-colors w-fit"
              >
                <span className={`transition-transform ${showPendingReview ? 'rotate-90' : ''}`}>▸</span>
                {pendingReviewItems.length} Swept to Pending Queue {pendingReviewItems.length === 1 ? 'item' : 'items'} (click to {showPendingReview ? 'hide' : 'view'})
              </button>
              {showPendingReview && renderTable(pendingReviewItems, { decided: true })}
            </div>
          )}
        </>
      )}

      <SuccessPopup isOpen={!!success} onClose={() => setSuccess('')} title="Saved" description={success} />
      <ErrorPopup isOpen={!!error} onClose={() => setError('')} title="Action Blocked" description={error} />
      <PremiumSuccessModal
        isOpen={!!premiumSuccess}
        onClose={() => setPremiumSuccess(null)}
        title={premiumSuccess?.title}
        message={premiumSuccess?.message}
        details={premiumSuccess?.details || []}
      />

      <Modal
        isOpen={showCloseConfirm}
        onClose={() => setShowCloseConfirm(false)}
        size="md"
        title="Close Review?"
        footer={
          <div className="flex justify-end gap-3 w-full">
            <Button variant="glass" size="sm" onClick={() => setShowCloseConfirm(false)}>Cancel</Button>
            <Button variant="amber" size="sm" onClick={handleCloseReview} loading={closingReview}>
              Close Review
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-slate-300">
            {actionableItems.length - stagedCount} item(s) will still be undecided. They'll move to the
            pending queue — Accounts can bring them into a new sheet later, but they can no longer be
            decided on this one.
          </p>
          {stagedCount > 0 && (
            <p className="text-xs text-amber-400/90 bg-amber-500/10 border border-amber-500/20 rounded-xl p-3">
              Note: {stagedCount} staged decision(s) will be submitted before closing. If any staged item is missing required remarks or pass amount, closing will be halted so you can complete or reset it.
            </p>
          )}
        </div>
      </Modal>

      <ExportCsvStatusModal
        isOpen={showExportModal}
        onClose={() => setShowExportModal(false)}
        onExport={handleExportCsv}
      />
    </>
  );
};

export default AcctHoSheetView;
