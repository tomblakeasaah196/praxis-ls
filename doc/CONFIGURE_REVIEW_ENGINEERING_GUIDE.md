# Configure review: engineering guide

**Status:** locked decisions, ready to build. **No application code in this document.**
**Date:** 10/12/2026
**Source:** the tenant review of Configure and payroll held on 09/12/2026, the code at `main`, read-only checks of LIVE and TEST, and 29 questions answered by the owner on 10/12/2026.
**Scope:** Configure (Vault & Compliance, Governance & Security, AI Control, Settings), the document Library, approvals and approval chains, clock in and out, payroll posting, signatures, and a new purge console in the platform console.

The tracker that drives this work is kept outside the repository because it holds tenant data. Every item here carries its tracker ID (`CFG-01`, `DOC-06`, ...) so a PR can name the rows it closes. This guide never names a tenant's client, supplier or employee.

---

## 1. What exists today (audit)

### 1.1 Configure navigation

| Area | Tabs today | Defined in |
|---|---|---|
| Vault & Compliance | Overview, Documents, Compliance Flags, Reports, Signatures | `client/src/app/layout/areas.ts:265-342` |
| Governance & Security | Approvals, Workflows, Users, Roles, Audit Ledger | same |
| AI Control | Overview, Settings | same |
| God Mode | one page | `client/src/features/godmode/godmode-page.tsx` |
| Settings | 25 cards in six groups | `client/src/features/settings/settings-hub.tsx:46-265` |

- **God Mode is not a test mode.** It is a PIN-protected console (MOD-00B) that permanently purges rows already soft-deleted, and refuses any record with an immutable-ledger reference (`src/modules/dashboard/godmode/godmode.service.js:145-170`).
- The Signatures tab also holds the "look up a document by its reference" tool.
- Reports is a catalogue of standard reports with Run buttons. Scheduled Reports (Settings) runs an hourly job on LIVE (`src/jobs/handlers/scheduled-report-scheduler.js`).
- Narrow settings pages use `pageShell.reading` (48rem): Appearance (`appearance-page.tsx:186`), Login Screen (`login-editor.tsx:92, 200`), Document Numbering (`numbering.tsx:250`), Commercial. App & PWA is already wide.
- The settings `Toggle` draws its knob outside the track (`client/src/components/settings/controls.tsx:186-226`). About twenty pages use it; `client/src/features/governance/workflows.tsx:40-53` has the correct pattern.
- Document Numbering lists 17 types and misses Costing (MOD-46), Cost Tracking, Goods Received and HR contracts (`numbering.tsx:202-238`, `scripts/tenant/seed-numbering.js:44-62`).
- Help Center lives at `/help` and is not in the Monitor tab bar; its Settings card is a "Planned" placeholder.
- My Appearance needs no grant and is not a My Workspace tab. Notifications appears both in Settings and in My Workspace.

### 1.2 Documents and mail

