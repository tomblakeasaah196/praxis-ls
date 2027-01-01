# Emails that tell somebody something

Owner, 23/12/2026, about a "New quote request" email that held one line and no link:

> "You send an email notification no rich information, no CTA to link and take you there. We need to
> get serious and intentional about notifying by mail for real."

Four decisions were taken with the owner that day. They bind every email Praxis sends on its own.

| Question | Decision |
|---|---|
| What does it look like? | The company's **letterhead**: its colour on top, its logo inside the sheet on the same line as the text, the record's number on the right |
| What may it say about pay, advances, sanctions, HR queries and reviews? | **Say what, hide the details.** What happened, who it concerns, the deadline and the button. Never an amount, a reason or a comment |
| In which language? | **The reader's own**, the one they use Praxis in. Until they pick one, the company's default |
| Which are on by default? | Tasks, client activity and **approvals**: the three where somebody is waiting on the reader. The rest stay in the bell and on the phone until a person turns email on. Added since, for the same reason: files, being named in a note, and answers to support tickets (§5) |

## 1. What a good one holds

A person reads it on a phone, between two other things. In this order:

1. **What happened, in the heading.** "Baobab SARL asks for a quote", not "New quote request".
   The subject is the heading, the reference and the company: it is all an inbox shows.
2. **What it means for them**, in one or two sentences.
3. **The one thing it is about, drawn large**: a route, an amount, a day, or what somebody wrote.
4. **The facts**, up to nine rows: who, what, how much, by when.
5. **One button** that opens the record itself, with a verb: "Review and Decide", "Open the Request".
   Then up to two quieter ones: call or email the person who is waiting.
6. **Why they got it**, and the link that changes it.

An email that cannot say more than its title is not worth sending: leave it to the bell.

## 2. How an alert becomes an email

```
producer  notify / notifyMany({ eventTypeKey, title, body, entityRef, about })
   |
   |  the bell and the phone use title and body, as before
   v
notification.mail.js   gather(): reads the record once for the whole fan-out
   |                   draw():   per reader, in their language
   v
shared/notifications/mail/
   words.js      what to say for each event, English and French side by side
   records.js    the facts of each kind of record, and how to draw it
   format.js     days, hours, money and plurals in each language
   compose.js    puts the three together (pure: what the tests read)
   language.js   whose language
   v
services/mail-layout.js   the letterhead, and the plain-text half
```

- The record is read **by its reference** (`entityRef`), inside a savepoint of its own: a failed read
  costs the facts, never the alert.
- `about` is for what only the producer knows: who did it, a comment, a deadline, what changed. The
  whole list is at the top of `compose.js`. Pass values, never formatted text: each reader has their
  own language and calendar.
- A private event is marked `private: true` in `words.js`. `compose.js` then drops everything but the
  person, the deadline and the event itself, whatever the producer passed. An approval about one of
  these records is private too (`isPrivate` in `records.js`).
- The button opens what `packages/shared/rules/entity-route.js` says the record's screen is.

## 3. Adding an alert

1. Add its words to `words.js`: `head`, `lead` and `go`, each as `[English, French]`, from the most
   specific line to one that needs no value at all. The first line whose every `{value}` is known is
   the one used. Lines and buttons are never written by the producer.
2. If it is about a new kind of record, add the record to `records.js` and `record-label.js`, and its
   screen to `entity-route.js`.
3. Pass `about` with what the row does not hold.
4. Is it about somebody's pay or conduct? `private: true`.
5. Pick its category in `shared/notifications/categories.js`. Only add a category to
   `packages/shared/rules/notification-email-default.js` when somebody is waiting on the reader.

6. The producer's `title` and `body` stay English, whoever they are for: the bell's French comes from
   `words.js` by itself (section 4). Three kinds of producer hand their own as `fr: { title, body }`:
   one whose lines are a person's own words (a message, a mail), one whose event is `private`, because
   the email's words hold back what the app may show, and one whose names come in two languages
   (tasks, late milestones).

`tests/unit/alert-mail-words.test.js` reads the source for every `eventTypeKey` that can reach a
person and fails when one has no words, so step 1 cannot be forgotten.

