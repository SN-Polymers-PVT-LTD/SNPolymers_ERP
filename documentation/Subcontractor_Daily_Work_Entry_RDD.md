# Subcontractor Daily Work Entry
## Requirements and design document

**Status:** Implementation plan for the approved feature

**Product area:** Projects → Daily Progress

A Junior Engineer (JE) can record completed subcontract quantities for a work order in the units already defined for that work. Daily entry and review use tables. The JE saves directly. There is no Zonal Office (ZO) approval or verification step.

This release records physical quantities and exposes their history. Material consumption, inventory movements, payable-value calculations and payment controls are outside the feature scope.

## 1. Current code and proposed integration

| Existing component | What it provides | Design implication |
|---|---|---|
| [DailyProgress.jsx](../frontend/src/pages/DailyProgress.jsx#L670) and [URL state hook](../frontend/src/hooks/useDailyProgressUrlState.js) | Overview Dashboard, Projects Directory, and a work-order ledger opened with `wo`. The `tab` parameter currently selects dashboard or directory. | Extend Daily Progress with a third top-level tab. Keep the existing project and report links usable. |
| [Daily Progress write controller](../backend/src/controllers/dailyProgress.controller.js#L58) | Active JE mapping, Running project and activity-break restrictions. | Follow these work-order controls for new quantity saves. Persist quantities separately from visit reports, photographs and percentage progress. |
| [Estimates.jsx](../frontend/src/pages/Estimates.jsx#L129) and [EstimateForm.jsx](../frontend/src/pages/EstimateForm.jsx#L656) | Project context, filter bar, line-item grid and page-level save actions. | Reuse these layout patterns, shared table/input components and theme styles. |
| [Subcontract estimate foundation](../backend/src/db/migrations/076_subcontractor_masters_and_estimate_foundation.sql#L125) | Subcontract estimate lines retain contractor and work IDs, quantities and approval lineage. The Subcontract Work Master defines work descriptions and units. | Use canonical IDs and the existing unit. Keep one daily row per contractor and work item. |
| [Cost Estimate sync and lineage](../backend/src/db/migrations/078_subcontract_cost_estimate_integration.sql#L82) and [contribution table](../backend/src/db/migrations/076_subcontractor_masters_and_estimate_foundation.sql#L205) | Cost Estimate lines pool multiple contractors by work type. Contribution links retain each subcontract estimate line and its signed quantity. | Use the Final Approved Cost Estimate to select scope and its contribution rows to recover contractor quantities. |
| [Finance scope lookup](../backend/src/db/migrations/079_subcontract_finance_integration.sql#L47) | Looks up the latest Final Approved Cost Estimate by work order and revision. | Align estimate selection with the existing revision convention. Daily quantities remain a separate work record. |

## 2. Screen and navigation

Put **Subcontractor Progress** beside the **Daily Work Progress** heading, as shown in the supplied screenshot. On narrow screens, let the tab wrap below the heading. It opens within Daily Progress, in the same browser tab. Preserve Overview Dashboard and Projects Directory for the existing report view. Also offer a direct jump from an open work-order ledger, carrying its work order across.

The proposed deep link is `/daily-progress?tab=subcontractor&wo=TRN%2FPWD%2F26%2F042&work_date=2026-12-12`. Extend the existing URL hook. Dispatch the subcontractor tab before the current work-order ledger branch because both can have a `wo` value. Changing work order clears subcontract history pagination and stale report or modal state. Browser Back and shared links restore selection. A work order in the URL still requires server authorization.

```text
Daily Work Progress  [ Subcontractor Progress ]
---------------------------------------------------------------
Work Order [ TRN/PWD/26/042 v ]   Work Date [ 12 Dec 2026 ]
Cost Estimate  [ Revision 04 · Final Approved ]

[ Daily Entry ]  [ History ]

Contractor     Work item        Unit   Approved   Before   On date    Total   Remaining
Contractor A   Pipeline laying   m       1,000       20    [ 10 ]        30         970
Contractor B   Pipeline laying   m         500        0    [    ]         0         500

                                                     [ Save quantities ]
```

- Default to today's date in Asia/Kolkata. List accessible work orders in the context selector. Show loading, empty, unavailable and read-only states using the existing ERP patterns.
- **Daily Entry** has one row per contractor and work item. The quantity for the selected date is the only inline input. Unit and approved scope are read-only. Existing values load into the input. Save changed rows together. If the user changes the date, work order or tab with unsaved edits, offer to discard them or stay on the page.
- **History** displays dated rows with work date, contractor, work item, unit, quantity, last updated by and last updated time. Default to the selected month and sort newest first. Filter by date range, contractor and work item. Clicking a row opens its date in Daily Entry, using existing access rules. Use pagination so a work order can run for months.
- On mobile, keep work-order and date controls visible above a horizontally scrollable grid. Provide keyboard navigation and accessible labels that identify the contractor and work item for each input. Show field-level validation with the entered values retained.

### Worked example

| Work date | Contractor | Work item | Quantity entered | Total through date | Remaining |
|---|---|---|---:|---:|---:|
| 10 Dec | A | Pipeline laying | 8 m | 8 m | 992 m |
| 11 Dec | A | Pipeline laying | 12 m | 20 m | 980 m |
| 12 Dec | A | Pipeline laying | 10 m | 30 m | 970 m |
| 15 Jan | A | Pipeline laying | 25 m | 55 m | 945 m |

Contractor A has 1,000 m of approved scope. Contractor B has 500 m of the same item and its own quantity row. If the JE corrects 12 Dec from 10 m to 12 m, the 12 Dec total becomes 32 m and the 15 Jan total becomes 57 m. The January entry does not change.

## 3. Quantity and scope rules

1. Select the work order's latest currently **Final Approved** Cost Estimate by revision. Retrieve its generated subcontract items, join their contributions to final-approved subcontract estimate lines and group by contractor ID and subcontract work ID. Verify source and target work order and work ID agree. Sum signed `qty_contribution` values to include linked additions and adjustments. Get the unit and work description from the Work Master.
2. The latest approved scope is the reference, with its Cost Estimate revision shown on the screen. Label **Remaining** as approved quantity minus total through the selected date. Before a Final Approved Cost Estimate leaves that status, retain its approved contractor/work quantities and unavailable items transactionally. Continue entries and corrections using this retained scope throughout reopening, resubmission and review, subject to the normal work-order controls. Changes take effect when the revised Cost Estimate is Final Approved. If no verified approved scope is available (including a legacy estimate reopened before scope retention was introduced), show history and suspend quantity edits until final approval. Contractor splits require valid contribution links.
3. If a legacy or incomplete estimate has a generated subcontract line without valid contribution links, show that scope as unavailable for entry and identify the affected work item. A contractor/work pair removed from eligible scope remains visible in History. If recorded work is above the new scope, show the difference rather than changing historical records.
4. For a selected date, **Before** is the sum of entries with an earlier work date. **On date** is the saved quantity for that date. **Total** equals Before plus On date. Compare totals only within the same contractor and work item. Do not sum across units.
5. Accept nonnegative quantities to four decimal places. Blank on an untouched row means no entry. An explicit zero records zero or corrects a saved quantity to zero, retaining its audit history. Clearing a saved cell prompts the user to enter zero to record the correction.
6. Enforce the approved quantity for each contractor and work item across all dates. The maximum for the selected date equals approved quantity minus quantities saved on every other date, with a minimum of zero. A correction replaces the selected date's existing quantity. Show the maximum alongside the input and flag existing overruns. Allow unchanged retries and corrections that reduce a historical overrun. Reject increases that would exceed scope, including backdated increases. Additional scope must appear in the Final Approved Cost Estimate before a JE can record it. Daily entries have no payment effect.

## 4. Proposed database and API contract

### Table `subcontract_daily_work_entries`

| Field | Type and constraint |
|---|---|
| `id` | UUID primary key, generated by the database |
| `work_order_no` | Work-order key, foreign key to `projects_master.work_order_no` |
| `work_date` | PostgreSQL `date`, required. Server rejects future dates in Asia/Kolkata. |
| `subcontractor_id` | UUID foreign key to `subcontractor_master.id`, required |
| `subcontract_work_id` | UUID foreign key to `subcontract_work_master.id`, required |
| `completed_qty` | `numeric(18,4)`, required, finite, at least zero |
| `unit_snapshot` | Text, required, set server-side from the Work Master on insert. Preserve it on correction. |
| `last_saved_cost_estimate_id` and `last_saved_cost_estimate_revision` | Cost Estimate ID and revision used to validate the current save. Retain prior values in audit events. |
| `created_by`, `updated_by` | Server-derived actor identifiers using the same user key convention as existing project records |
| `created_at`, `updated_at`, `row_version` | Server timestamps and positive version incremented on each effective change |

Unique key on `(work_order_no, work_date, subcontractor_id, subcontract_work_id)`. Add an index for `(work_order_no, subcontractor_id, subcontract_work_id, work_date)` to support day totals. Review the history query plan before adding another index. Restrict direct client writes. No backfill from visit descriptions or project-level percentages.

Use the existing audit log pattern. Append an audit event in the save transaction with the row ID, actor, old and new quantity, work date and scope revision. A retry that sends an already-saved value must not duplicate either the entry or the audit event. If master data can ever change the unit for recorded work, preserve the old entries and require a distinct work item for the changed unit or an explicit conversion policy.

### Endpoints grouped under existing Daily Progress API

| Method and path relative to `/api/v1/auth` | Contract |
|---|---|
| `GET /daily-progress/subcontractor/entry` | Accept work order and work date. Return scope revision, write availability, eligible rows, saved quantities and row versions, and date totals as decimal strings. |
| `PUT /daily-progress/subcontractor/entry` | Accept work order, date, expected estimate ID/revision, and changed rows with contractor ID, work ID, quantity and expected row version (null for new). Return saved rows and recalculated totals. |
| `GET /daily-progress/subcontractor/history` | Accept work order, date range, optional contractor/work filters and pagination. Return stable newest-first rows and pagination metadata. |

Register these routes before broad report-ID routes. Use existing auth middleware, Zod validation and `authApi`. Compute scope, permissions, unit and actor server-side. Bound batch size and history range. Keep decimal values as strings across the API and do arithmetic in PostgreSQL.

Save through a transactional database function. Check the authenticated JE’s current active mapping to the work order, project state, break status and the active scope revision inside the transaction for every save. Coordinate the mapping check with mapping changes so that a save after a committed unmapping or transfer is denied, even from a tab opened earlier. Serialize overlapping writes for the same work order and coordinate locks with estimate reopening and contribution refresh. Recheck row versions before writing so a stale tab cannot silently overwrite another save. Reject the whole batch if any row is invalid or no longer eligible. Return a conflict with enough detail to reload while preserving unsaved input. Repeating an identical successful save can return the existing result. A different value with a stale version requires a fresh read.

### Proposed permissions

| Role | Read | Save or correct |
|---|---|---|
| JE | Active mapped work orders | Any JE currently mapped to the work order can add entries and correct eligible existing rows while the work order is Running and outside a blocking activity break. |
| ZO | Work orders in own zone | View history and quantities. |
| HO / Admin | Work orders within existing Daily Progress access | View history and quantities. |

Write access follows the active work-order mapping. Every currently mapped JE can correct eligible entries made by any JE, including entries from before a handover. When a mapping ends, the outgoing JE loses write access and the replacement gains it once their mapping is active. Preserve the original creator and log the actual correcting JE, timestamp and old and new quantities. Apply the same access and audit rules to past-date entries and corrections.

## 5. Workflow and data diagrams

```mermaid
flowchart TD
    A["JE opens Daily Progress and selects Subcontractor Progress"] --> B["Select work order and work date"]
    B --> C["ERP loads eligible rows, units, prior totals and saved quantities"]
    C --> D["JE enters or corrects quantities in the table"]
    D --> E["Save changed rows"]
    E --> F{"Access, estimate and row versions valid?"}
    F -->|No| G["Keep entered quantities and show what needs attention"]
    G --> D
    F -->|Yes| H["Save quantities and audit events in one transaction"]
    H --> I["Show updated totals and History"]
    I -->|Correct a prior entry| B
```

```mermaid
flowchart LR
    WO["Work order"] --> CE["Latest Final Approved Cost Estimate"]
    CE --> CI["Generated subcontract items"]
    CI --> CL["Signed contribution links"]
    CL --> SE["Approved subcontract estimate lines"]
    SE --> C["Subcontractor Master"]
    SE --> WM["Subcontract Work Master"]
    SE --> S["Scope per work order, contractor and work item"]
    WM -->|Work name and unit| S
    WO --> D["Dated quantity entries"]
    C --> D
    WM --> D
    S --> V["Selected-date table"]
    D --> V
    D --> H["Paged history"]
```

## 6. Implementation order and acceptance

1. Confirm schema and current approved-scope behavior against an isolated database, especially reopen, approved additions, adjustments and legacy missing links. Add a forward migration after the current migration head and regenerate the required manifests.
2. Implement the read queries and transactional save function. Reuse project access conventions and cover direct URL and API access for each role.
3. Add the header tab, URL state, work-order selector, daily grid and paged history. Use the existing Cost Estimate visual patterns and Daily Progress navigation.
4. Run focused database, API and UI checks, the database contracts, frontend build and diff checks. Verify the workflow through the browser with a mapped JE and a read-only reviewer.

Acceptance covers these cases:

- One Cost Estimate row of 1,500 m becomes separate 1,000 m and 500 m contractor rows.
- A first save and a correction update cumulative quantities correctly. A repeated save produces no duplicate row or audit event.
- Three JEs mapped to the same work order can each correct a row entered by another. After one JE is transferred off, their open tab and direct API saves are denied. The replacement can correct rows entered before the handover. An unrelated JE is denied. The audit preserves the original creator and identifies each correcting JE.
- Backdating a correction updates later totals and leaves later entry quantities intact. December and January entries use the same columns.
- Missing contribution links, removed scope, unauthorized project and blocking activity break have distinct messages. During Cost Estimate revision, the last approved scope stays available to eligible JEs and the screen identifies its revision. A reopened legacy estimate without a retained baseline remains read-only. History remains readable to authorized users.
- Changing work-order scope during editing causes a clean conflict. Concurrent edits do not silently overwrite a row. Invalid mixed batches save no rows.
- With 36 approved and 5 already saved on a later date, a backdated quantity of 32 is rejected and 31 fits exactly. Concurrent saves on different dates share the same limit. Corrections can reduce existing overruns.
- Existing Daily Progress links and report behavior still work. The new tab is reachable from the header and from the active work-order ledger. Authorized reviewers can read history without a new approval queue.
