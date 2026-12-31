/**
 * What a document IS, in a few facts and a file name, read from the same data
 * its template prints from.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * The document View page used to redraw every document as cards from the
 * preview's `data`, guessing field names per type. The guesses drifted from the
 * templates: an employment contract's clauses arrive as `articles[].html` and
 * its person as `parties.employee_name`, and the page read `articles[].body` and
 * `party.name`, so a 25-clause contract showed 25 empty headings and
 * "Employee —" while its PDF was right (16/12/2026).
 *
 * The page now shows the PDF itself. What is left to say BESIDE it (the side
 * panel's few facts, the name a sent file carries) is said here, once, next to
 * the templates, and a test runs every template's own sample through it.
 *
 * Facts come back as stable keys with raw values (an ISO date, a number with
 * its currency). The screen labels and formats them in the reader's language,
 * day-first, the way it formats every other date and amount.
 */
"use strict";

const { rounding } = require("@praxis/shared");

const has = (v) => v !== undefined && v !== null && v !== "";
const num = (v) => (has(v) && Number.isFinite(Number(v)) ? Number(v) : null);

/** What came on a deposit invoice, and what it still asks for. */
function depositMoney(d) {
  const received = rounding.sumOf((d.payments || []).map((x) => Number(x.amount) || 0), 2);
  return { received, left: Math.max(rounding.round(Number(d.amount) - received, 2), 0) };
}

/** The same for its email: it asks for what is left, and thanks for a payment once nothing is. */
function depositPaid(d, amount) {
  if (!Array.isArray(d.payments)) return {};
  const { received, left } = depositMoney(d);
  return { to_pay: left > 0 ? amount(left) : "", received: received > 0 ? amount(received) : "" };
}

/** The short word a file name starts with, per type and language. */
const TYPE_WORDS = {
  FINAL_INVOICE: { en: "Invoice", fr: "Facture" },
  INVOICE_PACKAGE: { en: "Invoice and bills", fr: "Facture et justificatifs" },
  DEPOSIT_INVOICE: { en: "Deposit invoice", fr: "Facture d'acompte" },
  PROFORMA_ADVANCE: { en: "Advance receipt", fr: "Reçu d'avance" },
  QUOTATION: { en: "Quotation", fr: "Devis" },
  PRO_FORMA: { en: "Pro forma invoice", fr: "Facture pro forma" },
  CREDIT_NOTE: { en: "Credit note", fr: "Avoir" },
  PAYMENT_RECEIPT: { en: "Receipt", fr: "Reçu" },
  PURCHASE_ORDER: { en: "Purchase order", fr: "Bon de commande" },
  SUPPLIER_INVOICE: { en: "Supplier invoice", fr: "Facture fournisseur" },
  PURCHASE_REQUEST: { en: "Purchase request", fr: "Demande d'achat" },
  DELIVERY_NOTE: { en: "Delivery note", fr: "Bon de livraison" },
  DELIVERY_SUMMARY: { en: "Delivery summary", fr: "Récapitulatif des livraisons" },
  TRANSIT_ORDER: { en: "Transit order", fr: "Ordre de transit" },
  CASH_REQUEST: { en: "Payment request", fr: "Demande de décaissement" },
  CASH_PAYMENT_RECEIPT: { en: "Cash payment receipt", fr: "Reçu de décaissement" },
  COSTING: { en: "Costing", fr: "Chiffrage" },
  REGIE_ADVANCE: { en: "Cash advance", fr: "Avance à justifier" },
  SOP_DOCUMENT: { en: "Procedure", fr: "Procédure" },
  GRN: { en: "Warehouse receipt", fr: "Bon de réception entrepôt" },
  GOODS_RECEIVED: { en: "Goods received note", fr: "Bon de réception" },
  TRIP_SHEET: { en: "Trip sheet", fr: "Feuille de route" },
  WORK_ORDER: { en: "Work order", fr: "Ordre de réparation" },
  CYCLE_COUNT_SHEET: { en: "Count sheet", fr: "Feuille de comptage" },
  DUNNING_LETTER: { en: "Reminder", fr: "Lettre de relance" },
  BANK_AUTHORISATION: { en: "Bank letter", fr: "Lettre à la banque" },
  EXTRA_CHARGES: { en: "Extra charges estimate", fr: "Estimation des charges additionnelles" },
  EXTRA_CHARGE_SIMULATION: { en: "Extra charges estimate", fr: "Estimation des charges additionnelles" },
  PAYSLIP: { en: "Payslip", fr: "Bulletin de paie" },
  EMPLOYMENT_CONTRACT: { en: "Contract", fr: "Contrat" },
  SALARY_ADVANCE_AGREEMENT: { en: "Salary advance", fr: "Avance sur salaire" },
  ACCOUNT_OPENING: { en: "Account opening", fr: "Ouverture de compte" },
  COMMS_CERTIFIED_EXPORT: { en: "Certified conversation", fr: "Conversation certifiée" },
};

