/**
 * Template registry (doc/DOCUMENT_TEMPLATES_PLAN.md §5). One entry per docType:
 *   { docType, title, module, build(data, cfg, entity, verify), sampleData, fields, load? }
 * `build` composes the kit into HTML; `sampleData` gives an empty tenant a preview;
 * `load(client, id)` fetches a real record (added per doc; invoice is the exemplar);
 * `fields` documents the doc-specific beautify knobs surfaced by the Studio.
 * Phase 1 = the six core finance/commercial documents.
 */
"use strict";

const k = require("./kit");
const { advanceOf } = require("./priced-document");
const { rateText } = require("./vat-amounts");
const invoiceDocument = require("./invoice-document");
const invoiceBillsDocument = require("./invoice-bills-document");
const receiptDocument = require("./receipt-document");
const purchaseDocument = require("./purchase-document");
const cashDocument = require("./cash-document");
const reconciliationDocument = require("./reconciliation-document");
const bankDocument = require("./bank-document");
const procedureDocument = require("./procedure-document");
const stockDocument = require("./stock-document");
const fleetDocument = require("./fleet-document");
const letterDocument = require("./letter-document");
const statementDocument = require("./statement-document");
const certificateDocument = require("./certificate-document");
const costingDocument = require("./costing-document");
const orgChartDocument = require("./org-chart-document");
const quotationDocument = require("./quotation-document");
const proFormaDocument = require("./pro-forma-document");
const depositInvoiceDocument = require("./deposit-invoice-document");
const transitOrderDocument = require("./transit-order-document");
const deliveryNoteDocument = require("./delivery-note-document");
const deliverySummaryDocument = require("./delivery-summary-document");
const payslipDocument = require("./payslip");
const extraCharges = require("./extra-charges");
const salaryAdvanceAgreement = require("./salary-advance-agreement");
const accountOpening = require("./account-opening");
const employmentContract = require("./employment-contract");
const conversationCertificate = require("./conversation-certificate");
const documentFacts = require("./document-facts");
const { paperSubject } = require("@praxis/shared").paperSubjects;

