# Year-end review: engineering guide

**Status:** locked decisions, ready to build. **No application code in this document.**
**Date:** 26/12/2026
**Source:** the tenant review held on 25/12/2026 (two full transcripts, read line by line), the code at `main` (`2b1b52cc1`), read-only checks of LIVE and the servers, and 27 questions answered by the owner on 26/12/2026.
**Goal:** everything a client or the books can see is right before 01/01/2027.
**Scope:** transit order, delivery note, milestones, client portal, mail, signing, languages of papers, invoices and money out, people, operations files.

The tracker that drives this work stays outside the repository because it holds tenant data. Every row here carries its tracker ID (`TRO-01`, `MLB-02`, ...), so a PR can name the rows it closes. This guide never names a tenant, a client, a supplier or an employee.

**This is a SaaS.** Each rule below is for every company on the platform. What one company prefers is a setting, never a line of code.

---

## 1. Locked decisions

| No | Decision | Rows |
|---|---|---|
| D1 | The transit order, the delivery note and the milestones each have their own chat. The delivery note starts when the transit order is done, and reuses its base. | TRO, DEL, MST |
| D2 | These three screens step down from enterprise grade. They are for people who are not used to software: one clear next step at a time, with structure, clarity and room to adapt. | TRO-01, DEL-01, MST-01 |
| D3 | The number comes with the approval. Nobody clicks to get it. | TRO-02, DEL-02 |
| D4 | A signed paper is locked, whatever its type. A correction is a new version that both sides sign again, and the old one shows as replaced. | SIG-01 |
| D5 | Any kind of paper, internal ones too, carries the check code once it is signed. A draft never does. | SIG-08 |
| D6 | The language of papers is set per company in the admin console, for four families: Official, Staff, Business, Internal. Each is English, French or both. No exception per client, no choice for staff when there is one language. | LAN-01 |
| D7 | The email that carries a paper, and the page where it is signed, follow the paper's language. The website and the client portal have a switch of their own. | LAN-02, LAN-03 |
| D8 | Three styles of email subject for everybody. A company picks one in Settings. | LAN-04 |
| D9 | One invoice system. The accepted quotation prints as a pro forma; the deposit invoice is made by the app when the money arrives; the final invoice shows the real amounts, takes the deposits off at the bottom, quotes their numbers in its notes and claims the balance. It is not compared line by line with the quotation. | BIL-01, BIL-02 |
| D10 | A deposit covers disbursements first, then services. VAT is due when money for services arrives, even if the work is not finished. The papers say what the deposit covers. | BIL-03 |
| D11 | Paying for a client before the deposit arrives is a normal way of working: no warning, no block. | none |
| D12 | A supplier invoice belongs to a purchase order. A small cost paid at once is a payment request with its receipt. A bill to pay later without an order is a supplier invoice with a reason, so the debt and its due date show. | BIL-06 |
| D13 | Every operations file has a Supporting Documents tab. The final invoice package comes later and is built on it. | BIL-04, BIL-05 |
| D14 | The attendance bonus is suggested by the app and confirmed by HR. Percentages and amount are the company's. Off until turned on. | PPL-04 |
| D15 | A person's name and email come from the employee record. A new work email becomes the sign-in email only when an administrator confirms it, and both addresses are told. | PPL-01, PPL-02 |
| D16 | In a list, the heading of an amount sits on the right, above the amounts. | PPL-11 |

---

## 2. Who builds what

Two chats never edit the same files. A chat that needs a file owned by another asks the lead chat.

| Part | Files it owns | Waits for | Migrations |
|---|---|---|---|
| 1 Transit Order | `operations/transit_order/**`, `operations/_shared/paper-*`, `features/operations/transit-order-*`, `paper-*`, `components/document-view.tsx` | the branch that redraws the order and the note | 15900 to 15909 |
| 2 Delivery Note | `operations/delivery_note/**`, `features/operations/delivery-note-*` | part 1 | 15910 to 15919 |
| 3 Milestones | `operations/milestone/**`, `features/operations/milestone*`, `committed-date*` | nothing | 15920 to 15929 |
| 4 Client portal and website | `src/modules/portal/**`, `client_application/**`, `public-web/**` except the signing page, `portal-access.tsx` | POR-01 only: the branch that changes the portal quotation | 15930 to 15939 |
| 5 Mail | `src/modules/mail/**`, `features/comms/inbox/**` | nothing | 15940 to 15949 |
| 6 Signing and signed papers | `src/services/signatures/**`, `vault/signature_*`, `document_verification*`, `features/public/sign-page.tsx`, the signature blocks in `services/documents/templates` | the same branch as part 1, for the signing page only | 15950 to 15959 |
| 7 Document language and subjects | `resolveDocLanguage`, the language switches, subject builder, `brand-logo.service.js`, the company page of `platform-console` | nothing; `paper-mail.js` is agreed with part 1 | 15960 to 15969 |
| 8 Invoices and money out | `src/modules/finance/**`, `procurement/**`, `costing/cash_request/**`, `features/finance/**`, `features/procurement/**` | the branch that changes payment requests and pro formas | 15970 to 15979 |
| 9 People, clients and daily fixes | `src/modules/hr/**`, Users, `features/hr/**`, `features/vault/documents.tsx`, `data-list.tsx`, `screen-overlay.tsx`, `src/modules/smartcomm/**` | nothing | 15980 to 15989 |
| 10 Operations file and customs | `operations/operations_file/**`, `geo_place*`, `dossier-form*`, `field-options-dialog.tsx`, the new customs procedures library | FIL-01 only: the first PR of part 1 | 15990 to 15999 |

**Order.** MLB-01 and MLB-02 first: a file attached in the mail composer does not leave with the email. Then the portal rows. Parts 1 and 3 study and ask their questions at the same time. Part 2 follows part 1.

**How a chat works.**

1. Read this guide, `CLAUDE.md`, and the guide of the area (`SIGNATURE_ENGINEERING_GUIDE.md`, `SMART_MAIL_ENGINEERING_GUIDE.md`, `RECONCILIATION_ENGINEERING_GUIDE.md`, `OHADA_KB.md`).
2. Parts 1, 2 and 3: walk the screen in TEST from start to end, draw the leanest flow, ask the owner 4 questions with a recommended answer first, then build.
3. Small PRs, each naming its rows, each with its test and its Help Center chapter. Queue each to merge on green.
4. Report the PR number to the lead chat. A row is done when the lead chat has checked it on LIVE, not when it is merged.

