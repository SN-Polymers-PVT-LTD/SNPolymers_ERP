import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSubcontractRequisitionReview } from '../../api/requisitionsApi';
import { Select, FormattedCurrencyInput, TextArea, Badge } from '../ui';

const ACTION_OPTIONS_CASH = [
  { value: 'Approve', label: 'Approve' },
  { value: 'PartiallyApprove', label: 'Partially Approve' },
  { value: 'Hold', label: 'Hold' },
  { value: 'Return', label: 'Return for Correction' },
  { value: 'Reject', label: 'Reject' }
];

// Credit classification is based on the canonical Debit Bank Type route.
// The database also requires payment_mode = 'Credit' for that route. Such an
// item can never be Approved or Partially Approved; it must use Credit Approved.
const ACTION_OPTIONS_CREDIT = [
  { value: 'CreditApprove', label: 'Credit Approved' },
  { value: 'Hold', label: 'Hold' },
  { value: 'Return', label: 'Return for Correction' },
  { value: 'Reject', label: 'Reject' }
];

/**
 * A staging form, not a submitting one — mirrors the cost-estimate HO
 * review's pattern (decisions live in the parent's local state until one
 * batch "Submit Decisions" click covers every row) instead of each row
 * firing its own request immediately. `decision`/`onDecisionChange` make
 * this a fully controlled component: every field edit is reported up to
 * AcctHoSheetView, which owns the staged decisions map and the actual
 * batch submit. `error` is the per-item failure reported back after a
 * batch submit (e.g. insufficient bank balance on just this item).
 *
 * On Hold and Rejected are both terminal on their original sheet
 * (037_terminal_hold_and_rejected.sql) — no further HO action is possible
 * here at all; re-importing the item into a new sheet
 * (import_acct_line_item_transact) is the only way forward from either, so
 * this renders nothing for them, same as any other already-decided status.
 */
function SourcePassAmount({ item, decision, onDecisionChange, disabled }) {
  const review = useQuery({
    queryKey: ['subcontract-requisition-review', item.source_requisition_id],
    queryFn: async ({ signal }) => {
      try {
        return (await getSubcontractRequisitionReview(item.source_requisition_id, signal)).data;
      } catch (error) {
        if (error.response?.status === 422) return null;
        throw error;
      }
    },
    retry: false
  });
  if (review.isPending) return <p role="status">Loading work allocations…</p>;
  if (review.isError) return <p role="status">Work allocations are unavailable. Reopen this decision to retry.</p>;
  const lines = review.data?.work_lines ?? [];
  if (!lines.length) {
    return <FormattedCurrencyInput label="Pass Amount" required disabled={disabled}
      value={decision.ho_pass_amount ?? ''}
      onValueChange={(value) => onDecisionChange(item.id, { ...decision, ho_pass_amount: value })} />;
  }
  const amounts = Object.fromEntries(lines.map((line) => [line.id, decision.work_amounts?.[line.id] ?? '0']));
  return (
    <div className="space-y-3">
      {lines.map((line) => (
        <div key={line.id}>
        <FormattedCurrencyInput
          label={`Pass amount for ${line.subcontract_work_master?.sub_head || 'work'} (₹)`}
          value={amounts[line.id]} disabled={disabled}
          onValueChange={(value) => {
            const next = { ...amounts, [line.id]: value || '0' };
            const total = Object.values(next).reduce((cents, amount) => cents + Math.round(Number(amount) * 100), 0) / 100;
            onDecisionChange(item.id, { ...decision, work_amounts: next, ho_pass_amount: total.toFixed(2) });
          }}
        />
          <p className="text-xs text-slate-400">Requested ₹{line.requested_amount} · Approved ₹{line.approved_amount}</p>
          {Number(amounts[line.id]) > Number(line.approved_amount) && (
            <p role="status" className="text-xs text-amber-600">Pass amount exceeds this work’s approved amount.</p>
          )}
        </div>
      ))}
      <p className="text-xs font-semibold">Total pass amount ₹{decision.work_amounts ? decision.ho_pass_amount : '0.00'}</p>
    </div>
  );
}

const HoDecisionPanel = ({ item, decision, onDecisionChange, disabled, error }) => {
  const action = decision?.action || '';
  const hoPassAmount = decision?.ho_pass_amount ?? '';
  const hoRemarks = decision?.ho_remarks ?? '';
  const needsPassAmount = action === 'PartiallyApprove';
  const needsRemarks = ['Hold', 'Return', 'Reject'].includes(action);
  const actionOptions = item.debit_bank_ac_type === 'Credit' ? ACTION_OPTIONS_CREDIT : ACTION_OPTIONS_CASH;

  const setField = (field, value) => onDecisionChange(item.id, { ...decision, action, ho_pass_amount: hoPassAmount, ho_remarks: hoRemarks, [field]: value });

  if (item.requisition_status !== 'Pending HO Review') return null;

  return (
    <div className="flex flex-col gap-3 p-4 rounded-2xl bg-white/[0.02] border border-white/10">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Decision</span>
        {action && <Badge variant="amber">Staged</Badge>}
      </div>

      <Select
        value={action}
        disabled={disabled}
        onChange={(e) => setField('action', e.target.value)}
        options={[{ value: '', label: 'Select a decision...' }, ...actionOptions]}
      />

      {needsPassAmount && (item.source_requisition_id ? (
        <SourcePassAmount item={item} decision={decision} onDecisionChange={onDecisionChange} disabled={disabled} />
      ) : (
        <FormattedCurrencyInput
          label="Pass Amount"
          required
          disabled={disabled}
          value={hoPassAmount}
          onValueChange={(val) => setField('ho_pass_amount', val)}
        />
      ))}

      <TextArea
        label={`Remarks${needsRemarks ? '' : ' (optional)'}`}
        required={needsRemarks}
        disabled={disabled}
        value={hoRemarks}
        onChange={(e) => setField('ho_remarks', e.target.value)}
        rows={2}
      />

      {error && <p className="text-[10px] font-semibold text-red-400">{error}</p>}
    </div>
  );
};

export default HoDecisionPanel;
