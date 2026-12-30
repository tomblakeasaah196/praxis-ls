/**
 * What this check does not hold against the wall, with the reason. Every line
 * is counted and printed in the report. Keep it short: a line here is a place
 * nobody looks at any more.
 */
"use strict";

/** The reader of these is not a colleague: a client, a visitor, a candidate. */
const NOT_A_COLLEAGUE = [
  { path: /^\/api\/tenant\/portal\/(client|auditor|me|auth)\b/, why: "read by a client or an auditor in the portal, with their own sign-in" },
  { path: /^\/api\/tenant\/(public|careers|v)\//, why: "public page, read without any sign-in" },
];

/** Changes the check does not make while it reads: they end the reader's own session, or reach outside. */
const NOT_WRITTEN = [
  { path: /^\/api\/tenant\/(portal|public|careers|v)\//, why: "used by a client or a visitor, not by a colleague" },
  { path: /^\/api\/tenant\/auth\//, why: "signing in and out, tried by name in the break-in part" },
  { path: /^\/api\/tenant\/sessions(\/|$)/, why: "ends the sessions the check reads with, tried by name in the break-in part" },
  { path: /^\/api\/tenant\/users\/:id\/(password|2fa)/, why: "locks the check's own readers out, tried by name in the break-in part" },
  { path: /^\/api\/tenant\/ai\/(ask|transcribe|speech)/, why: "asks a model; Praxis AI has its own part" },
];

/** Why an address may have no real record to open, by the answer it gave. The first that fits. */
const NOT_OPENED = [
  { path: /\/(public|careers|v)\/|\/portal\/client\/|\/portal\/auditor\//, why: "opened by a client, a visitor or an auditor with a link or a sign-in of their own" },
  { path: /\/(help|support)\//, why: "the Help Center and Praxis support: kept outside the organisation's own database" },
  { path: /\/mail\/oauth\/|autodiscover/, why: "starts a sign-in with an outside mail provider" },
  { path: /\/(source|remote-image|download|file|evidence|cover)$/, why: "needs a stored file, and the check invents records, not files. The page it hangs on is read" },
  { path: /./, why: "no invented record is in the state this page asks for: only its refusal was judged. Try it by hand" },
];

/** Background jobs the check leaves alone. */
const JOBS_NOT_RUN = [
  { name: /^(sandbox-wipe|purge-sweep|backup-run|backup|health-collect|monitoring|platform-|standby|error-maintenance|turn-secret-sync|help-index|help-video-purge|reference-learn|comms-call-canary)/, why: "looks after the server or wipes TEST; writes to nobody of a company" },
];

/** Pages that rightly close with the wall on, though their address names no person. */
const OF_A_PERSON = [
  { path: /^\/api\/tenant\/(invoice-packages\/:id\/sent\/:sendId|portal\/chat\/attachments\/:attachmentId|portal\/client-requests\/:id\/file)$/, why: "every invented paper is filed under a staff record, these three included; a real one is filed under its invoice or its client" },
  { path: /^\/api\/tenant\/leave\/quote$/, why: "asked about a staff record of company A" },
];

/** Business records that hang on a mailbox. A mailbox with the address of somebody behind the wall is hidden (decided on 30/12/2026), and these go with it: the other company's only. */
const OF_A_MAILBOX = {
  why: "a mailbox that carries a hidden person's address is hidden from the other company, with what is set on it and the emails in it",
  tables: ["mail_send_point_binding", "mail_sla_policy"],
  pages: /^\/api\/tenant\/leads\/:id\/mails\/:threadId$/,
};

const TAKES_AN_ID = /^tells that the person exists \(their person in the form\)$/;
const BY_HAND = "proposed on 30/12/2026, for the lead to confirm: no list offers a hidden person, so their id has to be known and typed by hand. The form takes it and refuses one that does not exist; the answer names nobody";

/**
 * What was found, looked at, and is right as it is. `route` and `kind` say
 * which finding, `why` who decided and for what reason.
 */
const ACCEPTED = [
  { route: /^\/api\/tenant\/clients\/:id\/discard-check$/, kind: /^changes with the people/, why: "proposed on 30/12/2026, for the lead to confirm: a draft client may be deleted only when nobody works with it, so everything counts. A number, no name" },
  // Named one by one: a new form that takes the id of a hidden person is to be looked at.
  { route: /^POST \/api\/tenant\/(workspace\/tasks|onboarding\/:id\/items|trainings|suppliers|treasury-accounts\/:id\/signatories|operations(\/drafts)?|meetings|quote-requests|equipment|entities\/:id\/establishments)$/, kind: TAKES_AN_ID, why: BY_HAND },
  { route: /^PATCH \/api\/tenant\/(dispatch|incidents|trainings|suppliers|treasury-accounts|operations|meetings|equipment|employees)\/:id$/, kind: TAKES_AN_ID, why: BY_HAND },
  { route: /^PATCH \/api\/tenant\/entities\/:id\/(establishments|tax-registrations)\/:childId$/, kind: TAKES_AN_ID, why: BY_HAND },
  { route: /^\/api\/tenant\/compliance\/board$/, kind: /business records gone from the page$/, why: "a request for papers is listed under the flag it answers, and the invented flags are about staff: those of the other company go, with what hangs on them" },
  { route: /^\/api\/tenant\/employees\/org-chart(\/pdf)?$/, kind: /^a CEO gets another answer/, why: "wanted: with the wall on a CEO chooses which company's chart to see, and the paper never holds both" },
  { route: /^\/api\/tenant\/portal\/onboarding$/, kind: /^answered 500/, why: "falls over for everybody, wall or no wall: its Warning header holds a character a header may not. Reported on 29/12/2026; take this line out with the repair" },
  { route: /^(\/api\/tenant\/insights(\/:id)?|Praxis AI: list_insight_articles)$/, kind: /^name( \(|$)/, why: "the author printed under an article of the public website: whoever opens the site reads it" },
  { route: /^POST \/api\/tenant\/(employees|contracts|attendance|appraisals)$/, kind: /^a form that worked no longer does/, why: "sent without saying which person or which company: with the wall on, such a record belongs to nobody and is not taken. The same form naming a colleague is tried too, and must work" },
];

module.exports = { ACCEPTED, OF_A_PERSON, OF_A_MAILBOX, NOT_A_COLLEAGUE, NOT_WRITTEN, NOT_OPENED, JOBS_NOT_RUN };