---

## 3. Part 1: Transit Order

**The story.** Someone opens the order from the operations file. It is already filled. They check it and ask for approval. The approval gives the number. They press one button to send it: the client gets one email, in the right conversation, with the PDF and a link to sign. Both sides sign. The order is then locked and shows Signed.

**The screen.** Four steps across the top: Prepare, Approve, Send and Sign, Signed. One main button, which is always the next step. Everything else sits behind three dots: print, record a paper signature, cancel, history. One send window, whichever button opens it.

**Questions the chat should settle with the owner:** who signs first; whether our signature is asked before the email leaves; what stays visible beside the main button; what happens when the client refuses.

| Row | Size | Build | Today | Where | Done when |
|---|---|---|---|---|---|
| TRO-01 (P0) | L | Make the screen lean: one clear next step at a time, everything else behind three dots | Up to 9 actions, shown or hidden by status. Signing by us and Ask Several People to Sign sit inside a menu and appear only after the number is issued. | `client/src/features/operations/transit-order-360.tsx`, `transit-order-actions.tsx`, `use-paper-approval.ts` | Someone who has never seen the screen takes an order from draft to signed by both sides without help. The owner approves the screen in TEST. |
| TRO-02 (P0) | M | Give the number by itself when the order is approved | The number is given only by Issue. Approval changes the approval mark and nothing else, so an approved order still says Draft. | `src/modules/operations/transit_order/transit_order.service.js` (issue), `src/modules/operations/_shared/paper-approval.js` (approvedByChain) | Approving gives the number and the status Issued in one step, also when no approval chain exists. A number is kept after a later change and never used twice. |
| TRO-03 (P0) | M | One send window for the order, opened from every Send button | Send on the document page opens the normal mail composer. That one never marks the order as sent and cannot link the mail to it. Send to Client on the order itself does both. | `client/src/components/document-view.tsx`, `src/modules/operations/_shared/paper-send.js`, `src/modules/mail/binding/binding.service.js:19` (LINKABLE) | Whichever Send is used, the order shows Sent, to whom and when, without a refresh, and the mail appears on the order. |
| TRO-04 (P0) | S | Send a link to view and sign, with the PDF beside it | Exists for the transit order in Send to Client (Ask Them to Sign Online, on by default). Missing from the document page. | `client/src/features/operations/paper-send-dialog.tsx`, `src/modules/operations/_shared/paper-mail.js` (awaitsSignature) | Every transit order email carries the button to view and sign, and the PDF really attached (MLB-01). |
| TRO-05 (P0) | M | Sign and Send for Signature easy to find, for both sides | Both exist but only in the menu, only once numbered, and only for people with the right on signatures. | `client/src/features/operations/transit-order-actions.tsx:137`, `client/src/components/document-view.tsx` | From approval on, Sign and Send for Signature are visible on the order and on its document page. One email leaves, not two. |
| TRO-06 | S | Other lets you type the name of the paper | The server already accepts the text; the form never asks for it and the PDF does not print it. | `client/src/features/operations/transit-order-form.tsx:153,453`, `transit_order.rules.js:118`, `transit-order-document.js` | A box opens when Other is ticked, the name is required, and it prints on the order. |
| TRO-07 | M | Send inside an existing email conversation | The mail engine can already reply inside a conversation. The send window never offers it, and Send to Client uses the system mailer, which cannot. | `src/modules/mail/mail/outbox.service.js` (email_thread_id), `client/src/features/operations/paper-send-dialog.tsx` | The window suggests the latest conversations with that client and has a search. The email lands in the chosen one, for the client too. |
| TRO-08 | S | Keep the paper way: print, sign by hand, upload the scan | Record Client Signature exists. | `client/src/features/operations/signed-copy-field.tsx` | Tested in TEST from print to scan; the order then shows Signed, on paper. |

## 4. Part 2: Delivery Note

**The story.** The note comes from the operations file with its containers. The driver leaves with a paper copy or a link. The person receiving the goods writes remarks if needed, then signs, on the phone or on paper. The file shows it at once.

**Decided by the owner on 26 December:** DEL-08 to DEL-10 below. The client's signature is what lowers Containers Left, so it means Delivered for the containers on that note.

**Questions the chat should settle with the owner:** whether the driver signs; which year the number carries when the delivery is next year; who may add remarks after the signature.

| Row | Size | Build | Today | Where | Done when |
|---|---|---|---|---|---|
| DEL-01 (P0) | L | Rebuild the screen on the transit order's new foundation | The two screens share most of their parts already. | `client/src/features/operations/delivery-note-360.tsx`, `delivery-note-actions.tsx` | Same buttons, in the same places, as the transit order. The owner approves the screen in TEST. |
| DEL-02 (P0) | S | Give the number by itself when the note is approved | Same cause as TRO-02. The number also takes the year of the delivery date: a note made in December for 3 January is numbered 2027. | `src/modules/operations/delivery_note/delivery_note.service.js` | Number at approval. The year in it is the year it was issued. |
| DEL-03 (P0) | M | Show that it is signed, on the page and in the list | Proven: signed at 21:45 and 21:48, status unchanged. When all signatures are in, the app updates only contracts and transit orders. | `src/modules/vault/signature_request/signature_request.service.js` (ON_COMPLETE) | Signed, by whom and when, on the note, in the list and on the operations file, without a refresh. |
| DEL-04 | S | The page updates at once after an approval | The page keeps its copy for 30 seconds and an approval does not tell it to reload. | `client/src/features/operations/delivery-note-360.tsx:263`, `client/src/lib/open-in-app.ts` (refreshFor), `use-decide-approval.tsx` | Approve, and the page shows Approved with its number within a second. Same for the transit order. |
| DEL-05 | M | The client can write comments before signing | Missing online. On paper it exists: Confirm Delivery takes who, when, the remarks and the scan. | `src/modules/vault/signature_public`, `client/src/features/public/sign-page.tsx` | Remarks typed on the signing page are saved with the signature and print on the note. |
| DEL-06 | S | A container number typed on the note is also saved on the file | The file's containers can already be ticked. A number typed only on the note stays there. | `client/src/features/operations/delivery-note-form.tsx` | Typing a new number offers to add it to the file. |
| DEL-07 | S | Printable, for the driver, with the scan at Confirm Delivery | Exists. | `client/src/features/operations/delivery-note-actions.tsx` | Tested in TEST from print to scan. |
| DEL-08 | L | One note per delivery, several notes per file | The screen can already tick containers, and `deliveryProgress()` in `delivery_note.rules.js` already counts what is delivered, on the road and left. | `src/modules/operations/delivery_note/delivery_note.rules.js`, `delivery_note.service.js`, `client/src/features/operations/delivery-note-form.tsx` | The containers of this delivery are ticked on the note; the others wait for another note, on another date. Containers Left goes down when the client signs, and its label and its number always agree. |
| DEL-09 | M | Issuing a note fills the port exit date | The date is typed by hand on the file. | `delivery_note.service.js`, the file's containers | Issuing the note fills Left Port for the containers ticked on it, and operations can correct it. Operations enters Empty Returned by hand. Free days and extra charges are counted from these dates. |
| DEL-10 | M | A consolidated note for the whole file | Nothing like it exists. | `delivery_note.service.js`, a new paper in `src/services/documents/templates` | Offered when Containers Left reaches 0. It is a summary and carries no signature: each container, its note, its date and who signed, with the single notes folding open inside it. |

