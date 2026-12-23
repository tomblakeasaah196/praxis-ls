# Empower and Engage review: engineering guide

**Status:** locked decisions, ready to build or to design in their own chat. **No application code in this document.**
**Date:** 16/12/2026
**Source:** the tenant review of Empower and Engage held on 09/12/2026 (both meeting notes and the full transcript), the code at `main`, read-only checks of LIVE, TEST and the server logs, and 26 questions answered by the owner on 16/12/2026.
**Scope:** contracts and company facts, Organisation, Recruitment, Appraisals, Attendance and discipline, payslips in TEST, Commercial, Company Profile, Costing for prospects, Quotations, Leads, Procurement requests, the language of documents and a presentation pass on Empower and Engage. Mail threading was also raised; it has its own chat and is only summarised here.

The tracker that drives this work is kept outside the repository because it holds tenant data. Every item here carries its tracker ID (`EMP-02`, `ENG-04`, ...) so a PR can name the rows it closes. This guide never names a tenant's client, supplier or employee.

---

## 1. What exists today (audit)

### 1.1 Contracts and company facts

- A contract reads the company's RCCM, NIU and address from three old columns on `corporate_entity` (`hr_contract.repo.js:258-270`). Since migration 0515 the identifiers live in `entity_registration` and the addresses in `entity_address`; the columns were kept for old templates. On LIVE the columns are empty and the Registrations and Addresses tabs are filled, so contracts ask for numbers the tenant has already entered.
- The letterhead already reads registrations first (`identifiers()` in `src/modules/master/entity-letterhead.service.js:195`). About 15 other readers still use the old columns: payslip, the document kit and registry, the quotation document, spreadsheet exports, the e-signature certificate, the mail signature and Send for Signature.
- The signing officer is the entity's legal representative, else a director (`hr_contract.repo.js:277-290`), matched on `entity_person.role` only. A person whose main role is Shareholder and who carries Director and Authorised signatory in `role_tags` is never found, which is the case on LIVE.
- CNPS number, place of signature and collective agreement are one company-wide HR contract setting (`hr_contract.engine.js:30-44`), wrong for a group with entities in two countries.
- Signing needs a login (My HR, Contracts). The Send for Signature message box hints "Please sign the attached transit order" for every document (`client/src/features/vault/sign-document.tsx:810-814`).

### 1.2 Organisation

- Departments (`scope`) always read and write the live schema (`scope.routes.js:12-13`, `employees.controller.js:27-31`); people and manager links follow the mode. A department added in TEST appears on LIVE.
- The chart shows the HR photo (`employee.avatar_ref`) else initials, and ignores the photo a user uploads on their own profile (`app_user.avatar_ref`), which the person card uses (`employees.orgchart.js:74-108`).
- Change Department patches the department only; Reports To is a separate action (`organisation.tsx:165-180`).

### 1.3 Recruitment

- Score with AI for one candidate sits at the foot of a long assessment on the Overview tab (`candidate/overview-panel.tsx:169-176`).
- The PDF preview has no time limit and no fallback (`client/src/components/ui/pdf-preview.tsx:164-172`).

### 1.4 Appraisals

- A round skips, silently, anyone with no KPI template for their job title when there is no default template (`appraisal.round.js:105-168`). None is seeded, so a round can start with nobody in it.
- Job Title on a template is free text (`appraisal-round.tsx:268-274`); `job-title-select.tsx` exists. Targets are numbers only, with no unit. There is no text KPI and no AI help to write one. "Scored From" has no CRM source (`appraisal.evidence.js:126-135`).

### 1.5 Attendance and discipline

