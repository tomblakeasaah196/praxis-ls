/**
 * The papers of our own books and stores that can be signed, one entry each
 * (SIG-08, owner decision, 29/12/2026: "any paper that is signed prints a code
 * that works, internal papers too").
 *
 * The first papers wrote theirs in five files: the payload, what else the page
 * prints, how it is corrected, what the check page says, and whether it is
 * signed by hand. Nothing said where the next one stopped. These say it once:
 *
 *   title    its name on the check page.
 *   facts    the payload, in this order: `[key, kind, French, English, more]`.
 *            Each is read from the field of its own name, or from `more.from`.
 *            The check page shows it, unless `more.inside`: that page is public,
 *            so no name of a person, no account and no line of ours.
 *   card, own, around, covered
 *            the rest of what the page prints (printed-fields.js says which is
 *            which). `own` moves with the paper; `around` moves without it.
 *   rule     how it is held and corrected (paper-rules.js).
 *   wet      it may also be signed by hand and scanned back.
 *
 * ⚠ As in canonical.js: signatures are made with these. Never rename, drop or
 *   reorder a fact, and never edit `own`: tests/unit/signature-canonical.test.js
 *   pins each to a digest.
 *
 * What a new one still needs: how its record is read (template.service
 * `loadRecord`), a box for whoever approves it (its template), the company's
 * choice of signature (a `signature_policy` row in a migration), and its line in
 * vault/document_signature/approver-signs.js.
 */
"use strict";

const NUMBER = ["number", "text", "Numéro", "Reference"];
const CURRENCY = ["currency", "text", "Devise", "Currency", { inside: true }];
/** Who made it and who approved it: people of ours, known once it is signed. */
const APPROVED = ["approved_by_name", "approved_at"];

const RECORD_PAPERS = Object.freeze({
  /** From our books to the bank's statement, at the end of a month. */
  BANK_RECONCILIATION: {
    title: { fr: "État de rapprochement bancaire", en: "Bank reconciliation" },
    facts: [
      NUMBER, CURRENCY,
      ["period_start", "day", "Du", "From"],
      ["period_end", "day", "Au", "To"],
      ["ledger_balance", "money", "Solde selon notre comptabilité", "Balance per our ledger", { from: "balances.ledger_balance" }],
      ["statement_balance", "money", "Solde selon le relevé", "Balance per the statement", { from: "balances.statement_balance" }],
    ],
    own: ["matched_count", { balances: ["deposits_in_transit", "outstanding_payments", "unrecorded_credits", "unrecorded_debits", "unexplained_difference"] }],
    // An item outstanding that day is matched the month after: the list is read
    // from the books as they are, and the signed file keeps the one of the day.
    around: ["status", "account", "account_code", "outstanding", "prepared_by_name", "prepared_at", ...APPROVED],
    rule: { record: ["reconciliation", "reconciliation_id"], draft: true, numbered: true, door: "NONE" },
  },

  /** What was in the box, note by note. */
  CASH_COUNT_SHEET: {
    title: { fr: "Procès-verbal de comptage de caisse", en: "Cash count sheet" },
    facts: [
      NUMBER, CURRENCY,
      ["counted_on", "day", "Compté le", "Counted on"],
      ["counted_total", "money", "Total compté", "Counted total"],
      ["ledger_balance", "money", "Solde selon notre comptabilité", "Balance per our ledger"],
      ["difference", "money", "Écart", "Difference"],
    ],
    own: ["denominations", "variance_reason", "attested_at"],
    around: ["status", "account", "account_code", "custodian_name", "witness_name", ...APPROVED],
    covered: { amount_in_words: "the counted total, in words" },
    rule: { record: ["cash_count", "cash_count_id"], draft: true, numbered: true, door: "NONE" },
  },

  /**
   * What a file was budgeted and what it cost. What was paid out since, and the
   * papers added as proof, are the file going on: the cost Finance settled is
   * what it signs.
   */
  RECONCILIATION_STATEMENT: {
    title: { fr: "Rapprochement du dossier", en: "Budget reconciliation" },
    facts: [
      NUMBER, CURRENCY,
      ["dossier_ref", "text", "Dossier", "Operations file"],
      ["revision", "count", "Révision", "Revision", { inside: true }],
      ["party", "party", "Client", "Client", { inside: true }],
      ["actual_total", "money", "Coût réel", "Actual cost", { from: "totals.actual_ttc" }],
      ["returned_total", "money", "Rendu", "Handed back", { from: "totals.returned" }],
    ],
    card: ["party"],
    own: ["note", { lines: ["label", "actual_ttc", "variance_reason"] }],
    around: ["date", "status", "status_words", "dossier_title", "service", "findings", "settled_at", "settled_by_name", "prepared_by_name", "prepared_at",
      { lines: ["item_code", "budget_ttc", "disbursed", "variance", "proofs", "justification_required"] },
      { totals: ["budget_ttc", "disbursed", "variance", "outstanding"] }],
    // A file opened again is a new round, which prints its own revision.
    rule: { record: ["dossier_reconciliation", "reconciliation_id"], until: { column: "status", states: ["SETTLED"] }, numbered: true, says: true, door: "NONE" },
  },
});

/** `balances.ledger_balance`, read from a paper's data. */
const at = (data, path) => path.split(".").reduce((o, key) => (o === null || o === undefined ? undefined : o[key]), data);

/** A paper's facts by name: `{ key, kind, fr, en, from, inside }`. */
const factsOf = (docType) => (RECORD_PAPERS[docType] ? RECORD_PAPERS[docType].facts : [])
  .map(([key, kind, fr, en, more = {}]) => ({ key, kind, fr, en, from: more.from || key, inside: Boolean(more.inside) }));

/** `{ [type]: what(paper, type) }`, for the four files that read this one. */
const eachPaper = (what) => Object.fromEntries(Object.entries(RECORD_PAPERS).map(([type, paper]) => [type, what(paper, type)]));

module.exports = { RECORD_PAPERS, factsOf, eachPaper, at };