## 5. Part 3: Milestones

**The story.** The stages read like a short list. Each has one button, Start or Complete, and a small Note. The person can move, add or take off a stage on this file, like rows in a worksheet, and the percentages follow. A date the app worked out reads Estimated. Only what is really late is marked late, in plain words.

**Questions the chat should settle with the owner:** how a stage taken off is recorded; the delay for the empty container, inside and outside the country; what a promise of 48 hours does to the plan; what the client sees of an estimate.

| Row | Size | Build | Today | Where | Done when |
|---|---|---|---|---|---|
| MST-01 (P0) | M | One main button (Start, Complete), a small Note button, the rest behind three dots | Confirmed. | `client/src/features/operations/milestones.tsx`, `milestone-dialogs.tsx` | Each stage shows one main button and Note. The owner approves the screen in TEST. |
| MST-02 (P0) | L | Move a stage up or down, add before or after, take one off this file | Adding before or after exists. Moving, removing and changing a duration do not. The limit is 15 stages and Sea Import already has 14. | `src/modules/operations/milestone/milestone.service.js:40`, `client/src/features/operations/milestone-chain.tsx` | Move, add and remove work on one file without touching the model. Percentages always total 100. |
| MST-03 | S | Say Estimated for a date the app worked out by itself | It is a default from the usual duration of the service. The portal shows those dates as expected. | `src/modules/operations/milestone/milestone.service.js:99,980`, `client/src/features/operations/committed-date.tsx:511` | A date nobody entered reads Estimated, for us and for the client. Promised is used only for a date a person set. |
| MST-04 | S | Mark only the stage that is really late, in clear words | One late end date marks every open stage. | `src/modules/operations/milestone/schedule.js:227,433` | Only the stages that cause the delay are marked. The words say what is late and by how much. |
| MST-05 | L | A short promise (42 to 48 hours) can be planned without failing by itself | Sea Import needs at least 86 working hours by design, so a 48-hour promise always fails. | `src/modules/operations/milestone/schedule.js:465` | A file promised in 48 hours gets a plan that fits 48 hours, and each stage's time can be changed on that file. |
| MST-06 | M | Return date of the empty container follows the delivery, by zone | Proven: the delivery moved from 15 to 3 January and the empty return stayed at 18 January. Dates after the delivery are never pulled earlier. | `src/modules/operations/milestone/schedule.js:465` | Change the delivery and the empty return moves with it. The delay per zone is a setting, and can be changed on one file. |
| MST-07 | S | Show forecast to client: the tick shows the real setting | It looks ticked when it was never set, and is in fact off. | `client/src/features/operations/milestone-policy-form.tsx:371` | The box matches what the client sees. |
| MST-08 | S | Simpler words in the client's milestone notices | Not rewritten yet. | `src/modules/operations/milestone` (mails and notices) | The owner reads the 5 usual notices and approves them. |
| MST-09 | M | Promised against delivered, and the time each stage takes | Delay Attribution and Where the Time Goes exist but count only late stages. Promised against delivered is missing. | `client/src/features/operations/milestone-attribution.tsx` | One screen: on time or late per file, average time per stage. It stays empty until real files exist, and says so. |

The public note shown on the client portal is row POR-12, in part 4.

## 6. Part 4: Client portal and website

A new client is about to receive the portal, so this part and MLB-01 go first.