- **Inline images are stored as attachments.** Mail ingest (`src/modules/mail/mail/mail.service.js:1423-1473`) skips only empty files and files over 25 MB. On LIVE, 81% of inbound attachment rows are inline images (signatures, logos, flags), about 3.3 GB, with single images stored over a thousand times.
- **Every mail attachment is called "Mail Attachment".** The vault row is written without `original_name` (`mail.service.js:1442-1444`); the name survives only on `email_attachment.filename`.
- **Domain binding** (`src/modules/mail/binding/binding.service.js:24-28`, `binding.extract.js:125-134`) reads the first 200 clients only, ignores suppliers, treats free-mail domains as company domains, and never files the attachment under the party.
- **Preview** handles PDF, images and text (`client/src/components/vault-preview-dialog.tsx:16-17, 73-81`). HR already turns Word CVs into HTML with mammoth (`src/modules/hr/candidate/candidate.preview.js:62-81`); `exceljs` is already a dependency.
- **Visibility.** `document_vault.library.js:356-414`: a reader sees what they uploaded, mail they can reach, personal documents about them, documents owned by modules they read, and everything else only if they are a vault admin. `reachFor()` sets `admin` from `can_update` on the vault module. Access level Work includes `can_update`, and on LIVE every role holds Work or more on the vault, so every user is a vault admin.
- **Party documents cannot be removed on screen.** `party-360.tsx` gives contacts, addresses and banks a Remove action (`:418-443`); documents have View and Replace only. The server route exists (`src/modules/master/_shared/nested.js:531`, delete grant).
- **Request Documents fails in TEST** with a foreign key on `compliance_doc_request.email_connection_id` (`compliance_request.service.js:159-188`); TEST has no mailbox connections. The email is queued before the save fails.
- **Compliance Flags never refreshes** (`client/src/features/vault/compliance-flags.tsx:146`); mail sync runs every 60 seconds.
- **Template PDF does not download.** `document-templates-page.tsx:178-205` ignores the returned `doc_id` and reads a verify code the server never sends.
- **Payslip email** composes on the request's tenant schema but looks the attachment up on LIVE (`template.controller.js:35-36`, `mail.controller.js:278-280`, `attachment.service.js:146-147`), so from TEST it fails with "document not found".

### 1.3 Approvals and approval chains

- **Maker-checker applies to the CEO.** The executor lets the CEO skip role and capability checks but not self-approval (`src/services/workflow/executor.js:237-260`). Party sensitive changes have no exemption (`src/modules/master/_shared/change-request.service.js:150-170`). Costing already exempts Super Admin (`costing.service.js:585-596`).
- **Payroll approval reaches nobody.** The only payroll workflow is an inactive sample (`migrations/seeds/9060_seed_sample_workflow.sql:36-48`); submitting creates no `approval_task` (log: "no approval chain applied"). Payroll has no reject handler and is not in the notification list (`payroll.service.js:299-306`).
- **19 of 25 approvable events have no active chain on LIVE**, including asset disposal, invoice issued, purchase order, client payment, supplier invoice posted, tax declaration filed and both payroll events. Some may need none; nobody has decided.
- **Chain editing** (`src/modules/workflow`, `client/src/features/governance/workflows.tsx`):
  - unique `(workflow_id, step_seq)` (`migrations/tenant/0120_events_workflow.sql:43`), and an insert does not shift later steps, so "add at order 1" fails with "A record with these values already exists";
  - Remove is a bare delete (`workflow.repo.js:101-107`) with no renumbering and no confirmation; removing a step past tasks used gives a 409;
  - there is no update route, so steps cannot be edited or reordered;
  - the Steps column always shows 0 (`workflows.tsx:519`);
  - the dialog always sends capability `APPROVER` (`workflows.tsx:79, 117`);
  - `assigned_user_id` exists on tasks and Awaiting Me reads it, but nothing sets it: that is the hook for a line-manager step;
  - there is no history of a chain's earlier versions.
- **Leave.** Sick and Maternity require a document (`leave_allowance.service.js:260-264`) but the request window has no upload (`client/src/features/hr/my-hr.tsx:372-477`), so neither can be requested. A direct HR decision skips the self-approval check (`:317-343`). Withdrawing a request leaves its approval task PENDING.

### 1.4 Users, roles and audit

- Roles are set only when a user is created (`client/src/features/security/users.tsx:81-127`); later they change on the person's Access page.
- Service Types ride MOD-29 "Operations: Files" (`service_type.events.js:5-14`, `service_type.routes.js:51-52`), so anyone who works files can create them.
- A lead's "make client" creates a client without the client grant (`lead.service.js:592-639`).
- The Audit Ledger list loads the latest 50 rows and ignores `has_more` (`audit.tsx:338, 555-557`), shows `employee:<uuid>` and `MOD-02` (`audit.tsx:390-396`), and raw action codes. `entity-label.js` maps three types; `src/shared/notifications/record-label.js` resolves names for every record type. `client/src/lib/audit-humanize.ts` (about 29 actions) is used only by the detail window.

