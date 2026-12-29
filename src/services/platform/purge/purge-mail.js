/**
 * The purge console's three emails, in the Praxis LS look (alert-mail.js):
 *
 *   approvalRequest  to the tenant CEO: what Praxis is asking to delete, why,
 *                    and an Approve link valid 72 hours (Q24).
 *   code             to the Praxis admin running it: the 6-digit code, valid 10
 *                    minutes, with what it unlocks.
 *   receipt          to the tenant CEO, with a copy to Root Admins: what was
 *                    deleted, the numbers freed and gaps left, the log
 *                    reference, and how long the files are kept.
 *
 * Praxis-branded, not the tenant's (answered 10/12/2026): the purge is Praxis
 * acting, on the tenant's request, from outside the tenant's app.
 *
 * Every model is plain data, so a test can read what a person will read.
 * Dates are day-first; nothing here contains a dash used as punctuation.
 */
"use strict";

const alertMail = require("../alert-mail");
const labels = require("./labels");
const { dmy } = require("./plan");

/** A removed person's categories (PRG-03), singular and plural. */
const CATEGORY_WORDS = {
  files: ["open operation file", "open operation files"], tasks: ["open task", "open tasks"],
  clients: ["client, supplier or lead", "clients, suppliers and leads"], approvals: ["pending approval", "pending approvals"],
  mailbox: ["mailbox item", "mailbox items"], documents: ["document", "documents"],
};

// The tables an email names one by one; the rest are summed as "more records".
// Their words come from the one map, labels.js.
const NAMED = new Set([
  "dossier", "costing", "quotation", "deposit_invoice", "company_letter", "invoice", "journal_entry", "journal_line", "document_vault",
  "client_master", "supplier_master", "lead", "client_contact", "supplier_contact", "email_thread",
  "email_message", "meeting", "quote_request", "transit_order", "delivery_note", "purchase_order",
  "goods_received_note", "supplier_invoice", "cash_request", "hr_contract", "document_signature",
  "purchase_request", "regie_advance", "treasury_transfer", "debt_engagement", "reconciliation", "cash_count", "salary_advance_request",
  "client_application", "client_document", "supplier_document", "entity_document", "contact_enquiry",
  "extra_charge_simulation", "task", "calendar_event", "vacancy", "job_applicant", "talent_pool", "leave_request",
  "attendance_day", "appraisal_cycle", "training", "onboarding_checklist", "vehicle", "driver_license", "fleet_dispatch",
  "work_order", "asset", "office_expense", "comms_group", "comms_message",
]);

/** "3 quotations, 2 invoices and credit notes, 14 more records". */
function countsText(counts) {
  const named = [];
  let other = 0;
  for (const [table, n] of Object.entries(counts || {})) {
    if (CATEGORY_WORDS[table]) named.push(`${n} ${CATEGORY_WORDS[table][n === 1 ? 0 : 1]}`);
    else if (NAMED.has(table)) named.push(`${n} ${labels.words(table, n)}`);
    else other += n;
  }
  if (other) named.push(`${other} more record${other === 1 ? "" : "s"}`);
  return named.join(", ") || "nothing";
}

/** Papers somebody outside holds: a client's, or a supplier's. */
const ALREADY_OUT = "Already Sent, Received or Signed";
/** Money an approved bank reconciliation or cash count had in its balance (money.js, counted). */
const ALREADY_COUNTED = "Already Counted";

/** What the CEO should know before saying yes: what is already out, what an approved check already counted, and what stays. */
function warnings(plan) {
  const of = (yes) => plan.warnings.filter((w) => (w.code === "counted") === yes).map((w) => w.message);
  return [
    { title: ALREADY_OUT, items: of(false) },
    { title: ALREADY_COUNTED, items: of(true) },
    // A request made before 26/12/2026 has none.
    { title: "Good to Know", items: (plan.notes || []).map((n) => n.message) },
  ].filter((x) => x.items.length);
}

function nodeItems(plan, limit = 12) {
  const docs = plan.nodes.filter((n) => n.phase === "doc" && (n.via === "root" || n.via === "child" || n.via === "related"));
  const items = docs.slice(0, limit).map((n) => `${n.what}${n.number ? " " + n.number : ""}${n.status ? " (" + String(n.status).toLowerCase().replace(/_/g, " ") + ")" : ""}`);
  if (docs.length > limit) items.push(`and ${docs.length - limit} more`);
  return items;
}

/** What happens to each category of a removed person's work. */
function personItems(plan) {
  // A person who never signed in: the employee record, deleted or terminated.
  if (plan.employee) return [...plan.employee.sentences, "Their name stays on everything they already did, where there is anything."];
  const items = (plan.categories || []).filter((cat) => cat.count).map((cat) => `${cat.label} (${cat.count}): ${cat.outcome}`);
  items.push("Their sign-in is closed, their access to every mailbox ends, and their employee record is marked Terminated.");
  items.push("Their name stays on everything they already did.");
  return items;
}

