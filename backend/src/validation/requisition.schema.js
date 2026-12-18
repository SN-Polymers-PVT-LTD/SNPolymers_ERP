const { z } = require('zod');
const { getTodayIstDateString } = require('./dailyProgress.schema');

const uuidRegex = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const uuidSchema = z.string().regex(uuidRegex, 'Invalid requisition ID.');
const ifscRegex = /^[A-Z]{4}0[A-Z0-9]{6}$/;
// Indian bank account numbers commonly run 9-18 digits, numeric only.
const accountNumberRegex = /^\d{9,18}$/;
const optionalWorkDate = z.iso.date().nullable().optional();

function hasValidMeasurementPeriod({ work_period_from: from, work_period_to: to }) {
  return (!from && !to) || Boolean(from && to && from <= to && to <= getTodayIstDateString());
}

const measurementPeriodError = 'Provide both work dates in order, through today in Asia/Kolkata.';

const getSubcontractRequisitionProgressSchema = {
  query: z.object({
    work_order_no: z.string().trim().min(1),
    subcontractor_id: z.string().regex(uuidRegex),
    subcontract_work_id: z.string().regex(uuidRegex),
    work_period_from: optionalWorkDate,
    work_period_to: optionalWorkDate
  }).refine(hasValidMeasurementPeriod, { message: measurementPeriodError, path: ['work_period_from'] })
};

const createRequisitionSchema = {
  body: z.object({
    work_order_no: z.string({ required_error: 'work_order_no is required.' }).trim().min(1, 'work_order_no is required.'),
    requisition_no: z.string({ required_error: 'requisition_no (Requisition Number) is required.' })
      .trim()
      .min(1, 'requisition_no (Requisition Number) is required.')
      .regex(/^[A-Za-z0-9_\-.]+$/, 'requisition_no contains invalid characters. Only letters, digits, hyphens, underscores, and dots are allowed.'),
    material_main_head: z.string({ required_error: 'material_main_head is required.' }).trim().min(1, 'material_main_head is required.'),
    material_sub_head: z.string().trim().optional().nullable(),
    material_details: z.string().trim().optional().nullable(),
    subcontractor_id: z.string().regex(uuidRegex, 'Invalid subcontractor ID.').optional().nullable(),
    subcontract_work_id: z.string().regex(uuidRegex, 'Invalid subcontract work ID.').optional().nullable(),
    work_lines: z.array(z.object({
      subcontract_work_id: uuidSchema,
      requested_amount: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/),
      claimed_work_qty: z.string().regex(/^\d{1,14}(\.\d{1,4})?$/).optional()
    })).min(1).max(100).optional(),
    work_period_from: optionalWorkDate,
    work_period_to: optionalWorkDate,
    claimed_work_qty: z.string().trim().regex(/^\d{1,14}(\.\d{1,4})?$/,
      'Enter a nonnegative quantity with up to four decimal places.').nullable().optional(),
    requisition_pdf_attachment_id: z.string({ required_error: 'requisition_pdf_attachment_id is required. Upload the PDF first.' })
      .regex(uuidRegex, 'Invalid requisition PDF attachment ID. Upload the PDF first.'),
    // Now the only human-readable filename source once storage paths are UUID-based
    // (exportHelpers.js falls back to parsing the storage path otherwise).
    original_filename: z.string({ required_error: 'original_filename is required.' }).trim().min(1, 'original_filename is required.'),
    requisition_amount: z.coerce.number({
      required_error: 'requisition_amount must be a positive number greater than zero.',
      invalid_type_error: 'requisition_amount must be a positive number greater than zero.'
    }).positive('requisition_amount must be a positive number greater than zero.'),
    gst_bill: z.enum(['Yes', 'No'], {
      errorMap: () => ({ message: "gst_bill must be 'Yes' or 'No'." })
    }),
    gst_bill_pdf_attachment_id: z.string().regex(uuidRegex, 'Invalid GST bill attachment ID.').optional().nullable(),
    bank_details: z.string().trim().optional().nullable(),
    beneficiary_id: z.string().regex(uuidRegex, 'Invalid beneficiary ID.').optional().nullable(),
    beneficiary_name: z.string().trim().min(1, 'Beneficiary name is required.').optional().nullable(),
    beneficiary_ac_no: z.string().trim().regex(accountNumberRegex, 'beneficiary_ac_no must be 9-18 digits.').optional().nullable(),
    beneficiary_ifsc: z.string().trim().toUpperCase().regex(ifscRegex, 'beneficiary_ifsc must be 11-char in format AAAA0XXXXXX.').optional().nullable(),
    beneficiary_bank_name: z.string().trim().optional().nullable(),
    beneficiary_bank_id: z.string().regex(uuidRegex, 'Invalid bank ID.').optional().nullable(),
    expen_head_remarks: z.string().optional().nullable()
  }).refine(data => data.gst_bill !== 'Yes' || (data.gst_bill_pdf_attachment_id && data.gst_bill_pdf_attachment_id.trim() !== ''), {
    message: "gst_bill_pdf_attachment_id is required when GST Bill is 'Yes'.",
    path: ['gst_bill_pdf_attachment_id']
  }).refine(data => data.material_main_head?.trim() !== 'Sub Contractor' || (data.subcontractor_id && (data.work_lines || data.subcontract_work_id)), {
    message: 'subcontractor_id and subcontract_work_id are required when material_main_head is Sub Contractor.',
    path: ['subcontractor_id']
  }).refine(hasValidMeasurementPeriod, {
    message: measurementPeriodError,
    path: ['work_period_from']
  }).refine(data => data.material_main_head === 'Sub Contractor' ||
    (!data.work_lines && data.work_period_from == null && data.work_period_to == null && data.claimed_work_qty == null), {
    message: 'Work measurement is only available for Sub Contractor requisitions.',
    path: ['claimed_work_qty']
  }).refine(
    data => Boolean(data.beneficiary_id) || Boolean(data.beneficiary_name && data.beneficiary_ac_no && data.beneficiary_ifsc && data.beneficiary_bank_id),
    {
      message: 'Either a beneficiary_id or complete beneficiary details (name, account number, IFSC, and bank ID) must be provided.',
      path: ['beneficiary_name']
    }
  )
};

