/**
 * Notification category catalog — the single source of truth for the coarse
 * buckets a user tunes in their notification Preferences. Event types are
 * fine-grained (`invoice.posted`, `vehicle.insurance.expiring`, …); categories
 * are the handful of groups a human actually wants to switch on/off.
 *
 * Every notification is tagged with a category at write time (derived from its
 * event_type_key via categoryFor), so:
 *   - the inbox can filter by category, and
 *   - the producer can consult the user's per-(channel,category) preference
 *     before delivering — EXCEPT `security`, which is unconditional.
 *
 * The FE fetches this list from GET /notifications/categories, so the UI and the
 * enforcement logic never drift apart.
 */
"use strict";

// key → { label, security }. `security: true` means "cannot be silenced".
// Order here is the display order in the Preferences table.
const CATEGORIES = [
  { key: "security", label: "Security", security: true },
  // Somebody is waiting on YOUR decision, or you on theirs. Email defaults ON
  // (notification-email-default.js), so nothing that is only news belongs here.
  { key: "approvals", label: "Approvals", security: false },
  // The news of the costing and cash workflow: a costing approved, a request
  // paid, a file reconciled. It goes to everybody with access to the module and
  // waits on nobody, so it is its own switch, with email off until asked for
  // (owner, 23/12/2026; migration 15742 copied each person's Approvals answers).
  { key: "cash", label: "Costing & Cash", security: false },
  // Mail and in-house messaging. Its own bucket rather than a corner of
  // "system": this is the category a user is most likely to want pushed to a
  // phone and least likely to want silenced, and it was previously
  // untunable — `smartcomm` wrote `category: "comms"` and the mail mention
  // fan-out wrote `"MENTION"`, neither of which was a key here, so neither
  // appeared in Preferences and neither could be switched on for email/push.
  { key: "comms", label: "Mail & Messages", security: false },
  // What Praxis answers on a ticket this person raised (year-end review, MLB-07).
  // Out of "comms" because email defaults ON here and mail must not email about
  // itself: somebody is waiting for that answer, and it reaches one named person.
  { key: "support", label: "Support Tickets", security: false },
  // Client activity (tenant review 29 Sep 2026, D3/D7): a client wrote, sent a
  // document, reported a payment or asked for a quote. Its own bucket because
  // its audience is narrow and named — the client's account manager, the
  // CEO-role users and the people picked to "Also notify" — and because it is
  // the second category whose email defaults ON
  // (packages/shared/rules/notification-email-default.js): the meeting found
  // nobody had ticked Email anywhere, so a client's RCCM reached a bell only.
  { key: "clients", label: "Client activity", security: false },
  { key: "finance", label: "Finance", security: false },
  { key: "operations", label: "Operations", security: false },
  // A file given to you, a milestone that is late, a promised date that cannot be
  // met (owner, 24/12/2026). Out of "operations" because email defaults ON here:
  // it reaches the person in charge of the file and the roles the company ticked
  // to hear of it, twice a day at most, and late work waits on them.
  { key: "files", label: "Files & Deadlines", security: false },
  // My Workspace tasks — pings, assignments, status moves, reminders. Its own
  // bucket rather than a corner of "operations": the people a task notifies
  // are the people already on it (assignee, author, watchers), a set that only
  // grows by explicit acts, and it is the one category whose email defaults ON
  // (see packages/shared/rules/notification-email-default.js) — "nobody on a
  // task forgets it" is the module's whole promise, and it cannot be kept
  // through a bell somebody does not keep open.
  { key: "tasks", label: "Tasks", security: false },
  // What colleagues write on the records you are on: a task, a lead, a meeting, a
  // training, a candidate, a client's query (owner, 25/12/2026). TWO switches,
  // because the owner chose two answers: a note rings the bell and the phone, and
  // only being named in one with an @ is emailed as well. Neither belongs under
  // "tasks" or "clients", whose email defaults ON and would send every note.
  // (shared/notifications/notify-note.js)
  { key: "notes", label: "Notes & Activity", security: false },
  { key: "mentions", label: "Mentions in Notes", security: false },
  { key: "sales", label: "Sales & CRM", security: false },
  { key: "compliance", label: "Compliance", security: false },
  { key: "system", label: "System", security: false },
];

const CATEGORY_KEYS = new Set(CATEGORIES.map((c) => c.key));
const SECURITY_CATEGORIES = new Set(CATEGORIES.filter((c) => c.security).map((c) => c.key));

