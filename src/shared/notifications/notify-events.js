/**
 * Domain-event notifications — turns selected business events into notifications
 * for the people entitled to that area. Recipients are resolved by RBAC: active
 * users whose roles grant the configured permission (default: view) on the
 * event's module. So "an invoice was posted" reaches the users who can work with
 * invoices, and nobody else.
 *
 * Driven by a CURATED allowlist (NOTIFIABLE) so this is never a firehose — only
 * high-signal events notify, and each recipient's per-category preference still
 * applies (in-app by default, email if opted in). Everything is best-effort:
 * a notification failure must never affect the business operation that emitted
 * the event. Called from shared/events/emit.js on the caller's transaction.
 */
"use strict";

const { logger } = require("../../config/logger");
const { categoryFor } = require("./categories");
const recordLabel = require("./record-label");
const { moneyText } = require("../text/figures");

/**
 * event_type_key → { action, title, priority? }. `action` is the permission that
 * defines the audience (see notification.repo.recipientsWithPermission);
 * `priority` defaults to NORMAL. Keep this list small and high-signal per area.
 *
 * `about(payload)` is what the EMAIL says beyond the record's own facts (the list
 * of keys is in mail/compose.js; the words are in mail/words.js). The person who
 * did it, the reason and the amount are read from the payload for every event.
 */