| Row | Size | Build | Today | Where | Done when |
|---|---|---|---|---|---|
| POR-01 (P0) | L | New Quote on the portal is the same step by step form as the website | Two different forms today. The server side needs work too. | `public-web/src/features/portal/screens/quotes.tsx`, `public-web/src/components/site/quote-wizard.tsx`, `src/modules/portal/portal_quotation` | The portal uses the website's form, already filled with the client's details. The request arrives as a quote request of that client. |
| POR-02 (P0) | S | Unread count goes back to 0 after reading | Proven: the read time is saved a fraction of a second too early, so the last message always counts as unread. | `public-web/src/features/portal/screens/chat.tsx:407`, `src/modules/portal/portal_chat.repo.js:61,193` | Open the conversation and the count is 0, also after a refresh. |
| POR-03 | S | Same count, on our side | The count was right. Reading a conversation, or answering it, never cleared the reader's own bell notices about it. | `client/src/features/comms` (client inbox), `src/modules/portal/portal_chat.repo.js` | Reading a conversation clears its count and its bell notice. |
| POR-04 (P0) | S | Edit a portal login (name, email) and resend the invitation | Confirmed: the screen has no Edit. | `client/src/features/portal/portal-access.tsx`, `client/src/features/portal/client-portal-people.tsx`, `src/modules/portal/portal_admin.service.js` | Edit sits beside Resend. A missing name is asked in the same window. |
| POR-05 (P0) | S | Approval creates the portal login with the signatory's name and sends the invitation | Proven: the job that sends it was refused, because its id held more than the colons BullMQ accepts. Job ids go through `safeJobId`. | `src/jobs/queue-producer.js`, `src/modules/master/client_application/client_application.service.js` | Approve an application and the client gets the invitation with their name. |
| POR-06 | S | Dear Peter when we have the first name | The first name is available. | `src/modules/portal_auth/portal_auth.service.js` (accessMail) | Portal and account emails open with the first name when known. |
| POR-07 | S | Clicking a service moves to the next step by itself | Not when moving with the keyboard arrows, or a keyboard user could never pass the first choice. | `public-web/src/components/site/quote-wizard.tsx:591` | Click a service, the next step opens. Back shows the choice. |
| POR-08 | S | Remove the words about 10 minutes | In 4 places of the form and in one email. | `public-web/src/lib/account-opening-copy.ts:35,86,140,190`, `client_application.mail.js:338` | The words are gone in English and French. |
| POR-09 | S | The example tax number starts with M, for a company | Confirmed. | `packages/shared/data/countries.js:480` | The example shown to companies starts with M. |
| POR-10 | S | Draft becomes Standard page for a page never changed | They are online: visitors see the built-in page. The word is misleading. | `client/src/features/settings/website-pages.tsx:110` | The list says what the visitor sees. |
| POR-12 (P0) | S | A public note shows on the client portal, also while the stage is open | Proven: the note is saved, but the portal never reads it. Only the public tracking page does. | `src/modules/portal/portal.repo.js:386` (public_progress_note) | A public note appears on the portal as soon as it is saved, and disappears when made private. |
| POR-13 | S | The emails of an application leave at once | The same refused job id as POR-05, so they waited until someone touched the application. Two other jobs were refused the same way: reading a scanned signature by itself, and scoring a CV. | `src/modules/master/client_application/client_application.service.js` | They leave within a minute, or the screen says they did not. |

## 7. Part 5: Mail

**MLB-01.** `flushOne` hands the adapter the recipients, subject, body and headers, and no attachment. The ids are in the queued payload and nothing reads them. The IMAP adapter already accepts attachments; Gmail and Microsoft Graph need them built (multipart message; upload session above 3 MB). Read the bytes before the send, and fail the send with a clear message when a file cannot be read: an email must never leave without what its writer attached. Inline pictures follow the same path. Test each adapter with a real file, and one with a missing file.

**MLB-02.** `setBodyText` sets the content without telling the editor's listeners, so the composer posts an empty body. Read the editor itself at send time.

| Row | Size | Build | Today | Where | Done when |
|---|---|---|---|---|---|
| MLB-01 (P0) | M | Attached files really leave with the email | Proven, and wider than the transit order: every file attached in the app's mail composer has been dropped since August. The sender sees it as attached. 9 emails really left without their file since August, none to a client. It also touches Send on the document page, for 10 kinds of papers. The buttons with their own sender attach correctly: Send to Client on the record, Send Payslips, contracts and invitations. | `src/modules/mail/mail/outbox.service.js:745` (flushOne passes no attachments), `gmail.provider.js:275`, `microsoftGraph.provider.js:144` | A file sent from each kind of mailbox arrives and opens. If a file cannot be read, the email does not leave and says why. A test covers it. |
| MLB-02 (P0) | S | Send works on a text the app prepared | The prepared text is shown but never handed over until you type one letter. | `client/src/features/comms/inbox/composer/index.tsx` (setBodyText), `outbox.service.js:375` | Open a prepared email and press Send: it leaves. |
| MLB-03 | M | Every mailbox as a folding group in the left column, no drop-down on a computer | Not built. Folders load for one mailbox at a time. | `client/src/features/comms/inbox/folder-rail.tsx:297-311`, `index.tsx:193` | All mailboxes you may open are listed, with their unread counts. The phone keeps its drop-down. |
| MLB-04 | M | One button for the unread mail of every address | The server is almost ready for it. | `src/modules/mail/mail/thread.repo.js:231-309` | All Unread lists them with their address, and a reply uses that address. |
| MLB-05 | M | Show progress and go faster | It did finish, in 68 seconds for 10 emails. It reconnects for each email, one at a time, and shows only a spinner. | `src/modules/mail/certified_copy/certified_copy.service.js` | Shows 4 of 10, and 10 emails take under 20 seconds. A failure says so. |
| MLB-06 | S | A switch per company for the automatic AI summary | It runs on 5 messages or more, or a long email, for any sender, not only clients. No switch exists. | `client/src/features/comms/inbox/thread-view.tsx:628,1015` | Settings has the switch, on by default. Off means a summary only when someone asks for it. |
| MLB-07 | S | Email the person when Praxis answers their ticket | The notice in the app and on the phone works. The email is off by default. | `src/shared/notifications/notification-email-default.js:63`, `support.service.js:219` | An answer also sends an email, unless the person turns it off. |
| MLB-08 | S | An empty email says No text | No mail is lost: 34 rows are 18 emails held in 4 mailboxes, and the empty ones are real empty drafts in Trash. | `client/src/features/comms/inbox/thread-view.tsx` | An empty message reads No text in place of a blank. |

## 8. Part 6: Signing and signed papers

`SIG-01`, `SIG-02` and `SIG-03` are one piece of work for the 14 types that can be signed.

- A live signature, or an open request for one, refuses every edit on the server.
- Correct This Paper makes the next version, linked to the one it replaces. Requests still open on the old version are cancelled, and its check page says it was replaced and when.
- The signed payload gets a new version that covers every printed field. Older signatures keep being checked with the version they were made with.
- The final PDF is filed when the last person signs. Its bytes and its hash are written once. View, print and send use that file. Papers signed before get theirs filed by a counted, repeatable script.

**The signing link** uses the company's public website, as the check page already does (`verify-link.js`). A company without a website uses the platform's public address. The staff address keeps working for links already sent, and the lock screen never covers a public route.