/* ── the six templates ───────────────────────────────────────────────────── */
const TEMPLATES = {
  /*
   * The money papers, on the approved design: each in its own file, with what it
   * must always say (invoice-document.js, receipt-document.js,
   * purchase-document.js), over one reading of the lines (priced-document.js).
   */
  FINAL_INVOICE: {
    docType: "FINAL_INVOICE", title: { fr: "Facture", en: "Invoice" }, module: "finance/final_invoice", fields: ["payment terms", "PAID watermark"],
    build: invoiceDocument.invoice, sampleData: invoiceDocument.invoiceSample,
  },

  /** The page between an invoice and its bills in the package a client is sent (BIL-05; invoice-bills-document.js). */
  INVOICE_PACKAGE: {
    docType: "INVOICE_PACKAGE", title: { fr: "Justificatifs de la facture", en: "Supporting bills" }, module: "finance/invoice_package",
    fields: ["bills per charge", "page numbers", "notes", "reason without a bill"],
    build: invoiceBillsDocument.build, sampleData: invoiceBillsDocument.sampleData,
  },

  /** What a client is asked to pay before the work, for one operations file (BIL-01). */
  DEPOSIT_INVOICE: {
    docType: "DEPOSIT_INVOICE", title: { fr: "Facture d'acompte", en: "Deposit invoice" }, module: "finance/deposit_invoice",
    fields: ["what the deposit covers", "payments received", "PAID stamp", "bank details"],
    build: depositInvoiceDocument.build, sampleData: depositInvoiceDocument.sampleData,
  },

  /** What a client is given for money paid before the invoice (MOD-50). */
  PROFORMA_ADVANCE: {
    docType: "PROFORMA_ADVANCE", title: { fr: "Reçu d'avance", en: "Advance receipt" }, module: "finance/proforma", fields: ["the shipment it is for", "amount in words"],
    build: receiptDocument.advanceReceipt, sampleData: receiptDocument.advanceSample,
  },

  QUOTATION: {
    docType: "QUOTATION",
    title: { fr: "Devis", en: "Quotation" },
    module: "commercial/quotation",
    fields: ["the worksheet's lines by family", "notes", "terms", "accept / e-sign CTA"],
    // One document (E2E-11, 17/12/2026): the lines, each family printed its
    // own way (its lines, one total or one price), the totals, the notes and
    // the terms. One row per family (14130, QUO-02).
    build: (data, cfg, entity, verify) => quotationDocument.build(data, cfg, entity, verify),
    sampleData: quotationDocument.sampleData,
  },

  /** The accepted quotation as a paper to pay on: its lines and its number, the deposit asked, the account (BIL-01). */
  PRO_FORMA: {
    docType: "PRO_FORMA", title: { fr: "Facture pro forma", en: "Pro forma invoice" }, module: "commercial/quotation",
    fields: ["the quotation's lines", "deposit to pay now", "bank details", "notes"],
    build: proFormaDocument.build, sampleData: proFormaDocument.sampleData,
  },

  CREDIT_NOTE: {
    docType: "CREDIT_NOTE", title: { fr: "Avoir", en: "Credit note" }, module: "finance/credit_note", fields: ["reason", "original invoice"],
    build: invoiceDocument.creditNote, sampleData: invoiceDocument.creditNoteSample,
  },

  PAYMENT_RECEIPT: {
    docType: "PAYMENT_RECEIPT", title: { fr: "Reçu de paiement", en: "Payment receipt" }, module: "finance/smart_receivables", fields: ["PAID stamp (default watermark)"],
    build: receiptDocument.paymentReceipt, sampleData: receiptDocument.paymentSample,
  },

  /* ── operations & procurement ──────────────────────────────────── */
  PURCHASE_ORDER: {
    docType: "PURCHASE_ORDER", title: { fr: "Bon de commande", en: "Purchase order" }, module: "procurement/purchase_order",
    fields: ["supplier terms", "delivery address", "payment terms", "withholding", "net payable", "amount in words"],
    build: purchaseDocument.purchaseOrder, sampleData: purchaseDocument.orderSample,
  },

  SUPPLIER_INVOICE: {
    docType: "SUPPLIER_INVOICE", title: { fr: "Facture fournisseur", en: "Supplier invoice" }, module: "procurement/supplier_invoice", fields: ["COPY watermark", "amount in words"],
    build: purchaseDocument.supplierInvoice, sampleData: purchaseDocument.billSample,
  },

  PURCHASE_REQUEST: {
    docType: "PURCHASE_REQUEST", title: { fr: "Demande d'achat", en: "Purchase request" }, module: "procurement/purchase_request", fields: ["approver signatures"],
    build: purchaseDocument.purchaseRequest, sampleData: purchaseDocument.requestSample,
  },

  /*
   * The two papers of an operations file, on the approved design: each in its
   * own file, with what it must always say (delivery-note-document.js,
   * transit-order-document.js).
   */
  DELIVERY_NOTE: {
    docType: "DELIVERY_NOTE", title: { fr: "Bon de livraison", en: "Delivery note" }, module: "operations/delivery_note",
    fields: ["containers and seals", "partial-delivery position", "reservations", "received by", "signatory box"],
    /*
     * The covering note. It asks for the ONE thing this document exists to get
     * back (a signed copy with the client's reserves on it) because a delivery
     * note that comes back unsigned is stationery, and an email that does not
     * say what to do with the attachment is how that happens.
     */
    email: {
      paper: { fr: "Bon de livraison", en: "Delivery note" },
      body: {
        fr: "Madame, Monsieur,\n\n"
          + "Veuillez trouver ci-joint le bon de livraison {number}[[ relatif au dossier {dossier_ref}]].\n\n"
          + "Nous vous remercions de bien vouloir contrôler la marchandise à la réception, puis de nous "
          + "retourner un exemplaire signé et cacheté en y portant vos éventuelles réserves.\n\n"
          + "Cordialement,\n{entity_name}",
        en: "Dear Sir or Madam,\n\n"
          + "Please find attached delivery note {number}[[ for file {dossier_ref}]].\n\n"
          + "Kindly check the goods on receipt, then return a signed and stamped copy to us, noting any "
          + "reservations on it.\n\n"
          + "Kind regards,\n{entity_name}",
      },
    },
    build: (data, cfg, entity, verify) => deliveryNoteDocument.build(data, cfg, entity, verify),
    sampleData: deliveryNoteDocument.sampleData,
  },

  /* The file's signed notes in one list, once every container is signed for (delivery-summary-document.js). */
  DELIVERY_SUMMARY: {
    docType: "DELIVERY_SUMMARY", title: { fr: "Récapitulatif des livraisons", en: "Delivery summary" }, module: "operations/delivery_note",
    fields: ["containers and seals", "delivery notes", "received by", "reservations"],
    email: {
      paper: { fr: "Récapitulatif des livraisons", en: "Delivery summary" },
      body: {
        fr: "Madame, Monsieur,\n\n"
          + "Tous les conteneurs du dossier {number} vous ont été livrés. Veuillez trouver ci-joint leur récapitulatif : "
          + "pour chaque conteneur, le bon de livraison, la date de réception et le nom de la personne qui l'a signé.\n\n"
          + "Aucune signature ne vous est demandée.\n\n"
          + "Cordialement,\n{entity_name}",
        en: "Dear Sir or Madam,\n\n"
          + "All the containers of file {number} have been delivered to you. Please find attached their summary: "
          + "for each container, its delivery note, the day it was received and who signed for it.\n\n"
          + "Nothing needs to be signed.\n\n"
          + "Kind regards,\n{entity_name}",
      },
    },
    build: deliverySummaryDocument.build, sampleData: deliverySummaryDocument.sampleData,
  },

  TRANSIT_ORDER: {
    docType: "TRANSIT_ORDER", title: { fr: "Ordre de transit", en: "Transit order" }, module: "operations/transit_order",
    fields: ["shipment facts", "customs regime", "insurance & surveyor", "attached documents", "signatory box"],
    /*
     * The covering note. This document is an AUTHORISATION (nothing can be
     * declared until it comes back signed) so the email says that plainly and
     * names the consequence, rather than "please find attached". The clerk
     * reading it is deciding whether to action it today or on Monday.
     */
    email: {
      paper: { fr: "Ordre de transit", en: "Transit order" }, ask: "SIGN",
      body: {
        fr: "Madame, Monsieur,\n\n"
          + "Veuillez trouver ci-joint l'ordre de transit {number}[[ relatif au dossier {dossier_ref}]].\n\n"
          + "Nous vous prions de bien vouloir nous le retourner signé et cacheté : il constitue notre "
          + "autorisation d'engager les formalités de dédouanement pour votre compte, qui ne peuvent "
          + "commencer sans lui.\n\n"
          + "Nous restons à votre disposition pour toute précision.\n\n"
          + "Cordialement,\n{entity_name}",
        en: "Dear Sir or Madam,\n\n"
          + "Please find attached transit order {number}[[ for file {dossier_ref}]].\n\n"
          + "Please return it to us signed and stamped: it is our authority to begin the customs "
          + "formalities on your behalf, and they cannot start without it.\n\n"
          + "Do let us know if anything needs clarifying.\n\n"
          + "Kind regards,\n{entity_name}",
      },
    },
    build: (data, cfg, entity, verify) => transitOrderDocument.build(data, cfg, entity, verify),
    sampleData: transitOrderDocument.sampleData,
  },

  /*
   * Money leaving the till: the request, each payment made on it, and cash given
   * to somebody who brings the receipts back (cash-document.js).
   */
  CASH_REQUEST: {
    docType: "CASH_REQUEST", title: { fr: "Demande de décaissement", en: "Payment request" }, module: "costing/cash_request",
    fields: ["budget columns", "who asked", "payments", "seals", "justification marks", "VAT totals"],
    build: cashDocument.cashRequest, sampleData: cashDocument.requestSample,
  },

  CASH_PAYMENT_RECEIPT: {
    docType: "CASH_PAYMENT_RECEIPT", title: { fr: "Reçu de décaissement", en: "Cash payment receipt" }, module: "costing/cash_request",
    fields: ["instalment", "balance to run", "two seals", "approval date"],
    build: cashDocument.cashReceipt, sampleData: cashDocument.receiptSample,
  },

  /* What the costing must and must not say (no margin, no sale price) is in costing-document.js. */
  COSTING: {
    docType: "COSTING", title: { fr: "Chiffrage", en: "Costing" },
    module: "costing/costing",
    fields: ["shipment facts", "VAT amount per line", "débours sub-total", "remarks", "seals"],
    build: costingDocument.build, sampleData: costingDocument.sampleData,
  },

  /** What a file was budgeted, what it really cost and why (MOD-76, Q19; reconciliation-document.js). */
  RECONCILIATION_STATEMENT: {
    docType: "RECONCILIATION_STATEMENT",
    title: { fr: "Rapprochement du dossier", en: "Budget reconciliation statement" },
    module: "costing/dossier_reconciliation",
    fields: ["variance reasons", "proof list per line", "prepared/settled signatures"],
    build: reconciliationDocument.statement, sampleData: reconciliationDocument.sampleData,
  },

  /** What our books and the bank's statement agree on, and what was in the cash box (MOD-83; bank-document.js). */
  BANK_RECONCILIATION: {
    docType: "BANK_RECONCILIATION", title: { fr: "État de rapprochement bancaire", en: "Bank reconciliation statement" }, module: "master/reconciliation", fields: ["entries behind each step", "unexplained difference"],
    build: bankDocument.bankReconciliation, sampleData: bankDocument.bankReconciliationSample,
  },
  CASH_COUNT_SHEET: {
    docType: "CASH_COUNT_SHEET", title: { fr: "Procès-verbal de comptage de caisse", en: "Cash count sheet" }, module: "master/reconciliation", fields: ["notes and coins", "reason for a difference"],
    build: bankDocument.cashCount, sampleData: bankDocument.cashCountSample,
  },

  REGIE_ADVANCE: {
    docType: "REGIE_ADVANCE", title: { fr: "Avance à justifier", en: "Cash advance" }, module: "costing/regie", fields: ["who holds it", "what is still to account for"],
    build: cashDocument.cashAdvance, sampleData: cashDocument.advanceSample,
  },

  /* ── HR & remaining operational documents ──────────────────────── */
  // The bulletin de paie lives in its own file (14790): it is the one HR
  // document with a fit model and a statutory table, and it is long enough
  // that reading it inside this registry would cost more than it saves.
  PAYSLIP: payslipDocument,
  // What an employee signs when they ask for an advance from My HR (14810).
  SALARY_ADVANCE_AGREEMENT: salaryAdvanceAgreement,
  // The Account Opening Form B2B (15620): the blank form for paper and the
  // signed application, in English, French or German. Its own file, for the
  // same reason as the two above, and because its words are in three languages.
  ACCOUNT_OPENING: accountOpening.ACCOUNT_OPENING,

  /**
   * The employment document, in ONE language (14402).
   *
   * ── WHY THE TITLE IS NOT A {fr, en} PAIR LIKE EVERY OTHER TEMPLATE'S ──────
   *
   * `k.t` prints a pair as "Contrat de travail / Employment contract" whenever
   * it is handed a language it does not recognise, and the contract a tenant
   * was holding on 11 Oct 2026 had exactly that across its heading, its party
   * labels and its meta line, over articles written in English. Every other
   * template survives that: an invoice with both labels is ugly. A CONTRACT
   * with both is a document whose own heading cannot say which language the
   * agreement is in.
   *
   * So this template never builds a pair. `TITLE` resolves the document's kind
   * and language to one string before `standardHead` sees it, and there is
   * nothing left for a slash to join. English is Title Case because it names
   * the document; French is sentence case, which is correct French typography
   * and the house rule.
   *
   * ── ONE TEMPLATE, FOUR KINDS ──────────────────────────────────────────────
   *
   * `hr_contract.kind` is one of four and they all render here. A termination
   * letter titled "Employment Contract" is not a cosmetic error, so the title
   * follows the kind rather than the doc type.
   */
  // The contract engine's page (14830): contract, internship, consultancy,
  // amendment and the three letters. See employment-contract.js.
  EMPLOYMENT_CONTRACT: employmentContract,

  /*
   * The working papers, on the approved design: the procedure
   * (procedure-document.js), what arrives and what is counted
   * (stock-document.js), the vehicles (fleet-document.js) and the letters
   * (letter-document.js).
   */
  SOP_DOCUMENT: {
    docType: "SOP_DOCUMENT", title: { fr: "Procédure opérationnelle", en: "Standard operating procedure" }, module: "hr/sop_onboarding", fields: ["sections", "review date"],
    build: procedureDocument.procedure, sampleData: procedureDocument.procedureSample,
  },

  GRN: {
    docType: "GRN", title: { fr: "Bon de réception entrepôt", en: "Warehouse goods receipt" }, module: "wms/inbound", fields: ["QA sign-off"],
    build: stockDocument.warehouseReceipt, sampleData: stockDocument.warehouseSample,
  },

  /** What a supplier delivered against a purchase order (10720): a partial delivery is a document, not a checkbox. */
  GOODS_RECEIVED: {
    docType: "GOODS_RECEIVED", title: { fr: "Bon de réception", en: "Goods received note" }, module: "procurement/goods_received", fields: ["received lines", "condition", "note"],
    build: stockDocument.goodsReceived, sampleData: stockDocument.goodsReceivedSample,
  },

  TRIP_SHEET: {
    docType: "TRIP_SHEET", title: { fr: "Feuille de route", en: "Trip sheet" }, module: "fleet/dispatch", fields: ["odometer out/in"],
    build: fleetDocument.tripSheet, sampleData: fleetDocument.tripSample,
  },

  WORK_ORDER: {
    docType: "WORK_ORDER", title: { fr: "Ordre de réparation", en: "Work order" }, module: "fleet/work-orders", fields: ["parts & labour"],
    build: fleetDocument.workOrder, sampleData: fleetDocument.workSample,
  },

  CYCLE_COUNT_SHEET: {
    docType: "CYCLE_COUNT_SHEET", title: { fr: "Feuille de comptage", en: "Count sheet" }, module: "wms/cycle-count", fields: ["variance"],
    build: stockDocument.countSheet, sampleData: stockDocument.countSample,
  },

  // A sea import's extra charges, for a file and for a saved simulation (15872).
  ...extraCharges,

  DUNNING_LETTER: {
    docType: "DUNNING_LETTER", title: { fr: "Lettre de relance", en: "Payment reminder" }, module: "finance/smart_receivables", fields: ["tone by ageing"],
    build: letterDocument.reminder, sampleData: letterDocument.reminderSample,
  },

  /** The letter to a bank naming who may sign on an account (meeting 5, 21/09/2026). */
  BANK_AUTHORISATION: {
    docType: "BANK_AUTHORISATION", title: { fr: "Lettre d'habilitation des signataires", en: "Signatory authorisation letter" }, module: "master/treasury_account", fields: ["signatories", "account"],
    build: letterDocument.authorisation, sampleData: letterDocument.authorisationSample,
  },

  COMMS_CERTIFIED_EXPORT: conversationCertificate,
};