const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;

/**
 * What happens to the emails, in one sentence: the request's choice, stated in
 * the CEO's approval email, on the approval page and in the receipt.
 */
function mailSentence(m, several = true) {
  if (!m || !m.threads) return several ? "None of these records has emails linked to it." : "No email is linked to it.";
  const whose = several ? "Their" : "Its";
  const what = `${plural(m.threads, "email conversation", "email conversations")} (${plural(m.messages, "email", "emails")}, ${plural(m.attachments, "attachment", "attachments")})`;
  return m.choice === "unlink"
    ? `${whose} emails are kept: ${what} stay in the mailbox, no longer linked to anything deleted.`
    : `${whose} emails are deleted too: ${what}.`;
}

/** One line per record of a request of several: the record, then what goes with it. */
function batchItems(plan) {
  return (plan.items || []).map((it) => {
    if (it.covered_by) return `${it.label}: removed with ${it.covered_by}.`;
    return `${it.label}: ${countsText(it.plan.counts)}.`;
  });
}

function batchApprovalRequest({ request, tenant, plan, link, consoleUrl }) {
  const sections = [
    { title: "What Would Be Deleted", items: batchItems(plan) },
    { title: "Emails", items: [mailSentence(plan.mail)] },
  ];
  const freed = plan.numbers.filter((x) => x.outcome === "freed").map((x) => `${x.number} becomes free and is reused by the next document.`);
  const gaps = plan.numbers.filter((x) => x.outcome === "gap").map((x) => `${x.number} stays unused; the gap is recorded.`);
  if (freed.length || gaps.length) sections.push({ title: "Numbers", items: [...freed, ...gaps] });
  sections.push(...warnings(plan));
  return alertMail.render({
    tone: "urgent",
    label: "Your Approval",
    title: `Praxis LS asks to delete ${request.root_label} for good`,
    lead: [
      `${request.requested_by_name} at Praxis LS has prepared the permanent deletion of these test records from your live data, with everything connected to them.`,
      "Nothing is deleted unless you approve. All of them are deleted together or none is. Praxis keeps a sealed record of what was removed.",
    ],
    facts: [
      ["Organisation", tenant.display_name || tenant.slug],
      ["Reference", request.ref],
      ["Asked by", `${request.requested_by_name}, Praxis LS`],
      ["Reason", request.reason],
      ["In total", countsText(plan.counts)],
      ["Link valid until", `${dmy(request.approval_expires_at)} ${new Date(request.approval_expires_at).toISOString().slice(11, 16)} UTC`],
    ],
    sections,
    action: { label: "Review and Approve", url: link },
    consoleUrl,
    event: "purge.approval_requested",
    reason: "You get this because you are the CEO on file for this organisation in Praxis LS. If you did not ask for this, do not approve it, and reply to this email.",
  });
}

function approvalRequest({ request, tenant, plan, link, consoleUrl }) {
  if (plan.kind === "person") return personApprovalRequest({ request, tenant, plan, link, consoleUrl });
  if (plan.kind === "batch") return batchApprovalRequest({ request, tenant, plan, link, consoleUrl });
  const facts = [
    ["Organisation", tenant.display_name || tenant.slug],
    ["Reference", request.ref],
    ["Asked by", `${request.requested_by_name}, Praxis LS`],
    ["Reason", request.reason],
    ["In total", countsText(plan.counts)],
    ["Link valid until", `${dmy(request.approval_expires_at)} ${new Date(request.approval_expires_at).toISOString().slice(11, 16)} UTC`],
  ];
  const sections = [{ title: "What Would Be Deleted", items: nodeItems(plan) }];
  if (plan.journal.length) {
    sections.push({ title: "Accounting", items: [`${plan.journal.length} journal ${plan.journal.length === 1 ? "entry" : "entries"} posted by these documents, removed with them.`] });
  }
  // A request made before 26/12/2026 has no choice for its emails.
  if (plan.mail) sections.push({ title: "Emails", items: [mailSentence(plan.mail, false)] });
  const freed = plan.numbers.filter((n) => n.outcome === "freed").map((n) => `${n.number} becomes free and is reused by the next document.`);
  const gaps = plan.numbers.filter((n) => n.outcome === "gap").map((n) => `${n.number} stays unused; the gap is recorded.`);
  if (freed.length || gaps.length) sections.push({ title: "Numbers", items: [...freed, ...gaps] });
  sections.push(...warnings(plan));
  return alertMail.render({
    tone: "urgent",
    label: "Your Approval",
    title: `Praxis LS asks to delete ${request.root_label} for good`,
    lead: [
      `${request.requested_by_name} at Praxis LS has prepared the permanent deletion of ${request.root_label} and everything it holds, from your live data.`,
      "Nothing is deleted unless you approve. Once deleted it cannot be undone in the app; Praxis keeps a sealed record of what was removed.",
    ],
    facts,
    sections,
    action: { label: "Review and Approve", url: link },
    consoleUrl,
    event: "purge.approval_requested",
    reason: "You get this because you are the CEO on file for this organisation in Praxis LS. If you did not ask for this, do not approve it, and reply to this email.",
  });
}