### 1.5 Clock in and out

Clock in and out exist (`src/modules/hr/attendance`, `client/src/components/clock-punch.tsx`). There are no reminders and no automatic clock-out; an unclosed shift blocks the next clock-in until a manager closes it (`attendance.service.js:884-897`). Push (`src/shared/push/push.service.js`), presence `last_seen_at` and each employee's expected start and end times already exist.

### 1.6 AI Control

- Gated by MOD-70 only: `view` opens it, `edit` changes budget and features (`src/modules/ai/governance/governance.routes.js:21-36`).
- The budget warning is fixed at 80% of the cap.
- Canvas download returns 500 when the title holds a character not legal in a header (`Content-Disposition` not encoded). The export is Word only (`client/src/features/ai/right-pane.tsx:246-289`).

### 1.7 Payroll and accounting

- Neither LIVE nor TEST has journals or accounting periods; the chart of accounts is seeded. A payroll posting fails with `UNKNOWN_JOURNAL` and the run carries on to DISBURSED without an entry, with nothing on screen.
  - **Fixed (PAY-01 to PAY-03).** Migration `15260_ledger_books_2027.sql` gives every company, LIVE and TEST, the journals VT, AC, BQ, CA, PAIE, OD and AN and the twelve 2027 months, and a trigger does the same for every new company. The `ledger-year` job opens next year's months from 1 December. Payroll posts to PAIE inside the validation's transaction: a refused posting refuses the validation, in plain words, and changes nothing. A month before the books start (before 01/01/2027) is validated and paid without an entry, and the run page says so. A run validated without its entry gets **Post to the Ledger**, once only.
- RAV and TDL lived only in the payroll engine's defaults, so a Finance Law could not change them without a developer.
  - **Done (PAY-06).** Seed `909994_seed_payroll_rav_tdl.sql` makes them dated PAYROLL tax codes with today's figures (from 01/01/2026, nothing on a payslip moves). The band editor on the Tax screen edits tables of fixed amounts; the Payroll page's **Rates** window lists every payroll rate and its history, and offers **Update** to a role that may edit the Tax screen. A payroll rate change recomputes the COMPUTED runs it reaches and names any it could not. The 2027 Finance Law was voted but not promulgated on 10/12/2026: no 2027 figure is entered (OHADA_KB §9.1, Help Center "Updating Rates for a New Finance Law").
- The currencies page logs "`/currencies/sync-status` data is undefined" on both environments.

### 1.8 Signatures

Company seals are stored as uploaded; signatures are cleaned by `src/services/signatures/mark-normalize.js` but seals are not (`my_signature.service.js:81-92`). The seals list truncates names (`my-signature-page.tsx:354-363`). Settings > Document Signatures holds Certified Signing (switched on with no provider) and a 400-day verification retention.

---

## 2. Locked decisions

Decisions of 09/12/2026 (meeting) and 10/12/2026 (questions). They are not re-opened in a build.

