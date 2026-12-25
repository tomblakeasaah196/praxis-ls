# Launch review: engineering guide

**Status:** locked decisions, being built. **No application code in this document.**
**Date:** 23/12/2026
**Source:** the tenant review held on 22/12/2026 (two sets of meeting notes and both transcripts), the code at `main` (`fff505ca9`), read-only checks of LIVE and the servers, tests in TEST, and 16 questions answered by the owner on 23/12/2026.
**Launch:** Monday 04/01/2027.
**Scope:** costing requests, costing and quotation, leads and their mail, Smart Comms mail, ports and airports, automatic emails, numbering, operations file fields.

The tracker that drives this work is kept outside the repository because it holds tenant data. Every item here carries its tracker ID (`CST-01`, `LED-03`, ...) so a PR can name the rows it closes. This guide never names a tenant's client, supplier or employee.

---

## 1. What exists today (audit)

### 1.1 Costing requests

- **The form empties itself (CST-01).** `client/src/features/sales/request-costing-dialog.tsx:62` seeds the form in an effect that depends on `requests`. `lead-360.tsx:634` builds that list with `.filter()` on every render, so it is a new array each time the page refreshes in the background or the window regains focus. The effect then runs again on an open form and clears the colleagues, the note, the deadline and the assignee. Reproduced in TEST: a colleague on screen was saved as an empty `watcher_ids`.
- **Who is told (CST-02, CST-03).** `costing_request.service.js:402` tells the named officer, else everybody whose role can create a costing (`officerIds`, line 61). When no active person holds that right nobody is told, and the form still says the request went to Operations. Colleagues under Also Tell are told only once the costing is priced (lines 522 to 564).
- **What Operations see (CST-04, CST-05).** `client/src/features/costing/costing-requests.tsx` shows none of the documents attached to the request, and reads the request's own facts rather than the ones Sales chose in the form.
- **Required fields (CST-06).** The message about a missing field sits at the foot of the scroll area, out of sight, so Send looks dead.

### 1.2 Costing and quotation

- The printed costing says "(supplier)" beside a disbursement's VAT, and prints three fixed boxes (`costing-document.js`, `STEPS`) whatever approval chain is set.
- `quotation-document.js` prints a family that mixes services and disbursements as two rows, by design.
- A disbursement's price can be edited above its cost in the worksheet. Ocean and inland freight exist only as disbursements, so a margin on them contradicts their own treatment.
- "One Price" on a family leaves disbursements at cost and spreads the rest over the service lines. With one small service line in the family, all the margin lands on it.

### 1.3 Leads and mail

- **An email written from a lead loses the lead (LED-01).** The composer sends `entity_ref` (`composer/index.tsx:597`). Nothing in `outbox.service.js` stores it, so the sent thread is never tied to the lead. No thread on LIVE carries an `entity_ref`.
- **The matcher does not know leads (LED-02).** `binding.service.js` (`lookupWorld`) reads files, invoices, clients and suppliers. It does not read leads, their contacts, or request numbers.
- The lead's Activity lists only threads whose `entity_ref` is the lead (`sales-360.service.js`, about line 250), so it is always empty of mail.
- The email box opens from a lead with no subject, although `initialSubject` exists (`composer/index.tsx:113`).
- Intake can classify an attachment (`intake.service.js`) but proposes filing on an operations file only.

### 1.4 Smart Comms mail

| Row | Today | Where |
|---|---|---|
| MAI-01 | An incoming message shows its sender only; Cc once opened; Bcc never | `inbox/thread-view.tsx` |
| MAI-02 | Unread, Starred, With Attachments; no Mentioned | `inbox/thread-filter.tsx`, `binding/mention.service.js` |
| MAI-03 | Fixed order: VIP, then newest | `thread.repo.js:285` |
| MAI-04 | Outbox shows only while something waits | `inbox/folder-rail.tsx` |
| MAI-05 | People are named from the records; our own shared mailboxes are not | `thread.repo.js:54` (`partyNameOf`), `email_connection.display_name` |
| MAI-06 | The open folder uses `bg-primary/10`, which compiles to nothing (see `components/ui/index-row.tsx`) | `inbox/folder-rail.tsx`; the Filter button too |
| MAI-07 | A shared mailbox signs as the team by default | `composer/index.tsx`, `outbox.service.js`, `signature.service.js` |
| MAI-08 | AI writes from its own box and ignores what was dictated into the message | `inbox/work/assist.tsx` |

### 1.5 Ports, numbering, emails, operations

- The catalogue holds 232 seaports and 50 airports; 8 airports carry a UN/LOCODE. The search reads the stored name and code only, so "CDG" finds the airport and "Charles de Gaulle" does not. `service_type_field.ref_kind` is empty on every port field, so each one offers every kind of place.
- Numbering prints the full year and one separator between every part (`packages/shared/schemas/numbering.js`). Nothing can renumber codes already given.
- `systemMailHtml` (`src/services/mail-layout.js`) puts the logo alone above the card, at the left. Client emails greet by name, and two of them call the company "they".
- TEST and LIVE hold different operations file fields: TEST is older. Two points raised in the review were already right on LIVE and were shown in TEST.

