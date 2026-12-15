const SCALE = 10000n;
const QTY_REGEX = /^\d{1,14}(\.\d{1,4})?$/;

/**
 * Returns today's calendar date in Asia/Kolkata as YYYY-MM-DD.
 */
export function getTodayIstDateString() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

/**
 * Validates that a string is a real YYYY-MM-DD calendar date.
 */
export function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [year, month, day] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Returns true if dateStr is after today in Asia/Kolkata.
 */
export function isFutureIstDate(dateStr) {
  if (!isValidCalendarDate(dateStr)) return false;
  return dateStr > getTodayIstDateString();
}

/**
 * Computes { dateFrom, dateTo } covering the full calendar month of dateStr.
 */
export function getMonthRange(dateStr) {
  const base = isValidCalendarDate(dateStr) ? dateStr : getTodayIstDateString();
  const [yearStr, monthStr] = base.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    dateFrom: `${yearStr}-${monthStr}-01`,
    dateTo: `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`
  };
}

/**
 * Returns day difference (toStr - fromStr) in UTC days.
 */
export function diffDaysUtc(fromStr, toStr) {
  const [fy, fm, fd] = fromStr.split('-').map(Number);
  const [ty, tm, td] = toStr.split('-').map(Number);
  return (Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000;
}

/**
 * Validates a Daily Entry quantity string against API numeric(18,4) limits
 * (nonnegative, max 14 integer digits, max 4 decimal digits).
 */
export function validateQtyInput(raw, { hadSavedValue = false } = {}) {
  const value = raw == null ? '' : String(raw).trim();
  if (value === '') {
    if (hadSavedValue) {
      return {
        valid: false,
        emptySaved: true,
        error: "Enter 0 to set today's progress to zero; clearing to blank is not allowed on saved rows."
      };
    }
    return { valid: true, emptySaved: false, error: '' };
  }

  if (value.startsWith('-')) {
    return { valid: false, emptySaved: false, error: 'Quantity cannot be negative.' };
  }

  if (!/^\d+(\.\d+)?$/.test(value)) {
    return {
      valid: false,
      emptySaved: false,
      error: 'Enter a valid non-negative decimal number.'
    };
  }

  const [intPart, fracPart = ''] = value.split('.');
  if (intPart.length > 14) {
    return {
      valid: false,
      emptySaved: false,
      error: 'Maximum 14 digits allowed before decimal point.'
    };
  }
  if (fracPart.length > 4) {
    return {
      valid: false,
      emptySaved: false,
      error: 'Maximum 4 decimal places allowed.'
    };
  }

  if (!QTY_REGEX.test(value)) {
    return {
      valid: false,
      emptySaved: false,
      error: 'Invalid numeric(18,4) quantity.'
    };
  }

  return { valid: true, emptySaved: false, error: '' };
}

/**
 * Converts a valid decimal string/number into a scaled BigInt (10^4).
 */
export function toScaledInt(value) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return null;
  }
  const str = String(value).trim();
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  if (!/^\d+(\.\d+)?$/.test(unsigned)) {
    return null;
  }
  const [intPart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = (fracPart + '0000').slice(0, 4);
  const scaled = BigInt(intPart) * SCALE + BigInt(paddedFrac);
  return negative ? -scaled : scaled;
}

/**
 * Formats a scaled BigInt (10^4) as an exact 4-decimal string.
 */
export function formatScaledQty(scaled) {
  if (scaled === null || scaled === undefined) return '0.0000';
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const intPart = abs / SCALE;
  const fracPart = String(abs % SCALE).padStart(4, '0');
  return `${negative ? '-' : ''}${intPart}.${fracPart}`;
}

export function addScaled(a, b) {
  return (a ?? 0n) + (b ?? 0n);
}

export function subScaled(a, b) {
  return (a ?? 0n) - (b ?? 0n);
}

/**
 * Stable map key for a subcontractor + subcontract work item pair.
 */
export function getRowPairKey(subcontractorId, subcontractWorkId) {
  return `${subcontractorId}|${subcontractWorkId}`;
}

/**
 * Normalizes a valid decimal input to canonical 4-decimal string for equality comparison.
 */
export function normalizeQtyString(value) {
  const scaled = toScaledInt(value);
  return scaled === null ? '' : formatScaledQty(scaled);
}
