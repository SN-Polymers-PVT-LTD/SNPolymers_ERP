'use strict';

const { z } = require('zod');

const uuidRegex = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const uuidSchema = z.string().regex(uuidRegex, 'Invalid report ID.');

const createProgressReportSchema = {
  body: z.object({
    work_order_no: z.string({ required_error: 'work_order_no is required.' })
      .trim().min(1, 'work_order_no is required.'),

    site_visit_date: z.string({ required_error: 'site_visit_date is required.' })
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'site_visit_date must be a valid date in YYYY-MM-DD format.')
      .refine(val => {
        const [year, month, day] = val.split('-').map(Number);
        const inputDate = new Date(year, month - 1, day);
        
        const options = { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' };
        const formatter = new Intl.DateTimeFormat('en-CA', options);
        const [tYear, tMonth, tDay] = formatter.format(new Date()).split('-').map(Number);
        const todayDate = new Date(tYear, tMonth - 1, tDay);

        return inputDate <= todayDate;
      }, 'site_visit_date cannot be in the future.'),

    work_progress_details: z.string({ required_error: 'work_progress_details is required.' })
      .trim().min(1, 'work_progress_details is required.'),

    physical_work_progress: z.union([z.number(), z.string()], {
      required_error: 'physical_work_progress must be a number between 0 and 100.'
    })
      .transform(val => Number(val))
      .refine(val => !isNaN(val) && val >= 0 && val <= 100 && isFinite(val),
        'physical_work_progress must be a number between 0 and 100.')
      .transform(val => Math.round(val * 100) / 100),

    daily_site_photo_url: z.string({ required_error: 'daily_site_photo_url is required. Upload the photo first.' })
      .trim()
      .min(1, 'daily_site_photo_url is required. Upload the photo first.')
      .refine(val => !val.startsWith('http://') && !val.startsWith('https://') && !val.startsWith('blob:'), {
        message: 'daily_site_photo_url must be a relative storage path (e.g. uuid.jpg), not a full URL or blob.'
      }),

    original_photo_filename: z.string().optional().nullable(),
    remarks_after_site_visit: z.string().optional().nullable()
  })
};

const addRemarksSchema = {
  params: z.object({ id: uuidSchema }),
  body: z.object({
    remarks_approved_authority: z.string({ required_error: 'remarks_approved_authority is required.' })
      .trim().min(1, 'remarks_approved_authority cannot be blank.'),
    action: z.enum(['Approve', 'Reject']).optional().nullable()
  })
};

const getReportByIdSchema = {
  params: z.object({ id: uuidSchema })
};

const PG_INT4_MAX = 2147483647;

function getTodayIstDateString() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function isFutureIstDate(dateStr) {
  return dateStr > getTodayIstDateString();
}

function diffDaysUtc(fromStr, toStr) {
  const [fy, fm, fd] = fromStr.split('-').map(Number);
  const [ty, tm, td] = toStr.split('-').map(Number);
  return (Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000;
}

const optionalTrimmedString = z
  .string()
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    const trimmed = val.trim();
    return trimmed === '' ? undefined : trimmed;
  });

const getSubcontractDailyEntrySchema = {
  query: z.object({
    work_order_no: z
      .string({ error: 'work_order_no is required.' })
      .trim()
      .min(1, 'work_order_no is required.'),
    work_date: optionalTrimmedString
      .refine((val) => val === undefined || isValidCalendarDate(val), {
        message: 'work_date must be a valid calendar date in YYYY-MM-DD format.'
      })
      .refine((val) => val === undefined || !isFutureIstDate(val), {
        message: 'work_date cannot be in the future (Asia/Kolkata).'
      })
      .transform((val) => val || getTodayIstDateString())
  })
};

const subcontractDailyEntryItemSchema = z.object({
  subcontractor_id: z
    .string({ error: 'subcontractor_id is required.' })
    .regex(uuidRegex, 'Invalid subcontractor_id.'),
  subcontract_work_id: z
    .string({ error: 'subcontract_work_id is required.' })
    .regex(uuidRegex, 'Invalid subcontract_work_id.'),
  completed_qty: z
    .string({ error: 'completed_qty must be a decimal string.' })
    .trim()
    .regex(
      /^\d{1,14}(\.\d{1,4})?$/,
      'completed_qty must be a nonnegative decimal string with up to 4 decimal places.'
    ),
  expected_row_version: z
    .number({ error: 'expected_row_version must be an integer or null.' })
    .int('expected_row_version must be an integer.')
    .min(1, 'expected_row_version must be >= 1.')
    .nullable()
    .optional()
    .transform((val) => val ?? null)
});

