# Library audit, 15/12/2026

The audit behind the Help Center chapter for **Library** (Configure · Library, `/library`, tabs Documents and Trash; `doc/HELP_CENTER.md` §13). 23 findings (2 high, 9 medium, 9 low, 3 for information; three met while writing the chapter), met as a user would meet the two screens: the list and its filters, opening a file, uploading and a new version, a file's activity, removing one file and several, the Trash, Restore, Delete for Good and the 30-day purge, and where documents come from (client, supplier and corporate-entity papers, staff papers, operations files, mail, signatures), for every role that can open them, on a computer and on a phone, in TEST and in LIVE.

The tracker is `doc/LIBRARY_AUDIT_TRACKER_2026-12-15.xlsx`. This file is its source and the record of the decisions. Unlike Master Data group 1, the fixes and the chapter are made in this same chat.

## How it was audited

- A local filming copy (`doc/TRAINING_VIDEOS.md` §4.1) on this branch: provisioned tenant, the tenant's look, the invented cast, the TEST sample data. Screens opened in Chromium as Patrick (CEO), Josiane (Super Admin), Arlette (Sales), Brice (Operations) and Serge (Finance), on desktop 1440 x 900 and phone 390 x 844, in TEST and in LIVE. Uploads, a new version, single and multiple removes, Restore and Delete for Good were done for real.
- The role grants read from the filming copy's `permission` table.
- A code reading of every file the two screens draw and every route they call (`client/src/features/vault/`, `client/src/features/library/`, `src/modules/vault/document_vault/`, the purge jobs), against `CLAUDE.md`'s eight rules and `doc/DOCUMENT_LIBRARY.md`.
- Evidence: **Seen** means met in the browser; **Code** means read in the code and not reproduced on screen.

### Grants on a new company

| Role | Library (MOD-64) | Clients delete (MOD-03) | Suppliers delete (MOD-04) | Corporate Entities delete (MOD-01) | What it means in the Library |
|---|---|---|---|---|---|
| Super Admin | create, view, edit, delete | yes | yes | yes | Opens, uploads, removes any document, Delete for Good |
| Accountant | create, view | | yes | yes | Opens, uploads, removes supplier and entity papers, restores them |
| Operations, Sales, HR, Fleet, Procurement, Warehouse | create, view, edit | | | | Opens what their modules allow, uploads, no Trash |
| Finance, Management | create, view | | | | Opens what their modules allow, uploads, no Trash |
| CEO | everything (bypasses RBAC) | | | | Everything, the Activity view, every file's activity |

No role holds **approve** on MOD-64, the vault administrator's grant: the Activity view and a file's activity are the CEO's and the uploader's alone (X-02).

What a reader sees in Documents is what their other modules let them open (`document_vault.library.js`): a payslip follows Payroll, a client's paper follows Clients, an operations file's document follows Operations. The Trash lists only what the reader could open AND may remove.

## Decisions (JBS Praxis, 15/12/2026, binding)

- **D1 Vault administrator (Q1).** Super Admin holds Library approve, on new companies and on existing ones. A file's activity is shown to the CEO, a holder of Library approve and the uploader, and to nobody else; nobody meets an error for it.
- **D2 Staff papers (Q2).** A staff paper is filed under the area HR. Who may open it does not change.
- **D3 Cast (Q3).** Add an invented Accountant to `scripts/video/cast.js` (ACCOUNTANT role), reused later by the Finance chapters, and take one Trash picture as them.
- **D4 Phone (Q4).** On a phone the tiles become one row that scrolls sideways, like the area chips, so the first documents are in view.
- **D5 Overview link (Q5).** The ribbon's overview link in Library is kept and opens Documents, with the Documents tab marked.
- **D6 Staff paper removed on the employee record (Q6).** Fixed here: it goes to the Trash for 30 days, restorable, like client and supplier papers.

## Findings

Owner: **THIS CHAT** (fixed here, with a test), **GROUP 2 CHAT** (Master Data group 2, Treasury), **NONE**.
D-08, G-04 and G-05 were met while writing the chapter and taking its pictures.