| Row | Size | Build | Today | Where | Done when |
|---|---|---|---|---|---|
| SIG-01 (P0) | L | A signed paper is locked. A correction makes a new version that both sides sign | Some fields stay open after signature by design. | `src/modules/operations/transit_order/transit_order.rules.js` (POST_ISSUE_EDITABLE_FIELDS), all 14 paper types that can be signed | No field of a signed paper can be changed. Correct This Paper makes version 2; version 1 shows as replaced on the check page. |
| SIG-02 (P0) | L | The check page covers everything that is printed | The signed payload lists chosen fields. It must list every printed one, as a new payload version. | `src/services/signatures/canonical.js`, `src/modules/documents/template/template.service.js:2070-2131`, `document_verification.service.js` | Everything printed is covered. The signed PDF is stored once, never overwritten, and is the one shown and printed. |
| SIG-03 | M | The signed PDF is filed by itself | Nothing files the PDF when a client signs online. | `src/modules/vault/signature_public` (complete), `src/services/documents/generate.js` | Once the last person signs, the PDF is in the Library and the message is gone, also for papers signed before. |
| SIG-04 (P0) | L | The link opens on the company's public website, never on the staff app | The link always uses the staff address, and the staff lock screen covers that page too. The website has the check page but no signing page: it answers 404. | `src/modules/vault/signature_request/signature_request.controller.js:22,31`, `client/src/app/app.tsx:578,631`, `public-web/src/app/router.tsx:365` | A client opens the link in Chrome, Edge, Opera and Safari and signs with no login. Old links still work. |
| SIG-05 (P0) | S | Uploading a picture of a signature no longer gives a blank page | Not reproduced yet. Most likely the page is scrolled off screen by the hidden upload box. | `client/src/components/ui/image-upload.tsx:335`, `client/src/features/public/public-page.tsx:13` | Reproduced first, then fixed: upload, see the picture, sign, on a computer and a phone. |
| SIG-06 | S | Ways to sign that are not available are hidden | Shown on purpose today. | `client/src/features/vault/signature-cards.tsx`, `sign-page.tsx` | Only usable ways are on the page. |
| SIG-07 | M | Both blocks keep fixed, equal places | Each block lays itself out alone. Ours grows with the company stamp, theirs does not. | `src/services/documents/templates/transit-order-document.js:141`, `sheet.js:520`, `kit.js:904` | Same lines at the same height, signed or not, stamp or not, on every paper. |
| SIG-08 | M | Every signed paper carries a code, internal papers too. A draft never does | Done (29/12/2026). Every paper with a box for our signature can carry one. Whoever approves a paper last signs it in the same press. Credit notes, bank letters and payment reminders have no effect until they are approved; receipts, goods received, counts, trips and repairs count at once and print NOT APPROVED until then; a deposit invoice, a cash advance and a procedure are signed on their own page. Numbering & Signatures says which boxes each paper shows, one tick per box. Our copy of a supplier's invoice is not ours to sign. | `src/services/signatures/record-papers.js`, `src/modules/vault/document_signature/approver-signs.js`, `packages/shared/rules/paper-boxes.js` | Any paper that is signed prints a working code. An unsigned one prints none. |
| SIG-09 | S | The list of our own signatories loads | The server log has the fault 3 times during the meeting: internal signatories could not be listed. | `src/modules/vault/signature_request` (candidates) | The fault no longer appears in the log and our signatories are offered. |

## 9. Part 7: Document language and email subjects

**Families.**

| Family | Papers |
|---|---|
| Official | Financial statements, tax returns, social security returns |
| Staff | Employment contracts, payslips, salary advance agreements |
| Business | Quotation, pro forma, invoices, credit note, receipt, purchase order, transit order, delivery note, account opening, client and supplier statements, reminders |
| Internal | Costing, payment request, cash receipt, purchase request, goods received, work order, trip sheet, stock count, procedures |

Every document type names its family in the registry, and a test fails when one does not. The console stores, per company and per family, the languages allowed. `resolveDocLanguage` is the only place that decides. With one language, all five language buttons disappear. With both, today's behaviour stays. A paper already issued keeps the language it was issued in.

**Subject styles.** One builder takes the kind of paper, its number and what is asked, and nothing else writes a subject.

| Style | Example |
|---|---|
| Slashes | Transit order // ABC-TRO-2027-0001 // Signature required |
| Sentence | Transit order ABC-TRO-2027-0001: signature required |
| Action first | [Signature required] Transit order ABC-TRO-2027-0001 |

| Row | Size | Build | Today | Where | Done when |
|---|---|---|---|---|---|
| LAN-01 (P0) | L | Choose the language of each family of papers: English, French or both | Today staff choose the language on 5 different buttons. The company's own default is only a suggestion. | `src/modules/documents/template/template.service.js:288` (resolveDocLanguage), platform-console, `src/modules/platform` | Four families: Official, Staff, Business, Internal. Nothing is fixed in the code. With one language, the choice disappears from every screen. |
| LAN-02 (P0) | M | The email and the signing page follow the language of their paper | With no language on the client, the signing page falls back to French. | `src/modules/vault/signature_public/signature_public.service.js` (resolve), `signature_request.mail.js:137` | An English-only company sends no French email or signing page. |
| LAN-03 | M | A separate switch for the website and the client portal | No such switch. | platform-console, public-web | The switch works for English, French or both, apart from the papers. |
| LAN-04 | M | Three clear styles of email subject to choose from | Subjects are written in 6 different places. | `src/services/documents/templates/registry.js`, `src/modules/operations/_shared/paper-mail.js:179`, `signature_request.mail.js`, `quotation.mail.js`, `payslip.mail.js`, `hr_contract.sign.js` | One place builds every subject. A small screen in Settings shows the 3 styles with an example. |
| LAN-05 | S | One clear rule for which logo prints | The company record has its own logo, which wins over the one in Appearance. The two screens do not say so. | `src/services/brand-logo.service.js:94`, `template.service.js:127` | Both screens show which logo prints, with a button to use the main one. |

## 10. Part 8: Invoices and money out

**The flow.** Accepted quotation, printed as a pro forma (no entry in the books). Money received: a deposit invoice with its own number. Work finished: the final invoice with the real amounts, the deposits taken off at the bottom, the balance to pay. One list shows, for each file, what was billed, received and left.