const saveSubcontractDailyEntrySchema = {
  body: z.object({
    work_order_no: z
      .string({ error: 'work_order_no is required.' })
      .trim()
      .min(1, 'work_order_no is required.'),
    work_date: z
      .string({ error: 'work_date is required.' })
      .trim()
      .refine(isValidCalendarDate, {
        message: 'work_date must be a valid calendar date in YYYY-MM-DD format.'
      })
      .refine((val) => !isFutureIstDate(val), {
        message: 'work_date cannot be in the future (Asia/Kolkata).'
      }),
    expected_cost_estimate_id: z
      .string({ error: 'expected_cost_estimate_id is required.' })
      .regex(uuidRegex, 'Invalid expected_cost_estimate_id.'),
    expected_cost_estimate_revision: z
      .number({ error: 'expected_cost_estimate_revision is required.' })
      .int('expected_cost_estimate_revision must be an integer.')
      .min(0, 'expected_cost_estimate_revision must be >= 0.')
      .max(PG_INT4_MAX, 'expected_cost_estimate_revision exceeds the maximum supported revision.'),
    entries: z
      .array(subcontractDailyEntryItemSchema, {
        error: 'entries must be a non-empty array.'
      })
      .min(1, 'At least one entry must be provided.')
      .max(200, 'Batch size cannot exceed 200 entries.')
      .superRefine((items, ctx) => {
        const seen = new Set();
        for (let i = 0; i < items.length; i += 1) {
          const key = `${items[i].subcontractor_id}|${items[i].subcontract_work_id}`;
          if (seen.has(key)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Duplicate contractor and work item in batch.',
              path: [i]
            });
          }
          seen.add(key);
        }
      })
  })
};

const getSubcontractDailyHistorySchema = {
  query: z
    .object({
      work_order_no: z
        .string({ error: 'work_order_no is required.' })
        .trim()
        .min(1, 'work_order_no is required.'),
      date_from: optionalTrimmedString.refine(
        (val) => val === undefined || isValidCalendarDate(val),
        { message: 'date_from must be a valid calendar date in YYYY-MM-DD format.' }
      ),
      date_to: optionalTrimmedString.refine(
        (val) => val === undefined || isValidCalendarDate(val),
        { message: 'date_to must be a valid calendar date in YYYY-MM-DD format.' }
      ),
      subcontractor_id: optionalTrimmedString.refine(
        (val) => val === undefined || uuidRegex.test(val),
        { message: 'Invalid subcontractor_id.' }
      ),
      subcontract_work_id: optionalTrimmedString.refine(
        (val) => val === undefined || uuidRegex.test(val),
        { message: 'Invalid subcontract_work_id.' }
      ),
      page: z.coerce
        .number({ error: 'page must be a positive integer.' })
        .int('page must be a positive integer.')
        .min(1, 'page must be >= 1.')
        .optional()
        .default(1),
      limit: z.coerce
        .number({ error: 'limit must be an integer.' })
        .int('limit must be an integer.')
        .min(1, 'limit must be >= 1.')
        .max(100, 'limit cannot exceed 100.')
        .optional()
        .default(20)
    })
    .superRefine((q, ctx) => {
      if ((q.date_from && !q.date_to) || (!q.date_from && q.date_to)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Both date_from and date_to must be provided together.'
        });
        return;
      }
      if (q.date_from && q.date_to) {
        if (q.date_from > q.date_to) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'date_from cannot be after date_to.'
          });
          return;
        }
        if (diffDaysUtc(q.date_from, q.date_to) > 366) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'History date range cannot exceed 366 days.'
          });
        }
      }
    })
};

module.exports = {
  createProgressReportSchema,
  addRemarksSchema,
  getReportByIdSchema,
  getSubcontractDailyEntrySchema,
  saveSubcontractDailyEntrySchema,
  getSubcontractDailyHistorySchema,
  PG_INT4_MAX,
  getTodayIstDateString
};