const NOTIFIABLE = {
  // ── Finance ──
  // `receipt.posted`, not `payment.received`: that key was listed here from the
  // start and nothing has ever emitted it, so no payment was ever announced
  // (found 23/12/2026, making the emails; notify-events.test.js now checks every
  // key here against the code that emits it).
  "receipt.posted": {
    action: "view", title: "Payment received",
    link: ({ entityRef }) => `/billing/invoices?view=ageing&focus=${idOf(entityRef)}`,
  },
  /* MOD-76/Q18 (warn-default gate): a final invoice was drafted while the
   * file's reconciliation is still open. Audiences the people who CAN settle
   * it (the `validate` column), priority HIGH, because "nobody was told" is
   * exactly the complaint this event exists to make impossible. */
  "reconciliation.settlement_due": { action: "validate", title: "Final invoice drafted on an unreconciled file", priority: "HIGH", link: sheet },
  // Not `invoice.issued`: that one only opens its approval, whose people are
  // asked by the chain. It told everybody an invoice was "final and numbered"
  // while it was still to be approved (INV-02).
  "invoice.posted": { action: "view", title: "Invoice posted" },
  // Filed as an `invoice:`, but it is on its own list.
  "credit_note.posted": { action: "view", title: "Credit note posted", link: () => "/billing/credit-notes" },
  "journal.reversed": { action: "view", title: "Journal entry reversed" },
  "period.closed": { action: "view", title: "Accounting period closed" },

  // ── Operations & logistics ──
  // A file a WON request opened says what is left on it (E2E-42): the client's
  // own words for an address stay as typed, and Operations pin them.
  "dossier.created": {
    action: "view", title: "New operations file opened",
    about: (p) => {
      const items = [
        ...list(p.to_pin).map((f) => [`Pin on the map: ${f.label_en} (${f.value})`, `Placer sur la carte\u00a0: ${f.label_fr || f.label_en} (${f.value})`]),
        ...list(p.to_fill).map((f) => [`Fill in: ${f.label_en}`, `Renseigner\u00a0: ${f.label_fr || f.label_en}`]),
      ];
      return p.from_request && items.length ? { variant: "complete", items } : {};
    },
    compose: ({ resolved, payload }) => {
      const pin = labelled(payload.to_pin, (f) => `${f.label_en} (${f.value})`);
      const fill = labelled(payload.to_fill, (f) => f.label_en);
      if (!payload.from_request || !resolved || (!pin && !fill)) return null;
      return {
        title: `File to complete: ${recordLabel.describe(resolved)}`,
        body: [
          "Opened from a won request.",
          pin ? `Pin on the map: ${pin}.` : null,
          fill ? `Still to fill in: ${fill}.` : null,
        ].filter(Boolean).join(" "),
      };
    },
  },
  "delivery_note.created": { action: "view", title: "Delivery note created" },
  "transit_order.created": { action: "view", title: "Transit order created" },

  // ── Sales & CRM ──
  "lead.created": { action: "view", title: "New lead" },
  "lead.converted": { action: "view", title: "Lead converted" },
  "contact_enquiry.created": { action: "view", title: "New enquiry" },
  // Commercial quotations (meeting 6, PR 4, G4): accepted — signed in the
  // portal, or recorded by the team — and declined with a reason, HIGH because
  // a declined offer is usually a call to make. The client's own people are
  // told first (notify-client-team); this is the module's. (Proposals became
  // quotations in 14542 and raise no events of their own any more.)
  "quotation.accepted": { action: "view", title: "Quotation accepted", about: (p) => ({ variant: p.via }) },
  "quotation.declined_by_client": { action: "view", title: "A client declined a quotation", priority: "HIGH" },

  /*
   * ── Client portal (14150) ──
   *
   * A client answering something we asked for — or sending a document nobody
   * asked for — is work waiting on operations (MOD-29, the client-portal
   * module). A client saying "I have paid" is work waiting on finance (MOD-52,
   * receivables), and HIGH: a payment nobody confirms is a client chased for
   * money they already sent, which is the complaint this portal exists to end.
   */
  "client_request.submitted": { action: "view", title: "A client sent a document or answer" },
  "payment_proof.submitted": { action: "view", title: "A client uploaded a proof of payment", priority: "HIGH" },

  /*
   * ── Approvals & disbursement (12771, owner Q20) ──
   *
   * The chain events already notify the people a task is waiting on
   * (`notify-approvals`). These are the MONEY events, and until now not one
   * `cash_request.*` or `costing.*` key was in this list — so a disbursement
   * was emitted, audited, and reached nobody unless a tenant happened to have
   * bound a workflow.
   *
   * Broadcast to the module audience rather than to the approval path: "who was
   * paid what against my file" is wanted by operations and finance people who
   * are not signatories. Safe to broadcast here for two reasons that do not
   * hold elsewhere — the audience is RBAC-resolved, so it cannot reach anyone
   * without MOD-49 view, and the whole category is one switch in Preferences.
   *
   * Category comes from `DOMAIN_TO_CATEGORY`, which maps `costing`,
   * `cash_request` and `reconciliation` to "cash": news of the workflow, apart
   * from the decisions in "approvals"; nothing here has to name it.
   */
  "costing.approved": { action: "view", title: "Costing approved" },
  "cash_request.approved": { action: "view", title: "Cash request approved" },
  "cash_request.partially_disbursed": { action: "view", title: "Cash request part paid" },
  "cash_request.disbursed": { action: "view", title: "Cash disbursed" },
  "cash_request.closed_short": { action: "view", title: "Cash request settled short" },
  "cash_request.justified": { action: "view", title: "Cash request justified" },
  // The one that is not routine: money the treasury approved and the requester
  // now has to answer for.
  "cash_request.rejected": { action: "view", title: "Cash request rejected", priority: "HIGH" },

  /**
   * 13801 — Budget Reconciliation (MOD-76). Five keys, and no approval among
   * them: Operations prepares, Finance settles, and the MD is TOLD rather than
   * asked (owner decision Q6). `proof_owed` is the one that reaches the person
   * who took the cash — it is the notification behind "Cash to account for".
   *
   * `reopened` is the one that arrived late: the constant and the emission
   * shipped in PR 2, but this allowlist entry did not, so a settled sheet
   * re-opening — new facts landing on a file Finance had marked done — was
   * emitted, audited, and reached nobody. HIGH matches `rejected` /
   * `proof_owed`: it is the non-routine reconciliation event, and the people
   * who can settle are exactly the ones who need to see the file move.
   */
  "reconciliation.submitted": { action: "view", title: "Reconciliation submitted", link: sheet },
  "reconciliation.settled": {
    action: "view", title: "File reconciled", link: sheet,
    // Settling does not wait for missing cash, so the news says how much is missing.
    about: (p) => (Number(p.outstanding_ttc) > 0
      ? { facts: [[["Still to account for", "Reste à justifier"], { money: p.outstanding_ttc, currency: p.currency }]] }
      : {}),
  },
  "reconciliation.reopened": { action: "view", title: "Reconciliation re-opened", priority: "HIGH", link: sheet },
  "reconciliation.rejected": { action: "view", title: "Reconciliation sent back", priority: "HIGH", link: sheet },
  "reconciliation.proof_owed": { action: "view", title: "Receipt owed", priority: "HIGH", link: sheet },

  // ── Procurement ──
  "goods_received.created": { action: "view", title: "Goods received" },
  "supplier_invoice.posted": { action: "view", title: "Supplier invoice posted" },

  // ── HR ──
  "payroll.posted": { action: "view", title: "Payroll posted" },

  // ── Fleet compliance expiries (high-signal deadlines) ──
  "vehicle.insurance.expiring": { action: "view", title: "Vehicle insurance expiring", priority: "HIGH", about: expiry },
  "vehicle.visite_technique.expiring": { action: "view", title: "Vehicle inspection expiring", priority: "HIGH", about: expiry },
  "driver.license.expiring": {
    action: "view", title: "Driver licence expiring", priority: "HIGH",
    about: (p) => ({ ...expiry(p), person: p.driver_name, facts: [[["Licence class", "Catégorie"], p.license_class]] }),
  },
  "incident.status_changed": { action: "view", title: "Incident updated" },

  // ── Compliance & documents ──
  "compliance_flag.raised": { action: "view", title: "Compliance flag raised", priority: "HIGH", link: () => "/control/compliance-flags", about: (p) => ({ items: list(p.flags) }) },
  /*
   * Verification-portal signals (guide §5.5).
   *
   * `scanned_new_ip` is emitted ONLY when the tenant has switched
   * signature_policy.notify_on_scan on — the gate is in the portal service, not
   * here, because it is a tenant setting rather than a property of the event.
   * For a tenant issuing hundreds of delivery notes this would otherwise be
   * noise, and a channel that is noise gets muted wholesale.
   *
   * `scan_anomaly` is HIGH and is not subject to that toggle: one signature
   * verified more than the threshold allows in a rolling hour is either under
   * audit or being shopped around, and both are worth knowing either way.
   */
  "document_signature.scanned_new_ip": { action: "view", title: "Document verified from a new address" },
  "document_signature.scan_anomaly": {
    action: "view", title: "Unusual verification activity", priority: "HIGH",
    about: (p) => ({ count: p.scans_in_hour }),
  },

  // ── HR lifecycle ──
  // An application, from the careers page or added by a colleague (HIR-10). It
  // names the person and the role and opens the candidate, not the board: the
  // recruiter's next step is to read them.
  "vacancy.applicant_added": {
    action: "view",
    title: "New application",
    compose: ({ payload }) => {
      const p = payload || {};
      if (!p.applicant_name) return null;
      const fromSite = p.source === "careers" || p.source === "careers_open";
      return {
        title: fromSite ? "New application" : "New candidate",
        body: p.vacancy_title
          ? `${p.applicant_name}${fromSite ? " applied for " : " was added to "}${p.vacancy_title}.`
          : `${p.applicant_name} sent an open application.`,
      };
    },
    link: ({ payload }) => (payload && payload.applicant_id ? `/hr/candidates/${payload.applicant_id}` : null),
    // The event is about the vacancy; the email shows the person.
    about: (p) => ({
      person: p.applicant_name, job: p.vacancy_title,
      variant: String(p.source || "").startsWith("careers") ? null : "added",
      ...(p.applicant_id ? { ref: `applicant:${p.applicant_id}` } : {}),
    }),
  },
  // Both name the person in the TITLE (22/12/2026): several "Leave request
  // decided" in a row said nothing about whose, on a phone banner least of all.
  "leave_allowance.decided": {
    action: "view", title: "Leave request decided",
    compose: ({ resolved }) =>
      resolved && resolved.who ? { title: `${/^Mission, /.test(resolved.party) ? "Mission" : "Leave"} request: ${resolved.who}`, body: sentence(resolved.party) } : null,
  },
  "hr_contract.status_changed": {
    action: "view", title: "Contract status changed",
    compose: ({ resolved }) =>
      resolved && resolved.who ? { title: `Contract: ${resolved.who}`, body: sentence(resolved.party) } : null,
  },
  // Discipline (tracker I-07): an answer is the moment HR decides, so the
  // people who hold MOD-71 are told. The employee is told about their own
  // query and sanction directly by the hr_query / hr_sanction services.
  //
  // Named after the person and worded with the query's own subject, so HR can tell
  // two open queries apart from the bell ("Aicha Ngono answered a query" over
  // "Late arrival, 12 Oct"), where it used to read "Hr query 91ccc9ef". The static
  // title is the fallback when the record cannot be read.
  "hr_query.responded": {
    action: "view",
    title: "An employee answered a query",
    compose: ({ resolved }) =>
      resolved && resolved.who ? { title: `${resolved.who} answered a query`, body: resolved.label } : null,
  },

  // ── Assets ──
  "asset.disposed": {
    action: "view", title: "Asset disposed",
    about: (p) => ({
      facts: [
        [["Sold for", "Prix de cession"], xaf(p.proceeds)],
        [["Book value", "Valeur nette comptable"], xaf(p.nbv)],
        Number(p.gain_loss) < 0 ? [["Loss", "Moins-value"], xaf(-Number(p.gain_loss))] : [["Gain", "Plus-value"], xaf(p.gain_loss)],
      ],
    }),
  },
};