/**
 * Statements, reports and tax returns: worked out from the books, not recorded
 * (statement-document.js). What a role may not see was already left out by the
 * producer that gave the figures.
 */
for (const [docType, title, moduleHint, build, sampleData] of statementDocument.REPORTS) {
  TEMPLATES[docType] = { docType, title, module: moduleHint, report: true, fields: ["branded statement"], build, sampleData };
}

/** The evidence about a signed document (certificate-document.js). */
TEMPLATES.SIGNATURE_CERTIFICATE = {
  docType: "SIGNATURE_CERTIFICATE",
  title: { fr: "Certificat de signature", en: "Certificate of Completion" },
  module: "vault/signature_request",
  fields: ["evidence sections (fixed)"],
  build: certificateDocument.certificate,
  sampleData: certificateDocument.certificateSample,
};

/**
 * The Organisation chart (People & HR › Organisation, Download PDF). Prints
 * `employees.orgchart.assemble()`: the departments and every employee the
 * screen draws. Rendered on demand and not vaulted. See org-chart-document.js.
 */
TEMPLATES.ORG_CHART = {
  docType: "ORG_CHART",
  title: { fr: "Organigramme", en: "Organisation Chart" },
  module: "master/employees",
  fields: ["departments (fixed)", "reporting lines (fixed)"],
  build: (data, cfg, entity) => orgChartDocument.build(data, cfg, entity),
  sampleData: orgChartDocument.sampleData,
};