const asLang = (lang) => (lang === "fr" ? "fr" : "en");

/** The name of whoever the document is addressed to or about. */
function partyName(docType, d = {}) {
  if (!d || typeof d !== "object") return null;
  // An account opening's `supplier` is OUR company; the party is the applicant.
  if (docType === "ACCOUNT_OPENING") {
    const n = d.company && typeof d.company.legal_name === "string" ? d.company.legal_name.trim() : "";
    return n || null;
  }
  const p = d.parties && !Array.isArray(d.parties) ? d.parties : null;
  const candidates = [
    p && p.employee_name,
    d.employee && d.employee.name,
    d.party && typeof d.party === "object" ? d.party.name : null,
    d.client,
    d.supplier,
    d.beneficiary,
    d.vehicle,
    // A letter to a bank is to the bank.
    docType === "BANK_AUTHORISATION" ? d.bank_name : null,
  ];
  // A contract's `party` is a LABEL ("Employee"), never a name: it is skipped
  // above by the object test, which is exactly the slip the old page made.
  const name = candidates.find((v) => typeof v === "string" && v.trim() && v.trim() !== "—");
  return name ? name.trim() : null;
}

/** The record's own number, or null on a draft that has none yet (its `number` is then a piece of its id, which its seal covers). */
function docNumber(d = {}) {
  const n = d && !d.draft && d.number;
  return typeof n === "string" && n.trim() ? n.trim() : null;
}

/**
 * The file name a person saves or receives: type, number, who.
 * "Invoice FAC-2026-0042, Client SA.pdf", "Contrat, Jean Mballa.pdf".
 * Never the doc type code (owner, 16/12/2026).
 */
function fileName(docType, d = {}, language = "en", { fallbackTitle = null } = {}) {
  const lang = asLang(language);
  const words = TYPE_WORDS[docType];
  let word = words ? words[lang] : null;
  // A contract record that is a letter or a certificate carries its own title.
  if (docType === "EMPLOYMENT_CONTRACT" && d && d.layout && d.layout !== "contract" && d.title) word = String(d.title);
  if (!word) word = (fallbackTitle && (fallbackTitle[lang] || fallbackTitle.en)) || "Document";
  const number = docNumber(d);
  const who = partyName(docType, d);
  const base = `${word}${number ? ` ${number}` : ""}${who ? `, ${who}` : ""}`;
  const clean = Array.from(base, (c) => (c.charCodeAt(0) < 32 ? " " : c))
    .join("")
    // Characters no file system keeps (control characters went just above).
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 150)
    .trim();
  return `${clean || "Document"}.pdf`;
}

/** One fact: a stable key the screen labels, a raw value, and how to show it. */
const fact = (key, value, kind = "text", extra = {}) => (has(value) ? { key, value, kind, ...extra } : null);
const moneyFact = (key, value, ccy) => (num(value) === null ? null : { key, value: num(value), kind: "money", currency: ccy || "XAF" });

/**
 * The 4 to 6 facts a reader wants beside the page, per type (owner,
 * 16/12/2026: invoice: client, total, due, still owed; contract: employee,
 * role, start, who has signed). `extras` carries what the record's data does
 * not hold, such as what an invoice still owes.
 */
