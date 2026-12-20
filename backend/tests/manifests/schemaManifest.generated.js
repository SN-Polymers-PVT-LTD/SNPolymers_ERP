// AUTO-GENERATED — do not edit. Run: npm run generate:manifests
module.exports = {
  "tables": {
    "authorised_users": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "mobile_number": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "display_name": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "role": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": "'je'::character varying"
        },
        "permissions": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": true,
          "default": "'{}'::jsonb"
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": "now()"
        },
        "is_active": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": true,
          "default": "true"
        },
        "telegram_chat_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": "NULL::character varying"
        },
        "daily_streak": {
          "type": "integer",
          "udtName": "int4",
          "nullable": true,
          "default": "0"
        },
        "last_report_date": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        }
      }
    },
    "cost_estimate_subcontract_contributions": {
      "columns": {
        "contribution_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "cost_estimate_item_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "subcontract_estimate_line_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "qty_contribution": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "amount_contribution": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "estimate_quotations": {
      "columns": {
        "quotation_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "estimate_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "storage_path": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "original_filename": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "vendor_label": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "flagged_for_replacement": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        },
        "file_size": {
          "type": "bigint",
          "udtName": "int8",
          "nullable": false,
          "default": null
        },
        "uploaded_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "uploaded_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "is_locked": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        },
        "locked_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "is_deleted": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        },
        "deleted_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "deleted_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "estimate_revision_log": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "estimate_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "revision_cycle": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        },
        "stage": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "requested_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "revision_deadline": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": null
        },
        "resubmitted_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "resubmitted_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "is_auto_resubmitted": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        },
        "modified_item_ids": {
          "type": "ARRAY",
          "udtName": "_uuid",
          "nullable": false,
          "default": "'{}'::uuid[]"
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "estimated_bills": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "estimated_bill_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "estimated_payment_date": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "surety_pct": {
          "type": "smallint",
          "udtName": "int2",
          "nullable": false,
          "default": null
        },
        "remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "factory_calendar_revisions": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "department": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "action": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "applies_on": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "label": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "fund_requests": {
      "columns": {
        "fund_request_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "zo_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "zo_date": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "zo_fr_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "zo_fr_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "zo_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "request_status": {
          "type": "USER-DEFINED",
          "udtName": "fund_request_status_enum",
          "nullable": false,
          "default": "'Draft'::fund_request_status_enum"
        },
        "approve_ho_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "approve_ho_date": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "approve_ho_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "transfer_from_account": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "ho_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "cancelled_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "cancelled_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "attachments": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": true,
          "default": "'[]'::jsonb"
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "beneficiary_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "beneficiary_name": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "beneficiary_ac_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "beneficiary_ifsc": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "beneficiary_bank_name": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "beneficiary_bank_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "accounts_line_item_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "accounts_imported_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "accounts_import_dismissed": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": true,
          "default": "false"
        },
        "submitted_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "submitted_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        }
      }
    },
    "hr_attendance_rows": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "sheet_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "attendance_status": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "entry_timestamp": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "exit_timestamp": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "actual_hours": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "ot_hours": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "duty_type": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "holiday_pay_eligible": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        },
        "leave_request_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "pay_rule_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "wage_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "updated_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "master_scope_version": {
          "type": "smallint",
          "udtName": "int2",
          "nullable": false,
          "default": "0"
        }
      }
    },
    "hr_attendance_sheets": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "attendance_date": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "employee_category": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'Draft'::text"
        },
        "submission_count": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "0"
        },
        "submitted_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "submitted_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "returned_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "returned_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "return_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "reviewed_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "reviewed_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "review_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "locked_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "updated_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "department": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        }
      }
    },
    "hr_employees": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "employee_code": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "('EMP-'::text || (nextval('hr_employee_code_seq'::regclass))::text)"
        },
        "employee_name": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "employee_category": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "department": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "contact_number": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "erp_user_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "joining_date": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "active_status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'Active'::text"
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "updated_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "beneficiary_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "last_working_date": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "exit_reason": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        }
      }
    },
    "hr_factory_pay_rule_calculations": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "rule_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "wage_basis": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "salary_days": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "rounding_convention": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "reason": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "hr_factory_pay_rule_revisions": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "employee_category": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "revision_number": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "effective_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "standard_duty_hours": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "ot_enabled": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": null
        },
        "ot_method": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "ot_rate": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "ot_multiplier": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "holiday_pay_enabled": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": null
        },
        "holiday_multiplier": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "management_stoppage_treatment": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "short_hours_treatment": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "comp_off_rule": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "double_duty_multiplier": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "department": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "setup_reason": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        }
      }
    },
    "hr_factory_pay_rule_treatments": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "rule_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "holiday_salary_days": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "short_hours_method": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'MISSING_HOURS'::text"
        },
        "management_stoppage_method": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'RETAIN_NORMAL_PAY'::text"
        },
        "holiday_method": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'TOTAL_DAILY_ENTITLEMENT'::text"
        },
        "reason": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "hr_factory_wage_revisions": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "employee_category": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "revision_number": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "effective_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "daily_wage": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "department": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "setup_reason": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        }
      }
    },
    "hr_leave_requests": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "employee_category": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "request_source": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "from_date": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "to_date": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "leave_type": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "reason": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "approval_status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'Pending'::text"
        },
        "pay_treatment": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'Pending'::text"
        },
        "decided_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "decided_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "decision_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "updated_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "chargeable_dates": {
          "type": "ARRAY",
          "udtName": "_date",
          "nullable": true,
          "default": null
        }
      }
    },
    "hr_permanent_pay_structures": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "revision_number": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        },
        "pay_basis": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "guaranteed_monthly_gross": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "basic_salary": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "staff_welfare": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "other_fixed_components": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "epf_enrolment": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        },
        "esi_enrolment": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        },
        "status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'Active'::text"
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "updated_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        }
      }
    },
    "indian_bank_master": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "bank_name": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "is_active": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "true"
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "otp_requests": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "mobile_number": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "otp_hash": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "expires_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": null
        },
        "is_used": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": true,
          "default": "false"
        },
        "attempts": {
          "type": "integer",
          "udtName": "int4",
          "nullable": true,
          "default": "0"
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": "now()"
        }
      }
    },
    "payroll_accounts_deliveries": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "item_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "period_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "period_to": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "review_revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "source_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "calculation_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "active": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "true"
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        },
        "disposition": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'WITH_ACCOUNTS'::text"
        },
        "beneficiary_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "recipient_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": true,
          "default": null
        },
        "submitted_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "verified_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_accounts_events": {
      "columns": {
        "id": {
          "type": "bigint",
          "udtName": "int8",
          "nullable": false,
          "default": null
        },
        "delivery_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "action": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "actor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "details": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": "'{}'::jsonb"
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_action_history": {
      "columns": {
        "id": {
          "type": "bigint",
          "udtName": "int8",
          "nullable": false,
          "default": null
        },
        "run_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "row_version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": true,
          "default": null
        },
        "action": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "actor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "from_status": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "to_status": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "reason": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "actor_role": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "review_version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": true,
          "default": null
        },
        "review_revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_adjustment_applications": {
      "columns": {
        "adjustment_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "salary_row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "contribution_month": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        }
      }
    },
    "payroll_adjustment_events": {
      "columns": {
        "id": {
          "type": "bigint",
          "udtName": "int8",
          "nullable": false,
          "default": null
        },
        "adjustment_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "action": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "before_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": true,
          "default": null
        },
        "after_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "reason": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "actor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_adjustments": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "assignment_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "target_row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "kind": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "effective_date": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "original_period_from": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "original_period_to": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "installment": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "recovery_start_month": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "evidence_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'DRAFT'::text"
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "approved_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "approved_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_company_deduction_setups": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "statutory_scope_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "state_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "establishment_name": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "effective_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "effective_to": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "epf_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "esi_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "pt_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "evidence_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_guided_deduction_drafts": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        },
        "data": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "updated_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "publication": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": true,
          "default": null
        },
        "published_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "publication_key": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_employee_assignments": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "source_kind": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'ASSIGNMENT'::text"
        },
        "group_code": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "employee_category": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "department": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "effective_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "effective_to": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "employment_joined_on": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "employment_exited_on": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_employee_coverage": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "salary_row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "period_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "period_to": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "finalized_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": null
        }
      }
    },
    "payroll_employee_month_entitlements": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "salary_month": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "policy_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "source_segments": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": "'[]'::jsonb"
        },
        "status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'UNRESOLVED'::text"
        },
        "contractual_gross": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "allocated_base": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "lop_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        }
      }
    },
    "payroll_employee_observations": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "old_values": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "new_values": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "effective_date_known": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        },
        "observed_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "observed_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_employee_statutory_profiles": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "source_kind": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'STATUTORY_PROFILE'::text"
        },
        "scheme": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "statutory_scope_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "effective_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "effective_to": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "applicability": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "enrolled": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": true,
          "default": null
        },
        "basis_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "verification_status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "advisor_name": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "verification_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "verified_on": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_epf_wage_bases": {
      "columns": {
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "pay_structure_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "effective_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "regular_wages": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "reason": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "confirmed_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "confirmed_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "pending_accounts_confirmation": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        }
      }
    },
    "payroll_financial_snapshots": {
      "columns": {
        "row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "review_revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "source_fingerprint": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "source_token": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "source_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "calculation_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "earnings_total": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "deductions_total": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "net_salary": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "locked_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "locked_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_group_departments": {
      "columns": {
        "group_code": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "department": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        }
      }
    },
    "payroll_groups": {
      "columns": {
        "code": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "employee_category": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "is_factory": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": null
        },
        "is_permanent": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": null
        }
      }
    },
    "payroll_master_events": {
      "columns": {
        "id": {
          "type": "bigint",
          "udtName": "int8",
          "nullable": false,
          "default": null
        },
        "policy_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "statutory_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "action": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "actor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "occurred_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "before_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": true,
          "default": null
        },
        "after_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        }
      }
    },
    "payroll_month_allocations": {
      "columns": {
        "entitlement_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "salary_row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "base_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "lop_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        }
      }
    },
    "payroll_payment_confirmations": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "delivery_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "paid_on": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "reference": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "recorded_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_period_cutoffs": {
      "columns": {
        "run_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "cutoff_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": null
        },
        "status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "proposed_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "approved_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "evidence_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_permanent_pay_applicability": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "source_kind": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'PERMANENT_PAY'::text"
        },
        "pay_structure_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "effective_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "effective_to": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_policy_master_revisions": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "group_code": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "effective_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "effective_to": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'DRAFT'::text"
        },
        "monthly_entitlement_method": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "lop_method": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "lop_fixed_divisor": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "partial_month_proration_method": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'UNRESOLVED'::text"
        },
        "partial_month_fixed_divisor": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "split_period_allocation_method": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'UNRESOLVED'::text"
        },
        "full_month_unpaid_treatment": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'UNRESOLVED'::text"
        },
        "leave_weekly_off_method": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'UNRESOLVED'::text"
        },
        "monetary_rounding_method": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'UNRESOLVED'::text"
        },
        "sandwich_enabled": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        },
        "reason": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "rounding": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": "'{\"lop\": {\"stage\": \"UNRESOLVED\", \"method\": \"UNRESOLVED\", \"precision\": null}, \"proration\": {\"stage\": \"UNRESOLVED\", \"method\": \"UNRESOLVED\", \"precision\": null}, \"allocation\": {\"stage\": \"UNRESOLVED\", \"method\": \"UNRESOLVED\", \"precision\": null}}'::jsonb"
        },
        "work_calendar_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        },
        "revision_number": {
          "type": "integer",
          "udtName": "int4",
          "nullable": true,
          "default": null
        },
        "published_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "published_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "approval_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "published_effective_to": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "special_package_period": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'UNRESOLVED'::text"
        }
      }
    },
    "payroll_professional_tax_slabs": {
      "columns": {
        "revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "month": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "lower_bound": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "upper_bound": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "deduction_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        }
      }
    },
    "payroll_review_revisions": {
      "columns": {
        "row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "content_version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "source_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "source_token": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "source_fingerprint": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "calculation_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "reason": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_row_versions": {
      "columns": {
        "row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "note": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "source_snapshot": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "source_fingerprint": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_run_employees": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "run_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "assignment_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "period_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "period_to": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'DRAFT'::text"
        },
        "current_version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "review_version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "0"
        },
        "review_revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": true,
          "default": null
        },
        "submitted_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "accounts_verified_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "last_return_reason": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "last_return_stage": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_runs": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "group_code": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "department": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "period_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "period_to": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "cycle": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'DRAFT'::text"
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "cancelled_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "cancelled_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "cancellation_reason": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_source_history_revisions": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "source_kind": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "evidence_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_source_links": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "row_version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "attendance_row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "leave_request_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "pay_applicability_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "wage_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "pay_rule_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_statutory_entries": {
      "columns": {
        "salary_row_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "employee_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "scheme": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "contribution_month": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "statutory_scope_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "rule_revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "eligible_wage": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "employee_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "employer_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "source_profile_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "epf_wage_inputs": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_statutory_rule_revisions": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "scheme": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "jurisdiction": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "establishment": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "effective_from": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "effective_to": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'DRAFT'::text"
        },
        "configuration": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        },
        "verification_status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'UNVERIFIED'::text"
        },
        "advisor_name": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "verification_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "verified_on": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "reason": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        },
        "revision_number": {
          "type": "integer",
          "udtName": "int4",
          "nullable": true,
          "default": null
        },
        "published_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "published_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "approval_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "published_effective_to": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "state_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        }
      }
    },
    "payroll_statutory_scope_bindings": {
      "columns": {
        "revision_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "statutory_scope_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "evidence_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_statutory_scopes": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "jurisdiction_code": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "establishment_code": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "evidence_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_statutory_states": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "name": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "name_key": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "payroll_work_calendar_days": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "group_code": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "department": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "calendar_date": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "day_type": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "compensation_treatment": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'UNRESOLVED'::text"
        },
        "status": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": "'DRAFT'::text"
        },
        "evidence_reference": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "project_cost_estimate_items": {
      "columns": {
        "item_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "estimate_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "material_main_head": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "material_sub_head": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "material_details": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "unit": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "qty": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "rate": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "rate_reference": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "source_of_purchase": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "zo_office_approve": {
          "type": "USER-DEFINED",
          "udtName": "row_approval_enum",
          "nullable": true,
          "default": null
        },
        "zo_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "ho_office_approve": {
          "type": "USER-DEFINED",
          "udtName": "row_approval_enum",
          "nullable": true,
          "default": null
        },
        "ho_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "source_type": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "subcontract_work_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        }
      }
    },
    "project_cost_estimates": {
      "columns": {
        "estimate_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "estimate_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "area_code": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "estimate_revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "0"
        },
        "zonal_office_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "estimate_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "estimate_status": {
          "type": "USER-DEFINED",
          "udtName": "estimate_status_enum",
          "nullable": false,
          "default": "'Draft'::estimate_status_enum"
        },
        "last_modified_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "je_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "je_date": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "je_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "zo_approved_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "zo_approval_date": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "zo_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "ho_approved_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "ho_approval_date": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "ho_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "last_approved_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": "NULL::numeric"
        }
      }
    },
    "project_subcontract_estimate_lines": {
      "columns": {
        "line_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "subcontract_estimate_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "subcontractor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "subcontract_work_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "qty": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "rate": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "rate_reference": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "entry_kind": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": "'BASE'::character varying"
        },
        "adjusts_line_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "zo_office_approve": {
          "type": "USER-DEFINED",
          "udtName": "row_approval_enum",
          "nullable": true,
          "default": null
        },
        "zo_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "ho_office_approve": {
          "type": "USER-DEFINED",
          "udtName": "row_approval_enum",
          "nullable": true,
          "default": null
        },
        "ho_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "final_approved_revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": true,
          "default": null
        },
        "final_approved_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "final_approved_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        }
      }
    },
    "project_subcontract_estimate_workflow_log": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "subcontract_estimate_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "from_status": {
          "type": "USER-DEFINED",
          "udtName": "estimate_status_enum",
          "nullable": false,
          "default": null
        },
        "to_status": {
          "type": "USER-DEFINED",
          "udtName": "estimate_status_enum",
          "nullable": false,
          "default": null
        },
        "action": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "actor": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "actor_role": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "project_subcontract_estimates": {
      "columns": {
        "subcontract_estimate_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "estimate_revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "0"
        },
        "estimate_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "estimate_status": {
          "type": "USER-DEFINED",
          "udtName": "estimate_status_enum",
          "nullable": false,
          "default": "'Draft'::estimate_status_enum"
        },
        "last_approved_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "last_modified_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "je_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "je_date": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "je_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "zo_approved_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "zo_approval_date": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "zo_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "ho_approved_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "ho_approval_date": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "ho_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "projects_beneficiary_master": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "beneficiary_name": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "beneficiary_ac_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "beneficiary_ifsc": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "beneficiary_bank_name": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "last_used_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": "now()"
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "beneficiary_bank_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        }
      }
    },
    "projects_master": {
      "columns": {
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "estimate_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "site_details": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "state": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "district": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "zone": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "department": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "status": {
          "type": "USER-DEFINED",
          "udtName": "project_status",
          "nullable": false,
          "default": "'Running'::project_status"
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "edited_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "edited_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "work_order_value": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "earnest_money_deposit": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0.00"
        },
        "site_latitude": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "site_longitude": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "project_start_date": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "project_end_date": {
          "type": "date",
          "udtName": "date",
          "nullable": true,
          "default": null
        },
        "zo_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        }
      }
    },
    "requisitions": {
      "columns": {
        "requisition_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "requester_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "login_date": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "estimate_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "estimate_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "state": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "district": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "area_code": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "department": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "site_details": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "requisition_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "material_main_head": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "requisition_pdf_url": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "original_filename": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "requisition_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "gst_bill": {
          "type": "USER-DEFINED",
          "udtName": "gst_bill_enum",
          "nullable": false,
          "default": null
        },
        "gst_bill_pdf_url": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "bank_details": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "expen_head_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "requisition_status": {
          "type": "USER-DEFINED",
          "udtName": "requisition_status_enum",
          "nullable": false,
          "default": "'Pending'::requisition_status_enum"
        },
        "approved_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "payment_date": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "approve_type": {
          "type": "USER-DEFINED",
          "udtName": "requisition_action_enum",
          "nullable": true,
          "default": null
        },
        "approved_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "approved_balance_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "remarks_approved_authority": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "cancelled_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "cancelled_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "zo_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "material_sub_head": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "material_details": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "beneficiary_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "beneficiary_name": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "beneficiary_ac_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "beneficiary_ifsc": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "beneficiary_bank_name": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "beneficiary_bank_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "payment_destination": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "accounts_line_item_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "accounts_sent_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "accounts_sent_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "accounts_import_dismissed": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": true,
          "default": "false"
        },
        "accounts_imported_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "payment_status": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "paid_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "zo_actioned_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "subcontractor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "subcontract_work_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "subcontract_measurement": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": true,
          "default": null
        }
      }
    },
    "sessions": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "user_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "login_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": "now()"
        },
        "logout_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "duration_seconds": {
          "type": "integer",
          "udtName": "int4",
          "nullable": true,
          "default": null
        },
        "ip_address": {
          "type": "inet",
          "udtName": "inet",
          "nullable": true,
          "default": null
        },
        "user_agent": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "module": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": "'office'::character varying"
        },
        "jwt_jti": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "is_active": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": true,
          "default": "true"
        }
      }
    },
    "subcontract_daily_approved_scope": {
      "columns": {
        "estimate_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "estimate_revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "captured_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "scope": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": false,
          "default": null
        }
      }
    },
    "subcontract_daily_work_entries": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "work_date": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "subcontractor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "subcontract_work_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "completed_qty": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "unit_snapshot": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "last_saved_cost_estimate_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "last_saved_cost_estimate_revision": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": null
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "updated_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "row_version": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        }
      }
    },
    "subcontract_requisition_work_lines": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "requisition_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "subcontract_work_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "requested_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "approved_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "paid_amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "measurement": {
          "type": "jsonb",
          "udtName": "jsonb",
          "nullable": true,
          "default": null
        }
      }
    },
    "subcontract_estimate_revision_log": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "subcontract_estimate_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "revision_cycle": {
          "type": "integer",
          "udtName": "int4",
          "nullable": false,
          "default": "1"
        },
        "stage": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "requested_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "revision_deadline": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": null
        },
        "resubmitted_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "resubmitted_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "is_auto_resubmitted": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "false"
        },
        "modified_line_ids": {
          "type": "ARRAY",
          "udtName": "_uuid",
          "nullable": false,
          "default": "'{}'::uuid[]"
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "subcontract_work_master": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "sub_head": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "material_details": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "unit": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "is_active": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "true"
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "identity_locked_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        }
      }
    },
    "subcontractor_balances": {
      "columns": {
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "material_main_head": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": "'Sub Contractor'::character varying"
        },
        "material_sub_head": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "material_details": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "estimated_total": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "paid_total": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "available_balance": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "subcontractor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "subcontract_work_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        }
      }
    },
    "subcontractor_ledger": {
      "columns": {
        "ledger_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "material_main_head": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": "'Sub Contractor'::character varying"
        },
        "material_sub_head": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "material_details": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "transaction_type": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "reference_type": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "reference_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "settlement_status": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": "'RESERVED'::character varying"
        },
        "settled_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "settled_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "ledger_visible": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "true"
        },
        "subcontractor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        },
        "subcontract_work_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": true,
          "default": null
        }
      }
    },
    "subcontractor_master": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "subcontractor_name": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "is_active": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "true"
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "subcontractor_work_assignments": {
      "columns": {
        "assignment_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "subcontractor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "subcontract_work_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "unit": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "qty": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "rate": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0"
        },
        "rate_reference": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": true,
          "default": null
        },
        "is_active": {
          "type": "boolean",
          "udtName": "bool",
          "nullable": false,
          "default": "true"
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "subcontractor_work_capabilities": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "subcontractor_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "subcontract_work_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        }
      }
    },
    "work_order_activity_breaks": {
      "columns": {
        "id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "status": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "start_date": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "expected_end_date": {
          "type": "date",
          "udtName": "date",
          "nullable": false,
          "default": null
        },
        "je_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "je_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": false,
          "default": null
        },
        "zo_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "zo_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "zo_actioned_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "ho_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "ho_actioned_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "reopen_requested_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "reopen_remarks": {
          "type": "text",
          "udtName": "text",
          "nullable": true,
          "default": null
        },
        "reopen_requested_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "reopen_ho_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "reopen_ho_actioned_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": true,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "zo_balances": {
      "columns": {
        "zo_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "available_balance": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": "0.00"
        },
        "updated_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        }
      }
    },
    "zo_fund_ledger": {
      "columns": {
        "ledger_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": "gen_random_uuid()"
        },
        "zo_user_id": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "transaction_type": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "reference_type": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        },
        "reference_id": {
          "type": "uuid",
          "udtName": "uuid",
          "nullable": false,
          "default": null
        },
        "amount": {
          "type": "numeric",
          "udtName": "numeric",
          "nullable": false,
          "default": null
        },
        "work_order_no": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": true,
          "default": null
        },
        "created_at": {
          "type": "timestamp with time zone",
          "udtName": "timestamptz",
          "nullable": false,
          "default": "now()"
        },
        "created_by": {
          "type": "character varying",
          "udtName": "varchar",
          "nullable": false,
          "default": null
        }
      }
    }
  }
};