---

## 2. Locked decisions

1. **An open form is never reset by a refresh.** A form seeds once per opening (CST-01, APP-01).
2. **Everyone concerned is told twice, by bell and by chat:** when a costing is asked, and when it comes back. The chat message is from the person who acted. The lead shows who was told, with a Remind button (CST-02, LED-07).
3. **A request never goes to nobody in silence.** The form says, before sending, that nobody can price it, and asks for a person (CST-03). Access itself is not opened by this work: roles are granted once their training is out (ACC-01, ACC-02).
4. **Whoever can open a lead reads its emails; only people who have the mailbox reply** (LED-03).
5. **A certain match attaches by itself, with Undo; several candidates are offered** (LED-02). Past mail is attached too, as a separate, counted run (LED-04).
6. **Freight is always a sale with a margin** (QUO-03). An amount paid on behalf of the client is locked at cost (QUO-04). VAT rates are confirmed by the tenant's accountant before LIVE (QUO-08).
7. **One line per family on the quotation and on the invoice** (QUO-02). VAT is still worked out charge by charge, and the taxed and untaxed parts are shown under the total, so the ledger and the tax base stay right. This departs from the separate line in `doc/OHADA_KB.md` section 6 and is confirmed with QUO-08.
8. **Ports and airports come from our own catalogue; map search is for addresses only** (PRT-03, PRT-04). A place that is missing can be typed and is marked to confirm. Once measured coverage reaches 98%, and 100% for CEMAC, picking from the list becomes required (PRT-05, PRT-06).
9. **Client codes:** `XXX-CL26-001`, two-digit year joined to the code, three digits, yearly restart (NUM-01). Codes already given can be renumbered from the screen, never one printed on an issued paper (NUM-02).
10. **"Dear Sir or Madam" / "Madame, Monsieur"** in emails to clients and prospects only. Staff and candidates keep their name (EML-01).
11. **The top of automatic emails is redesigned, not removed** (EML-02). The owner chooses between two designs.
12. **No-reply is parked** until the tenant has bought the address (EML-04).
13. **Before launch, from the mail survey:** 48-hour reminder, search by client, request or container, summary with next action (MAI-09 to MAI-11). Prospecting templates come after launch (MAI-12).

---

## 3. Target experience

### 3.1 Forms that keep what was typed

A dialog seeds its fields when it opens, keyed on the opening and on the record's id, never on an array or object rebuilt by the parent. The first fix is Request Costing. The same pattern exists in at least eight other dialogs: `client-portal-staff.tsx`, `asset-forms.tsx`, `enquiry-forms.tsx`, `success-stories.tsx`, `lead-forms.tsx`, `kpi-picker.tsx`, `extra-charge-simulations.tsx`, `quote-request-forms.tsx`. One shared hook does the seeding, and each dialog gets a test that types, refreshes and finds the text still there.

### 3.2 Asking for a costing

Sales choose the request, check the file details, pick who prices it and who else should know, and send. Operations and the colleagues get a bell and a chat message at once, with the request number, the client, the deadline and the note. They open it and find the documents and the details Sales chose. When the costing comes back, the person who asked and the same colleagues are told the same way. On the lead, one line reads who asked, who was told and when, with Remind.

### 3.3 Mail on the lead

An email sent from the lead opens with the request number and company in the subject, and stays on the lead with every reply. A Mails tab lists the conversations: who wrote, from which mailbox, when, the text and the attachments. A paper received by email can be filed on the request in one click, and Operations then see it. A colleague without the mailbox reads and has no Reply; the server refuses it too.

### 3.4 The mailbox

To, Cc and Bcc under the sender. Filter by All, Unread, Flagged, Mentioned, With Attachments. Arrange by Date, From, To, Subject or Attachments, over the whole folder, remembered per person. Outbox always present. The open folder clearly lit in light and dark. Every one of our mailboxes named.

### 3.5 Quotation

View by Family or by Line, remembered. Preview before saving. A price typed for a family is held on the family and not pushed onto one charge.

---

## 4. Who builds what

Two chats never edit the same files. A chat that needs a file owned by another asks the lead chat.

| Chat | Rows | Files it owns |
|---|---|---|
| Quote | CST-07 to CST-09, QUO-01 to QUO-07, EML-05 | `src/services/documents/**`, `features/commercial/**`, costing sheet, dictionary |
| Ports | PRT-01 to PRT-06 | `geo_place*`, place fields, `public-web` quote form, `service_type_field.ref_kind` |
| Sales | CST-01 to CST-06, LED-07, LED-08, NUM-01, NUM-02, EML-01 to EML-03, OPS-01, OPS-02, APP-01, APP-02 | `features/sales/**`, `costing_request/**`, `costing-requests.tsx`, numbering, `mail-layout.js`, the client mail texts |
| Mail | LED-01 to LED-03, LED-05, LED-06, MAI-01 to MAI-11 | `src/modules/mail/**`, `features/comms/inbox/**`, a new `features/sales/lead-mails.tsx` |
| Lead | reviews every PR, tests it, keeps the tracker; CST-10, LED-04, CLN | tracker |