function facts(docType, d = {}, extras = {}) {
  if (!d || typeof d !== "object") return [];
  const ccy = d.currency || "XAF";
  const t = d.totals || {};
  const party = partyName(docType, d);
  let out;
  switch (docType) {
    case "FINAL_INVOICE":
      out = [fact("client", party), fact("file", d.file_ref), fact("issued", d.date, "date"), fact("due", d.due, "date"),
        moneyFact("total", t.total_ttc, ccy), moneyFact("owed", extras.owed, ccy), fact("off_quotation", extras.off_quotation),
        ...(extras.without_vat || []).map((l, i) => fact(`without_vat_${i + 1}`, l.reason, "text", { label: { en: `No VAT on ${l.label_en}`, fr: `${l.label_fr}, sans TVA` } }))];
      break;
    case "DEPOSIT_INVOICE": {
      const { received, left } = depositMoney(d);
      out = [fact("client", party), fact("file", d.file_ref), fact("issued", d.date, "date"), moneyFact("amount", d.amount, ccy),
        moneyFact("paid", received || null, ccy), moneyFact("owed", (!d.cancelled && left) || null, ccy)];
      break;
    }
    case "PROFORMA_ADVANCE":
      out = [fact("client", party), fact("file", d.file_ref), fact("received", d.date, "date"), moneyFact("amount", d.amount, ccy)];
      break;
    case "QUOTATION":
      out = [fact("client", party), fact("issued", d.date, "date"), fact("valid_until", d.valid_until, "date"),
        moneyFact("total", t.total_ttc, ccy)];
      break;
    case "PRO_FORMA":
      out = [fact("client", party), fact("file", d.file_ref), fact("issued", d.date, "date"), moneyFact("total", t.total_ttc, ccy),
        moneyFact("deposit", (d.deposit || {}).amount, ccy)];
      break;
    case "CREDIT_NOTE":
      out = [fact("client", party), fact("file", d.file_ref), fact("issued", d.date, "date"), fact("original", d.original_ref),
        moneyFact("total", t.total_ttc, ccy), fact("reason", d.reason)];
      break;
    case "PAYMENT_RECEIPT":
      out = [fact("client", party), fact("received", d.date, "date"), moneyFact("amount", d.amount, ccy),
        fact("method", d.method, "enum"), fact("invoice", d.invoice_ref)];
      break;
    case "PURCHASE_ORDER":
      out = [fact("supplier", party), fact("issued", d.date, "date"), fact("delivery", d.delivery_on, "date"),
        moneyFact("total", t.total_ttc, ccy), moneyFact("net_payable", t.net_payable, ccy)];
      break;
    case "SUPPLIER_INVOICE":
      out = [fact("supplier", party), fact("issued", d.date, "date"), fact("due", d.due, "date"),
        moneyFact("total", t.total_ttc, ccy), moneyFact("net_payable", Number(t.wht_total) > 0 ? t.net_payable : null, ccy), fact("order", d.po_ref)];
      break;
    case "PURCHASE_REQUEST":
      out = [fact("requested_by", party), fact("issued", d.date, "date"), fact("department", d.department),
        moneyFact("total", t.total_ttc, ccy)];
      break;
    case "DELIVERY_NOTE":
      out = [fact("consignee", party), fact("file", d.dossier_ref), fact("delivery", d.delivery_date || d.date, "date"),
        fact("received_by", d.received_by_name)];
      break;
    case "DELIVERY_SUMMARY":
      out = [fact("client", party), fact("file", d.number), fact("delivered", `${d.delivered} / ${d.total}`), fact("last_delivery", d.last_on, "date")];
      break;
    case "TRANSIT_ORDER":
      out = [fact("client", d.client || party), fact("file", d.dossier_ref), fact("direction", d.direction, "enum"),
        // Under the names the file's own form gives them: a vessel, a flight, a truck.
        fact("conveyance", d.conveyance, "text", { label: d.conveyance_label || null }),
        fact("transport_ref", d.transport_ref, "text", { label: d.transport_ref_label || null }),
        fact("arrival", d.arrival_date, "date")];
      break;
    case "CASH_REQUEST":
      out = [fact("requested_by", party), fact("file", d.dossier_ref), moneyFact("amount", t.total_payable ?? d.amount, ccy),
        moneyFact("paid", d.paid_total, ccy), moneyFact("balance", d.balance, ccy), fact("beneficiary", d.beneficiary)];
      break;
    case "CASH_PAYMENT_RECEIPT":
      out = [fact("paid_to", d.beneficiary || party), fact("request", d.request_number), fact("paid_on", d.date, "date"),
        moneyFact("amount", d.amount, ccy), moneyFact("balance", d.balance, ccy)];
      break;
    case "COSTING":
      out = [fact("client", d.client || party), fact("file", d.dossier_ref), fact("request", d.request_ref), moneyFact("total", t.total_ttc, ccy),
        fact("carrier", d.carrier), fact("arrival", d.eta, "date")];
      break;
    case "REGIE_ADVANCE":
      out = [fact("holder", party), fact("file", d.dossier_ref), fact("issued", d.date, "date"), moneyFact("amount", d.amount, ccy), moneyFact("balance", d.left, ccy), fact("purpose", d.purpose)];
      break;
    case "SOP_DOCUMENT":
      out = [fact("scope", d.scope, "enum"), fact("version", d.version), fact("effective", d.effective_on, "date"), fact("review", d.review_on, "date")];
      break;
    case "GRN":
      out = [fact("supplier", d.supplier), fact("order", d.po_ref), fact("location", d.location), fact("received", d.date, "date"), fact("quality", d.qa_status, "enum")];
      break;
    case "GOODS_RECEIVED":
      out = [fact("supplier", d.supplier), fact("order", d.po_ref), fact("received", d.date, "date"), fact("received_by", d.received_by_name)];
      break;
    case "TRIP_SHEET":
      out = [fact("vehicle", d.vehicle), fact("driver", d.driver), fact("file", d.file_ref), fact("issued", d.date, "date"), fact("distance", num(d.distance), "km")];
      break;
    case "WORK_ORDER":
      out = [fact("vehicle", d.vehicle), fact("issued", d.date, "date"), moneyFact("cost", d.cost, ccy)];
      break;
    case "CYCLE_COUNT_SHEET":
      out = [fact("location", d.location), fact("issued", d.date, "date")];
      break;
    case "BANK_AUTHORISATION":
      out = [fact("bank", d.bank_name), fact("account", d.account_label), fact("issued", d.date, "date"),
        fact("signatories", Array.isArray(d.signatories) ? d.signatories.length : null)];
      break;
    case "DUNNING_LETTER":
      out = [fact("client", party), fact("issued", d.date, "date"), moneyFact("total", d.total, ccy)];
      break;
    case "EXTRA_CHARGES":
    case "EXTRA_CHARGE_SIMULATION":
      out = [fact("client", party), fact("file", d.dossier_ref), fact("carrier", d.shipping_line), fact("leaves_port", d.leave_on || d.last_leave_on, "date"), moneyFact("total", t.total_ttc, ccy)];
      break;
    case "PAYSLIP": {
      const s = d.slip || {};
      out = [fact("employee", party), fact("staff_no", d.employee && d.employee.staff_no),
        fact("period", d.period_from && d.period_to ? { from: d.period_from, to: d.period_to } : d.period_code, d.period_from && d.period_to ? "range" : "text"),
        moneyFact("gross", s.gross, ccy), moneyFact("net_pay", s.net_pay, ccy), fact("paid_on", d.payment && d.payment.date, "date")];
      break;
    }
    case "EMPLOYMENT_CONTRACT": {
      const terms = d.terms || {};
      out = [fact("employee", party), fact("role", terms.job_title), fact("starts", terms.effective_on, "date"),
        fact("ends", terms.end_on, "date"), moneyFact("salary", terms.gross_salary, ccy)];
      break;
    }
    case "COMMS_CERTIFIED_EXPORT":
      out = [fact("party", d.conversation && d.conversation.name), fact("issued", d.issued_at, "date")];
      break;
    default:
      out = [fact("party", party), fact("issued", d.date, "date"), moneyFact("total", t.total_ttc ?? d.amount, ccy)];
  }
  return out.filter(Boolean);
}

module.exports = { facts, fileName, partyName, docNumber, depositPaid, TYPE_WORDS };