### Across

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| X-01 | HIGH | Opening any document someone else uploaded shows a red error in the panel, "Only the vault administrators and the uploader see a file's activity", to every holder of Library edit (Super Admin, Operations, Sales, HR and four more). The panel draws the Activity section for `can("edit")`, the server allows only the CEO, MOD-64 approve and the uploader. | `client/src/features/vault/document-panel.tsx (DocumentActivity gate); document_vault.controller.js docActivity` | Draw the section on the server's own rule: CEO, MOD-64 approve, or the uploader. | Seen (Josiane, Arlette) | D1 | THIS CHAT |
| X-02 | MED | Nobody holds MOD-64 approve on a new company, so the Activity view and every file's activity are the CEO's alone (and the uploader's for their own files). `doc/DOCUMENT_LIBRARY.md` describes "vault administrators" as a role that exists. | `seeds (permission); document_vault.routes.js /activity` | Per the decision. | Code (grants) | D1 | THIS CHAT |
| X-03 | MED | Tick boxes and Remove are offered on EVERY row to anyone who holds delete on Clients or Suppliers (the Accountant: Suppliers), though only their own kind will go. The rest come back "You may not remove this document." Rule seven: offer only what the reader can do. | `client/src/features/vault/documents.tsx (canRemove)` | The server marks each row it would let this reader remove; the list offers the tick box and Remove only on those. | Code |  | THIS CHAT |
| X-04 | LOW | Corporate Entities delete (MOD-01) lets a person remove and restore entity papers on the server, but the client ignores it: not in `canRemove`, not in the Trash's `SECTION_NEEDS`, and `RemoveResult` has no "entity" kind. | `documents.tsx; client/src/app/layout/areas.ts; client/src/lib/document-library-api.ts` | Count MOD-01 delete in all three. | Code |  | THIS CHAT |
| X-05 | LOW | The ribbon's "Library Overview" opens `/library`, which is Documents with no tab marked. Library has no overview page. | `client/src/app/layout/ribbon.tsx; features/library/hub.tsx` | Per the decision. | Seen | D5 | THIS CHAT |

### Documents

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| D-01 | HIGH | Every client paper is typed "Client KYC Scan", every supplier paper "Supplier KYC Scan", every entity paper "Entity Document Scan", whatever the paper is. A client's licence, tax certificate and ID all read "Client KYC Scan · Brasseries du Cameroun", and the Document Type filter cannot tell a licence from a tax certificate. The register knows the type (party_document_type). | `document_vault.library.js typeLabelSql; document_vault.service.js shapeLibraryRow` | Type the row from the register's own document type, through the paper that holds this file; the owner's label stays the fallback. | Seen |  | THIS CHAT |
| D-02 | MED | Staff papers show their raw codes: "Emp Cv", "Emp Diploma". The register names them "Curriculum vitae", "Diploma / certificate". | `document_vault.library.js typeLabelSql (initcap fallback)` | Same fix as D-01, through employee_document. | Seen |  | THIS CHAT |
| D-03 | MED | Staff papers are filed under the area Company, not HR: the area comes from the first owner module, and the employee record lists MOD-02 before MOD-12. The HR chip does not find a CV. | `document_vault.library.js RECORDS.employee owners` | Per the decision. | Seen | D2 | THIS CHAT |
| D-04 | MED | Remove's confirmation does not say that a client's, supplier's or entity's paper leaves that record's Documents tab with it (and that the record's compliance is read again). The reader learns it from the toast, after. | `client/src/features/library/remove.ts removeConfirm` | Say it in the confirmation body when a ticked file is one of those papers. | Code |  | THIS CHAT |
| D-05 | LOW | A search that matches nothing still shows the document that was open in the right pane, beside "No documents match". | `documents.tsx (selection kept when the row leaves the list)` | Close the pane when the open row is no longer in the list. | Seen |  | THIS CHAT |
| D-06 | LOW | On a phone, five tiles and seven area chips stand before the first document: the list starts below the fold. | `documents.tsx (tiles)` | Per the decision. | Seen (390 x 844) | D4 | THIS CHAT |
| D-07 | INFO | The PDF preview's toolbar, drawn by the browser, can show the preview's internal id as its title. The browser's viewer, not ours. | `document-panel.tsx preview` | None. | Seen |  | NONE |
| D-08 | LOW | A type opened out from its code reads every word capitalised: an operations file's bill of lading is "Bill Of Lading". Chrome is Title Case, which keeps small words lower. | `document_vault.library.js typeLabelSql (initcap) and titled()` | Lower of, and, for, to, the and the other small words after initcap, in SQL and in `titled()`. | Seen (picture lib-activity) |  | THIS CHAT |

### Trash

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| T-01 | MED | An entity paper in the Trash shows From "-" and is named by its owner label and number ("Entity Document Scan STAT/2019/0314"), not its title or the entity it came from. The Trash's party lookup has no arm for entities. | `document_vault.repo.js TRASH_PARTY` | Add the entity arm (legal name) and use the paper's type, as D-01. | Seen |  | THIS CHAT |
| T-02 | LOW | The Trash's ⓘ says "Documents removed from a client or a supplier stay here for 30 days". Corporate-entity papers and every other document removed from the Library go there too. | `client/src/features/library/trash.tsx (PageHeader description)` | Say any removed document. | Code |  | THIS CHAT |
| T-03 | LOW | An empty Trash says "The Trash is empty" and, under it, "No records returned.". The second line says the first again in database words. | `trash.tsx; components/ui DataList empty` | One line. | Seen (LIVE) |  | THIS CHAT |