const list = () => Object.values(TEMPLATES).map((t) => ({ docType: t.docType, title: t.title, module: t.module, fields: t.fields || [], report: !!t.report }));
const get = (docType) => TEMPLATES[docType] || null;

/* ── The covering email ──────────────────────────────────────────────────── */

/**
 * The subject and body a document is emailed under.
 *
 * ── Why it lives beside the template ───────────────────────────────────────
 * Because it is the same document. The sheet and the note that carries it say
 * the same thing to the same person on the same day, and the one way to
 * guarantee they never contradict each other is to write them in one place.
 * The alternative — wording typed into a screen — drifts from the document the
 * first time a doc type changes shape, and nobody notices until a client is
 * told to sign something the attachment does not ask for.
 *
 * ── Monolingual, by the same rule as the sheet ─────────────────────────────
 * {fr,en} pairs resolved through `k.t`. A French document must not arrive under
 * an English subject line: that is the same defect as "Ordre de transit /
 * Transit order" on the page, wearing an envelope.
 *
 * ── The optional segment ───────────────────────────────────────────────────
 * `[[ … {token} … ]]` drops entirely when a token inside it is empty. A note
 * raised outside a file has no reference, and "concerne le dossier " with
 * nothing after it is worse than a sentence that never mentions one.
 */