// Leading domain segment (before the first ".") → category. Anything unmapped
// falls back to "system", so a new event type is never dropped — it just lands
// in the general bucket until it's classified here.
const DOMAIN_TO_CATEGORY = {
  // security & access
  auth: "security", permission: "security", role: "security", field_visibility: "security",
  capability: "security", app_user: "security", audit_ledger: "security", session: "security",
  scope: "security", setting: "security", iam: "security", godmode: "security", numbering_setting: "security", signature_box: "security",

  // approvals: the chain itself, and salary advances
  approval: "approvals", workflow: "approvals", advance: "approvals",

  // costing & cash: budget (costing), cash (cash_request), actual
  // (reconciliation). A person tuning "the money workflow" expects one switch for
  // the three. What needs a decision reaches them as `approval.*`, above; a
  // colleague chasing a costing names the approvals category itself.
  costing: "cash", cash_request: "cash", disbursal: "cash", reconciliation: "cash",

  // finance & accounting
  invoice: "finance", payment: "finance", receipt: "finance", payment_receipt: "finance", proforma_advance: "finance", journal: "finance", gl: "finance", account: "finance",
  invoice_package: "finance", credit_note: "finance", proforma: "finance", deposit_invoice: "finance", debt: "finance", period: "finance",
  tax_declaration: "finance", asset: "finance", payroll: "finance", fx: "finance", cost: "finance",

  // operations, logistics, HR, procurement
  dossier: "operations", delivery_note: "operations", grn: "operations", po: "operations",
  cycle_count: "operations", cycle_count_sheet: "operations", trip_sheet: "operations", milestone: "operations", vehicle: "operations", driver: "operations",
  attendance: "operations", supplier: "operations", supplier_invoice: "operations",
  employee: "operations", appraisal: "operations", procurement: "operations", wms: "operations",
  fleet: "operations", operations: "operations", master: "operations",
  transit_order: "operations", inbound: "operations", equipment: "operations", inventory: "operations",
  goods_received: "operations", purchase_order: "operations", purchase_request: "operations",
  hr_contract: "operations", leave_allowance: "operations", vacancy: "operations", training: "operations",
  hr_query: "operations", hr_sanction: "operations",
  costing_request: "operations", candidate: "operations",
  incident: "operations", work_order: "operations", fuel_log: "operations",
  // My Workspace tasks (MOD-00A). Before this row every `task.*` event filed
  // itself under "system", next to cache invalidations — so the people a ping
  // had to reach could neither find the switch nor tell what it governed.
  task: "tasks",
  // My Notes: a reminder somebody put on their own note.
  note: "tasks",
  // Notes on any record (notify-note.js, its only producer). Being named in one is
  // passed as "mentions".
  record_note: "notes",

  // sales & CRM
  client: "sales", lead: "sales", contact_enquiry: "sales",
  quote: "sales", quote_request: "sales", sales: "sales", commercial: "sales",
  // Client portal (14150): paperwork a client sent is operations work; a payment
  // claim is finance work.
  client_request: "operations", payment_proof: "finance",
  quotation: "sales", meeting: "sales",
  success_story: "sales",

  // compliance & documents
  compliance_flag: "compliance", compliance: "compliance", document: "compliance", document_vault: "compliance", vault: "compliance", reference: "compliance",
  /*
   * DOCUMENT signatures — somebody attesting to an invoice — not the mail
   * programme's `signature.*`, which is the sign-off block on an outgoing
   * message and lands in "system" where it belongs. The two share a word and
   * nothing else; without this row every scan notification would file itself
   * under System, next to cache invalidations.
   */
  document_signature: "compliance",

  // mail & in-house messaging
  //
  // `email` is the mail engine's own domain (`email.thread.created`,
  // `email.thread.replied`), `mail` covers the triage events (SLA, follow-up),
  // `comms` is Smart Comms and `mention` is being @-named on a thread. All four
  // are the same thing to a human — "somebody is trying to reach me" — and a
  // user tuning that expects one switch, not four buckets.
  email: "comms", mail: "comms", comms: "comms", mention: "comms",

  // the company's tickets with Praxis
  support: "support",

  // system / misc
  ai: "system", dashboard: "system", dictionary_item: "system", notification: "system",
  branding: "system",
};

/**
 * What is real whichever mode is on screen, so its LIVE rows ring the bell in
 * TEST too: chat, calls and mail (owner, 08/12/2026, smartcomm.env.js), and the
 * company's tickets with Praxis, which are the same ones in LIVE and in TEST.
 */
const LIVE_IN_BOTH_MODES = Object.freeze(["comms", "support"]);

/** Map an event_type_key (or bare domain) to its category. Never throws; unknown
 *  domains → "system". */
function categoryFor(eventTypeKey) {
  const domain = String(eventTypeKey || "").split(".")[0].toLowerCase();
  return DOMAIN_TO_CATEGORY[domain] || "system";
}

/** True when a category is security-critical and therefore ignores preferences. */
function isSecurityCategory(category) {
  return SECURITY_CATEGORIES.has(String(category || ""));
}

/** True when a string is one of the known category keys. */
function isKnownCategory(category) {
  return CATEGORY_KEYS.has(String(category || ""));
}

module.exports = { CATEGORIES, LIVE_IN_BOTH_MODES, categoryFor, isSecurityCategory, isKnownCategory };
