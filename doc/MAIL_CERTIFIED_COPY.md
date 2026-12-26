# Certified copies of emails

A person takes one email, a few or a whole conversation out of Mail as a PDF that anyone holding it can
check on the company's public page. Built 24/12/2026 on the owner's answers of the same day.

Code: `src/modules/mail/certified_copy/` · table `email_certified_copy` (migration 15785) · template
`src/services/documents/templates/mail-copy.js` · screen `client/src/features/comms/inbox/work/certified-copy.tsx`
· public page `mail-copy-view.tsx` in `public-web` and in `client` · reader's guide `doc/manual/smart-comms.md`.

## What the owner decided

| Question | Answer |
|---|---|
| What can be taken | One email, ticked ones, or the whole conversation. The copy always says what was left out |
| What proves it | The company's own record and QR code, and a check of the sender's signature (DKIM). No outside timestamp service |
| What the public page shows | The details of each email and a file check. **Never the text of an email** |
| Who can make one | A role with Export on Mail (MOD-72 `export`), on a conversation they can already read |
| A paper copy | The page checks files only |
| Attachments | Listed with name, size and fingerprint. Not included |
| Hiding part of an email | Not offered: whole emails only |
| Who vouches | The company's letterhead, and "Issued by" with the name, job title, date and time |

Every access level includes Export (`packages/shared/schemas/access.js`), so whoever can read Mail can issue a
copy of the conversations they read, until Export is unticked for their role. Put to the owner on 25/12/2026,
who chose to leave it so: a company takes it away from a role in Settings, Roles.

Chosen while building: a copy never expires but can be withdrawn; the reason of a withdrawal stays in the
company (the public page says only that it was withdrawn); Bcc is never printed; a picture kept on another
website is not fetched, and its place is marked; 100 emails at most in one copy.

## What each check says, and does not say

- **Unchanged since Praxis stored it** (`seal.js`). The email is hashed again and compared with its line in
  the `email_archive` chain. An email stored before its formatting was repaired in October 2026 can answer
  "does not match" without anyone having touched it, so the wording states the difference and accuses nobody.
- **Signed by the sender's mail server** (`dkim.js`, RFC 6376 and 8463). Read from the original the mailbox
  kept, with the key the domain publishes today. It proves the domain sent these words. An email with no
  signature, or whose key was since removed, says so. It is never presented as a fault.
- **The file** (`file-check.js`, in a process of its own, so that a crash of the native drawing library never reaches the app). The uploaded PDF is compared in three steps:
  1. the same bytes: the exact file issued;
  2. the same words, in order: a saved or printed-again copy;
  3. the same look, page by page, so that text covered or drawn over is found. When most of a page's rows
     differ, the page was laid out again by another program and its look proves nothing: the answer is then
     "same text, not the file", never "genuine".

  The file is held in memory, compared, and dropped. A file with no text (a scan) cannot be checked, and the
  page says to ask for the original.

## Rules to keep

- The public payload (`public.js`, `facts` on the row) carries no email text and no withdrawal reason.
  `tests/integration/mail-certified-copy.test.js` searches the whole answer for the emails' words.
- The PDF in the vault is read by whoever may read the conversation it came from, and by the same rule
  (`document_vault.library.js`). Making a conversation private makes its copies private.
- A purge that deletes a client's emails deletes their copies too (`purge/plan.js`).
- Every word on the copy and on the public page is in `wording.js`, in both languages, so the two agree.
- Issued, downloaded, opened, checked and withdrawn are all in the audit trail.
- The copy is prepared by the worker (`mail-certified-copy` queue). It writes how many emails it has checked
  (`emails_done`, migration 15940) and the window shows it. One still preparing after its time limit is shown
  as failed, never left turning.
- A copy that failed is tried again on the same row, with the same emails and code (`retry`): the code of a
  copy that was never ready was never given to anybody. Not offered when the same emails would fail the same
  way (too long, or one is gone).
- **One connection to a mail server for the whole copy**, and never two at once (`body.service` `sourceReader`,
  `ImapSmtpProvider.reader`). Signing in is most of what an email costs. Ten emails, with a server that takes
  5 seconds to say hello: 55 seconds with a connection each, 7 with one (26/12/2026, both printed for real).
  A line that drops between two emails is opened again, so an email is only marked "original not available"
  after a connection opened for it. After three refusals in a row the server is not asked again.
- What each copy took is in the worker's log: `certified copy prepared`, with `check_ms` and `print_ms`.