const upsertProjectsBeneficiarySchema = {
  body: z.object({
    beneficiary_ac_no: z.string().trim().min(1, 'beneficiary_ac_no is required.')
      .regex(accountNumberRegex, 'beneficiary_ac_no must be 9-18 digits.'),
    beneficiary_ifsc: z.string().trim()
      .regex(ifscRegex, 'beneficiary_ifsc must be 11-char in format AAAA0XXXXXX.'),
    beneficiary_name: z.string().trim().min(1, 'beneficiary_name is required.'),
    beneficiary_bank_id: z.string().regex(uuidRegex, 'Invalid bank ID.').optional().nullable(),
    beneficiary_bank_name: z.string().trim().optional().nullable()
  })
};

const upsertIndianBankSchema = {
  body: z.object({
    bank_name: z.string().trim().min(1, 'bank_name is required.'),
    is_active: z.boolean().optional()
  })
};

const actOnRequisitionSchema = {
  params: z.object({
    id: uuidSchema
  }),
  body: z.object({
    action: z.enum(['Approve', 'Hold'], {
      errorMap: () => ({ message: "action must be 'Approve' or 'Hold'." })
    }),
    approved_amount: z.coerce.number().optional().nullable(),
    work_amounts: z.record(uuidSchema, z.string().regex(/^\d{1,16}(\.\d{1,2})?$/)).optional(),
    remarks_approved_authority: z.string({
      required_error: 'remarks_approved_authority is required.'
    }).trim().min(1, 'remarks_approved_authority is required.')
  }).superRefine((data, ctx) => {
    if (data.action === 'Approve') {
      if (data.approved_amount === undefined || data.approved_amount === null || isNaN(data.approved_amount) || data.approved_amount <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'approved_amount is required for approval and must be greater than zero.',
          path: ['approved_amount']
        });
      }
    }
    if (data.action === 'Hold') {
      if (data.approved_amount !== undefined && data.approved_amount !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'approved_amount must not be supplied when action is Hold.',
          path: ['approved_amount']
        });
      }
    }
  })
};

const cancelRequisitionSchema = {
  params: z.object({
    id: uuidSchema
  })
};

const payFromZoBalanceSchema = {
  params: z.object({
    id: uuidSchema
  })
};

const sendToAccountsSchema = {
  params: z.object({
    id: uuidSchema
  })
};

const adjustSubcontractorBalanceSchema = {
  body: z.object({
    adjustment_id: z.string().regex(uuidRegex, 'Invalid UUID format for adjustment_id.').optional(),
    work_order_no: z.string({ required_error: 'work_order_no is required.' }).trim().min(1, 'work_order_no is required.'),
    material_sub_head: z.string({ required_error: 'material_sub_head is required.' }).trim().min(1, 'material_sub_head is required.'),
    material_details: z.string({ required_error: 'material_details is required.' }).trim().min(1, 'material_details is required.'),
    adjustment_amount: z.coerce.number({
      required_error: 'adjustment_amount is required.',
      invalid_type_error: 'adjustment_amount must be a valid number.'
    }).refine(val => val !== 0, 'adjustment_amount cannot be zero.'),
    remarks: z.string({ required_error: 'remarks are required.' }).trim().min(5, 'remarks must be at least 5 characters explaining the adjustment.')
  })
};

module.exports = {
  createRequisitionSchema,
  getSubcontractRequisitionProgressSchema,
  actOnRequisitionSchema,
  cancelRequisitionSchema,
  adjustSubcontractorBalanceSchema,
  payFromZoBalanceSchema,
  sendToAccountsSchema,
  upsertProjectsBeneficiarySchema,
  upsertIndianBankSchema
};