### Where documents come from

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| S-01 | LOW | A staff paper removed on the employee's record is archived there and its file stays in the Library (Archived), while the same paper removed in the Library goes to the Trash. Two routes, two outcomes. | `src/modules/master/employees/employees.service.js removeDocument` | Per the decision: removing it on the record sends it to the Trash too (its row archived, as evidence), and Restore reactivates it. | Code | D6 | THIS CHAT |
| S-02 | INFO | A treasury account's document removed on the account is deleted with its record and nothing goes to the Trash. | `src/modules/master/treasury_account/treasury_account.repo.js:275` | For Master Data group 2. | Code |  | GROUP 2 CHAT |

### Filming copy and sample data

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| G-01 | MED | The sample data files party and entity papers under `client:<id>`, `supplier:<id>` and `entity:<id>`, where the product files them under `client_document:<id>` and the like. In the filming copy the Library cannot show those papers' numbers, and search by number finds nothing. | `scripts/video/ground.js ensureMasterDataParties` | File them as the product does. | Code + seen |  | THIS CHAT |
| G-02 | MED | TEST has nothing the chapter must show: no upload with a second version, no expiring file, no signed file, no operations-file document, no mail attachment, nothing in the Trash. LIVE of a company not yet live is empty, as it should be. | `scripts/video/ground.js` | An `ensureLibraryData` called from `guide:shots`' prepare, pinned in `tests/unit/video-tooling.test.js`. | Seen |  | THIS CHAT |
| G-03 | INFO | The cast has no Accountant and no HR person, so no picture can show a reader whose Trash holds only some kinds. | `scripts/video/cast.js` | Per the decision. | Code | D3 | THIS CHAT |
| G-04 | MED | The activity log is written on the real clock, so the Activity picture showed the filming copy's own glances dated 15 Dec beside files added on the 1st. | `scripts/video/ground.js ensureLibraryData` | Lines after the pictures' day go; uploads are put back on their day and a few downloads by the cast are dated before it. | Seen (picture lib-activity) |  | THIS CHAT |
| G-05 | LOW | The shot parser does not know the role radiogroup, so a mark on a chip group was read as a CSS selector and reported "not on screen" while the picture showed it. | `packages/shared/guide/parse.js TARGET_ROLES` | Add radiogroup. | Seen (guide:shots) |  | THIS CHAT |

### Checked and working

Upload with No Record, and with Operations File for an Operations reader (who is offered only No Record and Operations File); Upload New Version (Version 2, the Versions list); the More Filters dialog and Clear Filters; the views Recent and Mail Attachments with their empty states; search by a document number opening the exact match; Remove one and several ("Moved to the Trash."); Restore of a client and an entity paper ("… is back on its record."); Delete for Good behind a destructive confirmation; the Activity view for the CEO; the phone sheet (Download, Upload New Version, Remove, preview, details, Versions, Activity); the French dictionary keys; every Open Record route is a registered screen. The purge runs nightly at 03:20 (`LIBRARY_TRASH_PURGE_CRON`) for LIVE and TEST, deletes what has been 30 days in the Trash, and keeps (out of sight) a file an email or a signature still uses.

## State at Finish (15/12/2026)

Every THIS CHAT row has a fix and a test: 21 DONE. D-07 needs none (the browser's viewer); S-02 is Master Data group 2's. The tracker carries the files, the test and the date of each.

What changed, in short:

- **D1.** The Super Admin holds Library approve on new and existing companies (migration 15330, seed 909995), so the Activity view has a vault administrator from day one. A file's activity is drawn only for the CEO, an approve holder or its uploader: nobody meets the red error any more.
- **D2, D-01, D-02.** Register papers are named by their own type, through the paper that holds the file ("Business Licence / RCCM", "Curriculum vitae"), and staff papers sit under HR. The Document Type filter still filters by the owner's code; search finds the real type.
- **X-03, X-04.** Each row says whether this reader may remove it, and only those carry a tick box and Remove. Corporate Entities delete and HR delete count, on the list, in the Trash and in the ribbon.
- **D4, D5, D6.** On a phone the tiles are one row that scrolls sideways. `/library` lands on Documents with its tab marked and its query kept; the ribbon places it in Configure and names the way back "All Documents". A staff paper removed on the employee's record goes to the Trash and Restore reactivates it.
- **T-01 to T-03.** The Trash names an entity's or employee's paper and where it came from, its note covers every removed document, an empty list says so once, and Days Left counts on the reader's own clock.
- **Found on the way:** the upload's Files label shared its French key with the Operations Files tab and read « Dossiers »; it has its own key now, « Fichiers ».

Checked on a local filming copy (TEST and LIVE, desktop 1440 and phone 390) as Josiane (Super Admin), Patrick (CEO), Brice (Operations), Arlette (Sales) and Lydie (Accountant): the list, the panel, upload, new version, remove, restore and delete for good; Arlette sees no tick box and no Remove, Lydie's Trash holds only the entity paper, Brice has no Trash tab.

Not verified, or left:

- The Document Type filter lists owner codes (Client KYC Scan and the like), not the register's types.
- S-02 (a treasury account's document) is Master Data group 2's.
- Not checked in a real phone browser; the phone checks were a 390px viewport in Chromium.

