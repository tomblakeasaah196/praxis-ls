# Documents Library (Vault & Compliance · Documents)

Owner decisions of 4 December 2026. Code: `src/modules/vault/document_vault/document_vault.library.js`
(the rule and the names), `document_vault.repo.js` (`libraryPage`, `libraryRows`, `isReadable`),
`client/src/features/vault/documents.tsx` (the screen), `document-panel.tsx` (the open document),
`document-upload.tsx` and `client/src/lib/document-library-api.ts` (the guided upload),
`document_vault.expiry.js` and `src/jobs/handlers/document-expiry.js` (the reminders).

## 1. Who sees a document

A document is listed, found in ⌘K, previewed and downloaded through the record it belongs to.
One rule (`library.readable`) serves all four doors.

| Reader | Sees |
|---|---|
| CEO | Everything |
| Anyone | What they uploaded |
| Holder of the document's module grant (`view`) | That module's documents: MOD-51 final invoices, MOD-17 payslips, MOD-60 purchase orders… |
| Holder of any module grant of an area (`view`) | A file uploaded to the library under that area: an HR policy is read by HR, a tariff by Sales. MOD-64 does not count as an area's grant |
| The employee a personal document is about | Their own payslip, contract, salary advance agreement. Never anyone else's |
| Vault administrator (MOD-64 `approve`) | Every business document except personal ones (payslips, contracts, CVs, staff files) and mail |
| MOD-64 `full` (the level holding `delete`) | Also every mail attachment, of every mailbox (owner decision 10/12/2026) |
| MOD-64 `view` alone | The screen, not the files |
| MOD-64 `edit` | Uploads, and sees what they uploaded. Until 10/12/2026 this was the administrator's grant, and every role held it (DOC-06) |
| Member of a mailbox | That mailbox's attachments, on **Mail Attachments** only, under the mailbox's own rule (owner, member, thread visibility, shares) |

The module of a document comes from its registered type (`document_vault.types.js`) or, for an
untyped file, from the record its `entity_ref` names (`RECORDS` in the library).

The AI's `list_documents` read has no identity connection to resolve grants, so it runs fail
closed (`library.ownOnly`): what the caller uploaded and their own personal documents.

## 2. What is listed

