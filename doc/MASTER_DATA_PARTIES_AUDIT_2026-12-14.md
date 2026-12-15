# Master Data parties audit, 14/12/2026

The audit behind the Help Center chapter for Master Data, group 1 of 3: **Clients, Suppliers and Corporate Entities** (`doc/HELP_CENTER.md` §13). 67 findings (11 high, 32 medium, 23 low, 1 for information), met as a user would meet the screens: the lists, the 360 pages, the create and edit forms, compliance and activation, the settings, imports, and every role, on a computer and on a phone, in TEST and in LIVE.

The tracker is `doc/MASTER_DATA_PARTIES_AUDIT_TRACKER_2026-12-14.xlsx`. This file is its source and the record of the decisions. Groups 2 (Treasury, Currencies, Tax) and 3 (Service Types, Financial Dictionary, Expense Rates) are audited in their own chats.

## How it was audited

- A local filming copy (`doc/TRAINING_VIDEOS.md` §4.1) on this branch: provisioned tenant, the tenant's look, the invented cast, the TEST sample data. Screens opened in Chromium as Patrick (CEO), Josiane (Super Admin), Serge (Finance), Brice (Operations, read only), on desktop 1440 x 900 and phone 390 x 844, in TEST and in LIVE. Creates, activations and a LIVE change request were tried for real.
- The role grants read from the filming copy's `permission` table (seeds 9021 and 909993).
- A code reading of every file the three screens draw and every route they call, against `CLAUDE.md`'s eight rules and `doc/FRONTEND_GUIDE.md` §5 and §6.
- Evidence: **Seen** means met in the browser; **Code** means read in the code and not reproduced on screen.

### Grants on a new company (seeds 9021, 909993)

| Role | Clients (MOD-03) | Suppliers (MOD-04) | Corporate Entities (MOD-01) |
|---|---|---|---|
| Super Admin | create, view, edit, delete | create, view, edit, delete | create, view, edit, delete |
| Finance | view, edit | create, view, edit | create, view, edit |
| Accountant | view, edit | create, view, edit, delete | create, view, edit, delete |
| Sales | create, view, edit | view | view |
| Operations, Management | view | view | view |
| CEO | everything (bypasses RBAC) | everything | everything |

No role holds **approve** on any of the three (A-03), which is what D1 replaces with Approval Chains.

## Decisions (JBS Praxis, 14/12/2026, binding)