| # | Decision | Tracker |
|---|---|---|
| Q1 | Vault & Compliance, Governance & Security and AI Control merge into one Configure section called **Control**. | CFG-01 |
| Q2 | **Library** (Documents) stands on its own after Master Data. Configure reads: Master Data, Library, Control, Settings. Compliance Flags go in Control. | CFG-07 |
| Q3 | God Mode leaves the tenant app completely. Permanent deletion of LIVE data moves to a **purge console in the platform console**. TEST does not need it. | CFG-04, PRG-01 |
| Q4 | The reference lookup moves into the Library as a search by reference. | CFG-03 |
| Q5 | Target Margin leaves Settings. Quotations get a small settings button to switch an optional default margin on and set it. | SET-08 |
| Q6 | Scheduled Reports is removed, with its job. Praxis AI makes reports on request. | SET-05 |
| Q7 | API keys and secrets exist only under Integrations in the platform console. Deliverability moves to the platform console as a monitor for all tenants. Portal Access and Auditor Data Room are deleted. | SET-04, SET-10, SET-19 |
| Q8 | Every signature feature goes except **My Signature**, which takes over in-house signing. External signers draw, upload (with the clean-up engine), print and sign, or sign digitally. No signing provider of any kind. | SET-02 |
| Q9 | The CEO may approve anything, including what the CEO raised, everywhere. Each such approval is written to the audit log. | APR-01 |
| Q10 | Payroll gets an active, editable approval chain. Every approvable event without a chain is audited. | APR-02, WF-09 |
| Q11 | Chains are editable. Cash request: line manager, then CEO. The chain screen is rebuilt: a clear name, a role picker, each chain opens in a window with its details, and a History of earlier versions. Lean and clear. | WF-01, WF-08 |
| Q12 | Leave requests get an optional upload. Sick needs no document; Maternity keeps one. | APR-03 |
| Q13 | A person who has left is marked **Terminated** with a leaving date, never deleted. | USR-06 |
| Q14 | Two-step sign-in stays optional. | USR-09 |
| Q15, Q25, Q26 | Everyone can upload. The vault admin (sees the whole library) is **Approve** on the vault, not Work. Work uploads and manages its own and its area's documents; Full adds delete. | DOC-06 |
| Q16 | Demo records on LIVE are cleaned through the screens. | CLN-01, WF-06, DOC-09 |
| Q17 | Reminders use each employee's own start and end time, 08:00 and 17:00 when none is set. | TIM-01 |
| Q18 | Inline mail images leave the Library; they stay on the emails in Mail. | DOC-02 |
| Q19 | AI Control is for whoever holds the AI Control grant; by default CEO and Super Admin. | AI-04 |
| Q20 | Seed **2027** journals and periods, after checking the 2027 finance law. | PAY-02, PAY-06 |
| Q21 | Posted accounting records may be purged. Every purge is logged where it cannot be deleted. Deleting an invoice can free its number. | PRG-02 |
| Q22 | Removing a person: choose per category what to hand over; what is not handed over goes with them. | PRG-03 |
| Q23 | Purging a record shows the tree of what it holds and deletes parent and children together. | PRG-01 |
| Q24 | A purge needs a Praxis admin's password and PIN plus the tenant CEO's written request, attached. | PRG-04 |
| Q27, Q28, Q29 | Word, Excel, CSV and PowerPoint preview in the Library, converted on our own server with libraries we already have. PowerPoint is a slide view read from the file. No LibreOffice, no third-party viewer. | DOC-05 |
| owner, 10/12 | Client and supplier documents get **Remove**. Removed items wait 30 days in a **Trash** with Restore and Delete for good, then go automatically. | DOC-14, DOC-15 |

Agreed in the meeting and not questioned: Governance keeps its tabs as Control; Calls, Website Pages and Module Catalogue stay in Settings; Sales adds clients, Finance adds suppliers, Operations views both; the payslip layout is final; automatic clock-in on sign-in was **turned down**.

---

## 3. Target experience

### 3.1 Configure

```
Configure
  Master Data
  Library            Documents, search by reference, Trash
  Control            Overview, Compliance Flags, Approvals, Approval Chains,
                     Users, Roles, Audit Log, AI Control
  Settings           Appearance, Login Screen, App & PWA, Website Pages,
                     Document Numbering, Document Templates, Calls,
                     Module Catalogue
```

- **Control > Overview** is the one overview: document, open-flag, pending-approval and AI-spend cards. Not more than a laptop screen. The Verification Portal block goes; the public verify page stays.
- **Audit Ledger becomes Audit Log**: readable record names (reuse `record-label.js`), module names, plain action sentences in English and French (extend `audit-humanize.ts` and use it in the list), the time on each row, server-side search, and Load more.
- **AI Control** is one page named AI Control with a settings window (budget, warning, features) opened from a button at the top right. The Settings tab goes.
- **Settings** shows exactly the eight cards. Appearance, Login Screen and Document Numbering use the full desktop width. Document Numbering lists every numbered document, Costing first.
- **My Workspace** gains My Appearance. Help Center joins the Monitor tab bar. Default Sales Owner moves to a settings button on Engage > Leads.