/** "invoice:<id>" to "<id>". */
function idOf(entityRef) { return encodeURIComponent(String(entityRef || "").split(":").slice(1).join(":")); }
/** A file's reconciliation opens by its file (`?dossier=`), not by its own id. */
function sheet({ payload }) { return payload && payload.dossier_id ? `/costing/reconciliation?dossier=${encodeURIComponent(payload.dossier_id)}` : null; }
function list(v) { return Array.isArray(v) ? v.slice(0, 6) : []; }
function xaf(v) { return { money: v, currency: "XAF" }; }
/** A paper that runs out: until when, and how long is left. */
function expiry(p) { return { due: p.expires_on, days: Math.max(0, Number(p.days_left) || 0) }; }

/** What the email adds for one event. Wording, not logic: a failure costs a detail, never the alert. */
function aboutOf(cfg, { payload, actorUserId }) {
  const p = payload || {};
  let own = {};
  try {
    own = (typeof cfg.about === "function" && cfg.about(p)) || {};
  } catch (err) {
    logger.warn({ err: err && err.message }, "[notify-events] about failed, the email goes with the record's own facts");
  }
  return { actorUserId, by: p.by || null, note: p.reason || null, ...own };
}

/** Up to four things by name, the rest counted; null when there is nothing. */
function labelled(items, one) {
  if (!Array.isArray(items) || !items.length) return null;
  const named = items.slice(0, 4).map(one).join(", ");
  return items.length > 4 ? `${named} and ${items.length - 4} more` : named;
}