- A punch rebuilds the person's day at once (#821) and every attendance screen reads LIVE (#862). An open page refreshes on focus only.
- End-of-day reminder with Still Working and automatic clock-out 2 hours after the end time are live (#821, #823) and working on LIVE.
- The Attendance page shows a raw setting key (`hr.device_policy`), dashes for empty values and long help paragraphs.
- Weekly lateness queries and sanctions build their text with an em dash, an arrow and ISO dates.

### 1.6 Payslips in TEST

TEST withholds every email by design (`email.service.js`, status `SUPPRESSED`). Send Payslips still toasts "Sending the payslips by email" (`payroll-run.tsx:1056-1075`), so a TEST send looks like a lost email.

### 1.7 Commercial and Costing

- Pricing Variance (`src/modules/commercial/pricing_variance/`) shows quoted against actual margin per file, read from `dossier_reconciliation`. Reconciliation already works the same margin out (`margin_ht`, graded Margin Earned or Below Quoted Price in `dossier_reconciliation.rules.js`). The thresholds setting `commercial.pricing_variance` is shared with Margin Simulation.
- Costing sits in the Transact family; `costing.dossier_id` is NOT NULL, so a prospect cannot be costed without an operations file, and an operations file in Open or In Progress counts on the Control Tower.
- Service types already carry required fields (`src/modules/operations/service_type_field`, `is_required`). Master Data Settings, Required Fields, is enforced on client create (`master_config.enforceRequired`), which Make Client goes through (`lead.service.js:625-680`).

### 1.8 Sales and CRM

- Company Profile (`src/modules/sales/company_profile*`, public page `/profile/:token`) also feeds the quotation's About Us (`quotation.document.js`) and the AI quotation draft. Its module key also gates Success Stories.
- A new quotation takes the lead's language, else none, which prints both languages (`quotation.service.js:177`). Bilingual output exists in quotation, document and signature code.
- The lead record offers Call, WhatsApp and a `mailto:` link (`lead-360.tsx:98-119`). `NewMessageDialog` (`comms/inbox/composer/new-message.tsx`) already asks which mailbox to send from and files a thread on a record.
- Leads lists every company and opens on My Next Steps.

### 1.9 Procurement

Only the Procurement role can raise a purchase request (MOD-62 create). The approval engine supports a line-manager step (#822) but the purchase-request chain is a single role step. My Workspace has no My Requests area.

### 1.10 Mail (own chat)

Threading follows the reply chain (`threading.js`, References then In-Reply-To) and never the subject. A new subject written as a reply inside an old chain stays in the old conversation, and a conversation whose References an Outlook client trimmed splits in two. Outlook starts a new conversation when the subject changes. The mailbox chat decides the rule and the re-threading of existing mail (MBX-01 to MBX-03).

---

## 2. Locked decisions

1. **No document ever carries two languages.** Both (bilingual) is removed from every document and template; a document is English or French. New quotations open in English (LNG-01, ENG-05).
2. **Company facts have one home:** Corporate Entities, Registrations and Addresses. Contracts and every other document read them there; the old `rccm`, `niu` and `address` columns are retired (EMP-02, EMP-08). CNPS is a registration row; the place of signature is the registered office's city (EMP-03).
3. **The signing officer is found from every role a person holds,** main role and `role_tags`: legal representative, then director, then authorised signatory (EMP-02).
4. **Signing before the account exists ships before launch:** HR sends a signing link by email or WhatsApp (EMP-04).
5. **Departments follow TEST and LIVE** like every other record (ORG-01).
6. **Appraisals:** one default template covers anyone without one; a round that reaches nobody cannot start (PRF-01). KPIs can be text with a weight, and Praxis AI drafts a template from a job title (PRF-05). Sales KPIs read the CRM before launch (PRF-04).
7. **Clock-out rule stays:** reminder, Still Working, automatic clock-out 2 hours after the end time at the last activity (ATT-03).
8. **TEST sends nothing and says so** on every Send button, before and after (PSL-01).
9. **Pricing Variance leaves Commercial.** Actual margin moves to Costing, Reconciliation (ENG-01). Built 23/12/2026: a file counts once its reconciliation is settled, not once it has its final invoice, because settling is what fixes what it cost. The same day the rest of Commercial followed: Extra-charge Simulation moved to Sales & CRM as it was, and Margin Simulation gave way to Sales & CRM, Margins.
10. **Company Profile goes entirely,** About Us included: a quotation is strictly commercial (ENG-02).
11. **Costing moves to Fulfil;** addresses stay `/costing/*` (ENG-03).
12. **Prospects are costed through a Costing Requests queue** under Costing. Sales asks from the request; Operations price it there and get no Leads access. The request carries the service type's required file fields and the client's Required Fields, so Make Client and Open File retype nothing (ENG-04).
13. **Leads is the open pipeline:** prospects and clients with an open request or next step. Clients stay in Master Data (ENG-07).
14. **Email from a lead** opens the Praxis composer with a From mailbox choice, reusing `NewMessageDialog` (ENG-06).
15. **Purchase requests** are raised by anyone from a My Requests tab in My Workspace, then go to the line manager through Approval Chains (PRC-01). Procurement is set by permissions: operations-linked purchases to the Head of Operations, office purchases to the Financial Controller until a hire (PRC-02).
16. **The presentation pass** covers every Empower and Engage page before launch, one PR per family (UX-01).
17. **Every document keeps the payslip's layout** (UX-02, with DOC-13 of the Configure review).
18. **A lead's record has one main button and the composer** (17/12/2026): the Next Move, which offers the step that moves the company on, and an email envelope; everything else is behind ⋯. No avatars on Leads (ENG-06, UX-01).
19. **Leads opens on All every time** (17/12/2026): chips All, Mine, Prospects, Clients; Archived and All Clients in More Views; the view is not remembered (ENG-07).
20. **Request Documents from a lead** emails the client activation checklist through the composer, and a reply's attachments are filed on the request with one click (17/12/2026).
21. **Request costings are full costings with no file** (17/12/2026): Operations price them in the Costing editor; Send to Sales needs a costing submitted for approval; the win attaches the costing to the new file. Required fields are asked at each step: file fields at Request Costing, client fields at Make Client or the win (ENG-04).

---

## 3. Target experience

### 3.1 Contracts

A new contract opens with the entity's name, form, NIU, RCCM, registered office, CNPS number, place of signature and signing officer filled in. A field the entity lacks reads "Missing" with a link to the tab where it is entered. The Send for Signature hint names the document being sent. HR can send a signing link to someone with no account; they sign on their phone and the signed copy files itself on the employee.

### 3.2 Organisation and Recruitment

Departments in TEST stay in TEST. Every person with a photo anywhere in Praxis shows it on the chart. Change Department offers, ticked, "Also report to the head of the department". The candidate header carries Score with AI next to Email and Schedule Interview; the assessment leads with the score and three lines, the rest behind Read More. A preview still loading after 8 seconds becomes Open and Download.

### 3.3 Appraisals

HR picks a job title from the shared picker, presses Draft with AI, edits the KPIs (number with a unit, or text) and their weights, and saves. Starting a round shows who is in it; everyone gets a review and a notice. Sales KPIs fill themselves from Leads for the period.

### 3.4 Attendance and discipline

No setting keys or dashes on screen; help behind the ⓘ; a place reads as street and city. An open Today page shows a clock-in within seconds. Lateness and sanction texts read "Weekly lateness, 23/11/2026 to 29/11/2026".

### 3.5 Commercial and Costing

Commercial is gone (23/12/2026): Extra-charge Simulation and Margins are under Sales & CRM. Costing sits under Fulfil, with a Costing Requests sub-tab: a count badge, four KPIs (for example new, due today, overdue, priced this week) and the queue. A request has a deadline that creates a task with a reminder, watchers, and goes to Operations as a team or to a named officer; any officer can be assigned from the queue. Each reconciled file with a final invoice opens an Actual Margin view: KPI cards, a chart, then the detail.

### 3.6 Sales and CRM

Leads lists the open pipeline, with an All Clients link to Master Data. New Request on a client in Master Data puts it on Leads. Email on a lead opens the Praxis composer from the chosen mailbox and files the thread on the lead. A quotation opens in English with French one click away, and has no About Us.

### 3.7 Procurement

My Workspace gains My Requests. A staff member raises a purchase request in a few fields; their line manager approves it from Approvals; Procurement buys.

---

## 4. Design chats

These rows are agreed in principle and need their own design chat, with the owner, before code. Each chat reads this guide first and reports to the lead chat, which reviews the PR and updates the tracker.

| Chat | Rows | Open points |
|---|---|---|
| Mail threading | MBX-01 to MBX-03 | Outlook's rule (subject, Thread-Index), reuniting trimmed References, re-threading existing mail |
| Reconciliation: actual margin | ENG-01 | Modal or page, the chart, the four KPI cards, what counts as the final invoice |
| Costing Requests | ENG-04 | The request form per service type, deadline task and reminder, watchers, assignment, the four KPIs, how a won request opens the file and the client |
| Procurement: My Requests | PRC-01, PRC-02 | The request form, file-linked against office purchases, chain steps, what My Requests also lists |
| Appraisals: KPI authoring | PRF-01 to PRF-05 | Default template content, text KPIs and weights, the AI draft, the CRM sources |

---

## 5. Pull requests

Each PR is one area, names its tracker rows in its body, and moves its Help Center chapter with it. Groups are picked with the owner; this is the proposed cut.

| PR | Title | Rows |
|---|---|---|
| 1 | `fix(hr): contracts read Registrations, every role and per-entity CNPS` | EMP-01, EMP-02, EMP-03 |
| 2 | `refactor(master): company facts read from Registrations only; old entity columns retired` | EMP-08 |
| 3 | `fix(documents): one language per document; quotations open in English` | LNG-01, ENG-05 |
| 4 | `fix(hr): departments follow TEST and LIVE; org chart photos; change department moves the manager` | ORG-01, ORG-02, ORG-03 |
| 5 | `fix(hr): TEST says nothing is emailed; lateness and sanction texts day-first` | PSL-01, DIS-01 |
| 6 | `refactor(engage): Pricing Variance and Company Profile removed; Costing under Fulfil` | ENG-01 (removal), ENG-02, ENG-03. ENG-01 was built 23/12/2026, below |
| 7 | `feat(sales): Leads as the open pipeline; email a lead from Praxis` | ENG-07, ENG-06 |
| 8 | `fix(hr): candidate scoring in the header, preview fallback, attendance clarity` | REC-01, REC-02, REC-04, ATT-02, ATT-04 |
| 9 | `feat(hr): signing link before the account exists` | EMP-04 |
| 10 | `feat(hr): appraisal rounds that reach everyone, KPI authoring with AI, sales KPIs` | PRF-01 to PRF-05 (after its design chat) |
| 11 | `feat(costing): Costing Requests queue from prospects` | ENG-04 (after its design chat) |
| 12 | `feat(workspace): My Requests and purchase requests through the line manager` | PRC-01 (after its design chat) |
| 13 | `feat(costing): actual margin per file under Reconciliation` | ENG-01 (after its design chat) |
| 14 onward | `refactor(ui): presentation pass, one PR per family` | UX-01 |
| Done 17/12/2026 | `feat(sales): one lead record from first request to the win; Costing Requests; Costing under Fulfil` | ENG-03, ENG-04, ENG-06, ENG-07, UX-01 (Engage: Leads), with Request Documents and the timeline order fix. Supersedes rows 6 (ENG-03 part), 7 and 11 |
| Done 23/12/2026 | `feat(costing): variance over time under Reconciliation; Pricing Variance removed` | ENG-01. Every settled file with an accepted quotation, added up by month, service and client, plus the files that lost the most. Supersedes rows 6 (ENG-01 part) and 13 |

PR 1 comes before PR 2 so contracts are right before the wider change. PR 6 removes Pricing Variance only once PR 13 is designed, so actual margin is never missing for long.

---

## 6. Rules that apply to every PR here

- One language per document: no new template, field or option offers Both.
- Company facts come from Registrations and Addresses; nothing new reads `corporate_entity.rccm`, `.niu` or `.address`.
- No native dialogs; removals go through `useConfirm()` naming the outcome.
- Dates read day-first; no em dash or double dash in anything a tenant reads, record text built by the server included.
- Every new, moved or removed route and tab updates `screen-registry.json` with `title_fr`, and a removed route redirects.
- Supporting text behind the ⓘ; chrome in Title Case.
- Links and buttons ask for their grant (`AccessLink`, `useCan`).
- A module whose reads or writes change updates its `.ai.js` manifest; a removed module removes its manifest, search file, seeds (by migration) and tests.
- A screen a Help Center chapter covers moves with its chapter and pictures.
- Regenerate `doc/API_REFERENCE.md` and `doc/ERROR_CODES.md` when routes or errors change.

---

## 7. Test plan (minimum)

- Contracts: an entity with NIU and RCCM only in Registrations fills both; a person with main role Shareholder and tag Director is the signing officer; a legal representative wins over a director; a missing CNPS shows "Missing" with a link.
- Language: no document, template or quotation offers Both; an old bilingual draft opens in English.
- Departments: a department added in TEST is absent on LIVE and the reverse.
- Appraisals: a round where nobody has a template uses the default; a round that reaches nobody is refused; every person in a started round has a review and a notification.
- TEST email: Send Payslips in TEST says nothing is emailed; in LIVE it sends.
- Removals: old Pricing Variance and Company Profile links redirect; quotations render with no About Us; Success Stories still opens.
- Costing under Fulfil: grants unchanged; `/costing/*` bookmarks open.
- Leads: a client with no open request is absent from Leads and present in Master Data; New Request on it brings it to Leads.
- Lead email: the From choice lists only mailboxes the user may send from; the sent thread shows on the lead's Activity.
- Signing link: works without an account, expires, cannot be reused, and files the signed copy on the employee.

---

## 8. Changes to LIVE data (each needs the owner's yes at the time)

- Remove the demo appraisal round and its KPI template (LCL-01) and the demo warning (LCL-02). Approved on 16/12/2026; run as a checked change, not from a review chat.
- Re-thread existing mail once the mailbox chat's rule ships (MBX-03).
- Set the Procurement permissions agreed in PRC-02.
- Reword existing lateness and sanction texts after PR 5 (DIS-01).

Done before this guide: test leads, clients and a supplier removed from LIVE through the purge console on 10/12/2026.

---

## 9. Not blockers

- Interviewed candidates moved forward with feedback (tenant action, REC-03).
- A proper French translation of the public website (website project).
- Review of the company profile PDF (tenant action).
- Purchase Orders walked through in the next review session (PRC-03).
