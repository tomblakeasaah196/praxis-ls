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
/** The company's own currency, which a paper drawn in francs leaves unsaid. */
const BOOKS = ["currency", "currency", "Devise", "Currency", { inside: true }];
/** Who made it and who approved it: people of ours, known once it is signed. */
const APPROVED = ["approved_by_name", "approved_at"];
/** The approval of what has already happened (fact-papers.js), and the francs of its company. */
const FACT = ["approval", ...APPROVED];
const LINE_COUNT = ["line_count", "count", "Articles", "Items", { from: "lines.length" }];
const DATE = ["date", "day", "Date", "Date"];

/** A client's address and how the operations file names the shipment, on every client paper. `shipment` is the block that says which one it is. */
const CLIENT_PAPER = ["party_address", "file_ref", "subject", "transport_ref", "transport_ref_label", "shipment"];
/** The charge's names, headings and rate in the catalogue, beside each line. */
const CATALOGUE = ["dictionary_label_en", "dictionary_label_fr", "container", "tax_rate",
  "client_heading_code", "client_heading_en", "client_heading_fr", "client_heading_sort"];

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

  /** To a bank: who may sign on an account, up to what amount, alone or with somebody else. */
  BANK_AUTHORISATION: {
    title: { fr: "Lettre d'habilitation des signataires", en: "Signatory authorisation letter" },
    facts: [
      NUMBER, DATE,
      ["bank_name", "text", "Banque", "Bank"],
      ["account_label", "text", "Compte", "Account", { inside: true }],
      ["account_number", "text", "Numéro de compte", "Account number", { inside: true }],
      ["currency", "text", "Devise du compte", "Account currency", { inside: true }],
      ["signatory_count", "count", "Signataires habilités", "Authorised signatories", { from: "signatories.length" }],
    ],
    own: ["branch", "iban", "swift_bic", "holder", { signatories: ["full_name", "role_title", "rule_type", "limit_amount", "currency", "effective_from"] }],
    // The name under the line, until whoever approves it signs there.
    around: ["draft", "status", "signed_by"],
    rule: { record: ["company_letter", "letter_id"], until: { column: "status", states: ["APPROVED"] }, numbered: true, door: "NONE" },
  },

  /** To a client: what is late on their account. */
  DUNNING_LETTER: {
    title: { fr: "Lettre de relance", en: "Payment reminder" },
    facts: [
      NUMBER, CURRENCY, DATE,
      ["client", "text", "Client", "Client", { inside: true }],
      ["invoice_count", "count", "Factures en retard", "Late invoices", { from: "invoices.length" }],
      ["total", "money", "Total dû", "Total due"],
    ],
    own: ["body", { invoices: ["ref", "date", "days_late", "amount"] }],
    around: ["draft", "status", "client_lines"],
    covered: { amount_in_words: "the total due, in words" },
    rule: { record: ["company_letter", "letter_id"], until: { column: "status", states: ["APPROVED"] }, numbered: true, door: "NONE" },
  },

  /** What a client is asked for before the invoice. Paid or cancelled, its page goes on to say so. */
  DEPOSIT_INVOICE: {
    title: { fr: "Facture d'acompte", en: "Deposit invoice" },
    facts: [
      NUMBER, BOOKS, DATE,
      ["party", "party", "Client", "Client", { inside: true }],
      ["amount", "money", "Montant de l'acompte", "Deposit amount"],
    ],
    card: ["party"],
    own: ["covers", "pay_to", "cancelled"],
    around: [...CLIENT_PAPER, "quotation_ref", "payments", "status"],
    covered: { amount_in_words: "the amount, in words", totals: "the amount" },
    rule: { record: ["deposit_invoice", "deposit_invoice_id"], until: { column: "cancelled_at", states: null }, numbered: true, door: "NONE" },
  },

  /** Cash handed to somebody who brings the receipts back: its page follows what they still owe. */
  REGIE_ADVANCE: {
    title: { fr: "Avance à justifier", en: "Cash advance" },
    facts: [
      NUMBER, CURRENCY, DATE,
      ["party", "party", "Remise à", "Given to", { inside: true }],
      ["amount", "money", "Montant de l'avance", "Advance amount"],
      ["due_on", "day", "À justifier avant le", "Account for it by"],
    ],
    card: ["party"],
    own: [],
    around: ["status", "justified", "returned", "left", "dossier_ref", "request_number", "treasury_account", "purpose"],
    rule: { record: ["regie_advance", "regie_advance_id"], until: { column: "state", states: ["JUSTIFIED"] }, numbered: true, door: "NONE" },
  },

  /** How the company does something. Another wording is another version, signed again. */
  SOP_DOCUMENT: {
    title: { fr: "Procédure", en: "Procedure" },
    facts: [
      NUMBER,
      ["title", "text", "Procédure", "Procedure"],
      ["version", "count", "Version", "Version"],
      ["effective_on", "day", "En vigueur le", "In force from"],
    ],
    own: ["scope", "department", { sections: ["title", "body"] }],
    around: ["status", "review_on", "currency"],
    rule: { record: ["sop_document", "sop_document_id"], numbered: true, says: true, door: "NEW_VERSION" },
  },

  /** What is taken back from a client, on one of their invoices or on none. */
  CREDIT_NOTE: {
    title: { fr: "Avoir", en: "Credit note" },
    facts: [
      NUMBER, CURRENCY, DATE,
      ["original_ref", "text", "Facture d'origine", "Original invoice"],
      ["party", "party", "Client", "Client", { inside: true }],
      LINE_COUNT,
      ["service_ht", "money", "Services HT", "Services before VAT", { from: "totals.service_ht", inside: true }],
      ["disbursement_total", "money", "Débours", "Disbursements", { from: "totals.disbursement_total", inside: true }],
      ["vat_total", "money", "TVA", "VAT", { from: "totals.vat_total", inside: true }],
      ["total", "money", "Total de l'avoir TTC", "Credit total with VAT", { from: "totals.total_ttc" }],
    ],
    card: ["party"],
    own: ["posted_on", "reason", "family_order", { lines: ["label", "qty", "unit", "tax", "amount", "is_disbursement"] }],
    around: ["draft", "due", "status", "advance_received", ...CLIENT_PAPER, "client_headings", { lines: CATALOGUE }],
    covered: { amount_in_words: "the credit total, in words" },
    rule: { record: ["invoice", "invoice_id"], draft: true, numbered: true, door: "NONE" },
  },

  /*
   * What has already happened (vault/document_signature/fact-papers.js). The
   * record counts at once, and is closed once its paper is approved.
   */

  /** Money received. What it pays can still grow: the rest of it goes to a later invoice. */
  PAYMENT_RECEIPT: {
    title: { fr: "Reçu de paiement", en: "Payment receipt" },
    facts: [
      NUMBER, BOOKS, DATE,
      ["party", "party", "Client", "Client", { inside: true }],
      ["amount", "money", "Montant reçu", "Amount received"],
    ],
    card: ["party"],
    own: ["method", "paid"],
    around: ["draft", "method_words", "party_address", "allocations", "invoice_ref", "file_ref", "shipment", "lines", ...FACT],
    rule: { record: ["payment_receipt", "receipt_id"], draft: true, numbered: true, door: "NONE" },
  },

  /** What a supplier delivered against an order. */
  GOODS_RECEIVED: {
    title: { fr: "Bon de réception", en: "Goods received note" },
    facts: [
      NUMBER, DATE,
      ["po_ref", "text", "Bon de commande", "Purchase order"],
      ["supplier", "text", "Fournisseur", "Supplier", { inside: true }],
      LINE_COUNT,
    ],
    own: ["supplier_invoice_ref", "note", { lines: ["item", "ordered", "received", "condition"] }],
    around: ["currency", "supplier_lines", "received_by_name", "received_by_title", ...FACT],
    rule: { record: ["goods_received_note", "grn_id"], numbered: true, door: "NONE" },
  },

  /** What came into the warehouse, once it has been checked. */
  GRN: {
    title: { fr: "Bon de réception entrepôt", en: "Warehouse goods receipt" },
    facts: [NUMBER, DATE, LINE_COUNT],
    own: ["qa_status", "note", { lines: ["item", "ordered", "received", "condition"] }],
    around: ["currency", "po_ref", "file_ref", "client", "supplier", "location", ...FACT],
    rule: { record: ["grn_inbound", "grn_inbound_id"], numbered: true, door: "NONE" },
  },

  /** What somebody counted. An article renamed since is the same article. */
  CYCLE_COUNT_SHEET: {
    title: { fr: "Feuille de comptage", en: "Count sheet" },
    facts: [NUMBER, DATE, LINE_COUNT],
    own: [{ lines: ["expected", "counted", "variance"] }],
    around: ["currency", "location", "counted_by", { lines: ["item"] }, ...FACT],
    rule: { record: ["cycle_count", "cycle_count_id"], numbered: true, door: "NONE" },
  },

  /** A vehicle that went out and came back. */
  TRIP_SHEET: {
    title: { fr: "Feuille de route", en: "Trip sheet" },
    facts: [
      NUMBER,
      ["date", "day", "Départ", "Out"],
      ["returned_on", "day", "Retour", "Back"],
      ["vehicle", "text", "Véhicule", "Vehicle", { inside: true }],
      ["distance", "qty", "Distance (km)", "Distance (km)"],
    ],
    own: ["odometer_out", "odometer_in"],
    around: ["currency", "driver", "client", "file_ref", "origin", "destination", ...FACT],
    rule: { record: ["fleet_dispatch", "fleet_dispatch_id"], numbered: true, door: "NONE" },
  },

  /** A vehicle repaired or serviced, and what it cost. */
  WORK_ORDER: {
    title: { fr: "Ordre de réparation", en: "Work order" },
    facts: [
      NUMBER, BOOKS,
      ["date", "day", "Ouvert le", "Opened on"],
      ["closed_on", "day", "Terminé le", "Done on"],
      ["vehicle", "text", "Véhicule", "Vehicle", { inside: true }],
      ["cost", "money", "Coût total", "Total cost"],
    ],
    own: ["kind", "description", { parts: ["label", "qty", "unit_cost"] }],
    around: ["status", ...FACT],
    rule: { record: ["work_order", "work_order_id"], numbered: true, door: "NONE" },
  },
});

/** `balances.ledger_balance`, read from a paper's data. */
const at = (data, path) => path.split(".").reduce((o, key) => (o === null || o === undefined ? undefined : o[key]), data);

/** A paper's facts by name: `{ key, kind, fr, en, from, inside }`. */
const factsOf = (docType) => (RECORD_PAPERS[docType] ? RECORD_PAPERS[docType].facts : [])
  .map(([key, kind, fr, en, more = {}]) => ({ key, kind, fr, en, from: more.from || key, inside: Boolean(more.inside) }));

/** `{ [type]: what(paper, type) }`, for the four files that read this one. */
const eachPaper = (what) => Object.fromEntries(Object.entries(RECORD_PAPERS).map(([type, paper]) => [type, what(paper, type)]));

module.exports = { RECORD_PAPERS, CLIENT_PAPER, CATALOGUE, factsOf, eachPaper, at };
