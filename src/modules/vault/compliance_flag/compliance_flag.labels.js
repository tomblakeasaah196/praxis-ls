/**
 * Compliance flags in words a person reads (Vault › Compliance Flags redesign).
 *
 * The screen printed the rule key (`party.doc_missing`) as a title and the
 * record reference (`client:f7ce…`) as its subject. A rule key is an internal
 * name; nobody outside this file should have to know what one means. Each rule
 * here has:
 *
 *   problem  what is wrong, short, shown as the row's status ("Missing")
 *   area     which filter it sits under on the screen
 *   action   what fixing it looks like:
 *              document  a party document: Upload, Request, Waive
 *              record    open the record it is about (the 360 tab, the
 *                        invoice, the file) and fix it there; Waive
 *
 * PURE. The repo turns a flag row plus this into what the card renders.
 */
"use strict";

const DOCUMENT_RULES = new Set([
  "party.doc_missing",
  "party.doc_expiring",
  "party.doc_expired",
  "party.doc_rejected",
  "party.scan_pending",
  "party.scan_overdue",
  "party.doc_unchecked",
  // An employee's paper (15280): titled by the document like a party's, but
  // fixed on the employee's Documents tab, so its action is "record".
  "staff.doc_missing",
  "staff.doc_requested",
  "staff.doc_rejected",
  "staff.doc_to_check",
  "staff.doc_expiring",
  "staff.doc_expired",
]);

const RULES = {
  "party.doc_missing": { problem: "Missing", area: "documents" },
  "party.doc_expiring": { problem: "Expiring soon", area: "documents" },
  "party.doc_expired": { problem: "Expired", area: "documents" },
  "party.doc_rejected": { problem: "Rejected", area: "documents" },
  "party.scan_pending": { problem: "Awaiting scan", area: "documents" },
  // The file is there: what is left is Verify, on the client's Documents tab.
  "party.doc_unchecked": { problem: "Not checked yet", area: "documents", tab: "Documents" },
  "party.scan_overdue": { problem: "Scan overdue", area: "documents" },
  "party.field_missing": { problem: "Detail missing", area: "parties", tab: "Overview" },
  "party.bank_unverified": { problem: "Bank account not verified", area: "parties", tab: "Banks" },
  "party.sanctions_hit": { problem: "Screening hit to review", area: "parties", tab: "Overview" },
  "party.credit_over_limit": { problem: "Over credit limit", area: "parties", tab: "Financial" },
  "party.high_risk": { problem: "High-risk party", area: "parties", tab: "Overview" },
  "party.missing_legal_name": { problem: "Legal name not set", area: "parties", tab: "Overview" },
  "party.gl_mismatch": { problem: "Ledger does not match invoices", area: "finance", tab: "Financial" },
  "cost_entry.missing_proof": { problem: "Cost without proof", area: "finance" },
  "procurement.unmatched": { problem: "Invoice without goods receipt", area: "finance" },
  "regie.aged_unjustified": { problem: "Advance not justified", area: "finance" },
  "disbursement.tax_violation": { problem: "Disbursement carries tax", area: "finance" },
  "signature.wet_unreconciled": { problem: "Paper signature not returned", area: "signatures" },
  "staff.doc_missing": { problem: "Missing", area: "staff", tab: "Documents" },
  "staff.doc_requested": { problem: "Requested, not sent", area: "staff", tab: "Documents" },
  "staff.doc_rejected": { problem: "Sent back", area: "staff", tab: "Documents" },
  "staff.doc_to_check": { problem: "To check", area: "staff", tab: "Documents" },
  "staff.doc_expiring": { problem: "Expiring soon", area: "staff", tab: "Documents" },
  "staff.doc_expired": { problem: "Expired", area: "staff", tab: "Documents" },
  "dictionary.proof_missing.cash_request": { problem: "Receipt missing", area: "finance" },
  "dictionary.proof_missing.cost_entry": { problem: "Receipt missing", area: "finance" },
};

const AREAS = ["documents", "parties", "staff", "finance", "signatures"];

/** The rule keys under one area, for the SQL filter. */
const rulesInArea = (area) => Object.keys(RULES).filter((k) => RULES[k].area === area);

/**
 * The document name a party document flag is about, read from its message when
 * the row predates `document_type_id`. The engine writes these messages, so the
 * shapes are known: "Missing X", "X expired", "X expires in 12d", "X rejected",
 * "X awaiting digital scan", "X digital scan overdue", "X not checked yet".
 */
function documentNameFrom(message) {
  const m = String(message || "");
  const patterns = [
    /^Missing (.+)$/,
    /^(.+) expired$/,
    /^(.+) expires in -?\d+d$/,
    /^(.+) rejected$/,
    /^(.+) awaiting digital scan$/,
    /^(.+) digital scan overdue$/,
    /^(.+) requested$/,
    /^(.+) sent back$/,
    /^(.+) awaiting check$/,
    /^(.+) not checked yet$/,
  ];
  for (const re of patterns) {
    const hit = re.exec(m);
    if (hit) return hit[1];
  }
  return m || null;
}

/** "X expires in 12d" → "Expires in 12 days". */
function expiringProblem(message) {
  const hit = /expires in (-?\d+)d$/.exec(String(message || ""));
  if (!hit) return "Expiring soon";
  const n = Number(hit[1]);
  if (n <= 0) return "Expires today";
  return n === 1 ? "Expires tomorrow" : `Expires in ${n} days`;
}

/**
 * One flag as the card shows it.
 *
 * `title` is the thing (the document's name, the field, or the rule's own
 * problem when the record is the thing), `problem` the status beside it, and
 * `detail` the engine's own sentence when it adds something the title does
 * not (an amount, a date).
 */
function present(flag, { documentName = null } = {}) {
  const rule = RULES[flag.rule_key] || null;
  const isDocument = DOCUMENT_RULES.has(flag.rule_key);
  let title;
  let problem = rule ? rule.problem : "Needs review";
  let detail = null;
  if (isDocument) {
    title = documentName || documentNameFrom(flag.message) || "Document";
    if (flag.rule_key === "party.doc_expiring" || flag.rule_key === "staff.doc_expiring") problem = expiringProblem(flag.message);
  } else if (flag.rule_key === "party.field_missing") {
    title = documentNameFrom(flag.message) || "A required detail";
  } else {
    title = problem;
    problem = null;
    // "Legal name not set" is the problem itself: said once.
    detail = flag.message && flag.message !== title ? flag.message : null;
  }
  return {
    title,
    problem,
    detail,
    area: rule ? rule.area : "finance",
    action: isDocument && flag.rule_key !== "party.doc_unchecked" ? "document" : "record",
    tab: rule && rule.tab ? rule.tab : (isDocument ? "Documents" : null),
  };
}

/** How loud a severity is, for sorting a card by its worst flag. */
const SEVERITY_RANK = { HARD_BLOCK: 6, RED: 5, SOFT_BLOCK_RECOMMENDATION: 4, ESCALATED: 3, WARN: 2, INFO: 1 };
const rank = (s) => SEVERITY_RANK[String(s || "").toUpperCase()] || 0;
const worst = (severities) => (severities || []).reduce((a, s) => (rank(s) > rank(a) ? s : a), null);

module.exports = { RULES, AREAS, DOCUMENT_RULES, rulesInArea, documentNameFrom, expiringProblem, present, SEVERITY_RANK, rank, worst };