**An alert names a paper by what it is and its number, and says it once** (APP-55): the name comes from
`record-label.js`, which says the client while the paper has no number, and never the start of its id. The
line under the title does not repeat it. An alert written before that is put right as it is read
(`plain-line.js`). `tests/unit/alert-names-the-paper.test.js` checks every event of the registry.

| Test | Holds |
|---|---|
| `alert-mail-words` | every event has words, in both languages, that read well |
| `alert-mail-records` | every fact is read from a column that exists; every card is drawn even from an empty row |
| `alert-mail-compose` | the heading, the button and the way out are always there; nothing private leaks |
| `alert-mail-delivery` | one read per fan-out, each reader in their own language |
| `alerts-in-french` | the row holds both languages; the English column is English; the phone rings in the reader's |
| `mail-layout` | the letterhead, and the plain-text half |

## 4. Whose language

`GET` and `PUT /me/preferences/language`. The EN/FR switch at the top of the app writes it, so a choice
made on one device follows the person to the others (`client/src/lib/language-sync.ts`). Reading it for
an email is `personLanguage` in `shared/notifications/mail/language.js`: the person's choice, then the
language the app was in for them before it followed the company's (the `before` mark of migration 15765),
then the company's default language (`corporate_entity.default_language`), then English (owner,
31/12/2026: where nothing was chosen, never French). The screen, the phone and the email give one answer
(EML-07): whoever works in English is never written to in French.

**In the app, both languages are stored** (migration 15795, `title_fr` and `body_fr` on `notification`).
`notification.mail.js inFrench()` writes them when the alert is written, from the same words, so no
producer asks who will read it. The bell, the Notifications list, Today and the pop-up show the one that
matches the screen (`alertOf`, `client/src/lib/server-words.ts`) and change with the EN/FR switch; the phone
rings in the language the account has. A row without French is looked up in the dictionary, and stays in
English whole when it is not there. What recognises an alert
(grouping, "already told", the event key) reads the English columns only. The one alert written outside
`notify()`, for the watchers of security, has its words in `shared/notifications/critical-words.js`.

## 5. Which category

Each alert sits in one row of [My Workspace · Notifications · Preferences]. These are easy to mix up:

- **Approvals** holds decisions only: one waits on you, or one was taken on your request. A refusal that hands
  the record back as a draft ends on what to do with it (`COMES_BACK`, `notify-approvals.js`).
- **Costing & Cash** holds the news of the same records: a costing approved, cash paid out, a
  reconciliation settled. It is off by email. It was part of Approvals until 23/12/2026; migration
  15742 copied each person's own answers over, so nobody's choice changed. Whoever the approval has just
  answered is left out of it: one decision is one bell per person (`answeredInPerson`, `notify-events.js`).

- **Files & Deadlines** holds late milestones, promised dates that can no longer be met, and "this file is
  yours". It is on by email (owner, 24/12/2026), and apart from **Operations**, whose news waits for
  nobody. Late work is told together: one message per person and scan, with a list (`about.items`,
  `variant: "many"`), never one email per milestone (`milestone.late.js`).

- **Notes & Activity** and **Mentions in Notes** (owner, 25/12/2026: "bell and phone, email if named") hold
  what somebody wrote on a task, a lead, a meeting, a training, a candidate or a client's query. The first,
  for the people on the record, is off by email; the second, for whoever an `@` names, is on. Every place
  that keeps notes calls `tellNote` (`shared/notifications/notify-note.js`), which asks who can open the
  record (`shared/people/readers.js`), tells nobody twice, and sends one email per record in fifteen
  minutes. A new kind of note is a call to it, and a key in `NOTE_MODULES` for its `@` list. What a CLIENT
  writes on a query is **Client activity** (`q_ticket.notices.js`), as everything else they send is.

- **Support Tickets** (year-end review, MLB-07) holds what Praxis answers on a ticket, for the one person who
  raised it. It is on by email, and apart from **Mail & Messages**, which must stay off: mail would email
  about itself. Migration 15941 copied each person's own answers over, so whoever had turned email off stays
  off. A reply, a fix and a refusal are emailed; "we have started" is not (`noEmail`, owner, 26/12/2026). The
  tickets are the same in LIVE and in TEST, so their bell rings in both (`LIVE_IN_BOTH_MODES`). The Praxis
  console sends it **as that company** (`requestContext.run` in `support.service.js notifyRaiser`): without a
  company in the context an email has no address for its button.