function personApprovalRequest({ request, tenant, plan, link, consoleUrl }) {
  const name = plan.person.full_name;
  return alertMail.render({
    tone: "urgent",
    label: "Your Approval",
    title: `Praxis LS asks to remove ${name} from your live data`,
    lead: [
      `${request.requested_by_name} at Praxis LS has prepared the removal of ${name} ${plan.person.email ? `(${plan.person.email})` : "(no sign-in account)"}, as described below.`,
      "Nothing happens unless you approve. Praxis keeps a sealed record of every change.",
    ],
    facts: [
      ["Organisation", tenant.display_name || tenant.slug],
      ["Reference", request.ref],
      ["Asked by", `${request.requested_by_name}, Praxis LS`],
      ["Reason", request.reason],
      ["Link valid until", `${dmy(request.approval_expires_at)} ${new Date(request.approval_expires_at).toISOString().slice(11, 16)} UTC`],
    ],
    sections: [{ title: "What Would Happen", items: personItems(plan) }],
    action: { label: "Review and Approve", url: link },
    consoleUrl,
    event: "purge.approval_requested",
    reason: "You get this because you are the CEO on file for this organisation in Praxis LS. If you did not ask for this, do not approve it, and reply to this email.",
  });
}

function code({ request, tenant, user, code: digits, minutes, consoleUrl }) {
  return alertMail.render({
    tone: "notice",
    label: "Purge Code",
    title: `Your purge code is ${digits}`,
    lead: [
      `Use it within ${minutes} minutes to run purge ${request.ref} on ${tenant.display_name || tenant.slug}: ${request.root_label}.`,
      "Never share it. Nobody at Praxis LS will ask you for it.",
    ],
    facts: [
      ["Code", digits],
      ["Purge", request.ref],
      ["Requested by", user.full_name || user.email],
    ],
    consoleUrl,
    event: "purge.code",
    reason: "You get this because you asked the console for a purge code. If you did not, change your password.",
  });
}

function receipt({ request, tenant, result, quarantineUntil, consoleUrl }) {
  const freed = result.numbers.filter((n) => n.outcome === "freed").map((n) => `${n.number} freed: the next document reuses it.`);
  const gaps = result.numbers.filter((n) => n.outcome === "gap").map((n) => `${n.number} not reused: the gap is recorded.`);
  const person = request.kind === "person";
  const several = request.root_type === "batch" && request.plan && request.plan.kind === "batch";
  const sections = [person
    ? { title: "What Happened", items: personItems(request.plan || {}) }
    : { title: "What Was Deleted", items: several ? batchItems(request.plan) : [countsText(result.counts)] }];
  if (!person && request.plan && request.plan.mail) sections.push({ title: "Emails", items: [mailSentence(request.plan.mail, !!several)] });
  if (result.journal.length) sections.push({ title: "Accounting", items: [`${result.journal.length} journal ${result.journal.length === 1 ? "entry" : "entries"} removed.`] });
  if (freed.length || gaps.length) sections.push({ title: "Numbers", items: [...freed, ...gaps] });
  return alertMail.render({
    tone: "clear",
    label: person ? "Removed" : "Deleted",
    title: person ? `${request.root_label.replace(/^Person /, "")} was removed` : `${request.root_label} was deleted`,
    lead: [
      person
        ? `On your approval, Praxis LS removed ${request.root_label.replace(/^Person /, "")} from your live data, with the handover you approved.`
        : several
          ? `On your approval, Praxis LS deleted ${request.root_label} and everything connected to them from your live data.`
          : `On your approval, Praxis LS deleted ${request.root_label} and everything it held from your live data.`,
      quarantineUntil
        ? `Its files are kept, sealed, until ${dmy(quarantineUntil)}, then destroyed. The record of what was removed is kept for good.`
        : "The record of what was removed is kept for good.",
    ],
    facts: [
      ["Organisation", tenant.display_name || tenant.slug],
      ["Reference", request.ref],
      ["Reason", request.reason],
      ["Run by", `${result.actor_name}, Praxis LS`],
      ["Approved", `${request.approved_by_name || request.ceo_name || "CEO"}, ${request.approved_via === "document" ? "by signed document" : "by email link"}`],
      ["Record seal", result.snapshot_sha256.slice(0, 16)],
    ],
    sections,
    consoleUrl,
    event: "purge.executed",
    reason: "You get this because you approved this deletion, or you are a Praxis LS Root Admin.",
  });
}

module.exports = { approvalRequest, code, receipt, countsText, mailSentence, batchItems };