### 3.2 Library

- Mail attachments carry their real file names; inline images are never listed (new mail is filtered at ingest; old rows are hidden by a flag, the files stay with their emails).
- Attachments from a known client or supplier domain are filed under that party. Free-mail domains never match.
- Preview: PDF, images and text as today; Word as HTML (mammoth); Excel and CSV as a table per sheet (exceljs); PowerPoint as a slide view (each slide's text, pictures and order, read from the file's XML with the zip reader `exceljs` already brings). Anything else shows a Download button. A conversion is cached against the file's content hash.
- A reader sees what they uploaded, their own area's documents and their own personal ones; Approve on the vault sees everything.
- **Trash.** Remove (from the Library, a party's Documents tab, or any record's documents) moves a document to the Trash. Trash lists what was removed, by whom, and the days left. Restore puts it back exactly where it was; Delete for good asks first (`useConfirm`, destructive) and removes it. A daily job deletes for good anything older than 30 days. Restoring a party document re-runs that party's compliance.

### 3.3 Approval chains

One screen, Control > Approval Chains, named in plain words ("Cash request", "Payroll run", "Leave request"), never by event code.

- The list shows each chain's name, what starts it, its steps as role chips, and Active.
- Clicking a chain opens one window: the steps in order, each with its role (role picker, including **Line manager**), an optional amount band, and the step kind; drag or move up and down; add, edit and remove (remove asks first and the rest close up).
- **History** in the same window lists earlier versions with who changed what and when, and can show a version side by side with the current one.
- Every approvable event either has an active chain or is marked as needing none.
- The CEO can decide any task, own requests included; such a decision is audited as an override.
- Payroll: Submit creates a task, notifies the first approver, and shows in Awaiting Me and Approvals; approve and reject move the run.

### 3.4 Clock in and out

- At each employee's start time (08:00 by default), a push to every device and, inside the app, a lean window that blurs the page with one button: Clock In. Nothing if already clocked in, on leave, or on a day off.
- At the end time (17:00 by default), the same for Clock Out, with "Still Working" snoozes of 30 minutes and 1 hour.
- About two hours after the end time, an open shift is closed at the person's last activity time, marked as closed automatically, so the next morning's clock-in works.

### 3.5 Purge console (platform console, LIVE only)

Built in PRs #819 (engine) and the console PR that followed; how it works as built, and the decisions of 10/12/2026 that refined the steps below (a 6-digit code emailed to the admin instead of a stored PIN, the CEO's approval by a single-use emailed link or an attached signed request, files kept 30 days, payments always refuse), are in **`doc/PURGE_CONSOLE.md`**.

1. Pick a tenant, a record type and search (number, name, date range).
2. The console shows the **impact tree**: the record, every child record, every file, every journal line, and every number it holds. Posted items are marked.
3. For a person, a **handover** step: per category (open files, tasks, clients and leads, pending approvals, mailbox access, documents), tick to hand over and pick a colleague; unticked items go with the person. History keeps the original name.
4. Attach the tenant CEO's written request (file or email), write the reason, then confirm with the Praxis admin's password and purge PIN.
5. The purge runs in one transaction, writes a full snapshot to the **purge log**, and reports what it removed.

Rules for posted accounting records (Q21):

- The purge log is insert-only (no UPDATE or DELETE grant for the app role, enforced by a trigger) and is copied to the platform database, so a tenant restore cannot remove it.
- Journal lines are removed with their document only while the accounting period is open. A closed period refuses; the console says to reopen the period or post a reversal.
- An invoice number is freed only when it is the last one issued in its series; otherwise the gap is kept and recorded in the log with the reason.
- If the invoice was already emailed or shared through the portal, the console warns before the final confirmation.