`lead-360.tsx` belongs to the Sales chat first. The Mail chat adds its tab and subject there once Sales has merged CST-01 and LED-07. OPS-01 and OPS-02 follow the Ports chat's change to the same table.

## 5. Pull requests

Each PR is small, names its tracker rows, moves its Help Center chapter with it, and is queued to merge on green. The lead chat tests it once deployed.

| Order | Title | Rows |
|---|---|---|
| S1 | `fix(sales): Request Costing keeps what was typed and never goes to nobody` | CST-01, CST-03, CST-06 |
| S2 | `feat(costing): everyone concerned is told, with the papers and the right details` | CST-02, CST-04, CST-05, LED-07 |
| S3 | `feat(mail): formal greeting and a better top on client emails` | EML-01, EML-02, EML-03 |
| S4 | `feat(numbering): two-digit year, joined code, renumber past codes` | NUM-01, NUM-02 |
| S5 | `fix(ui): forms keep what was typed after a refresh` | APP-01, APP-02 |
| S6 | `fix(operations): file fields the same in TEST and LIVE; request stage follows the work` | OPS-01, OPS-02, LED-08 |
| M1 | `fix(mail): an email written from a lead stays on the lead` | LED-01, LED-05 |
| M2 | `fix(mail): receivers, open folder, Outbox, mailbox names, signature` | MAI-01, MAI-04 to MAI-07 |
| M3 | `feat(mail): filter by mentioned, arrange by` | MAI-02, MAI-03 |
| M4 | `feat(mail): mail finds its lead, and the lead shows its mail` | LED-02, LED-03, LED-06 |
| M5 | `feat(mail): write from what was dictated; summary with next action` | MAI-08, MAI-11 |
| M6 | `feat(mail): 48-hour reminder; search by client, request or container` | MAI-09, MAI-10 |

The Quote and Ports chats cut their own.

---

## 6. Rules that apply to every PR here

- The project's own rules in `CLAUDE.md` come first: dates day-first, no em dash, no native dialogs, tokens for colour, Title Case chrome, French beside English, access asked before a link is offered.
- A migration changes structure and defaults. It does not change a tenant's business data (codes, charges, threads): that is a separate run, counted in TEST, then done on LIVE after the owner's yes.
- Nothing is sent to a client, prospect or colleague while testing. TEST never emails outside.
- Reads on the lead and in the mailbox are enforced on the server, not only hidden on screen.
- No client, employee or tenant detail in code, tests, fixtures, commits or PRs.
- A module whose reads or writes change updates its `.ai.js` manifest and its search file.

## 7. Test plan (minimum)

- Request Costing: type a note and pick a colleague, refetch the lead, refocus the window: all kept, and the saved request carries the colleague.
- With nobody able to price: the form says so before sending; the server refuses an unassigned request nobody can take.
- Two colleagues on a request: one bell and one chat message each at the start, the same when it comes back; the sender is not told of their own act.
- An email sent from a lead carries `entity_ref` through the queue to the thread; a reply keeps it.
- Matching: one known address attaches; an address on two leads is offered, not attached; Undo is final for that thread.
- Lead mail access: a user without the mailbox reads and gets 403 on reply; a user without the lead gets nothing.
- Arrange By: order holds across pages; switching folder keeps the choice.
- Numbering: `CL26-001` in the first number of 2026, `CL27-001` in the first of 2027; renumbering refuses a code on an issued paper.
- Emails: English and French, client and staff, in Gmail and Outlook widths, light and dark.
- Quotation: a family that mixes both natures prints one line and its VAT equals the sum of its charges.

## 8. Changes to LIVE data (each needs the owner's yes at the time)

- Attach past mail to leads and clients (LED-04), after a counted run in TEST.
- Renumber the existing client codes (NUM-03), from the new button.
- Link the new staff transport charge to every service (CST-10). Agreed on 23/12/2026; runs once CST-09 is live.
- Freight charges moved from disbursement to sale (QUO-03), once the VAT rates are confirmed (QUO-08): `node scripts/ops/freight-own-sale.js --slug=<tenant>` counts, and writes only with `--apply` and the VAT code of each freight.
- Role grants (ACC-01, ACC-02), as each training is published.

Done before this guide: the two test companies created during the review were removed from LIVE on 23/12/2026, after a rehearsal on a copy.

## 9. Not blockers

- Prospecting templates (MAI-12).
- A no-reply sending address (EML-04).
- Training videos and articles for Engage, Fulfil and Transact, which decide when each role gets its access.