// The old "type + short id" line, kept for a record that cannot be labelled.
const shortEntity = recordLabel.fallbackRef;
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** "annual leave, approved" -> "Annual leave, approved." */
const sentence = (s) => (s ? `${cap(String(s).trim())}.` : null);
/**
 * What an event says it is worth, as every record writes it: "89,438 XAF"
 * (CST-12). In francs when it knows them, else in the record's own currency: a
 * quotation of 2,157.97 EUR was announced as "2,158 XAF" (26/12/2026). Null for
 * nothing to say.
 */
function amountSaid(payload) {
  const { amount_xaf: francs, amount, total_ttc: total, currency } = payload || {};
  const known = francs !== undefined && francs !== null;
  const value = known ? francs : amount ?? total;
  return Number(value) > 0 ? moneyText(value, known ? "XAF" : currency || "XAF") : null;
}

/**
 * "From Paul Atiock (paul@goum.cm)." — the person at a client who did it, when
 * the event came from the client portal. The team must know WHO at the client
 * sent a file or declined an offer, not only which company; the email stays
 * beside the name because two people at one client can share a name.
 */
function byLine(by) {
  if (!by || typeof by !== "object") return null;
  const name = by.name ? String(by.name).trim() : "";
  const email = by.email ? String(by.email).trim() : "";
  if (!name && !email) return null;
  return `From ${name && email ? `${name} (${email})` : name || email}.`;
}

/**
 * The body of an event notification: "Invoice posted: FA-2026-0012, Acme (1,250,000 XAF)."
 *
 * The record is named by `resolved` (record-label.js: a reference, a name or a
 * subject) when it could be read, and by its type and short id ("Contact enquiry
 * 87817c1a") when not. A COLON, never a dash (CLAUDE.md rule six). The owner's
 * bell read "New enquiry — Contact enquiry 87817c1a." on 25 Nov 2026; every event
 * this builder announces went out the same way. Pure, so the test can read the
 * output of every title in NOTIFIABLE.
 */
function composeBody({ title, entityRef = null, payload = {}, resolved = null } = {}) {
  const amt = amountSaid(payload);
  const ent = resolved ? recordLabel.describe(resolved) : cap(shortEntity(entityRef));
  const who = byLine(payload && payload.by);
  const line = `${title}${ent ? `: ${ent}` : ""}${amt ? ` (${amt})` : ""}`;
  // A subject can already end on a full stop; do not double it.
  return `${line}${/[.!?]$/.test(line) ? "" : "."}${who ? ` ${who}` : ""}`;
}

/**
 * Title and body for one event. An entry's own `compose` wins when it has
 * something to say (an event about a person is better named after them), and any
 * failure in it falls back to the standard line: it is wording, not logic.
 */
function describeEvent(cfg, { entityRef, payload, resolved }) {
  if (typeof cfg.compose === "function") {
    try {
      const custom = cfg.compose({ resolved, payload: payload || {}, entityRef });
      if (custom && custom.title && custom.body) return { title: custom.title, body: custom.body };
    } catch (err) {
      logger.warn({ err: err && err.message }, "[notify-events] compose failed, using the standard line");
    }
  }
  // @french:keep the title has its French, and the bell puts this line together from it (alertWords, client/src/lib/server-words.ts)
  return { title: cfg.title, body: composeBody({ title: cfg.title, entityRef, payload, resolved }) };
}