**VAT on a deposit (BIL-03).** The rule comes from the regional VAT directive: services are taxed when the price, a deposit or an advance is received (article 13); disbursements repaid at their exact amount are outside VAT (article 16); VAT written on an invoice must be paid over (article 13); a deposit that carries VAT needs an invoice (article 35). The tax administration's own sheet agrees.

Example: 8,000,000 of disbursements, 2,000,000 of services, 385,000 of VAT.

| Received | Covers | VAT that month |
|---|---|---|
| 5,192,500 (50%) | disbursements only | 0 |
| 9,000,000 | 8,000,000 of disbursements, then 1,000,000 of services with their VAT | 161,426 |
| 10,385,000 (100%) | everything | 385,000 |

Proposed entries, for the accountant to confirm in writing before LIVE: on receipt, Dr treasury, Cr 4191 for the amount without VAT, Cr 4432 for the VAT of the services part. On the final invoice, the VAT already declared is taken off. No text says how a mixed deposit is shared, so the order (disbursements first) is part of what the accountant confirms, and it is written on the pro forma and on the deposit invoice.

A supplier's VAT on a disbursement is never ours. It stays inside the amount paid for the client, as today.

**Money out.** No money leaves without a payment request. Record Payment on a purchase order is the last way around it.

| Row | Size | Build | Today | Where | Done when |
|---|---|---|---|---|---|
| BIL-01 (P0) | L | One invoice system: pro forma, deposit invoice, final invoice, credit note | Built (29/12/2026). The accepted quotation prints as a pro forma. A deposit is asked with a deposit invoice, and its receipt is made when the money arrives. Invoices has a By File view: accepted quotation, billed, received, left to pay, paid ahead. A file can have several invoices. | `src/modules/finance/deposit_invoice`, `src/modules/finance/final_invoice/final_invoice.by-file.repo.js`, `client/src/features/finance` | The accepted quotation prints as a pro forma. When money arrives, the app makes the deposit invoice. One list shows billed, received and left. |
| BIL-02 (P0) | M | Real amounts, deposits taken off at the bottom, their invoice numbers in the notes | Built (28/12/2026). The invoice lists each deposit with its number and amount, then Still to Pay. Left: saving still compares the lines with the quotation and asks for the approver's reason. A deposit that is reversed, that arrives after the invoice, or whose invoice is credited and made again is not counted right yet. | `src/modules/finance/final_invoice/final_invoice.repo.js` (`openAdvances`), `src/modules/finance/credit_note` | The invoice lists each deposit invoice with its number and amount, then the balance. No line by line comparison with the quotation. |
| BIL-03 (P0) | M | A deposit covers the disbursements first. VAT is declared when money for our services arrives | Built as a setting per company, off by default (28/12/2026). On, a deposit pays the disbursements first and VAT is booked on the part that pays our services. It stays off until the accountant confirms the example in writing. | `src/modules/finance/proforma/deposit-vat.js` | 50% that covers only duties: no VAT. 100% paid: the VAT on our services is in that month's return. The papers say what the deposit covers. |
| BIL-04 | M | A tab with every supporting PDF of the file, ready for the invoice package | Done (29/12/2026). The file has a Supporting Documents tab of its own: every proof of a cost (reconciliation sheet, paid payment requests, cash advances, costs, bills added on an invoice), once each, under its cost line and in the order of the budget; what is on no line comes last. Download All gives one ZIP, each document named after its line. A document the reader may not open is listed, without a preview, and named in the ZIP as left out. The bill of lading and the customs papers stay in Documents. | `src/modules/operations/operations_file/operations_file.supporting.js`, `client/src/features/operations/file-supporting-documents.tsx` | The tab groups the PDFs by cost line and downloads them together. |
| BIL-05 | L | The final invoice goes out with its supporting bills in one package | Built. Each invoice has a Supporting Bills tab beside it: its charges, the bills that prove each one with their amount and a note for the client, and what does not agree yet. An invoice cannot be submitted until the bills of every charge the client repays come to its amount, or somebody wrote why there is no bill. Its approver approves both. Bills changed after that go back for approval on a chain of their own (`invoice_package.submitted`, Executive by default). One Send then emails one PDF (invoice, tick-back list, bills), shares the same on the portal and keeps the exact file. No final invoice exists before the file's reconciliation is settled. | `src/modules/finance/invoice_package`, `src/services/pdf-join.js`, `src/services/documents/templates/invoice-bills-document.js`, `src/modules/portal/invoice_bundle.service.js`, `client/src/features/finance/supporting-bills.tsx`, migration 16041 | One PDF: the invoice, the list of its charges and bills, then each bill in the order of the invoice. A damaged or missing file is named and stops it. |
| BIL-06 (P0) | M | Choose the purchase order. A bill to pay later without an order needs a reason | Built (28/12/2026). The form asks for the order first and fills the supplier, the file and the lines from it. Without an order it asks why, and the due date is required. | `client/src/features/procurement/supplier-invoice-form.tsx`, `src/modules/procurement/supplier_invoice` | The form asks for the order first. Without one, it asks why (rent, shipping line on credit), and the debt shows with its due date. |
| BIL-07 (P0) | S | Compare the order and the invoice on the same basis | Built (28/12/2026). Order and invoice are compared on the same basis. Left: several part invoices never match their order, because each one is compared with the whole order. | `src/modules/procurement/supplier_invoice/supplier_invoice.rules.js` | An invoice equal to its order matches, with and without VAT. |
| BIL-08 (P0) | S | Record Payment goes through a payment request | Built (28/12/2026). The button opens a payment request already filled, and only a paid request marks the order paid. Left: what was asked on the order's invoice is not taken off what the order offers. | `src/modules/procurement/order-money.js`, `client/src/features/procurement/purchase-orders.tsx` | The button opens a payment request already filled. |
| BIL-09 | M | Salaries, supplier invoices and loans prepare their payment request by themselves | Done (29/12/2026). A supplier invoice raises its request when its last approval puts it in the books, or when Post does where no chain decides; a payroll raises its own when it is validated. Each waits for approval with its due date shown, in the name of whoever entered or submitted the record, and nothing is approved or paid by itself. One approval makes one request: one made by hand counts, a refused one is not raised again by itself, nothing is asked when the order already paid the bill, and a refused one opens again only while no other request asks for the same money. A reversed bill or a cancelled payroll takes its unpaid request with it. Payables says Payment Requested instead of offering the button. Loans: an instalment, or a fee paid on its own, raises its request two days before it is due; when the bank takes it by itself, a person confirms the day. | `src/modules/costing/cash_request/cash_request.prepare.js`, `src/orchestration/handlers/supplier-invoice-posted-payment-request.js`, `src/modules/finance/debt/debt.request.js` | Approving a payroll, an invoice or an instalment creates its request, waiting for approval. |
| BIL-10 | M | For an order delivered to a client, the signed delivery note is the proof of receipt | Done (29/12/2026). A goods receipt can point to a delivery note of the order's file and opens it, when it is recorded or later. The note must be signed by the client, online or on paper, or confirmed by a message from them that is attached to it; anything less is refused, and so is a note of another file. Confirm Delivery now asks how the delivery was confirmed: the signed copy, the client's message, or no proof yet with the reason. Without a signature the note reads Delivered, Not Signed, on screen and in print, until the signed copy is added or the client signs online. Goods with a note do not go to our warehouse. A note delivered before this, without its copy, needs the copy before a receipt can point to it. | `packages/shared/rules/delivery-proof.js`, `src/modules/operations/delivery_note`, `src/modules/procurement/goods_received`, `client/src/features/operations/delivery-proof.tsx` | The receipt can point to a signed delivery note and opens it. An unsigned one is refused. |
| BIL-11 | L | Rate per month or per year, simple or compound, linked to a file, easier repayments | Done, for every kind of credit: loans, credit lines, overdrafts, guarantees, leases and discounted bills, borrowed and lent. How each is booked: OHADA_KB §8.14 bis. Left out on purpose: tax on interest. | `src/modules/finance/debt`, `packages/shared/rules/loan.js`, `client/src/features/finance/financing` | The form says per month or per year, simple or compound, and shows the total to repay. Receiving the loan is booked. The people picked are reminded 7, 3 and 1 days before. |
| BIL-13 | M | An order paid first can still be received, and shows the request it came from | Done (29/12/2026). An order is received and paid in either order, whole or in parts, and closes when both are done. Each receipt starts at what is still to come and never goes past what was ordered; the order says Partly Received until the last one. An order nobody will deliver the rest of is closed with a reason. An order starts from its approved purchase request, which fills its items with what is still to order, or says why it has none: urgent, for a file, bought regularly, or another reason in words. One request can give several orders, and lists them. | `src/modules/procurement/order-goods.js`, `src/modules/procurement/purchase_order/purchase_order.service.js`, `client/src/features/procurement/purchase-order-form.tsx`, `client/src/features/procurement/goods-receipt-form.tsx` | Pay first or receive first, both work. The order names its request. |
| BIL-14 | M | The Shipment block of the costing on every client paper of a file: quotation, invoice, credit note, advance receipt, payment receipt, delivery note (owner, 26 December) | The costing and the transit order have it. Invoices and receipts print the file and the transport document only; the quotation prints nothing of the shipment. | `src/services/documents/templates/costing-document.js` (`shipmentFacts`) and the papers' own templates | One shared function, so the labels follow the service type. Each fact prints once. Facts are frozen when the paper is issued and stay outside the signed contents. A paper that covers several files shows no block. |

