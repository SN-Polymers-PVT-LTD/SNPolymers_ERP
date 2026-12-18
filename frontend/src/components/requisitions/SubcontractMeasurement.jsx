const moneyFormat = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR'
});

const scopeMessages = {
  ESTIMATE_REOPENED: 'The Cost Estimate is reopened.',
  NO_FINAL_APPROVED_ESTIMATE: 'A Final Approved Cost Estimate is unavailable.',
  INVALID_CONTRIBUTION_LINKS: 'Approved subcontract contribution links are missing or invalid.',
  PAIR_NOT_IN_APPROVED_CE_SCOPE: 'This contractor and work item are outside the approved Cost Estimate scope.'
};

const captureTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata'
});
const quantityFormat = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2, maximumFractionDigits: 4
});

export default function SubcontractMeasurement({ measurement, submitted = false, heading }) {
  const title = heading || (submitted ? 'Submitted measurement' : 'Logged work progress');
  if (!measurement) {
    return submitted ? <p className="text-xs text-slate-400">No measurement recorded</p> : null;
  }

  const qty = (value) => value == null ? '—' : [quantityFormat.format(value), measurement.unit].filter(Boolean).join(' ');
  const hasPeriod = measurement.period_logged_qty != null;
  const periodRows = [];
  const scopeRows = [];
  const submissionRows = [];
  if (hasPeriod) {
    periodRows.push(['Logged in selected period', qty(measurement.period_logged_qty), true]);
    const periodValue = measurement.period_logged_value;
    periodRows.push(['Value in selected period', periodValue == null ? 'Unavailable' : moneyFormat.format(periodValue), true]);
  }
  if (measurement.effective_unit_rate != null) {
    const rate = moneyFormat.format(measurement.effective_unit_rate);
    scopeRows.push(['Effective rate', measurement.unit ? `${rate} / ${measurement.unit}` : rate]);
  }
  scopeRows.push([submitted ? 'Logged across all dates at submission' : 'Logged across all dates', qty(measurement.total_logged_qty)]);
  if (measurement.total_logged_value != null) {
    scopeRows.push(['Value across all dates', moneyFormat.format(measurement.total_logged_value)]);
  }
  scopeRows.push(['Approved quantity', qty(measurement.approved_qty)]);
  if (measurement.cost_estimate_revision != null) {
    scopeRows.push(['Cost Estimate revision', measurement.cost_estimate_revision]);
  }
  if (submitted) {
    if (measurement.work_period_from && measurement.work_period_to) {
      periodRows.unshift(['Work period', `${measurement.work_period_from} to ${measurement.work_period_to}`]);
    }
    periodRows.push(['Claimed quantity', qty(measurement.claimed_work_qty)]);
    submissionRows.push(['Captured at (IST)', captureTime.format(new Date(measurement.captured_at))]);
  }

  const groups = submitted
    ? [periodRows, scopeRows, submissionRows].filter((rows) => rows.length > 0)
    : [[...periodRows, ...scopeRows]];

  return (
    <section aria-label={title} className={`rounded-xl border border-emerald-500/20 bg-emerald-500/5 ${submitted ? 'space-y-3 p-4 sm:p-5' : 'space-y-2 p-3'}`}>
      <h3 className="text-[10px] font-bold uppercase tracking-widest text-emerald-500">{title}</h3>
      {measurement.scope_unavailable_reason && (
        <p className="text-xs text-amber-400">
          {scopeMessages[measurement.scope_unavailable_reason] || 'Approved subcontract quantity is unavailable.'}
        </p>
      )}
      {groups.map((rows, index) => (
        <dl key={rows[0][0]} className={submitted
          ? `space-y-2.5 text-xs leading-relaxed ${index > 0 ? 'border-t border-emerald-500/15 pt-3' : ''}`
          : 'space-y-1.5 text-[11px]'}>
          {rows.map(([label, value, highlight]) => (
            <div key={label} className={`grid grid-cols-2 items-baseline ${submitted ? 'gap-x-4' : 'gap-x-3'}`}>
              <dt className={highlight ? "text-red-700 dark:text-red-400" : "text-slate-400"}>{label}</dt>
              <dd className={`text-right font-semibold tabular-nums ${highlight ? 'text-red-700 dark:text-red-400' : 'text-slate-100'}`}>{value}</dd>
            </div>
          ))}
        </dl>
      ))}
    </section>
  );
}