/** The screen an event opens, when it is not the record it names. */
function linkOf(cfg, { entityRef, payload }) {
  if (typeof cfg.link !== "function") return null;
  try {
    return cfg.link({ payload: payload || {}, entityRef }) || null;
  } catch (err) {
    logger.warn({ err: err && err.message }, "[notify-events] link failed, opening the record instead");
    return null;
  }
}

/**
 * The approval answers whoever asked for it in person ("Your costing
 * CST-2026-0001 was approved."). The module's news of the same decision is for
 * everybody else: one decision is one bell per person.
 */
const ANSWERS = { approved: "approval.approved", rejected: "approval.rejected" };
async function answeredInPerson(client, { eventTypeKey, entityRef, recipients }) {
  const answer = ANSWERS[String(eventTypeKey).split(".").pop()];
  if (!answer || !entityRef || !recipients.length) return [];
  const repo = require("../../modules/notification/notification.repo");
  return (await recordLabel.guarded(client, () => repo.answeredBy(client, { userIds: recipients, entityRef, answer }))) || [];
}

/**
 * Raise notifications for one emitted event, if it's on the allowlist. Notifies
 * the module's permission-holders (excluding the actor). Returns the count sent.
 */
async function onEvent(client, { eventTypeKey, moduleKey, entityRef = null, actorUserId = null, payload = {} }) {
  // Client activity first (tenant review 29 Sep 2026, D3/D7): the client's own
  // people — account manager, "Also notify", CEO-role users — are told under
  // "Client activity", email on by default. Whoever that reached is left out of
  // the module broadcast below, so one upload is one bell per person.
  const clientTeam = require("./notify-client-team");
  const told = new Set(await clientTeam.onEvent(client, { eventTypeKey, entityRef, actorUserId, payload }));
  const cfg = NOTIFIABLE[eventTypeKey];
  if (!cfg || !moduleKey) return told.size;
  // Whoever was given a task about this very thing (LED-09) heard it from the task.
  for (const u of await require("../../modules/dashboard/workspace/team-task.service").toldByTask(client, entityRef)) told.add(u);
  // A website quote enquiry is one alert — the quote request's, above — not a
  // second "New lead" for the lead created in the same transaction.
  if (eventTypeKey === "lead.created" && (await clientTeam.isWebsiteQuoteLead(client, entityRef))) return 0;
  try {
    const repo = require("../../modules/notification/notification.repo");
    const service = require("../../modules/notification/notification.service");
    const recipients = await repo.recipientsWithPermission(client, moduleKey, cfg.action);
    for (const u of await answeredInPerson(client, { eventTypeKey, entityRef, recipients })) told.add(u);
    const resolved = await recordLabel.resolve(client, entityRef);
    const { title, body } = describeEvent(cfg, { entityRef, payload, resolved });
    const category = categoryFor(eventTypeKey);
    // PERF S5: one batched call instead of a loop of ~5 queries per recipient.
    // The actor is excluded here rather than inside notifyMany — "do not tell
    // me about my own action" is this fan-out's rule, not a property of
    // notification delivery.
    const targets = recipients.filter((u) => !(actorUserId && u === actorUserId) && !told.has(u));
      // `return await`, NOT `return`. In an async function `try { return p; }`
    // does NOT catch p's rejection — the return adopts the promise and the
    // rejection escapes the handler entirely. This function is documented and
    // relied upon as BEST-EFFORT (an event fan-out must never fail the business
    // operation that produced the event), and it was not: a notifyMany failure
    // propagated straight out to the caller. Found by the one test in
    // notify-events.test.js that was still asserting the real contract.
    return await service.notifyMany(client, targets, {
      eventTypeKey, title, body, entityRef,
      // Most events open the record they are about. An entry with its own
      // `link` opens the thing to act on instead.
      url: linkOf(cfg, { entityRef, payload }), category, priority: cfg.priority || "NORMAL",
      about: aboutOf(cfg, { payload, actorUserId }),
      // The queued delivery runs in THIS connection's environment, not LIVE by
      // default: a TEST event then reaches the sandbox, where email.service
      // suppresses every send and no device is registered (devices live in
      // LIVE) — "nothing from TEST may email or push anyone" (meeting 6, PR 4).
      ctx: { env: client && client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live" },
    });
  } catch (err) {
    logger.warn({ err, eventTypeKey }, "[notify-events] failed");
    return 0;
  }
}

module.exports = { onEvent, NOTIFIABLE, byLine, composeBody, describeEvent, aboutOf };