An alert whose record its reader cannot open still says what happened. It goes without `entityRef` and
`url`, which would hide it from them, and names its record in `about.ref`: the email draws the record's
facts and its button opens their notifications.

Preferences saves only the boxes a person changed, so the rest keep following the defaults above.

**Which address.** An alert goes to the work address on the person's staff record, and to the sign-in address only when there is none (EML-05). A notice about the account itself (a new password, a new sign-in) goes to both when they differ. `notification.repo.activeEmailsFor` is the one place that decides.

## 6. The emails that are not alerts

Some emails are not news about a record: a payslip, a sign-in code, an answer to a visitor. The module
that sends one writes its words, and draws it with the same two calls: `systemMailHtml({ brand, ...mail })`
and `systemMailText(mail)` from `services/mail-layout.js`, from one `mail` object, so the two halves can
never say different things. The company's look comes from `mailBrand(client)`.

| Email | Written in | Its reader's language is |
|---|---|---|
| Everything the client portal says | `modules/portal/portal_notify.service.js` | whoever reads it (below) |
| Portal code, invitation, new password | `modules/portal_auth/portal_auth.service.js` | the page they asked from, then as above |
| Account invitation, new password, address changed | `modules/security/app_user/app_user.service.js` | the person's (§4) |
| Your signature was changed | `modules/vault/my_signature/my_signature.service.js` | the person's (§4) |
| Signing link, code and reminder | `modules/vault/signature_request/signature_request.mail.js` | the signer's |
| Payslip | `modules/hr/payroll/payslip.mail.js` | the employment contract's |
| Papers asked for, or refused | `modules/master/employees/employees.papers.service.js` | the employment contract's |
| Signed contract copy | `modules/hr/hr_contract/hr_contract.sign.js` | the contract's |
| Papers asked of a client or a supplier | `modules/vault/compliance_flag/compliance_request.service.js` | whoever reads it (below); a reminder is in the request's |
| Job alerts, and "we received your application" | `jobs/handlers/careers-alerts.js`, `modules/hr/candidate/candidate.receipt.js` | the one they chose on the careers page, else English |
| A message from the website: to the desk, and the acknowledgement | `modules/sales/public_intake/enquiry-mail.service.js` | the company's; the page the visitor wrote from, else English |
| A document sent on its own | `modules/documents/template/template.service.js` | the document's |
| The mail server test | `modules/smartcomm/smartcomm.config.service.js` | the company's |

**Somebody outside is written to in their own language, else their company's, else English**
(`shared/notifications/mail/outside-language.js`): what they chose in the portal, what their contact says,
what the client's or supplier's file says. Never the language the forwarder works in: an English client was
invited to the portal in French on 1 January 2027. `tests/integration/outside-language.test.js` lists every
such email, and fails when a new send point is in none of its lists.

Three rules hold for all of them:

- **An answer to a public form never repeats what was typed in it.** Anybody can type anybody's address,
  and a stranger's words must not leave under a company's letterhead. The acknowledgement gives the
  reference and nothing else.
- **What is private stays in the attachment or behind the sign-in.** The payslip email holds no figure.
- **`rich` is the only thing the frame does not escape.** It takes words that were sanitised when they
  were saved (a template from the rich editor), never what a visitor typed.

`tests/unit/standalone-mails.test.js` reads the source for every file that hands words to the mailer and
fails when one does not use the letterhead. A reply a colleague types is the one exception: it is their
letter, under their own signature.

## 7. What a German company must print

German law (§ 35a GmbHG) has a GmbH or a UG name its legal form, seat, register court, register number
and every managing director on every business letter, emails included. `mail/signature/signature.statutory.js`
decides which company that is, from its country and legal form, and writes the line. It is added as text
under the signature after the cache, and alone where there is no signature.

- An email that signs itself (`signature: "none"`) carries it too, **if its caller passes `entityId`**.
  Pass it whenever the email leaves in one company's name.
- The line is in the language of the email: German, English or French.
- It never says the share capital: the law would then ask for the unpaid contributions as well.
- A missing fact is left out, the email leaves, and `signature.gaps` says what to fill in and where.