const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
};

/** "July 2026" / "juillet 2026" from a "2026-07" period code. */
function monthText(code, language) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(code || ""));
  if (!m) return "";
  return `${MONTHS[language === "fr" ? "fr" : "en"][Number(m[2]) - 1] || m[2]} ${m[1]}`;
}

const EMAIL_TOKENS = (data = {}, entity = {}, language = "fr") => {
  const totals = data.totals || {};
  const ccy = data.currency || "XAF";
  const amount = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? "" : k.money(Number(v), ccy));
  const off = advanceOf(data, ccy, {});
  return {
    number: documentFacts.docNumber(data) || "",
    // An invoice names its file beside what its signature covers (`file_ref`).
    dossier_ref: data.dossier_ref || data.file_ref || "",
    date: k.dateFmt(data.date) || "",
    delivery_date: k.dateFmt(data.delivery_date) || "",
    delivery_on: k.dateFmt(data.delivery_on) || "",
    due: k.dateFmt(data.due) || "",
    valid_until: k.dateFmt(data.valid_until) || "",
    leave_on: k.dateFmt(data.leave_on) || "",
    free_until: k.dateFmt(data.free_until) || "",
    // When the containers do not share one date (extra_charge_simulation.document.js).
    last_leave_on: k.dateFmt(data.last_leave_on) || "",
    first_free_until: k.dateFmt(data.first_free_until) || "",
    // The shipping line's estimated discount, already off the total.
    discount_rate: data.discount && Number(data.discount.percent) > 0 ? rateText(Number(data.discount.percent), language) : "",
    original_ref: data.original_ref || "",
    total: amount(totals.total_ttc ?? data.total),
    amount: amount(data.amount),
    // What a pro forma asks for; nothing while it is to be discussed.
    deposit: amount(data.deposit && data.deposit.amount),
    // A deposit invoice: what it still asks for, or what was paid on it once nothing is left.
    ...documentFacts.depositPaid(data, amount),
    // Only when an advance was deducted: what is left to pay is then not the total.
    ...(off ? { advance: amount(off.advance), left: amount(off.left) } : {}),
    period: monthText(data.period_code, language) || (data.period_from && data.period_to ? `${k.dateFmt(data.period_from)} ${language === "fr" ? "au" : "to"} ${k.dateFmt(data.period_to)}` : ""),
    // Whoever the document is addressed to, by the same reading the file name
    // and the View page use: a contract's `party` is a label, not a name.
    party_name: documentFacts.partyName(null, data) || "",
    entity_name: entity.legal_name || "",
  };
};