---

## 4. Architecture notes

- **Control merge.** One hub definition replaces three in `areas.ts`; old routes (`/vault/*`, `/governance/*`, `/ai-control/*`) become `redirects[]` in `screen-registry.json`, every tab keeps a `title_fr`, and `useUrlTab` values stay stable where a test pins them. Module grants do not change: each tab keeps the module it is gated by today.
- **Vault admin.** In `reachFor()`, `admin` reads `can_approve` instead of `can_update`. LIVE grants: every role Work on the vault; CEO, Super Admin, Finance and Financial Controller Approve. This is a data change on LIVE and needs the owner's yes at deploy time.
- **Trash** builds on the existing `soft_delete` row (`src/shared/crud/resource.js:230-260`) and the Audit Log's Restore Queue. Add `purge_after` (removed date plus 30 days), a Library Trash view filtered to documents, and a daily job that hard-deletes expired rows and their files through the image pipeline's delete path. God Mode's PIN purge goes away (Q3); the Trash's own Delete for good needs the delete grant and a confirm, nothing else.
- **Purge console.** New platform routes under `src/modules/platform/purge/`, platform-admin only, each call naming the tenant. Reuse God Mode's `dependencies()` to start the impact tree, then one mapper per record type, as the nfelia engine does. The purge log has two copies: `purge_log` in the tenant schema and `platform.purge_log`.
- **Approval chain versions.** A `workflow_version` table holding the full chain as JSON on every save; `workflow_step` stays the live copy the executor reads. Steps are saved as a whole list (replace in one transaction), which removes the unique-order collisions and the gaps. A `LINE_MANAGER` step kind resolves `employee.reports_to` of the requester and sets `assigned_user_id`; with no manager it skips to the next step.
- **Payroll chain.** A migration creates an active "Payroll run" chain on `payroll.status_changed` with one step for the CEO role, on LIVE and TEST, editable on screen. Add payroll to the notification list and a reject handler that returns the run to draft.
- **Reminders.** One scheduler job per minute selecting employees whose start or end time fell in that minute in their entity's time zone, sending push and an in-app event. Automatic clock-out uses `last_seen_at`, never the job's own time.
- **Previews** run on the API server, behind the same document read check as download, with size limits (for example 20 MB in, 5 MB of HTML out) and a timeout.
- **Leave documents.** The window takes an optional file through `<FilePicker>` + `useUpload({ autoStart: false })`, profile `document`; the request carries `document_vault_id`.
- **Signatures removal** deletes the Document Signatures page, the certified-signing provider code and settings, and their routes. `doc/SIGNATURE_ENGINEERING_GUIDE.md` is superseded where it describes them; update it in the same PR.

---

## 5. Pull requests

Each PR is one area, names its tracker rows in its body, and moves its Help Center chapter with it.

| PR | Title | Rows |
|---|---|---|
| 1 | `fix(vault): remove party documents to a 30-day Trash` | DOC-14, DOC-15, DOC-09 |
| 2 | `feat(approvals): approval chains rebuilt, with line manager, history and a payroll chain` | WF-01 to WF-05, WF-08, WF-09, APR-01, APR-02, APR-05 |
| 3 | `feat(configure): Control section, Library on its own, God Mode gone` | CFG-01 to CFG-07, USR-10 to USR-13, AI-01, AI-02, SET-11 |
| 4 | `feat(settings): eight cards, full-width pages, signatures down to My Signature` | SET-01 to SET-19, SIG-02, DOC-11 |
| 5 | `feat(library): real names, no inline images, client filing, Office previews, vault admin on Approve` | DOC-01 to DOC-08, DOC-12 |
| 6 | `feat(hr): leave uploads, clock reminders and automatic clock-out` | APR-03, APR-04, TIM-01 to TIM-03, USR-01 |
| 7 | `feat(platform): purge console with impact tree, handover and permanent log` | PRG-01 to PRG-04 |
| 8 | `fix(finance): posting failures stop the step; 2027 journals and periods` | PAY-01 to PAY-03, PAY-06, MD-01, AI-05, AI-06 |

