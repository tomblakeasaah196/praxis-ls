/**
 * Everything a signed paper prints, by type (SIG-02).
 *
 * canonical.js names the figures and the parties a signature attests to. A
 * paper prints more than that: the vessel, the marks, the terms, the remarks.
 * Until 26/12/2026 those could change after both sides had signed and the check
 * page still said it was the exact document. This file lists the rest, and the
 * payload carries a digest of each.
 *
 *   own      what the paper's own record says. Read again on every check: a
 *            change means this is no longer the paper that was signed.
 *   around   what the paper prints from somewhere else, or from what happens
 *            after it is signed: the client's address, the operations file, a
 *            name from the catalogue, a status, a payment. Kept as it was when
 *            signed. When it moves, the signed file still says what it said and
 *            nobody altered the paper, so it never makes a signature "modified".
 *   card     the fields of the payload itself that are read from a card (the
 *            client's, the supplier's, the employee's). While the paper names
 *            the same card, they stay as signed: a client that moves house has
 *            not altered its invoices. Another card is a change like any other.
 *   covered  what is printed and proved by another field, with that field.
 *
 * DIGESTS, NEVER VALUES. The payload is what the public check page reads: a bank
 * account or the reason for a deduction must not travel there because it is
 * printed.
 *
 * A list holds plain names, or `{ name: [names inside] }` for a list or a group.
 * tests/unit/signature-printed-fields.test.js changes every value a paper's
 * sample holds and fails when the page prints one this file does not name.
 *
 * ⚠ As in canonical.js: never edit an entry that signatures were made with. A
 *   new printed field goes into a new payload version.
 */
"use strict";

const crypto = require("crypto");
const { eachPaper } = require("./record-papers");

/** A client's address and how the operations file names the shipment, on every client paper. `shipment` is the block that says which one it is. */
const CLIENT_PAPER = ["party_address", "file_ref", "subject", "transport_ref", "transport_ref_label", "shipment"];
/** The charge's names, headings and rate in the catalogue, beside each line. */
const CATALOGUE = ["dictionary_label_en", "dictionary_label_fr", "container", "tax_rate",
  "client_heading_code", "client_heading_en", "client_heading_fr", "client_heading_sort"];
const WORDS = "a figure the payload carries, in words";

const PRINTED = new Map(Object.entries({
  FINAL_INVOICE: {
    card: ["party"],
    own: ["posted_on", "advance_received", "advance_vat", "deposits", "family_order", { lines: ["is_disbursement"] }],
    around: [...CLIENT_PAPER, "client_headings", { lines: CATALOGUE }],
    covered: { amount_in_words: WORDS },
  },

  PROFORMA_ADVANCE: {
    card: ["party"],
    own: ["paid", "covers"],
    around: [...CLIENT_PAPER, "approval", "approved_by_name", "approved_at"],
    covered: {},
  },

  QUOTATION: {
    card: ["party"],
    own: ["title", "version", "notes", "terms", "payment_terms_days", "family_billing", "family_order", { lines: ["is_disbursement"] }],
    around: ["subject", "contact", "exchange", "shipment", "client_headings", { lines: CATALOGUE }],
    covered: {},
  },

  PURCHASE_ORDER: {
    card: ["party"],
    own: ["delivery_on", "due_on", "delivery_location", "payment_means", "pay_days", "air_rate", "adv_paid", "remarks",
      { totals: ["withholding", "net_payable"] }],
    around: ["status", "issuer_name", "issuer_title", "approver_name", "approver_title"],
    covered: { amount_in_words: WORDS },
  },

  /** Who asks is a person's card; who approved is known once it is signed. */
  PURCHASE_REQUEST: {
    card: ["party"],
    own: [],
    around: ["requester_name", "requester_title", "approver_name", "approver_title"],
    covered: {},
  },

  DELIVERY_NOTE: {
    // No card: who receives and where is written on the note itself.
    card: [],
    own: ["delivery_date", { lines: ["marks", "gross_weight_kg"] },
      { containers: ["container_no", "seal_no", "container_type", "qty", "gross_weight_kg", "redelivery_reason"] }],
    // The gate fills these in after we have signed: the note finishing its life.
    around: ["issued_date", "status_words", "cancel_reason", "position", "containerised", "client_name", "delivery_address", "shipment",
      "transport_ref", "transport_ref_label", "reservations", "received_by_name", "received_at", "issued_by_name"],
    covered: {},
  },

  TRANSIT_ORDER: {
    card: ["party"],
    own: ["direction", "declared_value", "declared_value_xaf", "currency", "regimes", "regime_code", "customs_regime_other", "insurance_type",
      "surveyor_party", "documents", "instructions", "packages_total", "gross_weight",
      { lines: ["marks", "packages", "weight", "hs_code", "value_amount"] }],
    // The regime's names and its CAMCIS code are the company's list, which may be reworded.
    around: ["client_lines", "conveyance", "conveyance_label", "transport_ref", "transport_ref_label", "arrival_date",
      "departure_date", "place_of_delivery", "status_words", "cancel_reason", "declaration_ref", "lodged_date", "issued_date",
      "signed_date", "signed_by_name", "regime_words"],
    covered: {},
  },

  /**
   * A budget is a price for a shipment, and the shipment is read from the file:
   * it stays as it was priced, also when the file is opened after the approval.
   * The remarks are the pricer's note, and the page prints them under three
   * signatures.
   */
  COSTING: {
    card: ["party", "shipment", "dossier_ref"],
    own: ["remarks"],
    around: ["status_words", "client_block", "service", "shipment", "prepared_by", "approvals", "amendment", "request_ref",
      { lines: ["item_code", "label_i18n", "container"] }],
    covered: { amount_in_words: WORDS },
  },

  /** The payments come after the approval, and each has its own receipt. */
  CASH_REQUEST: {
    card: ["party"],
    own: ["method_details", "overhead_justification", "remarks"],
    around: ["status_words", "requisitioner", "payments", "paid_total", "balance", "budget_totals",
      "validated_by_name", "validated_by_title", "validated_at", "approved_by_name", "approved_by_title", "approved_at",
      "rejection_reason", "over_budget_reason", "settlement_reason", { lines: ["budget"] }],
    covered: { amount_in_words: WORDS, "lines.claim": "the line's quantity, price and VAT", received_by_name: "beneficiary" },
  },

  CASH_PAYMENT_RECEIPT: {
    card: ["party", "treasury_account"],
    own: ["instalment_no", "beneficiary", "memo"],
    // One more payment tomorrow makes "1 of 2" today's "1 of 3".
    around: ["instalment_count", "paid_by_name", "paid_by_title", "approved_by_name", "approved_by_title", "received_at", "received_ack_kind"],
    covered: { amount_in_words: WORDS },
  },

  /** The wording itself is in `text_sha256`; the parties' block is set apart from it. */
  EMPLOYMENT_CONTRACT: {
    card: [],
    own: ["layout", "party_title", "parties", "salutation", "acceptance", "signOff", "closing"],
    around: ["status", "draft"],
    covered: { title: "contract_type", party: "party_title", "articles.number": "text_sha256", "articles.title": "text_sha256" },
  },

  /** The month as the run computed it. The rest of the page is the employee's card as it stood that day. */
  PAYSLIP: {
    card: ["number", "employer", "employer_cnps", "employee", "staff_no", "employee_cnps"],
    own: [{ slip: ["base_salary", "cash_lines", "benefits_in_kind", "cnps_base", "cnps_base_capped", "irpp_base", "cfc_base",
      "employer_base", "employer", "rates", "total_employee_deductions", "total_employer_charges", "net_before_recovery",
      "post_tax_deductions", "employment", "attendance"] }],
    around: ["period_to", "weekly_hours", "employer", "employee", "leave", "payment", { slip: ["ytd"] }],
    covered: {},
  },

  ACCOUNT_OPENING: {
    card: [],
    own: ["payment_note", { documents: ["name"] }],
    // `date` is the day it is signed: it moves once, with the signature.
    around: ["date", "signed_on", "labels", { company: ["country_name"] }],
    covered: { "payment.iban_display": "payment.bank_sha256" },
  },

  ...eachPaper(({ card = [], own, around, covered = {} }) => ({ card, own, around, covered })),
}));