- **D1 Approvals (Q1, two answers).** Sensitive master-data changes go through the Approval Chains engine (Control · Approval Chains), so each company chooses who approves. ONE chain per register: Clients, Suppliers, Corporate Entities. Each ships with a default one-step chain approved by the CEO, which a company edits (a Head of Operations, Finance, several steps). What it covers: activation and every status change, legal name, credit limit, bank account, tax ID, Verify, Block and Unblock, Merge; Corporate Entity status changes gain the chain too. LIVE only, as today: TEST applies at once.
- **D2 Activate (Q2).** Activate refuses until every 'Required to activate' item is in, with the same check as Verify, and names what is missing. Verify stays the approver's confirmation of the scans.
- **D3 Header buttons (Q3, the owner's own suggestion).** On a client or supplier 360 only Mail and Edit stay in view. Everything else (Activate, Deactivate, Discard Draft, Verify, Block, Unblock, Convert, Merge) moves behind a ⋮ menu, destructive items confirmed. Corporate Entities the same: Edit Details in view, Change Status and the rest behind ⋮.
- **D4 Sample data names (Q4).** Keep the real company names in the TEST sample data. G-01 is closed with no change.
- **D5 Cast (Q5).** Add an invented Sales person to scripts/video/cast.js (SALES role), reused later by Sales & CRM. The chapter chat does this.
- **D6 Form fields and Settings (Q6).** Add Category, Industry, Website and Currency to the client and supplier forms; suppliers also get Withholding Rate and the Mobile Money network and number. Settings · Required fields offers Required only for fields the form has, and the Visible column is removed.
- **D7 Import (Q7).** An import engine for Clients and Suppliers like the employees' one (template, preview, commit), built in its OWN chat from the start prompt in this file, which asks the owner four questions. Not in the fixes chat.
- **D8 Filing Calendar (Q8).** Add Generate Now, Mark Done, Waive (with a reason) and Assign to Corporate Entity · Tax & Jurisdiction · Filing Calendar, for Corporate Entities Edit.

## Findings

Owner: **FIX CHAT** (the separate fixes chat), **IMPORT CHAT** (D7), **CHAPTER CHAT** (this chat, after the fixes), **NONE**.

### Across

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| X-01 | HIGH | Clients and Suppliers load only the 50 newest records. The list's search filters those 50 in the browser, by name only. Client 51 cannot be found from the list, and a ⌘K result, notification or approval link (?focus=<id>) for an older record opens on 'No client selected'. | `client/src/lib/masterdata-api.ts:119,221; client_master.repo.js:15-28; supplier_master.repo.js:12-19; query-helpers.js:185; nav-trail-context.ts:142` | Page the list from the server with a q= search over name, legal name, trading name, ref, NIU and email (the corporate-entities list already does this, CE-35). Fetch a focused id on its own when it is not in the page. | Code + seen (50 cap) |  | FIX CHAT |
| X-02 | MED | The lists are ordered by creation time only (created_at DESC, no tie-break). Records created together (any import, the TEST data) come back in a different order on every load, so the record the page opens first changes each time. | `client_master.repo.js:24; supplier_master.repo.js:18` | Order by name (then id) and keep newest-first only as a sort the user picks. | Seen |  | FIX CHAT |
| X-03 | MED | Too many header buttons on a 360 (Mail, Edit, Activate or Deactivate, Discard Draft, Block, → Supplier, Merge, Verify). The owner asked on 14/12 for fewer. | `party-360.tsx:2050-2163` | Per Q3: Mail and Edit visible, plus the state's next step; everything else in a ⋮ menu (RowActions pattern), destructive items confirmed. | Seen (owner, 14/12) | D3 | FIX CHAT |
| X-04 | MED | Dead duplicate screens. client/src/features/master/clients.tsx and suppliers.tsx, and the ClientsPage in masterdata/clients.tsx, are imported only by tests. screens.axe.test.tsx audits the dead pages instead of the live ones, and the Help gate's bold-name lookup can find a label in dead code that no screen shows. | `features/master/clients.tsx, features/master/suppliers.tsx, masterdata/clients.tsx:485; screens.axe.test.tsx:75; registers.access.test.tsx` | Delete the dead pages; point the axe and access tests at client-360.tsx and masterdata/suppliers.tsx. | Code |  | FIX CHAT |
| X-05 | LOW | Header and tab labels skip tr(): Edit, Verify, Activate, Deactivate, Block, the tab labels, KPI labels. They stay English in the French build. | `party-360.tsx (header, tabs label: t, KPIs)` | Wrap in tr() with fr keys (rule six: move keys with any retitle). | Code |  | FIX CHAT |

### Clients / Suppliers list

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| L-01 | LOW | '⚙ Settings' carries a glyph in its label; 'New client' and 'New supplier' are sentence case (chrome). | `client-360.tsx:111,115; suppliers.tsx:453,455` | Settings with the settings icon prop; New Client, New Supplier. | Seen |  | FIX CHAT |
| L-02 | LOW | 'No clients.' / 'No suppliers.' shows both for an empty company and for a search that matched nothing, with no action. | `client-360.tsx:147; suppliers.tsx:484` | Two states: empty with New Client (if create), and 'No client matches "x".' as the entity list does. | Code |  | FIX CHAT |

### Suppliers

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| L-03 | MED | A new supplier is not opened after Create (Clients opens it, OUT-6). | `suppliers.tsx:525` | openId(saved.supplier_id) as client-360 does. | Code |  | FIX CHAT |
| L-04 | LOW | On a phone the supplier sheet needs Back twice: Suppliers' SplitPane lacks selectionInUrl. | `suppliers.tsx:463-473` | Pass selectionInUrl. | Code |  | FIX CHAT |
| F-12 | MED | Suppliers created from the form never get a reference (a ref is allocated only with a Corporate Entity, and the supplier form has no entity picker). New clients without an entity have none either. The header shows no ref and Merge can never be confirmed (it asks to type the survivor's ref). | `supplier_master.service.js:43; client_master.service.js:45-49; party-360.tsx:894-899` | Allocate a ref on create whatever the entity; add the entity picker to the supplier form; confirm Merge on the name when there is no ref. | Seen (new client had no ref) |  | FIX CHAT |

### Client form

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| F-01 | HIGH | Create Client on an empty form says 'This form can't be submitted: Client name is required. That isn't a field on this screen, so please report it.' Legal Name, NIU, RCCM and Phone get no message of their own. | `clients.tsx:118-122 (name derived), FormError` | Map the name error onto Legal Name (or validate legal_name as the required field) so each empty required field says so at the field. | Seen |  | FIX CHAT |
| F-02 | HIGH | 'Change' beside the picked account manager has no type, so inside the form it SUBMITS it: pressing it creates the client (or shows validation) instead of clearing the pick. | `features/portal/account-manager.tsx:316; components/ui/button.tsx (no default type)` | type="button" there; better, default Button to type="button" unless type="submit" is passed, and check other in-form buttons. | Code |  | FIX CHAT |
| F-07 | MED | Registration labels are French in the English app ('Numéro d'Identifiant Unique', 'Registre du Commerce et du Crédit Mobilier'): CountryRegistrationFields defaults lang="fr" and the form does not pass the reader's language. | `country-registration-fields.tsx:63,105; clients.tsx:261` | Pass the reader's language; English 'NIU (Taxpayer Number)', 'RCCM (Trade Register)'. | Seen |  | FIX CHAT |
| F-09 | LOW | Credit Limit (XAF) is hard-coded; the bank Currency placeholder is 'XAF'. | `clients.tsx:395; party-360.tsx:326` | Tenant currency. | Code |  | FIX CHAT |
| F-11 | MED | A create-only role (Sales) gets an account-manager picker that 403s: the candidates route needs MOD-03 edit or MOD-64C edit. | `client_master.routes.js:24; account-manager.tsx:46` | Widen the candidates route to create, or hide the block without the grant. | Code |  | FIX CHAT |

### Client and Supplier forms

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| F-03 | HIGH | The Edit form's Active checkbox bypasses Activate and, in LIVE, the second approval: is_active is not a governed field and a trigger turns it into ACTIVE or DEACTIVATED. Ticking it on a Draft activates it at once. On a Draft it shows unticked, which reads as 'inactive'. | `clients.tsx:455-465; suppliers.tsx:391-400; change-request.service.js:152; migration 13880` | Remove the checkbox. Status changes belong to the header's Activate and Deactivate. | Code |  | FIX CHAT |
| F-04 | HIGH | In LIVE every Edit save opens a 'Legal name' change request, even when only the phone changed: the form always sends legal_name and the server governs any defined value without comparing. name is not governed, so the list shows the new name while the header waits for approval. A credit-limit change is folded into the same LEGAL_NAME request. The toast still says 'Client saved'. | `clients.tsx:92,189,216; suppliers.tsx:166; change-request.service.js:160-168` | Send only changed fields; compare with the stored value on the server; govern name with legal_name; toast 'Sent for approval' when pending_change returns. | Code |  | FIX CHAT |
| F-05 | HIGH | Settings · Required fields can make New Client and New Supplier impossible. enforceRequired runs after registrations, contact and address are stripped, so those keys always read missing, and several offered fields (category, industry, website, currency, tax residency, risk tier, bank accounts, documents, owners) have no input on the form. The refusal names raw keys: 'Missing required field(s): contacts.billing'. | `client_master.service.js:29,36; supplier_master.service.js:34,40; master_config.service.js:131-136; party-config.js:59-145` | Check the full payload; offer Required only for fields the form fills (per Q6); name fields by their labels. | Code | D6 | FIX CHAT |
| F-06 | MED | Fields that exist and cannot be set anywhere: client Category (so the Client categories registry is unusable), currency, language, risk tier, tax residency, industry, website; supplier withholding rate, currency; mobile-money network and number (Mobile Money can be ticked, nowhere to put the number). | `clients.tsx; suppliers.tsx:294-313; party-360.tsx:320-327` | Per Q6. | Code | D6 | FIX CHAT |
| F-08 | MED | Editing NIU or RCCM in Edit writes the master column only: the Registrations tab keeps the old row, other kinds typed in Edit are dropped, and in LIVE it skips the tax-registration approval. Adding NIU on the Registrations tab does not update the header. | `client_master.service.js:86-89; supplier_master.service.js:68-71; nested.js` | One writer: upsert the registration row and mirror it, governed in LIVE. | Code |  | FIX CHAT |
| F-10 | LOW | Printed hints (rule five): 'Used to send invoices & receipts', 'The company's own number: contacts carry theirs separately'. Sentence-case chrome: 'Tax & legal registration', 'Primary contact & address', 'Finance terms', 'Who is told about this client', 'Contact name', 'Contact email', 'Address line', 'Create client', 'Create supplier'. Label 'Trading / DBA Name'. '— none —' placeholder (em dash). Duplicate small label 'Account manager' under 'Account Manager'. Contact phone in state with no input. | `clients.tsx:259-478; suppliers.tsx:237-407; account-manager.tsx` | Field about=, Title Case, 'Trading Name', 'None', drop the duplicate, add Contact Phone. | Seen |  | FIX CHAT |

### Lifecycle

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| A-01 | HIGH | 'Required to activate' is not enforced: Activate succeeds with every item still listed (seen: a draft with two missing documents activated in TEST). Only Verify checks the list, and its refusal says 'Cannot activate: …' with raw field keys. | `party-lifecycle.service.js:110-130; client_master.service.js:105-110; master_config.service.js:117` | Per Q2. | Seen | D2 | FIX CHAT |
| A-02 | HIGH | LIVE toasts say it happened when it only went for approval: Activate says 'Client activated' and the client stays Draft under 'Pending approval'. Same for Deactivate, Add Bank Account, Add Registration. | `party-360.tsx:2083,2097,3078,3131; nested.js:296-311` | Read pending_change and toast 'Sent for approval' (savedOr), as Edit bank does. | Seen (LIVE) |  | FIX CHAT |
| A-03 | HIGH | Only the CEO can approve on Clients, Suppliers and Corporate Entities: no default role holds approve on MOD-01/03/04 (seeds 9021, 909993), not even Super Admin. In LIVE every activation, deactivation, legal-name, credit-limit, bank and tax-ID change, every Verify, Block, Unblock and Merge waits for Patrick. | `migrations/seeds/9021, 909993; client_master.routes.js:54-67` | Per Q1. | Seen (grants on the filming copy) | D1 | FIX CHAT |
| A-04 | MED | The Pending Approval card shows only the change type ('Sensitive changes · Status'): not what it changes to, nor who asked, nor who may approve. A merge reason prints two UUIDs. Activate is still offered while a status request is pending. Approve and Reject are drawn for the requester (403 'You raised this change…'). | `party-360.tsx:1368-1400; actions.js:64; change-request.service.js:179` | Show from → to, who raised it and when; hide decision buttons from the requester and say who decides; hide Activate while one is pending; write merge reasons with names. | Seen (LIVE) | D1 | FIX CHAT |
| A-05 | MED | Control · Approvals lists the request as 'Party change ae919829' (a UUID fragment) instead of the client's name. | `Approvals feed for party change requests` | Name the party: 'Client · Live Probe Client SARL · Status to Active'. | Seen (LIVE) | D1 | FIX CHAT |
| A-06 | MED | Statuses that cannot be reached or left: Activate is offered for any status not ACTIVE, ARCHIVED (a merged loser) included; merged losers stay in the list; Suspended and Pending Review have no path; a supplier Draft has no Discard; nothing un-verifies. | `party-360.tsx:2073-2101; client_master.repo.js:15-28` | Hide merged records from the list; offer per status; Discard for supplier drafts. | Code |  | FIX CHAT |
| A-07 | MED | A supplier must be both Verified (approve) and Active to be used in procurement, and nothing on screen says so; Block stops purchase orders but not supplier invoices, while the Block dialog says it stops the party at transactional gates. | `supplier-eligibility.js:5-10; purchase_order.service.js:56` | Say on the 360 what is still needed before it can be used; gate supplier invoices or reword Block. | Code |  | FIX CHAT |
| A-08 | LOW | Server messages a person reads carry em dashes and jargon: 'Party is hard-blocked — unblock before verifying.', 'Hard-blocked — <reason>', '(Hard Rule 9)', 'Party blocked', '<table> not found', 'Change request already APPROVED'. | `party-lifecycle.service.js:113,117; party-360.tsx:2169,3165; nested.js:176; change-request.service.js:196` | Plain words, no dash, no table names. | Code |  | FIX CHAT |

### Party 360

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| P-01 | MED | The 360 does not refresh after Edit: only the list reloads, so the header keeps the old name, category and NIU until reselected. | `client-360.tsx:186; suppliers.tsx:525; party-360.tsx:1677` | Invalidate the 360 on save. | Code |  | FIX CHAT |
| P-02 | MED | Reveal on a masked bank account always fails: rows are masked exactly when the reader may not reveal them. | `party-360.tsx:2745-2752; confidential.js:52-61; actions.js:82-83` | Do not draw Reveal on a masked row. | Code |  | FIX CHAT |
| P-04 | MED | KPI drill rows open Finance and Procurement for roles that cannot open them (rule seven); the Payables drill counts drafts the KPI does not. | `kpi-details-modal.tsx:154; party-360.tsx:1431-1435` | canOpen on rows; same filter as the KPI. | Code |  | FIX CHAT |
| P-05 | MED | Add Document creates the row before the upload: a failed upload then Save again makes a second document. | `party-360.tsx:613-645` | Switch the dialog to the created row after the first save. | Code |  | FIX CHAT |
| P-06 | MED | Registrations: Kind is free text, not upper-cased, not mirrored; no Edit, Remove or Verify on the tab. Owners: no Edit or Remove though the routes exist. | `party-360.tsx:2791-2815,3112-3117` | Kind as a select; Edit and Remove on both. | Code |  | FIX CHAT |
| P-07 | LOW | Raw values on screen: severity 'SOFT_BLOCK_RECOMMENDATION', rule keys, 'HARD_BLOCK' in the Block dialog, UUID fragments (id.slice(0,8)), raw country codes, 'Aux 41110001', 'GL parity: clean · docs 0 XAF vs GL 0 XAF'. | `party-360.tsx:844,929,2341,2362,2376,3418` | Labels; hide accounting internals behind the ⓘ or drop them. | Seen |  | FIX CHAT |
| P-08 | LOW | Activating a client with documents missing puts the 'Documents Missing' pill and the whole missing list inline beside the name, which pushes the status and the buttons onto new lines. | `party-360.tsx:1995-2026` | Pill only; the list belongs in the Compliance card. | Seen |  | FIX CHAT |
| P-09 | LOW | Overview Aging shows the five buckets twice (tiles, then bars). | `party-360.tsx:2388-2440` | One. | Seen |  | FIX CHAT |
| P-10 | LOW | Convert dialog: lists 'Carried over automatically', then says 'Nothing copies automatically'; it also copies registrations and document references. 'Copy from origin' shows on both records. '→ Supplier' / '→ Client' as a button label. | `party-360.tsx:986-1074,2161,3387` | One true sentence; 'Convert to Supplier' in the ⋮ menu (X-03). | Code |  | FIX CHAT |
| P-12 | LOW | Sentence-case chrome: KPI labels 'Credit available', 'YTD revenue', 'Files in progress', 'YTD spend'; tab 'Quote requests'; 'Pending approval', 'Sensitive changes', 'Required to activate', 'Compliance issues', 'Possible duplicates', 'Aging (payables)', 'AVL scorecard', 'Add a person', 'Save & add another', 'Add document', 'Merge duplicate', 'Convert to supplier', 'Hard block', 'View supplier'. Printed .micro sentences and a FileDrop hint. | `party-360.tsx (lines in the inventory); account-manager.tsx` | Title Case with keys moved (--fix-titles); about= for the prose. | Seen |  | FIX CHAT |
| P-13 | LOW | Operations, Financial and tab counts are capped at 25; Financial says nothing about the cap. | `party-360.service.js:286,289` | The same 'Showing the 25 most recent' note. | Code |  | FIX CHAT |

### Supplier 360

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| P-03 | MED | Payables add currencies together and label the sum XAF (a USD bill is summed as XAF). | `party-360.service.js:227-244,320; format.ts:16` | Sum in the base currency with fx_rate; print each row in its own currency. | Code |  | FIX CHAT |
| P-11 | LOW | AVL scorecard: Claims is always 90 and Safety 85, On-time is not delivery timeliness, Evaluated is always today. Rating, payment methods and non-resident are saved but shown nowhere on the 360. | `supplier_scorecard.service.js:34-38` | Hide sub-scores without data or mark them estimated; show the saved terms on Overview. | Code |  | FIX CHAT |

### Master Data Settings

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| ST-01 | MED | The Clients/Suppliers switch lets a Clients-only role open the Suppliers side, which 403s (rule seven). Supplier document types are managed only under the Clients grant. | `master-data-settings.tsx:400-441; party_document_type.routes.js:9` | Offer each side by its own grant. | Code |  | FIX CHAT |
| ST-02 | MED | The Visible column is read by nothing; rows show raw keys ('Relationship Manager User Id', 'Contacts.billing', 'Avl status'); group headings 'IDENTITY'; Applies To 'BOTH'; document type on/off has no confirm or toast. | `master-data-settings.tsx:66-85,273,350-355,477` | Per Q6; labels for every key; confirm and toast. | Code | D6 | FIX CHAT |
| ST-03 | LOW | Sentence case: 'Master data settings', 'Required fields', 'Document types', 'Client portal', 'Client categories', 'KYC document types', 'Save configuration', '+ Add new'. | `master-data-settings.tsx:29,135,242,393` | Title Case. | Code |  | FIX CHAT |

### Corporate Entities

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| E-01 | HIGH | Every Remove on the entity 360 deletes at once with no confirmation: registrations, tax registrations, shareholders, people, addresses, contacts, establishments, documents. Entity documents skip the Library Trash, so they are gone for good. | `entity-360.tsx:1460-1468 (removeChild) and its 9 callers; nested.js remove()` | useConfirm({ destructive: true }) naming the row; send entity documents to the Trash like party documents. | Code |  | FIX CHAT |
| E-02 | HIGH | The dossier does not refresh after Edit Details: the list row changes, the right-hand 360 keeps the old name, capital, readiness and logo until reselected. | `corporate-entities.tsx:1142-1150` | Invalidate the /360 on save. | Code |  | FIX CHAT |
| E-03 | MED | Change Status offers all six statuses; the server allows only some moves (Active to Suspended or Deactivated) and refuses the rest with raw enums ('cannot go from ACTIVE to ARCHIVED'). Nothing says Archived is final. | `entity-360.tsx:4909; corporate_entity.rules.js:39-59` | Offer only allowed moves; a Permanent pill on Archived; labels in the refusal. | Seen | D1 | FIX CHAT |
| E-04 | MED | Public Story is hidden from a Corporate Entities editor without Operations (MOD-29) although the server lets MOD-01 edit it. | `entity-360.tsx:1391-1395; site_settings.routes.js:318-333; screen-registry tab` | MOD-01 or MOD-29. | Code |  | FIX CHAT |
| E-05 | MED | The cap-table 'As of' date is offered to view-only readers; the route needs edit. | `entity-360.tsx:2400-2412; corporate_entity.routes.js:24` | Show with caps.edit, or open the route to view. | Code |  | FIX CHAT |
| E-06 | MED | Filing Calendar is read-only although the API can generate, complete, waive and assign; a new tax registration shows no filings until the next day. | `entity-360.tsx:2196-2244; corporate_entity.routes.js:73-76` | Per Q8. | Code | D8 | FIX CHAT |
| E-07 | MED | Person and establishment pickers ('Is Also an Employee/Client/Supplier', 'Site Manager') are capped at 50 and need HR, Clients or Suppliers access; without it the select is empty with no message. | `entity-360.tsx:1223-1237` | Server-searched pickers. | Code |  | FIX CHAT |
| E-08 | MED | Employees and Journal entries KPI drills open for every reader; a reader without HR or Finance gets a 403 inside the modal and rows navigate without asking (rule seven); journal rows fall back to a UUID fragment. | `entity-360.tsx:1696-1710; entity-kpi-drill.tsx:147,197,207` | Offer by grant; entry number, never an id. | Code |  | FIX CHAT |
| E-09 | MED | Acronyms mis-cased: 'Sarl', 'Ohada', 'Ifrs', 'Us gaap' on the header, Overview and Subsidiaries; country shown as 'CM'. | `entity-360.tsx:1616-1618,1791,3040; format.ts:580` | The form's FRAMEWORKS and legal-form labels; country names. | Seen |  | FIX CHAT |
| E-10 | MED | Working Calendar: 'Follow the tenant default instead' deletes the entity's own hours and holidays in one press; Save shows no toast; times compared as text ('9:00' vs '17:00' refused). | `working-calendar-tab.tsx:172-236,308` | Confirm, toast, a time control. | Code |  | FIX CHAT |
| E-11 | MED | Entity document upload: failed scan then Save again creates a duplicate document. | `entity-360.tsx:3850-3919` | As P-05. | Code |  | FIX CHAT |
| E-12 | LOW | Em dashes on screen (baselined): '— tenant default —', '— none —', '— not stated —', 'You can close this — nothing will be lost.', 'Nothing is blocked — you can trade…', '3 other account(s) — open Treasury' (seen), 'Note d'en-tête — nothing to print', 'A4 — 210 × 297 mm', and server messages in nested.js:618 and entity-common.js:331,894. | `corporate-entities.tsx:427,779-861; entity-360.tsx:1652,2189,2972,3253,3288,4389,4452,4839; letterhead-studio.tsx:174,712; working-calendar-tab.tsx; entity-public-story-tab.tsx:552` | Colon or full stop; ratchet scripts/dash-baseline.json down. | Seen |  | FIX CHAT |
| E-13 | LOW | Wording a guide would explain around: 'The full designer arrives with the documents work.' (stale), 'Two characters, A. Z or 0 to 9.', 'Header Height (Mm)', 'need the entity-admin permission', 'Open Tax module →' opens Tax, two buttons named 'Add registration' on two tabs, 'Matricule', 'dossier', 'Edit in Contacts & addresses', '← Corporate entities', Code not marked Permanent after creation, 'About About' ⓘ. | `entity-360.tsx:1007,1899,2030,2060,2386,3380,4497,4518,4828; letterhead-studio.tsx:463,482; corporate-entities.tsx:432` | Rewrite; Permanent pill on Code. | Seen + code |  | FIX CHAT |
| E-14 | LOW | Raw values: tax kind INCOME, regime REEL, 'REGISTERED is what the letterhead prints', TRADING, LETTER, placeholders 'PASSPORT / CNI', 'ORDINARY', period codes '2026-B3'. | `entity-360.tsx:892,913,1031,1112,2107,2125,2224,2746; letterhead-studio.tsx:712,997` | Labels. | Code |  | FIX CHAT |
| E-15 | LOW | Hard-coded currency 'XAF' fallback for capital and signature limits; Limit Currency and Filing Currency are free text. | `entity-360.tsx:939,1125,1577` | SmartCurrencyPicker; tenant currency. | Code |  | FIX CHAT |
| E-16 | LOW | Rule five and six leftovers (baselined): ChildModal prints every hint as .micro; sentence-case buttons and titles ('New entity', 'Create entity', 'Change status', 'Edit details', 'Add registration', 'Group structure', 'Change entity status', 'Opening hours', 'Public holidays', 'Ownership recorded', 'Journal entries', 'Due now'). | `entity-360.tsx:595-702 and the inventory; corporate-entities.tsx:1052` | about= and Title Case; ratchet the prose baseline. | Seen |  | FIX CHAT |
| E-17 | LOW | Phone: every table but Documents scrolls sideways with Edit, Remove and Verify off-screen at the right. | `entity-360.tsx (registrations, tax, people, addresses, contacts, establishments, banking); working-calendar-tab.tsx:351` | ResponsiveList cards, as Documents. | Code |  | FIX CHAT |
| E-18 | LOW | Smaller mismatches: Overview letterhead summary can disagree with the real letterhead; Story prefers the legacy address; Structure sends the old ownership % after the parent is cleared; a reason typed then a switch to Active still overwrites deactivation_reason; Banking hidden without Treasury though MOD-01 may read it; Payment Block links reload the whole page. | `entity-360.tsx:1394,1880-1894,4571,4599,4682; entity-public-story-tab.tsx:240; service.js:316` | Fix each. | Code |  | FIX CHAT |

### Filming ground

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| G-01 | MED | The TEST sample data names real companies as clients and suppliers, with credit limits and overdue amounts (Brasseries du Cameroun, Dangote Cement, TotalEnergies, CIMENCAM, Guinness, SODECOTON, Maersk, MSC, Bolloré, Total Carburants). The Clients and Suppliers pictures put them front and centre. | `scripts/tenant/seed-sandbox.sql:237-258` | Per Q4. | Seen | D4 | NONE (D4) |
| G-02 | MED | The cast has no Sales person, and Sales is the role that adds clients (909993). Serge (Finance) can edit clients but not add them. | `scripts/video/cast.js` | Per Q5. | Seen (grants) | D5 | CHAPTER CHAT |
| G-03 | LOW | The sample parties read Active while their own Compliance card says 'Required to activate: Legal name not set, Missing Attestation…, Missing RCCM'; they have no contacts, addresses, banks or documents; entities have no tax registrations, renewals or primary treasury account. Every picture would show a gap. | `seed-sandbox.sql; scripts/video/ground.js` | ensureMasterDataParties in ground.js fills legal names, papers, contacts, an address, a bank, a tax registration and a primary account for the pictures. | Seen |  | CHAPTER CHAT |

### Imports

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| G-04 | INFO | There is no import (CSV or xlsx) for Clients, Suppliers or Corporate Entities, on either side. Only the Financial Dictionary has one. | `none` | Per Q7. | Code | D7 | IMPORT CHAT |

## State at Finish (fixes chat, 15/12/2026)

Every FIX CHAT row has a fix: 60 DONE, 3 DONE NO TEST (L-04, E-13, E-15), none PARTIAL or OPEN. The tracker carries the files, the test and the date of each.

What changed, in short:

- **D1.** A governed change to a client, a supplier or a corporate entity in LIVE opens an approval on the register's own chain (seed 90991: one CEO step, editable in Control · Approval Chains). TEST applies at once. The approval names the record and the change from and to; the requester is never offered Approve; the CEO's own item is logged as such.
- **D2.** Activate refuses, in words, while anything on Required to Activate is missing, in TEST and in LIVE.
- **D3.** The 360 header keeps Mail and Edit in view; the rest is behind Client Actions / Supplier Actions, destructive last and confirmed. Corporate Entities the same with Edit Details.
- **D6, D8, X-01, X-04** as decided. The dead flat Clients and Suppliers tables are gone; the axe test now audits the live registers and found a heading-order skip, fixed.
- **Found on the way:** 442 dictionary keys per side sat at the top level of the en and fr objects, after the mail section, where `tr()` never looks. Every French string added since the approvals work rendered English. They are in `strings` now, with a test that renders the 360 in French.

Checked on a local filming copy (TEST and LIVE, desktop 1440 and phone 390) as Serge, Brice, Josiane and Patrick: Clients, Suppliers and Corporate Entities open for all four with no access refusal and no sideways scroll; write buttons appear only for the roles that hold them; Brice (read only) gets no actions menu. In LIVE, Josiane created a client, Activate refused with what is missing, a legal-name edit said Sent for approval and showed on the 360 card without Approve for her; Control · Approvals listed it by the client's name; Patrick approved it on the card and the header changed.

Not verified, or left:

- Client receivables still sum invoice amounts as recorded; P-03 fixed the supplier side only, as the row named.
- Pickers that read `/clients` without paging (outside this register) still show the first 50.
- Edit cannot clear an NIU on the server; it is removed on the Registrations tab.
- Party document types open to either register's grant (MOD-03 or MOD-04).
- The letterhead studio's Edit In still leaves by a full page load.
- Verify on a party registration row is not offered (no party-side verify route).
- The client-portal review queue answers FEATURE_DISABLED on a tenant without the portal; the Clients page hides it then, as designed.
- Not checked in a real phone browser; the phone checks were a 390px viewport in Chromium.

## Left for the chapter chat

- G-02 (D5): an invented Sales person in `scripts/video/cast.js`.
- G-03: `ensureMasterDataParties` in `scripts/video/ground.js`, so the pictures show complete records (legal names, papers, a contact, an address, a bank, a tax registration, a primary treasury account).
- After the fixes and the import merge: check every row against the screens, then write `doc/manual/master-data.md` and `doc/manual/master-data-parties.md` with their pictures.

## Start prompt: the fixes chat

Paste into a fresh chat (Opus 5.5, high at least).

```text
Master Data parties fixes chat (Clients, Suppliers, Corporate Entities). Repo tomblakeasaah196/praxis-ls.

The audit files are not on main yet: run git fetch origin claude/wizardly-tesla-euny0k && git checkout FETCH_HEAD -- doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md doc/MASTER_DATA_PARTIES_AUDIT_TRACKER_2026-12-14.xlsx on your own branch first, and commit them with your work.

Read first: CLAUDE.md in full, doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md in full (the findings and the owner's decisions D1 to D8, which are settled: do not re-ask them), doc/MASTER_DATA_PARTIES_AUDIT_TRACKER_2026-12-14.xlsx, doc/FRONTEND_GUIDE.md §3.10, §3.17 to §3.19 and §6, and doc/BUILD_CONVENTIONS.md. For D1 read src/services/workflow/executor.js, src/services/workflow/decisions.js and src/modules/master/_shared/change-request.service.js before you design anything.

Scope: every tracker row whose Owner is FIX CHAT, following its Decision. Rows owned by CHAPTER CHAT, IMPORT CHAT or NONE are not yours. Do not edit doc/manual/ (the chapter chat writes it after you).

The large items, in the order I would take them:
1. D1, approvals through Approval Chains. Client, supplier and corporate-entity changes that are governed today (status and activation, legal name, credit limit, bank account, tax ID, Verify, Block and Unblock, Merge), plus Corporate Entity status changes, open an approval in the Approval Chains engine instead of the separate party maker-checker. One approvable event per register (Clients, Suppliers, Corporate Entities), each seeded with a default one-step chain approved by the CEO, editable in Control · Approval Chains. In LIVE anyone with the register's edit grant raises the change and the chain decides; in TEST it applies at once, as today. The approval names the record and the change (from and to, who raised it), shows in Control · Approvals with the party's name (A-05), is decided there or on the 360's Pending Approval card, and notifies like every approval. The requester is never offered Approve (A-04). Seeds are per tenant schema, guarded and idempotent (check-migration-idempotency); write the DOWN.
2. X-01, the 50-row lists: server paging and search, focus by id.
3. F-01 to F-05, the form defects, and D6 (the fields the forms gain, Settings trimmed).
4. D2, Activate refuses until Required to activate is complete. A-02, toasts that say Sent for Approval when a change is pending.
5. D3, the 360 header: Mail and Edit in view, everything else behind a ⋮ menu (use the product's existing menu primitive, §3.5), destructive items through useConfirm. Corporate Entities the same, with Edit Details in view.
6. E-01 and E-02 (deletes with no confirmation; the dossier that does not refresh), D8 (Filing Calendar actions), then the MED and LOW rows.

Rules that bite here: retitles go through node scripts/check-prose.mjs --fix-titles so the French keys move; ratchet scripts/dash-baseline.json and client/scripts/prose-baseline.json down after the sweep; run node scripts/generate-api-docs.js after any new AppError and commit what it writes; every AI manifest (client_master.ai.js, supplier_master.ai.js, corporate_entity.ai.js) follows any changed write (the write contract test). Delete the dead pages (X-04) and repoint their tests at the live screens.

Another chat is building the Clients and Suppliers import (D7) at the same time. It owns new files only (*.import.* and its dialog) plus one Import button in the Clients and Suppliers list headers. You own client-360.tsx, suppliers.tsx, clients.tsx and party-360.tsx. If you both touch a list header, whoever merges second rebases and keeps both.

For every row: a fix and a test; then fill the tracker's Status (DONE, DONE NO TEST, PARTIAL with what is left, OPEN), Files, Test and Done On, and add a short State at Finish section to the audit file. Check the screens on a local filming copy (doc/TRAINING_VIDEOS.md §4.1: npm ci in the root and in client/, TEST data, the invented cast) as Serge (Finance), Brice (Operations, read only), Josiane (Super Admin) and Patrick (CEO), in TEST and in LIVE, on a computer and a phone. If a decision cannot hold, stop and ask me with AskUserQuestion; otherwise do not ask.

Finish: npm run ci green, a PR titled fix(master): approvals through Approval Chains and the parties audit fixes, its body listing every row fixed and anything not verified, auto-merge on, CI driven to green, merged. Then tell me, and I hand back to the chapter chat.
```

## Start prompt: the import chat (D7)

Paste into a fresh chat (Opus 5.5, high at least). It runs alongside the fixes chat.

```text
Clients and Suppliers import chat. Repo tomblakeasaah196/praxis-ls.

Build an import for Clients and for Suppliers that works like the employees' import: a template the company downloads (.xlsx, with its own corporate entities, categories, countries and document types in the pick lists), a preview that reads a filled file and decides every row while writing nothing (new, matches an existing record, has errors, skip), and a commit that takes the same file again plus the reviewer's choices and writes it, one row at a time, idempotent on a second upload.

Read first: CLAUDE.md in full (the upload, search, prose, Title Case and access rules all apply), doc/FRONTEND_GUIDE.md §3.13 (uploads) and §6, doc/BUILD_CONVENTIONS.md, doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md (decision D7 and the findings on the client and supplier forms). The model to copy is the employees' import: src/modules/master/employees/employees.import.js, employees.import.columns.js, employees.import.rules.js, employees.import.service.js, its routes in employees.routes.js, and client/src/features/hr/import-employees.tsx with its test. Matching should reuse the duplicate check the forms already use (POST /clients/dedupe-check, src/modules/master/_shared dedup) so an imported row that is already a client is matched, not duplicated. Created records start as Draft, exactly as a record made on the form, and go through the same services (registrations, primary contact and address, NIU and RCCM rules).

The audit files are not on main yet: run git fetch origin claude/wizardly-tesla-euny0k && git checkout FETCH_HEAD -- doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md doc/MASTER_DATA_PARTIES_AUDIT_TRACKER_2026-12-14.xlsx on your own branch first,.

Start with a short audit of the employees' import and the client and supplier services, then ask me exactly four questions with AskUserQuestion, recommendation first (for example: which columns the template carries, whether an import may update existing records or only add new ones, whether a row may carry documents or bank accounts, and who may import). Then build it, with tests on the template, the preview's decisions and the commit.

The routes are guarded with the register's own grants (MOD-03 create for Clients, MOD-04 create for Suppliers, and edit too if updates are allowed), the button shows only to a role that holds them, and the AI manifests (client_master.ai.js, supplier_master.ai.js) say what is new or carry an explicit reason why not.

Another chat is fixing the Master Data parties audit at the same time (doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md). It owns client-360.tsx, suppliers.tsx, clients.tsx and party-360.tsx. You own new files only, plus one Import button in the Clients and Suppliers list headers. Whoever merges second rebases and keeps both.

Finish: npm run ci green, a PR titled feat(master): import clients and suppliers from a template, auto-merge on, CI driven to green, merged. Then tell me.
```