## 11. Part 9: People, clients and daily fixes

| Row | Size | Build | Today | Where | Done when |
|---|---|---|---|---|---|
| PPL-01 | M | A person's name and email come from the employee record | 3 people have a different name in Users than in HR. Nothing keeps them the same. | `src/modules/platform` or security (app_user.full_name), hr employee | Change a name in HR and it changes in Users and chat. A user with no employee record stays editable. |
| PPL-02 | S | Work email changed: an administrator confirms it for sign-in | Not built. | Users screen, `src/modules/security` | Users shows Work email changed with a button. The old and the new address both get a message. |
| PPL-03 | S | The tab updates after the base salary is changed | Confirmed: the tab is not reloaded. | `client/src/features/hr/employee-360.tsx:2037-2042` | Save, and the new amount shows. |
| PPL-04 | M | The app lists who earned the bonus and HR confirms | The parts exist (attendance figures, one-month pay lines). The bonus does not. | `src/modules/hr/attendance/attendance.analytics.js,` employee_earning | Each company sets the percentages and the amount. Off until turned on. HR ticks each name before payroll. |
| PPL-05 | S | An allowance for one month, not only every month | The form always makes it monthly. | `client/src/features/hr/employee-360.tsx:705-717` | The form asks: every month, or one month only. |
| PPL-06 | S | Click a photo to see it bigger | Photos are stored at 512 pixels, enough for a larger view. | `client/src/components/person-card.tsx:280` | Click opens the photo, in chat and on the person's card. |
| PPL-07 | M | One tax certificate, not two | Two required papers with two names: the platform's own and one added by the company. | party_document_type, `src/modules/master` | One paper, under its official name, asked in the form and counted once. |
| PPL-08 | S | The name shows as soon as it is saved | The message appears before the page reloads. | `client/src/features/masterdata` (client 360) | The name is there when the message appears. |
| PPL-09 | S | A deleted document leaves the preview | Confirmed: the page picks the deleted one again. | `client/src/features/vault/documents.tsx:450-453,505` | Delete, and the preview moves to the next or is empty. |
| PPL-10 | S | My Notes shows over the Meeting View | Confirmed: the meeting screen is drawn above the notes. | `client/src/features/dashboard/components/screen-overlay.tsx:77`, `notes-window.tsx:163` | Notes open and can be typed in during the Meeting View. |
| PPL-11 | S | The heading of an amount sits right above the amounts | Seen on heading on the left, number on the right. One shared fix covers about 77 columns. | `client/src/components/data-list.tsx:329` | Heading and amounts line up on the right, in every list. |
| PPL-12 | S | Later or Discard directly on the card | Discard is hidden inside Review. 2 summaries still wait on LIVE. | `client/src/features/comms` (pinned-call-summary.tsx) | The card can be put away in one click and found again in Calls. |
| PPL-13 | S | A call test that was closed no longer runs for ever | No time limit when the page is closed. | `src/modules/smartcomm/smartcomm.diagnostics.service.js:464-506` | After 15 minutes it says Not finished. |
| PPL-14 | S | Permission changed names the role | That role is Operations Officer. | `src/shared/events/emit.js:249`, `record-label.js` | The notice says Permission changed on Operations Officer, also in French. |
| PPL-15 | S | Warn when the icon picture is too small | The picture is 500 by 500; Chrome wants at least 512. | `client/src/features/settings` (appearance) | The upload says the size needed. |
| PPL-16 | M | Correct a message in German | Dropped by the owner (29/12/2026): it is not built. | none | none |
| PPL-17 | S | After deleting a draft contract, the page closes | Proven: the draft was deleted at 21:09:12, the page stayed open on it, and a second Delete at 21:09:25 answered that it does not exist. No contract was lost. | `client/src/features/hr/contract-page.tsx`, `src/modules/hr/hr_contract/hr_contract.controller.js:221` | Deleting goes back to the list, and the deleted draft is gone from it at once. |
| PPL-18 | S | Say which box is missing, and open it | Issuing was refused at 21:09:53 because Classification was empty. | `client/src/features/hr/contract-page.tsx` | The refusal names the box and takes you to it. |