/**
 * The covering note of every other document the View page can send.
 *
 * Kept beside the two templates that carry their own (`email` on DELIVERY_NOTE
 * and TRANSIT_ORDER) rather than inside each entry, because three of these
 * types are modules of their own (payslip, contract). An employment contract is
 * not here on purpose: it is never emailed as a plain attachment, it goes out
 * through Send for Signature (EMP-04).
 *
 * Same rules as above: one language per note, no dashes, an optional segment
 * vanishes when its token is empty. A client or a supplier is greeted formally
 * (EML-01); only the payslip, which goes to a colleague, uses a name.
 */
const EMAIL_COPY = {
  FINAL_INVOICE: {
    paper: { fr: "Facture", en: "Invoice" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint la facture {number}[[ relative au dossier {dossier_ref}]][[, d'un montant de {total}]][[, payable au plus tard le {due}]].[[ Votre avance de {advance} est déduite : il reste {left} à payer.]]\n\n"
        + "Nous restons à votre disposition pour toute question.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached invoice {number}[[ for file {dossier_ref}]][[, for {total}]][[, due on {due}]].[[ Your advance of {advance} is deducted, which leaves {left} to pay.]]\n\n"
        + "Please let us know if you have any question.\n\nKind regards,\n{entity_name}",
    },
  },
  // It asks for what is left to pay. Paid, it thanks and asks for nothing.
  DEPOSIT_INVOICE: {
    paper: { fr: "Facture d'acompte", en: "Deposit invoice" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint la facture d'acompte {number}[[ relative au dossier {dossier_ref}]].[[ Le montant à payer est de {to_pay}.]][[ Nous vous remercions de votre versement de {received}.]]\n\n"
        + "Cet acompte sera déduit de votre facture finale.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached deposit invoice {number}[[ for file {dossier_ref}]].[[ The amount to pay is {to_pay}.]][[ Thank you for your payment of {received}.]]\n\n"
        + "This deposit will be deducted from your final invoice.\n\nKind regards,\n{entity_name}",
    },
  },
  // Money already received: it thanks and says what becomes of it, and never asks for a payment.
  PROFORMA_ADVANCE: {
    paper: { fr: "Reçu d'avance", en: "Advance receipt" },
    body: {
      fr: "Madame, Monsieur,\n\nNous vous remercions de votre versement. Veuillez trouver ci-joint le reçu {number}[[ de {amount}]][[, reçu le {date}]].\n\n"
        + "Cette avance sera déduite de votre prochaine facture[[ sur le dossier {dossier_ref}]].\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nThank you for your payment. Please find attached receipt {number}[[ for {amount}]][[, received on {date}]].\n\n"
        + "This advance will be deducted from your next invoice[[ for file {dossier_ref}]].\n\nKind regards,\n{entity_name}",
    },
  },
  QUOTATION: {
    paper: { fr: "Devis", en: "Quotation" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint notre devis {number}[[ d'un montant de {total}]][[, valable jusqu'au {valid_until}]].\n\n"
        + "Nous restons à votre disposition pour toute précision.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached our quotation {number}[[ for {total}]][[, valid until {valid_until}]].\n\n"
        + "We are happy to answer any question.\n\nKind regards,\n{entity_name}",
    },
  },
  // The client has said yes: it thanks, and says what to pay now when that is agreed.
  PRO_FORMA: {
    paper: { fr: "Facture pro forma", en: "Pro forma invoice" },
    body: {
      fr: "Madame, Monsieur,\n\nNous vous remercions d'avoir accepté notre devis. Veuillez trouver ci-joint la facture pro forma {number}[[ d'un montant de {total}]].[[ Le montant à payer maintenant est de {deposit}.]]\n\n"
        + "Nous restons à votre disposition pour toute question.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nThank you for accepting our quotation. Please find attached pro forma invoice {number}[[ for {total}]].[[ The amount to pay now is {deposit}.]]\n\n"
        + "Please let us know if you have any question.\n\nKind regards,\n{entity_name}",
    },
  },
  CREDIT_NOTE: {
    paper: { fr: "Avoir", en: "Credit note" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint l'avoir {number}[[ d'un montant de {total}]][[, sur la facture {original_ref}]].\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached credit note {number}[[ for {total}]][[, against invoice {original_ref}]].\n\nKind regards,\n{entity_name}",
    },
  },
  PAYMENT_RECEIPT: {
    paper: { fr: "Reçu de paiement", en: "Payment receipt" },
    body: {
      fr: "Madame, Monsieur,\n\nNous vous remercions de votre règlement. Veuillez trouver ci-joint le reçu {number}[[ de {amount}]][[, reçu le {date}]].\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nThank you for your payment. Please find attached receipt {number}[[ for {amount}]][[, received on {date}]].\n\nKind regards,\n{entity_name}",
    },
  },
  PURCHASE_ORDER: {
    paper: { fr: "Bon de commande", en: "Purchase order" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint notre bon de commande {number}[[ d'un montant de {total}]][[, pour une livraison le {delivery_on}]].\n\n"
        + "Merci de nous confirmer sa bonne réception et la date de livraison.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached our purchase order {number}[[ for {total}]][[, for delivery on {delivery_on}]].\n\n"
        + "Please confirm that you received it, and the delivery date.\n\nKind regards,\n{entity_name}",
    },
  },
  PAYSLIP: {
    paper: { fr: "Bulletin de paie", en: "Payslip" }, named: "period",
    body: {
      fr: "Bonjour[[ {party_name}]],\n\nVeuillez trouver ci-joint votre bulletin de paie[[ de {period}]].\n\n"
        + "Pour toute question, adressez-vous au service des ressources humaines.\n\nCordialement,\n{entity_name}",
      en: "Hello[[ {party_name}]],\n\nPlease find attached your payslip[[ for {period}]].\n\n"
        + "If you have any question about it, please contact Human Resources.\n\nKind regards,\n{entity_name}",
    },
  },
  DUNNING_LETTER: {
    paper: { fr: "Relance de paiement", en: "Payment reminder" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint notre relance au sujet des factures restant dues sur votre compte[[, pour un total de {total}]].\n\n"
        + "Si votre règlement est déjà parti, merci de ne pas tenir compte de ce message.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached our reminder about the invoices still open on your account[[, for a total of {total}]].\n\n"
        + "If you have already paid, please disregard this message, with our thanks.\n\nKind regards,\n{entity_name}",
    },
  },
};

/**
 * Fill one template string. Unknown tokens resolve to empty rather than
 * printing their own braces at a client — a typo in the wording above should
 * read as a missing word, not as machinery showing through.
 */
function fillCopy(text, tokens) {
  return String(text || "")
    // Optional segments first: the whole segment goes if any token in it is empty.
    .replace(/\[\[([\s\S]*?)\]\]/g, (_m, seg) => {
      const names = [...String(seg).matchAll(/\{(\w+)\}/g)].map((x) => x[1]);
      if (names.some((n) => !tokens[n])) return "";
      return seg;
    })
    .replace(/\{(\w+)\}/g, (_m, name) => tokens[name] || "")
    // Interpolation can leave doubled spaces where a token was empty.
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * The subject and body for one document, in one language.
 *
 * The subject is written by the one builder of them all (LAN-04) in `style`,
 * the company's choice: an entry only says what the paper is called (`paper`),
 * what names it when that is not its number (`named`), and what it asks (`ask`).
 *
 * Returns null for a doc type with no wording of its own — the caller then
 * opens an empty composer, which is honest. Inventing a generic "Please find
 * attached" for a payslip would put our words on a document nobody wrote them
 * for.
 */
function emailCopy(docType, data = {}, { language = "fr", entity = {}, style = null } = {}) {
  const tpl = get(docType);
  const copy = (tpl && (tpl.email || EMAIL_COPY[docType])) || null;
  if (!copy) return null;
  const tokens = EMAIL_TOKENS(data, entity, language);
  return {
    subject: paperSubject({ paper: k.t(copy.paper, language), number: tokens[copy.named || "number"], ask: copy.ask, language, style }),
    body: fillCopy(k.t(copy.body, language), tokens),
  };
}

module.exports = { TEMPLATES, list, get, emailCopy, fillCopy, EMAIL_COPY };