/**
 * Printed only since 15975, on a paper whose company counts VAT on its deposits,
 * and since 15977, on an invoice that lists the deposits it takes off. Digested when the paper has it, so a signature made before still reads as it
 * did, and one made since says when they have moved on its paper.
 *
 * Since 16210 a transit order prints the regime asked for and no other:
 * `regime_code` and `regime_words`. One signed before was signed with the whole
 * list (`regimes`) and is still given that list, never these two.
 */
const WHEN_GIVEN = new Set(["advance_vat", "covers", "deposits", "regime_code", "regime_words"]);

/** A value as it is digested: nothing is "", a figure keeps six decimals, a moment is its ISO form. */
function plain(v) {
  if (v === null || v === undefined || v === "") return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString();
  if (typeof v === "number") return Number.isFinite(v) ? Number(v.toFixed(6)) + 0 : "";
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === "object") {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain(v[k])]).filter(([, x]) => x !== ""));
  }
  return v;
}

/** Part of a value: these names only, in every item when it is a list. */
const only = (v, names) => {
  const pick = (o) => Object.fromEntries(names.map((n) => [n, o && typeof o === "object" ? o[n] : null]));
  return Array.isArray(v) ? v.map(pick) : pick(v);
};

/** `{ name: the value printed }` for one list above. */
function read(list, data) {
  const out = {};
  for (const entry of list) {
    if (WHEN_GIVEN.has(entry) && data[entry] === undefined) continue;
    if (typeof entry === "string") out[entry] = data[entry];
    else for (const [name, names] of Object.entries(entry)) out[name] = only(data[name], names);
  }
  return out;
}

const digest = (v) => crypto.createHash("sha256").update(JSON.stringify(plain(v))).digest("hex");

/** Does this type print more than its figures and parties carry? */
const isListed = (docType) => PRINTED.has(docType);
const cardOf = (docType) => PRINTED.get(docType).card;

/** The part of the payload this file adds: one digest per name of its own, and one for everything around it. */
function printed(docType, data) {
  const { own, around } = PRINTED.get(docType);
  return {
    own: Object.fromEntries(Object.entries(read(own, data)).map(([name, v]) => [name, digest(v)])),
    around: digest(read(around, data)),
  };
}

module.exports = { PRINTED, printed, isListed, cardOf, plain };