## 12. Part 10: Operations file and customs

**The library.** One list of customs procedures per company, with a code, a name in English and French, and the services it applies to (all by default). It replaces the codes written in the form, the database check, the rules, the validator and the print. A person who may edit settings can add one from the field itself. A starter list ships with the product. No official published list was found for the first country, so the company's customs declarant confirms it.

| Row | Size | Build | Today | Where | Done when |
|---|---|---|---|---|---|
| FIL-01 (P0) | L | One library of customs procedures for every service, carried to the transit order | 5 codes are written in 7 places. A procedure added by hand to one service reaches the transit order as Other. | `migrations/tenant/0310_operations.sql:98`, `transit_order.rules.js:77-84`, `transit_order.validator.js:55`, `operations-api.ts:196`, `paper-words.ts:106`, `transit-order-document.js` | Add a procedure once and it is offered in every service, and prints with its own name on the transit order. |
| FIL-02 (P0) | S | An option just added can be used at once | A file keeps the version of the form it was started with, so an option published afterwards is refused. | `src/modules/operations/operations_file/operations_file.service.js:206,243,275` | A file not yet created always uses the latest form. |
| FIL-03 (P0) | S | The window always opens with the latest saved values | Confirmed, and dangerous: the window can save an old value back without anyone noticing. | `client/src/features/operations/dossier-form.tsx:44-45,64` | Save, open again: the new values are there. An old value is never written back. |
| FIL-04 | S | The example fits the field | The example is the same for every field. | `client/src/features/settings/field-options-dialog.tsx:186,203,219` | The example comes from the field, or there is none. |
| FIL-05 | S | A town abroad is found without typing its country | The search looks near the company first. The worldwide search is behind a button. | `src/modules/operations/geo_place.service.js:33,224` | With no local result, it searches the world by itself. |
| FIL-06 | M | Questions the client asks on a stage also show in Queries | They stay on the stage only. | `client/src/features/operations/stage-questions.tsx`, `q-tickets.tsx` | One place shows all questions of a file. |
| FIL-07 | S | The banner about two similar services can be closed | Harmless: Export Consolidation to Africa and Sea Freight Export have the same mode and direction. | `client/src/features/settings` (service types) | It can be dismissed. |
| FIL-08 | S | Typing reefer finds the refrigerated containers | Not checked yet. | `client/src/features/operations/container-picker.tsx` | Reefer, frigo and refrigerated all find them. |

---

## 13. Rules that apply to every PR here

- The project's own rules in `CLAUDE.md` come first.
- A migration changes structure and defaults, never a company's business data. That is a separate run: counted in TEST, shown to the owner, then done on LIVE after a typed yes.
- Nothing is sent to a client, a supplier or a colleague while testing. Mail and chat are real in TEST too.
- No client, employee or company detail in code, tests, fixtures, commits or PRs.
- On the owner's PC: never more than 5 agents at once across all chats, and three heavy jobs (full tests, push, build, filming) at once, each with at most 3 workers and started only with 6 GB of memory free.

## 14. Test plan (minimum)

- An email with a PDF and an inline picture, from each kind of mailbox: both arrive and open. With a missing file: it does not leave.
- A prepared email sent without typing: it leaves with its text.
- Transit order: approve, number given; send once, one email; sign on both sides; every field refused afterwards; version 2 replaces version 1 on the check page.
- Signing link in Chrome, Edge, Opera and Safari, on a computer and a phone, with and without a staff session open in that browser: no login, the page scrolls, an uploaded picture shows.
- Portal: read a message, the count is 0 after a refresh. A public note shows while the stage is open and goes when made private.
- Milestones: move, add and take off a stage: 100% each time. Move the delivery earlier: the empty return follows.
- Languages: a company in English only sends no French paper, email or signing page. A company in both sees no change.
- Deposit: the three lines of the table in section 10, and the final invoice after each.
- A procedure added in the library is accepted by a file already started, and prints with its own name on the transit order.
- Edit an operations file twice in a row: the second window shows the new values, and saves no old one.

## 15. Changes to LIVE data (each needs the owner's typed yes)

- Remove the test client and everything made from it, and a test opening balance, after the costing session.
- Merge the two required tax papers into one, and any other paper held under two names (PPL-07): `node scripts/ops/one-line-per-paper.js --slug=<tenant>` reads every document list, says what would move and keeps nothing. It joins only the lines named with `--join`, and only with `--apply`.
- File the PDFs of papers signed before SIG-03.

## 16. Not blockers

The final invoice package (BIL-05) is built (28/12/2026) and needs no change on LIVE: files already invoiced keep their invoice, and their bills can be put together, approved and sent from the Supporting Bills tab.

Still open: the supplier opening form, German payroll. The extra-charge simulator is the owner's own work: see `EXTRA_CHARGE_SIMULATOR_NOTES.md`.