| Category | Where it shows |
|---|---|
| Business documents | **Documents** |
| Mail attachments (`email_message:`, `email_draft:`, `email_attachment:`, `email_thread:`) | **Mail Attachments**, named by their file name and showing the client or supplier the sender belongs to (matched on the sender's address, then company domain; never a webmail domain) |
| Pictures inside an email (signature logos, icons: inline images up to 256 KB, `MAIL_INLINE_IMAGE`) | Nowhere. Each distinct picture is stored once and the email draws it (`src/modules/mail/mail/decorative.js`) |
| Chat files, website pictures, signature scans, staged or intake uploads | Nowhere in the library. Each stays on its own screen |
| Placeholders (`pending://`, a record whose file is not made yet) | Nowhere |
| Archived | Only under the **Archived** status filter |

`email_message:<uuid>` was a file received by mail and saved by the mailbox. `vacancy:<uuid>` was
a candidate's CV filed against the vacancy they applied to; it is now named
"CV <vacancy> · <candidate>" (CV Logistics Officer · Ada Obi) and read by Recruitment (MOD-11).

## 3. Names

A system document is named from its record: type, number, party.

- Final Invoice FAC-2026-0142 · Dangote Cement
- Payslip Nov 2026 · Jean Mbarga
- Purchase Order BC-2026-0031 · Supplier Name

An upload with no record keeps the name it was uploaded with, without its extension. A download
is saved under the same name with the extension of the stored file (`download_name`), so a scan
stays a `.png`.

## 4. Areas

Finance, Sales, Operations, Procurement, HR, Company, from the module number (MOD-01..10 Company,
11..19 and 71 HR, 20..28 Sales, 29..45 Operations, 46..59 and 76 Finance, 60..62 Procurement).
The vault's own files (signature certificates, certified exports) and untyped uploads are Company.
A file uploaded to the library names its area (`document_vault.area`), and that wins.

## 5. Preview

The preview dialog asks `GET /documents/:id/preview`, which runs the same access check as download
(DOC-05, `document_vault.preview.js`):

- PDF, images and plain text are shown as themselves.
- Word, Excel, CSV and PowerPoint, the old binary formats included, are converted to PDF by
  LibreOffice on our own server (`src/services/office-preview/soffice.js`; nothing leaves the
  server). The PDF is cached in object storage under `tenant_<slug>/vault/previews/<content_hash>.pdf`,
  so the second look is instant and a new version gets a new preview. One conversion at a time,
  six waiting at most, 60 seconds each, files up to 25 MB.
- Where LibreOffice is missing (a developer PC) or its queue is full, a `.docx` is shown as
  sanitised HTML (mammoth) and an `.xlsx` or `.csv` as a plain table, capped at 500 rows and 50
  columns, in a sandboxed frame.
- Anything else, or a file over the cap, says so and points at Download. A file nothing can read
  is a 422: "This file could not be read."

CI's image build runs a real conversion inside the image (`scripts/ci/office-preview-probe.js`).

## 6. Finding a document

All filters are the server's (`filtersOf` in the repo), so a page of 25 is always 25 matches.

| Control | Filter |
|---|---|
| Views | Documents, Recent (`recent=1`: what this reader opened or downloaded, most recent first), Mail Attachments, Activity (MOD-64 `approve`, §9) |
| Tiles | All (clears every filter), Added This Month (`from` = the 1st), Pending Review (`status=PENDING`), Expiring Soon (`expiry=soon`), Signed (`signed=1`: a completed signature request or a document signature). Each counts what this reader may open |
| Area chips | `area` |
| Search | Name, number, party, title, tags, file name (`q`) |
| More Filters | Document Type (`doc_type`), Belongs To (`belongs_kind` client, supplier, entity, employee or dossier, with `belongs_id`), Added By Me (`mine`), Added From and To (`from`, `to`), Status, Expiry (`expiry` `soon` or `expired`), Format (`pdf`, `image`, `office`, `other`), Signed |

Only the newest version of a file is listed (`CURRENT`). `?focus=<doc_id>` opens one document,
read by id under the same rule. The open document's **Open Record** goes to its record's screen
(`recordUrl`) and is offered only when the reader may open that screen.

## 7. Uploading

**Upload Documents** (MOD-64 `create`) takes one or several files through the upload engine.
**Belongs To** decides where each is filed, and offers only the records the person may change:

| Belongs To | Filed on | Expiry and reminders |
|---|---|---|
| Corporate Entity (MOD-01 `edit`) | `entity_document`, the entity's register | The register's expiry, read by its renewal reminders |
| Client (MOD-03) or Supplier (MOD-04) | `client_document`, `supplier_document` | The register's expiry |
| Employee (MOD-12) | `employee_document`, the staff file | The register's expiry |
| Operations File (MOD-29) | The library, with `dossier_id` | The library's own |
| No Record | The library, with the area chosen | The library's own |

A register row is created first and the file names it (`<table>:<id>`); if linking the file then
fails, the attachment outbox links it. The Document Type is the register's own list, or the
`DOCUMENT_TYPE` dictionary for the library (**+** adds one, MOD-84 `create`).

Outside the library, whoever may work on an operations file may attach to it without any vault
grant (`document_vault.filing.js`): its own papers with MOD-29 `edit`, the proof of what it cost
(`COST_PROOF`) with MOD-76 `edit`. The upload may then say nothing beyond that file: another
client, another record, an area, a title, a version or a document another module issues asks for
MOD-64 `create`, which attaches anything.

### Lighter PDFs

A PDF of 400 KB or more is made lighter as it is saved, when it is mostly photographs or scans:
its pictures come down to 200 dots per inch, which still prints and reads like the original.
Text, tables and drawings are never touched, and the page count is checked before the lighter
copy is kept (`src/services/pdf-lighter.js`, run off the main thread by `pdf-work.js`).

- The file as it was sent is kept beside it for **30 days** (`document_vault.originals.js`), and
  the document's panel offers it under **Original File** until that day. The nightly trash job
  deletes it after that.
- Left exactly as they are: a signed PDF, one with a password or files inside it, one that would
  save less than a sixth, and one that cannot be read safely. So are the files whose own bytes are
  the evidence: received emails' attachments, the ones a person puts on an email, signed scans and
  certificates (`exact: true`).
- If making it lighter fails or takes more than 25 seconds, the original is what is saved.

## 8. Versions

**Upload New Version** files one file with `replaces_doc_id`. It takes the place, type, title,
area, tags and expiry of the file it replaces, and its version number plus one. A file already
replaced refuses a second new version (409 `ALREADY_REPLACED`). The open document lists every
version; an older one opens in the preview. Archiving asks for the vault's `delete` grant and the
right to change the file through its record.

## 9. Activity

`document_activity` (14990) holds one line per thing a person did to a file: **Opened** (its
preview; once per person and file in ten minutes), **Downloaded** (the Download button and the
entity ZIP export, `?as=download`), **Uploaded**, **New Version**, **Archived**. Opens and downloads
are written after the file is sent and never cost the reader the file.

| Who | Reads |
|---|---|
| MOD-64 `approve` | The Activity view: every line on a file they may read, newest first, by action. A payslip's lines stay hidden with the payslip |
| The vault administrators, the CEO, the uploader | A file's own Activity, in its panel |
| Anyone | Recent: their own opens and downloads |

## 10. Expiry and reminders

A file's expiry is where it was filed (§7): its register's row for a corporate entity, client,
supplier or employee file, `document_vault.expires_on` for a library file. The library shows either
(`expires`): **Expiring Soon** within 60 days, **Expired** after the day.

Each morning at 07:05 (`DOCUMENT_EXPIRY_CRON`, LIVE only) the reminders go out at 60, 30 and 7 days
before and on the day, and once more as expired within the week after. Each step is sent once per
expiry date (`event_log`, `document_vault.expiring` and `document_vault.expired`, with the step and
date), so a missed morning is caught up and a renewed date starts again.

| File | Told | Opens |
|---|---|---|
| Corporate entity register | MOD-01 `view`, and who filed it | The entity |
| Client or supplier register | MOD-03 or MOD-04 `view`, and who filed it | The client or supplier |
| Employee register | MOD-12 `view`, and who filed it | The employee |
| Library | MOD-64 `approve`, and who uploaded it | The file, on Documents |

Only the current file is watched: not an archived or replaced file, an inactive register row, or a
register row with a later one of the same type for the same record (its renewal). From a week out
a reminder is HIGH. The Compliance notification category carries them.

## 11. Build plan

| PR | Scope | State |
|---|---|---|
| 1 | Access follows the record (list, open, download, ⌘K, AI read); names; areas; Mail Attachments apart; download names | Done |
| 2 | Library screen: KPI tiles (All, Added This Month, Pending Review, Signed), area chips, one search, More Filters (type, Belongs To, Mine, date added, status, format), side panel with preview, details, versions and Open Record; guided upload (title, Document Type with + Add, Belongs To, expiry, tags, several files, Upload New Version). A file for a corporate entity, client, supplier or employee goes through that record's register, with its expiry and reminders | Done |
| 3 | Document activity (opens, downloads), Recent, Activity view for MOD-64 `edit` and per document; Expiring Soon tile, Expired status and 60/30/7/day reminders, for library files and the four registers | Done |

## 12. Learning

The official texts people work by: laws, regulations, the rules of a region. They have a tab of
their own, Library, Learning (French: Apprendre), sorted by topic (owner, 29/12/2026). The code calls them
`reference`, their first name; no screen does.

**Two shelves, one tab.** *Included* texts are the same for every company; our own staff add them in
the platform console, Learning. *Added by Us* are a company's own. The first live in the
platform's database, the second in the company's, and no route writes to the first from a company.

| | Reads and downloads | Adds, replaces, removes | Deletes for good |
| --- | --- | --- | --- |
| Included | everyone who can sign in, in every company | console, `reference.write` | console, unpublished only |
| Added by Us | everyone who can sign in, in that company | Library `create`: adds, and changes or removes what they added; Library `approve`: anybody's | Library `delete`, from the Trash |

Every role may add (MOD-64 `create`), and what one person adds is read by the whole company, so a colleague
cannot take it away. The server refuses it (`onlyTheirs`), and each document tells the screen `can_change`,
so the buttons are not drawn either. Restoring from the Trash follows the same rule. A document whose
author is no longer known is an approver's to change.

No Library right is needed to read, so the tab is ungated and everyone has the Library in their menu.

**A document** has a name (English, French or both), a topic and a region. **An edition** is one version
of its text; one is published and at most one more is being prepared. **A file** is a PDF of an edition,
in French, in English, or both in one file. It opens in the reader's language; a text that exists in one
language says French Only or English Only, and is never translated by us.

**Publishing.** A file is not published without its language and where it comes from, nor while its words
are being read, nor if it needs a password. An included text also needs its edition, its date, and why we
may share it: only the official text of a law, a regulation or a court, or its official translation,
unless we hold a written permission. The table refuses a live file with no source too.

**A new edition** replaces the old one in the same moment for everyone. The old one is kept under Earlier
Editions, marked Replaced, and is out of the list and of the search.

**Move to Learning** copies a PDF of the Library that belongs to nobody (`mayMove` in
`packages/shared/rules/reference.js`) into a draft. It leaves Documents, for the Trash, only when the
draft is published.

**Files** go up in pieces of 5 MB, up to 50 MB; the rest of the Library stops at 25 MB. Their words are read page by page in the
background to find the language. A page that is a picture is read next (Scans, below); its language is
found from its first pages, or chosen before.

### The reader

Read opens the text over the whole screen: chapters on the left, search inside, go to a page, zoom, dark
pages, French or English, and Exit Full Screen. The same reader (`client/src/components/reader/`) opens
from **Full Screen** on every PDF of the Library, where the small view stays as it was.

- **It covers the app's own bar**, so nothing sits over the text. In the installed app a strip as high
  as the window's buttons stays above its header (`.reader` in `client/src/index.css`).
- **Where each person stopped** is kept per file in `reading_place`, in the company's database, for
  Included texts too. A link to a page wins over it. Nobody sees another person's place.
- **A link opens one page**: `/library/learning?focus=<document>&read=<file>&page=<n>`, or
  `/library/documents?focus=<document>&page=<n>`.
- **Search** ignores capitals and accents (`packages/shared/rules/find-words.js`). In Learning the server
  holds the words and answers which pages have them; for another PDF the browser reads its pages one by
  one. Both count the same way. A scan that is not read says it is one, never Not Found.
- **Only the pages being read are fetched**, in pieces of 256 KB. A PDF lists its pages in a tree spread
  over the file, and a browser walks that tree, so page 1 of a 45 MB text used to fetch all 45 MB. When a
  file's words are read, the server also writes its **page map** (`src/services/pdf-map.js`): the same
  tree, gathered in the form of a PDF update. The browser places it after the file's last byte, and page 1
  then costs about 0.6 MB. The stored file is never changed. A file with no map opens all the same, with
  more to fetch.
- A connection that drops says so, with Try Again, and the pages come back by themselves when it returns.

### Reading aloud

**Listen**, in the reader's bar, reads from the top of the page and goes on to the next until it is stopped or
the text ends. Over selected words, it reads only those. Code: `use-listen.ts` and `read-aloud.ts` in
`client/src/components/reader/`, `client/src/components/ai/speech.ts` for the voice.

- **The voice is the device's own**: free, with no server of ours asked. Some voices of Chrome and Edge send the words to their maker.
  Only an Included text, a public law, may be read by one, and only when the device has no other for that language (`publicWords`,
  given by Learning alone). A contract, a payslip, a CV or a company's own Learning document is read by a voice installed on the
  device or not at all, and the person is told why. Without `publicWords` the reader keeps the words in.
- **Each page is read in its own language**, from its own words; a page in both, sentence by sentence. A page too short to tell is
  read in the file's language, the one whoever added it can correct.
- **By sentences**, cut as Praxis AI cuts them (`packages/shared/text/sentences.js`), each lit on the page as it is said. The page
  follows the voice as long as the reader has its last words in sight; whoever goes elsewhere is left there.
- **What every page repeats is not read**: the running head, the foot, the page number.
- **A scan** is read from the words we read on it. A page without any is passed over; after five in a row it stops and says so.
- **Pause** remembers the sentence and says it again from its start: the browsers' own pause does not hold on a phone.
- Closing the reader or changing the language of the text stops it. So does Listen on an answer of Praxis AI, and the other way round.

### Chapters

The PDF's own list is used when it has one. Most official PDFs have none, so the list is made from the
headings printed in the text (`src/modules/vault/reference/reference.headings.js`; owner's tracker, APP-34).

- **What is listed.** Livre, Titre, Chapitre, Section and their kin, in French and English, in their order and
  level. The words are the text's own. When the name stands on the next line it is joined.
- **What is left out.** The text's own table of contents, what the head of each page repeats, and a heading
  named in a sentence ("au titre du chapitre 3"). In an English law, "Section 12" is an article.
- **On a scan** a Roman I is read as a bar or a small l ("CHAPTER ||", "PART il"): it is put right when it can
  be a number. A stamp over a heading gives the heading without its name. A table of contents that lost its
  dots is known by its titles, which stand on other pages too.
- **A doubtful list is none.** Headings follow one another: I, II, III. A level that mostly does not is left
  out; when the rest does not either, or fewer than three are found, the reader says there is no list.
- **When.** As the words are read; for a scan, once its last page is. A text read by an earlier release gets
  its list as the worker starts (a company's own: the same night). Nothing is uploaded or published again.
  A change of the rules moves `VERSION`, and every text is looked at again.
- **Praxis AI** names the chapter a sentence stands in from the same list.

Measured on 29/12/2026 on the 20 official texts: two have a list of their own, twelve get one (customs code 195
headings, tax code 777 in French and 671 in English), and six are scans, which get theirs once read.

### My Notes beside the page

- **Where it stands.** From 1024 pixels wide, My Notes is a panel beside the page, in full screen too
  (`client/src/features/notes/notes-beside.tsx`), and its window stands aside. Narrower, it is its own window
  over the page, and on a phone the whole screen. It is always the same My Notes: the same note, open or
  closed as it was.
- **Add to My Notes.** Words selected on a page go under the note being written (the one left within the last
  30 minutes, or a new one named after the document), between quotation marks of their language. A word cut at
  the end of a line is whole again. It works on a scan too, with the words we read there.
- **The way back.** The line keeps the document's name, the page and the address (`from` on the paragraph,
  `cleanFrom` in `packages/shared/schemas/my-note.js`), and says "Customs Code, page 46" under it. A press
  turns the open text to that page, or opens it from any screen. Only an address of the Library is kept. A
  replaced edition still opens, marked Replaced: a note stays on the page it was written on.
- **In TEST** the line keeps the name and the page, with nothing to press: there is one notebook, and a
  document of TEST is not in LIVE.
- **Tidy Up never touches such a line.** It is what is printed, so it stays word for word. The PDF of the
  note, Send Note, the notes search and Praxis AI all say where it comes from.

### Highlights

- **Four colours**, beside Add to My Notes when words are selected. A press on a highlight brings the same bar
  back, to change its colour or remove it (with Undo). They are listed in the Highlights tab beside Chapters.
- **Seen by one person.** Every statement on `reading_highlight` (tenant 16350) is keyed on the caller, in
  `reference.reading.js`. No role sees somebody else's. LIVE and TEST have their own.
- **Kept by place, not by words**: the page and a box for each line, in ten-thousandths of the page. A file
  never changes (another edition is another file), so they never move, on a scan too. A new edition starts
  without any; the old one keeps its own.
- One that covers others takes their place. A text deleted for good takes its highlights and reading places
  with it (`reference.forget.js`), for Learning and for the Library's Trash.

### Praxis AI finds the page

A question in French or English opens the right page and shows the sentence that is on it (owner,
29/12/2026). **It finds and it does not explain.** The sentence is cut out of the page word for word
(`reference.find.js`); no model writes any of it, so a law cannot be misquoted.

- **Where it is asked.** A line of a note that ends with a question mark has an Ask Praxis AI button under it
  (`client/src/features/notes/ask-praxis.tsx`), and the assistant has the tool `find_in_learning`
  (`reference.ai.js`), whose answer comes with the rule to quote, to link and to add nothing. From a note,
  the text being read is asked first, and the others only when it says nothing. The answer is drawn beside the
  note and never kept in it.
- **What opens** is the page with the sentence lit on it: `&find=<words>` after the page in the address
  (`pageLink` in `packages/shared/rules/reference.js`), which the reader looks for as if it had been typed.
- **Passages.** When a page's words are read, they are cut into passages of a few sentences
  (`reference.passages.js`), one per article where the text has articles; a list of contents gives none.
  They are kept in `reference_passage` (platform 0157, tenant 16360): the place of the words, the terms they
  are found by, and their meaning once it is learnt. Not in `ai_source`: the re-index of a deploy removes
  from there what is not a document of the release, and would make it forget.
- **By words always, by meaning when it can** (`reference.ranking.js`). Words need no vendor. Meaning is what
  finds a French page for an English question. "Article 45" is found by its number, and asked how long or how
  much, a sentence with a figure comes first. When nothing answers well enough, it says so.
- **Each text in its own language.** Half of the laws exist in French only. The assistant gives the question in
  both languages (`other_language`, written by the model that calls the tool, so it costs no other call). A
  document is asked in the reader's language when it has that edition, and in the other when it has not; it
  then counts as much as any. From a note the question comes in one language and meaning finds the other: a
  page counts for less only when its document can also be read in the reader's.
- **What is searched is what is on the shelf**: published files. Before a new edition replaces another its
  passages are ready, and the old one's are deleted in the same step as Publish. `reference-learn` (at boot,
  then every fifteen minutes) learns the Included texts on our account, once for every company. A company's
  own are learnt with its AI memory (`ai-memory-refresh`), and only when `ai.vectorization` is on: off,
  nothing of them is sent anywhere, and they are still found by their words.
- **Four letters or the full name** (`reference.abbreviations.js`): SARL, SA, SAS, SNC, GIE, TVA, IS, IRPP and CNPS,
  with their English ones, find what the law writes in full, and the other way round. A chapter called by
  that name is looked into and comes first: in "Société à responsabilité limitée" the articles say "la
  société". SA, SAS, IS and PIT are words too, so they are asked for in capitals.
- **Hard to read, never quoted.** A page marked `unsure` is opened and not quoted, and so is a sentence that
  holds one `doubtful` word (Scans, below).
- **No figure from a scan.** A 6 read for an 8 looks as sure as the right one. On a page read from a picture, a
  sentence with a figure or a date is not given: the page is opened, and the person is told to check it there
  (`check_figures`). The number of the article it begins with is left out, not counted.

### Ask to Read

A manager asks people to read a text, or some of its pages, by a date (owner, 29/12/2026). Server:
`reference.asks.js`; tables `reading_request` and `reading_request_person` (tenant 16370).

- **Who may ask whom.** Whoever may create in Training & SOPs (MOD-18), and the CEO, ask anybody. A line manager and the
  head of a department ask the people under them, however deep, and nobody else. It is worked out from the
  records at each ask. The button shows only to somebody who has someone to ask.
- **Each person gets a task** in My Workspace, in their own language, with a reminder the day before. It opens
  the text at the first page asked for, with a line over it that says who asked and by when, and Mark as Read.
  What is still to read is also at the top of Learning. A late one is chased like any other task.
- **Read** is `read_at` on the person, never the task, which can be deleted. The two move together: Mark as
  Read finishes the task, and a task ticked off by the person themselves marks the text as read. Somebody else
  moving it on the board says nothing of what they read.
- **The manager** sees who has read it beside the text and under Who Has Read, may stop asking, and gets one
  bell when everybody has. Whoever may ask anybody sees every ask.
- **Pages belong to one file**, so to one language. The whole text opens in the reader's own.
- **A new edition asks nobody by itself.** Publish has a tick and a date, for a company's own and in the
  console for an Included text. Ticked, everybody who had to read an earlier edition is asked to read the new one, whole,
  by whoever asked them, once each. For an Included text the job `reference-ask-again` does it in every
  company, and the nightly tidy does what it missed.

### Scans

A scan becomes searchable by itself, on our own server, for free. Nobody is asked anything.

- **Which pages.** When a file's words are read, a page with fewer than 25 characters of its own and a
  picture on it is marked for reading (`src/services/pdf-words.js`). So is one with under 200 characters
  and pictures over half of it: some laws are published as a photo of each page under a typed heading. A
  page's own words are always better, so in a mixed file only those pages are read. An empty page is left
  alone. What a release learns to read is looked for as it starts, then every six hours.
- **How** (`src/services/scan-page.js`). The page is drawn as a picture and read by `tesseract`, in French
  and English, which comes with the worker's image. One page at a time, one thread, lowest priority:
  the limit is the processor time our host gives us, so a second page at once would slow the app before it
  doubled anything (`SCAN_PAGES_AT_ONCE` in `src/jobs/workers.js` says what was measured). A job reads five
  pages and asks for the next, so two scans take turns.
- **What people already read goes first.** A published text's scan is read before the drafts, chosen again
  after each five pages. A draft published while it waits goes with them.
- **Each page is saved as it is read**, so a release or a restart goes on from the next one.
- **The time left** is the pages left at the pace of the last ones, waits included. Before the
  first page is done it is what a page took on the last five scans this server read, the shared texts
  included. It is never a fixed number: a server that never read one says the time shows after the first page.
- **Skip** stops it. The file still opens and is read as before, and Make It Searchable goes on from
  where it stopped.
- **A page is judged by what was missed.** How sure the program says it is means nothing under a stamp:
  whole words are missing and the rest are "89% sure". So a page is judged by its share of doubtful words
  and by the ink of its lines that no word covers. When words are missing, or more
  than 6% are doubtful, the picture is cleaned and read again, and the better of the two readings is kept
  word by word. A few doubtful words are not worth a second reading: each keeps its mark.
- **Under a watermark or a stamp the cleaned picture is read first.** They are on every page, so after a page
  that needed cleaning the next one is read cleaned, most often once. One still over 8% doubtful, or with
  words missing, gets the plain reading too.
- **Praxis AI reads a page only when both tries failed.** It writes a mark where it cannot read a word,
  never a guess, and its answer is refused when it is not about the page we saw. An Included text is read
  once, on our account. A company's own counts in its AI budget (`learning.scan`); at the limit the page
  is only marked.
- **What stays unsure is marked.** A page (`reference_page.unsure`): `words` when a search may miss some,
  `figures` when Praxis AI read other numbers than we did. It may open such a page and never quotes it. And
  each doubtful word by itself, in `places`: only a sentence that holds one is not quoted, so one unclear
  digit does not take a whole page away.
- **The file is never rewritten.** What a person reads is the original page. The words are kept beside it
  with their places (`reference_page.places`), and the reader lays them unseen over the picture, to
  select, to copy, and to light up when found.

Measured on 29/12/2026 on six official scans, on a busy laptop: 11 to 13 seconds a page, one or two
readings, 1 to 9% of words doubtful. On 48 pages in a row a second reading of every page would find 1% more
words, for two thirds more readings. A server whose host gives it less processor time takes two to three times as long. No screen says OCR: it says searchable.

Rules: `packages/shared/rules/reference.js`. Server: `src/modules/vault/reference/`. Tests:
`tests/integration/reference-library.test.js`.