PR 1 comes first so the remaining demo documents can be removed on screen. PR 7 comes after PR 3 has taken God Mode out.

---

## 6. Rules that apply to every PR here

- No native dialogs: every remove, purge and override goes through `useConfirm()` naming the outcome; anything irreversible is `destructive`.
- Dates read day-first (`DateField`, `lib/format.ts`).
- No raw file inputs: the leave upload and any new upload use the engine.
- Every new or moved route, tab and record is in `screen-registry.json` with its `title_fr`; renamed labels move their `tr()` keys (`check-prose.mjs --fix-titles`).
- Supporting text goes behind the ⓘ; chrome is Title Case; no em dashes.
- Links and write buttons ask for their grant (`AccessLink`, `useCan`).
- A module whose reads or writes change updates its `.ai.js` manifest.
- A screen a Help Center chapter covers moves with its chapter and pictures.
- `npm run ci` before pushing; regenerate `doc/API_REFERENCE.md` and `doc/ERROR_CODES.md` when routes or errors change.

---

## 7. Test plan (minimum)

- Trash: remove a supplier document, see it in Trash with 30 days left, restore it, remove it again, delete it for good; a row older than 30 days is deleted by the job.
- Vault reach: an Operations user uploads and sees their file, does not see a client's bank letter; a Finance user sees the whole library.
- Chains: insert a step at order 1 in a two-step chain; remove the middle step; History shows both versions; a line-manager step goes to the requester's manager and skips when there is none.
- CEO override: the CEO approves their own leave and a party change they raised; both appear in the Audit Log as overrides.
- Payroll: submit a TEST run; the approver is notified and sees it in Awaiting Me; reject returns it to draft; approve then post creates a journal entry once journals exist; a posting failure is shown and stops the step.
- Leave: Sick sends with no file; Maternity refuses without one and sends with one; withdrawing closes the approval task.
- Reminders: an employee with a 07:30 start gets the push at 07:30; nobody on leave is reminded; an open shift closes at last activity.
- Previews: a .docx, .xlsx, .csv and .pptx each open; a 50 MB file is refused with a message.
- Purge: a costing with a quotation and an invoice is removed in one action; the latest invoice frees its number, an earlier one leaves a recorded gap; the log row cannot be updated or deleted; a purge with no CEO request attached is refused.
- Mail: a message with a signature logo and a PDF stores only the PDF, named after its file.

---

## 8. Changes to LIVE data (each needs the owner's yes at the time)

- Vault grants: Work for every role, Approve for CEO, Super Admin, Finance and Financial Controller (after PR 5).
- AI Control: view removed from Management (AI-04).
- Client and supplier create rights per the agreed split (USR-03).
- A former employee marked Terminated (USR-06).
- 2027 journals and periods: arrive with migration 15260 at deploy, no manual change (PAY-02, 10/12/2026). The 2027 finance law rates (PAY-06) are entered from the signed text once it is published, on the Tax screen or from Payroll, **Rates**; seed 909994 adds RAV and TDL as tax codes at deploy.
- The leftover PENDING approval task of a withdrawn demo leave (APR-05) and two demo supplier documents (DOC-09), removed on screen once PRs 1 and 2 ship.

Done on 10/12/2026 with the owner's yes: the demo leave request withdrawn; the Cash request chain set to CEO only until the line-manager step ships.

---

## 9. Not blockers

- An HR or Careers mailbox (tenant decision).
- Loading the prepaid card for AI billing (owner action).
- A transparent company seal (owner action; the clean-up engine may later treat seals like signatures).
- App & PWA layout: the change still needs naming.
