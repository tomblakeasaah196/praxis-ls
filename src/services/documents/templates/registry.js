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
const invoiceDocument = require("./invoice-document");
const receiptDocument = require("./receipt-document");
const purchaseDocument = require("./purchase-document");
const cashDocument = require("./cash-document");
const reconciliationDocument = require("./reconciliation-document");
const procedureDocument = require("./procedure-document");
const stockDocument = require("./stock-document");
const fleetDocument = require("./fleet-document");
const letterDocument = require("./letter-document");
const statementDocument = require("./statement-document");
const certificateDocument = require("./certificate-document");
const costingDocument = require("./costing-document");
const orgChartDocument = require("./org-chart-document");
const quotationDocument = require("./quotation-document");
const transitOrderDocument = require("./transit-order-document");
const deliveryNoteDocument = require("./delivery-note-document");
const payslipDocument = require("./payslip");
const salaryAdvanceAgreement = require("./salary-advance-agreement");
const accountOpening = require("./account-opening");
const employmentContract = require("./employment-contract");
const conversationCertificate = require("./conversation-certificate");
const documentFacts = require("./document-facts");

const has = (v) => v !== undefined && v !== null;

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

  CREDIT_NOTE: {
    docType: "CREDIT_NOTE", title: { fr: "Avoir", en: "Credit note" }, module: "finance/credit_note", fields: ["reason", "original invoice"],
    build: invoiceDocument.creditNote, sampleData: invoiceDocument.creditNoteSample,
  },

  PAYMENT_RECEIPT: {
    docType: "PAYMENT_RECEIPT", title: { fr: "Reçu de paiement", en: "Payment receipt" }, module: "finance/smart_receivables", fields: ["PAID stamp (default watermark)"],
    build: receiptDocument.paymentReceipt, sampleData: receiptDocument.paymentSample,
  },

  /* ── Phase 2 — operations & procurement ──────────────────────────────────── */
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
      subject: {
        fr: "Bon de livraison {number}[[, dossier {dossier_ref}]]",
        en: "Delivery note {number}[[, file {dossier_ref}]]",
      },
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
      subject: {
        fr: "Ordre de transit {number}[[, dossier {dossier_ref}]]: signature requise",
        en: "Transit order {number}[[, file {dossier_ref}]]: signature required",
      },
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
    docType: "CASH_REQUEST", title: { fr: "Demande de fonds", en: "Cash request" }, module: "costing/cash_request",
    fields: ["budget columns", "who asked", "payments", "seals", "justification marks", "VAT totals"],
    build: cashDocument.cashRequest, sampleData: cashDocument.requestSample,
  },

  CASH_PAYMENT_RECEIPT: {
    docType: "CASH_PAYMENT_RECEIPT", title: { fr: "Reçu de décaissement", en: "Cash payment receipt" }, module: "costing/cash_request",
    fields: ["instalment", "balance to run", "two seals", "approval date"],
    build: cashDocument.cashReceipt, sampleData: cashDocument.receiptSample,
  },

  /* ── §3.3 — the costing worksheet document ────────────────────────────────
   *
   * WHAT THIS PAGE HAD TO STOP DOING.
   *
   * The legacy sheet prints an estimate whose footer is exactly Subtotal (HT) /
   * VAT / Total Estimate — no margin, no sell price (§2.2). That part was
   * right and is kept. Almost everything around it was not:
   *
   * · IT NAMED NOBODY. No client, no service, no vessel, no B/L. A pricer
   *   prices the SHIPMENT, and the sheet showed a table of charges floating
   *   free of the thing being shipped. Facts come from the SSDC now, and an
   *   empty facet is omitted rather than printed as a dash — a page of dashes
   *   reads as a broken render, not as a file with less on it.
   *
   * · IT PRINTED THE ENUM. `SUBMITTED_FOR_VALIDATION`, on an A4 document, at a
   *   person. `status_words` is a {fr, en} pair and the template picks a side.
   *
   * · ITS VAT COLUMN WAS A PERCENTAGE. "19,25%" on a line, and one VAT figure
   *   at the foot: the reader could see the rate and the total but never the
   *   tax on the line in front of them, so a mispriced line could only be
   *   found with a calculator. There is a VAT AMOUNT column now.
   *
   * · DÉBOURS WERE INVISIBLE UNTIL THE FOOTER. A pass-through charge is
   *   re-billed at cost and carries no VAT of ours; the supplier's own VAT
   *   inside it is disclosed and enters no total. Both are on the line now,
   *   and the débours sub-total sits inside the totals block rather than
   *   trailing it.
   *
   * · A PER-CONTAINER CHARGE HAD NO BOX. Demurrage is one line per container
   *   type, so the sheet printed "Demurrage" twice with two different amounts
   *   and no way to tell which was the 40' (D10). The equipment is part of the
   *   description now.
   *
   * The LETTERHEAD is untouched: it comes from the entity's letterhead tab
   * through `standardHead`, and this rebuilds only the body.
   */
  COSTING: {
    docType: "COSTING", title: { fr: "Chiffrage", en: "Costing" },
    module: "costing/costing",
    fields: ["shipment facts", "VAT amount per line", "débours sub-total", "remarks", "seals"],
    // The sheet's layout lives in its own module: a page engine (≤17 lines on
    // one page, then 12 + continuation pages), one language, one box per approver.
    build: (data, cfg, entity, verify) => costingDocument.build(data, cfg, entity, verify),
    sampleData: {
      number: "CST-2026-0012", date: "2026-07-27", dossier_ref: "SBX-2026-0001",
      status: "SUBMITTED_FOR_APPROVAL",
      status_words: { fr: "À approuver", en: "To approve" },
      client: "CIMENCAM SA",
      party: { name: "CIMENCAM SA", lines: ["NIU P012345678", "RCCM RC/DLA/2004/B/1234"] },
      client_block: {
        code: "SLAS-CL-0004", niu: "P012345678", rccm: "RC/DLA/2004/B/1234",
        address: "Zone Industrielle de Bonabéri, Douala, CM", po_box: "1323",
        phone: "+237 233 39 11 11", email: "logistics@cimencam.example", attn: "Marie Ngo Bassa · Logistics Manager",
      },
      service: { fr: "Fret maritime import", en: "Sea freight import" },
      carrier: "Maersk", incoterm: "CIF", bl_mawb: "MAEU123456",
      pol: "Antwerp", pod: "Douala", eta: "2026-08-14",
      shipment: null,
      lines: [
        { label: "Ocean freight", label_i18n: { en: "Ocean freight", fr: "Fret maritime" }, item_code: "#E014", qty: 2, unit: 500000, tax: 19.25, is_disbursement: false, amount: 1000000 },
        { label: "Demurrage", label_i18n: { en: "Demurrage", fr: "Surestaries" }, item_code: "#D077", container_type: "45'HC", container: { en: "45' HC", fr: "45' HC" }, qty: 1, unit: 100000, tax: null, is_disbursement: true, upstream_vat: 19250, amount: 100000 },
        { label: "Customs duties & taxes", label_i18n: { en: "Customs duties & taxes", fr: "Droits et taxes de douane" }, item_code: "#-1047", qty: 1, unit: 320000, tax: null, is_disbursement: true, upstream_vat: null, amount: 320000 },
      ],
      // Débours VAT is in the total now (12768): HT 1,420,000; VAT 211,750
      // (192,500 service + 19,250 on the débours); TTC 1,631,750.
      totals: { total_ht: 1420000, vat_total: 211750, total_ttc: 1631750, disbursement_total: 420000, upstream_vat_total: 19250 },
      amount_in_words: 1631750,
      exchange_rate: 1,
      seals: [],
      prepared_by: "Jean Mballa",
      approvals: [{ kind: "APPROVE", by_line_manager: false, role: "Operations Manager", name: null, title: null, at: null }],
      currency: "XAF",
      remarks: "Carrier rate confirmed on 25/07, valid for 14 days.",
    },
  },

  /** What a file was budgeted, what it really cost and why (MOD-76, Q19; reconciliation-document.js). */
  RECONCILIATION_STATEMENT: {
    docType: "RECONCILIATION_STATEMENT",
    title: { fr: "État de rapprochement budgétaire", en: "Budget reconciliation statement" },
    module: "costing/dossier_reconciliation",
    fields: ["variance reasons", "proof list per line", "prepared/settled signatures"],
    build: reconciliationDocument.statement, sampleData: reconciliationDocument.sampleData,
  },

  REGIE_ADVANCE: {
    docType: "REGIE_ADVANCE", title: { fr: "Avance à justifier", en: "Cash advance" }, module: "costing/regie", fields: ["who holds it", "what is still to account for"],
    build: cashDocument.cashAdvance, sampleData: cashDocument.advanceSample,
  },

  /* ── Phase 4 — HR & remaining operational documents ──────────────────────── */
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
    docType: "GOODS_RECEIVED", title: { fr: "Bon de réception", en: "Goods-received note" }, module: "procurement/goods_received", fields: ["received lines", "condition", "note"],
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
    docType: "CYCLE_COUNT_SHEET", title: { fr: "Feuille d'inventaire", en: "Cycle-count sheet" }, module: "wms/cycle-count", fields: ["variance"],
    build: stockDocument.countSheet, sampleData: stockDocument.countSample,
  },

  DUNNING_LETTER: {
    docType: "DUNNING_LETTER", title: { fr: "Lettre de relance", en: "Dunning letter" }, module: "finance/smart_receivables", fields: ["tone by ageing"],
    build: letterDocument.reminder, sampleData: letterDocument.reminderSample,
  },

  /** The letter to a bank naming who may sign on an account (meeting 5, 21/09/2026). */
  BANK_AUTHORISATION: {
    docType: "BANK_AUTHORISATION", title: { fr: "Lettre d'autorisation de signature", en: "Signatory authorisation letter" }, module: "master/treasury_account", fields: ["signatories", "account"],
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
  title: { fr: "Certificat d'exécution", en: "Certificate of Completion" },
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
    number: data.number || "",
    // An invoice names its file beside what its signature covers (`file_ref`).
    dossier_ref: data.dossier_ref || data.file_ref || "",
    date: k.dateFmt(data.date) || "",
    delivery_date: k.dateFmt(data.delivery_date) || "",
    delivery_on: k.dateFmt(data.delivery_on) || "",
    due: k.dateFmt(data.due) || "",
    valid_until: k.dateFmt(data.valid_until) || "",
    original_ref: data.original_ref || "",
    total: amount(totals.total_ttc ?? data.total),
    amount: amount(data.amount),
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
    subject: { fr: "Facture {number}[[, dossier {dossier_ref}]]", en: "Invoice {number}[[, file {dossier_ref}]]" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint la facture {number}[[ relative au dossier {dossier_ref}]][[, d'un montant de {total}]][[, payable au plus tard le {due}]].[[ Votre avance de {advance} est déduite : il reste {left} à payer.]]\n\n"
        + "Nous restons à votre disposition pour toute question.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached invoice {number}[[ for file {dossier_ref}]][[, for {total}]][[, due on {due}]].[[ Your advance of {advance} is deducted, which leaves {left} to pay.]]\n\n"
        + "Please let us know if you have any question.\n\nKind regards,\n{entity_name}",
    },
  },
  // Money already received: it thanks and says what becomes of it, and never asks for a payment.
  PROFORMA_ADVANCE: {
    subject: { fr: "Reçu d'avance {number}[[, dossier {dossier_ref}]]", en: "Advance receipt {number}[[, file {dossier_ref}]]" },
    body: {
      fr: "Madame, Monsieur,\n\nNous vous remercions de votre versement. Veuillez trouver ci-joint le reçu {number}[[ de {amount}]][[, reçu le {date}]].\n\n"
        + "Cette avance sera déduite de votre prochaine facture[[ sur le dossier {dossier_ref}]].\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nThank you for your payment. Please find attached receipt {number}[[ for {amount}]][[, received on {date}]].\n\n"
        + "This advance will be deducted from your next invoice[[ for file {dossier_ref}]].\n\nKind regards,\n{entity_name}",
    },
  },
  QUOTATION: {
    subject: { fr: "Devis {number}", en: "Quotation {number}" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint notre devis {number}[[ d'un montant de {total}]][[, valable jusqu'au {valid_until}]].\n\n"
        + "Nous restons à votre disposition pour toute précision.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached our quotation {number}[[ for {total}]][[, valid until {valid_until}]].\n\n"
        + "We are happy to answer any question.\n\nKind regards,\n{entity_name}",
    },
  },
  CREDIT_NOTE: {
    subject: { fr: "Avoir {number}", en: "Credit note {number}" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint l'avoir {number}[[ d'un montant de {total}]][[, sur la facture {original_ref}]].\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached credit note {number}[[ for {total}]][[, against invoice {original_ref}]].\n\nKind regards,\n{entity_name}",
    },
  },
  PAYMENT_RECEIPT: {
    subject: { fr: "Reçu de paiement {number}", en: "Payment receipt {number}" },
    body: {
      fr: "Madame, Monsieur,\n\nNous vous remercions de votre règlement. Veuillez trouver ci-joint le reçu {number}[[ de {amount}]][[, reçu le {date}]].\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nThank you for your payment. Please find attached receipt {number}[[ for {amount}]][[, received on {date}]].\n\nKind regards,\n{entity_name}",
    },
  },
  PURCHASE_ORDER: {
    subject: { fr: "Bon de commande {number}", en: "Purchase order {number}" },
    body: {
      fr: "Madame, Monsieur,\n\nVeuillez trouver ci-joint notre bon de commande {number}[[ d'un montant de {total}]][[, pour une livraison le {delivery_on}]].\n\n"
        + "Merci de nous confirmer sa bonne réception et la date de livraison.\n\nCordialement,\n{entity_name}",
      en: "Dear Sir or Madam,\n\nPlease find attached our purchase order {number}[[ for {total}]][[, for delivery on {delivery_on}]].\n\n"
        + "Please confirm that you received it, and the delivery date.\n\nKind regards,\n{entity_name}",
    },
  },
  PAYSLIP: {
    subject: { fr: "Votre bulletin de paie[[ de {period}]]", en: "Your payslip[[ for {period}]]" },
    body: {
      fr: "Bonjour[[ {party_name}]],\n\nVeuillez trouver ci-joint votre bulletin de paie[[ de {period}]].\n\n"
        + "Pour toute question, adressez-vous au service des ressources humaines.\n\nCordialement,\n{entity_name}",
      en: "Hello[[ {party_name}]],\n\nPlease find attached your payslip[[ for {period}]].\n\n"
        + "If you have any question about it, please contact Human Resources.\n\nKind regards,\n{entity_name}",
    },
  },
  DUNNING_LETTER: {
    subject: { fr: "Relance de paiement[[, {party_name}]]", en: "Payment reminder[[, {party_name}]]" },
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
 * Returns null for a doc type with no wording of its own — the caller then
 * opens an empty composer, which is honest. Inventing a generic "Please find
 * attached" for a payslip would put our words on a document nobody wrote them
 * for.
 */
function emailCopy(docType, data = {}, { language = "fr", entity = {} } = {}) {
  const tpl = get(docType);
  const copy = (tpl && (tpl.email || EMAIL_COPY[docType])) || null;
  if (!copy) return null;
  const tokens = EMAIL_TOKENS(data, entity, language);
  return {
    subject: fillCopy(k.t(copy.subject, language), tokens),
    body: fillCopy(k.t(copy.body, language), tokens),
  };
}

module.exports = { TEMPLATES, list, get, emailCopy, fillCopy, EMAIL_COPY };
