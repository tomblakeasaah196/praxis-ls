/**
 * MONEY LEAVING THE TILL, on the approved design (priced-document.js):
 *
 *   CASH_REQUEST          what somebody asks to be paid, against the budget it draws on
 *   CASH_PAYMENT_RECEIPT  one payment of it: who released the money and who took it
 *   REGIE_ADVANCE         cash handed to somebody who brings the receipts back
 *
 * What each must say, and why:
 *
 *   the budget      a request draws on an approved costing (12771), so every
 *                   line shows the budget, what is already claimed and what is
 *                   left. An overhead request has no costing and no such columns.
 *   the duty        a line marked ‡ owes a receipt back (Q17). It is said on the
 *                   paper the holder signs, not only on the screen it came from.
 *   the payments    a request paid in parts shows each one and what is left.
 *   three people    who asked, who approved, who paid out. Checking is a visa,
 *                   not a signature (Q20), so it has no box. The receipt has two:
 *                   the request is already signed (Q16).
 *
 * Each box holds the seal of its own decision, or the place to sign by hand: a
 * till at six in the morning still works on paper.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L, has } = s;
const REQUEST = L("Demande de décaissement", "Payment Request");
const RECEIPT = L("Reçu de décaissement", "Cash Payment Receipt");
const ADVANCE = L("Avance à justifier", "Cash Advance");

const METHOD = {
  CASH: L("Espèces", "Cash"), BANK: L("Virement bancaire", "Bank Transfer"),
  CHEQUE: L("Chèque", "Cheque"), MOMO: L("Mobile money", "Mobile Money"),
};
const CATEGORY = { OPS: L("Opérations", "Operations"), OVH: L("Frais généraux", "Overhead") };
/** What each payment method needs, as the request keeps it (cash_request.rules METHOD_FIELDS). */
const DETAIL = {
  bank_name: [L("Banque", "Bank")], account_number: [L("Numéro de compte", "Account Number"), { mono: true }],
  account_name: [L("Titulaire du compte", "Account Holder")], cheque_number: [L("Numéro du chèque", "Cheque Number"), { mono: true }],
  momo_number: [L("Numéro mobile money", "Mobile Money Number"), { mono: true }], network: [L("Opérateur", "Network")],
};

const DOT = " · ";
/** A payment detail an older request kept under a name of its own. */
const named = (key) => String(key).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const wordFor = (table, code, cfg) => (has(code) ? (table[code] ? p.pick(table[code], cfg) : String(code)) : null);
const nameOf = (d) => (d.party && has(d.party.name) && d.party.name !== "—" ? d.party.name : null);
const linesOf = (d) => ((d.party || {}).lines || []).filter(has);
/** A seal belongs to the box of the decision it records. */
const sealed = (code) => (sig) => sig.reasonCode === code;
/** Whoever took the money, rather than whoever handed it over. */
const taken = (sig) => sig.reasonCode === "CASH_RECEIVED" || sig.party === "EXTERNAL";

/** Who asks: their name, then what a cashier matches a face to. */
function requester(d) {
  const r = d.requisitioner || {};
  const job = [r.staff_no, r.job_title, r.department].filter(has).join(DOT);
  return [L("Demandé par", "Requested By"), nameOf(d) || r.name, { span: 2, sub: [job, ...linesOf(d)].filter(has).join("\n") }];
}

/** The costing a request draws on, with its version when it was approved more than once. */
const costingRef = (d, cfg) => (has(d.costing_ref)
  ? `${d.costing_ref}${Number(d.costing_revision) > 1 ? `${DOT}${p.pick(L("rév.", "rev."), cfg)} ${d.costing_revision}` : ""}` : null);

/** How it is paid: the method, then each thing that method needs. */
const paidBy = (d, cfg) => [
  [L("Mode de paiement", "Payment Method"), wordFor(METHOD, d.method, cfg)],
  ...Object.entries(d.method_details || {}).filter(([, v]) => has(v)).map(([key, v]) => {
    const [label, opt] = DETAIL[key] || [L(named(key), named(key))];
    return [label, v, opt];
  }),
];

/** What is asked for, line by line, beside the budget each line draws on. */
function claims(d, ccy, cfg) {
  const rows = (Array.isArray(d.lines) ? d.lines : []).filter(Boolean);
  // A request raised since the costing's own amounts are claimed has no rate of
  // its own; an older one keeps the VAT it was approved with.
  const taxed = rows.some((l) => Number(l.tax) > 0);
  const drawn = rows.some((l) => l.budget);
  const fig = (v) => (has(v) ? k.figure(v, ccy, cfg) : "");
  const amountOf = (l) => (has(l.amount) ? Number(l.amount) : Number(l.qty || 1) * Number(l.unit || 0));
  const table = s.table([
    { key: "label", label: L("Désignation", "Description") },
    { key: "qty", label: L("Qté", "Qty"), num: true },
    { key: "unit", label: taxed ? L("P.U. HT", "Unit Price") : L("Prix unitaire", "Unit Price"), num: true },
    taxed ? { key: "vat", label: L("TVA", "VAT"), num: true } : null,
    { key: "claim", label: L("Demandé", "Requested"), num: true },
    drawn ? { key: "budget", label: L("Budget", "Budget"), num: true } : null,
    drawn ? { key: "committed", label: L("Déjà engagé", "Claimed"), num: true } : null,
    drawn ? { key: "after", label: L("Reste après", "Remaining After"), num: true } : null,
  ], rows.map((l) => {
    const b = l.budget || {};
    return {
      label: `${l.justification_required ? "‡ " : ""}${l.label || ""}`,
      qty: has(l.qty) ? s.typedFigure(l.qty, 4, cfg) : "",
      unit: has(l.unit) ? s.unitFigure(l.unit, cfg, ccy) : "",
      vat: Number(l.tax) > 0 ? fig((amountOf(l) * Number(l.tax)) / 100) : "",
      claim: fig(has(l.claim) ? l.claim : amountOf(l)),
      // Below zero is the figure an approver must refuse, so it is printed as it is.
      budget: fig(b.approved), committed: fig(b.committed), after: fig(b.after),
    };
  }), {
    // The VAT is either in a column of its own, or already in every figure.
    label: s.inCurrency(taxed ? L("Dépenses demandées", "Requested Expenses")
      : L("Dépenses demandées, TVA comprise", "Requested Expenses, VAT Included"), p.unitOf(ccy, cfg)),
  });
  return { table, taxed, owed: rows.some((l) => l.justification_required) };
}

/** The payments made so far: what is left runs down the column, so nobody has to subtract. */
function payments(d, ccy, cfg) {
  const list = (Array.isArray(d.payments) ? d.payments : []).filter(Boolean);
  if (!list.length) return null;
  const received = (row) => (row.received_at
    ? `${k.dateFmt(row.received_at)}${row.received_ack_kind === "WET_SCAN" ? ` ${p.pick(L("(papier)", "(paper)"), cfg)}` : ""}`
    : p.pick(L("En attente", "Pending"), cfg));
  return s.table([
    { key: "no", label: L("N°", "No."), code: true, min: 8 },
    { key: "paid_on", label: L("Date", "Date"), weight: 1 },
    { key: "received", label: L("Reçu le", "Received On"), weight: 1 },
    { key: "amount", label: L("Montant", "Amount"), num: true },
    { key: "balance", label: L("Reste", "Balance"), num: true },
  ], list.map((row) => ({
    no: row.no, paid_on: k.dateFmt(row.paid_on), received: received(row), amount: k.figure(row.amount, ccy, cfg), balance: k.figure(row.balance, ccy, cfg),
  })), { label: s.inCurrency(L("Décaissements", "Disbursements"), p.unitOf(ccy, cfg)), grow: false });
}

const cashRequest = p.paper(REQUEST, (d, cfg) => {
  const ccy = p.currencyOf(d, cfg);
  const t = d.totals || {};
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  const { table, taxed, owed } = claims(d, ccy, cfg);
  return [
    s.facts([
      requester(d),
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Statut", "Status"), d.status_words ? p.pick(d.status_words, cfg) : d.status],
      [L("Dossier", "File"), d.dossier_ref, { mono: true }],
      [L("Chiffrage", "Costing"), costingRef(d, cfg), { mono: true }],
      [L("Catégorie", "Category"), wordFor(CATEGORY, d.category, cfg)],
      [L("Centre de coût", "Cost Centre"), d.cost_center],
      [L("Bénéficiaire", "Beneficiary"), d.beneficiary, { span: 2 }],
      ...paidBy(d, cfg),
    ]),
    table,
    s.summary(taxed ? [[L("Sous-total", "Subtotal"), k.figure(t.subtotal, ccy, cfg)], [L("TVA", "VAT"), k.figure(t.vat_total, ccy, cfg)]] : [], {
      label: inUnit(L("Total à payer", "Total Payable")), value: k.figure(t.total_payable, ccy, cfg), words: p.inWords(d.amount_in_words, d, ccy, cfg),
    }),
    // Only once money has moved: before that it would say the total twice.
    Number(d.paid_total) > 0 ? s.summary([[L("Déjà décaissé", "Already Disbursed"), k.figure(d.paid_total, ccy, cfg)]], {
      label: inUnit(L("Reste à décaisser", "Balance to Disburse")), value: k.figure(d.balance, ccy, cfg),
    }, { under: taxed ? 2 : 0 }) : null,
    payments(d, ccy, cfg),
    s.text(L("Remarques", "Remarks"), [
      { label: L("Objet", "Purpose"), typed: d.purpose },
      { label: L("Justification des frais généraux", "Why This Overhead Is Needed"), typed: d.overhead_justification },
      { label: L("Dépassement de budget", "Over Budget"), typed: d.over_budget_reason },
      { label: L("Soldée à moindre montant", "Settled Short"), typed: d.settlement_reason },
      { label: L("Motif du rejet", "Reason for the Rejection"), typed: d.rejection_reason },
      { typed: d.remarks },
      owed ? { text: p.pick(L(
        "‡ Pièce justificative obligatoire : la personne qui reçoit les fonds rapporte le reçu du tiers pour cette ligne avant la clôture.",
        "‡ Supporting document required: whoever takes the money must bring back the third party's receipt for this line before the request is closed.",
      ), cfg) } : null,
    ]),
    p.signers([
      [L("Demandé par", "Requested By"), nameOf(d), null, sealed("REQUESTED")],
      [L("Approuvé par", "Approved By"), d.approved_by_name, d.approved_by_title, sealed("APPROVED_PAYMENT")],
      [L("Décaissé par", "Disbursed By"), null, null, sealed("DISBURSED")],
    ], cfg, { seals: d.seals, signable: true }),
  ];
});

const cashReceipt = p.paper(RECEIPT, (d, cfg) => {
  const ccy = p.currencyOf(d, cfg);
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  return [
    s.facts([
      [L("Reçu par", "Received By"), nameOf(d), { span: 2, sub: linesOf(d).join(DOT) }],
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Tranche", "Instalment"), Number(d.instalment_count) > 1 ? `${d.instalment_no} / ${d.instalment_count}` : null],
      [L("Bénéficiaire", "Beneficiary"), d.beneficiary, { span: 2 }],
      [L("Demande de décaissement", "Payment Request"), d.request_number, { mono: true }],
      // What the payment was made under. A receipt that cannot cite it is a
      // receipt for money nobody approved.
      [L("Approuvée le", "Approved On"), k.dateFmt(d.request_approved_at)],
      [L("Dossier", "File"), d.dossier_ref, { mono: true }],
      [L("Mode de paiement", "Payment Method"), wordFor(METHOD, d.method, cfg)],
      [L("Compte", "Account"), d.treasury_account, { span: 2 }],
    ]),
    s.summary([], { label: inUnit(L("Montant décaissé", "Amount Disbursed")), value: k.figure(d.amount, ccy, cfg), words: p.inWords(d.amount_in_words, d, ccy, cfg) }),
    // What the holder reads before signing: where this payment leaves the request.
    s.summary([
      [L("Total de la demande", "Request Total"), k.figure(d.request_total, ccy, cfg)],
      [L("Décaissé à ce jour", "Disbursed to Date"), k.figure(d.paid_to_date, ccy, cfg)],
    ], { label: inUnit(L("Reste à décaisser", "Balance to Disburse")), value: k.figure(d.balance, ccy, cfg) }),
    s.text(L("Objet", "Purpose"), [{ typed: d.memo }]),
    p.signers([
      [L("Décaissé par", "Disbursed By"), d.paid_by_name, d.paid_by_title, sealed("DISBURSED")],
      p.outside([L("Reçu par", "Received By"), nameOf(d), null, sealed("CASH_RECEIVED")]),
    ], cfg, { seals: d.seals, signable: true }),
  ];
});

const cashAdvance = p.paper(ADVANCE, (d, cfg) => {
  const ccy = p.currencyOf(d, cfg);
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  const settled = Number(d.justified) > 0 || Number(d.returned) > 0;
  return [
    s.facts([
      [L("Remise à", "Given To"), nameOf(d), { span: 2, sub: linesOf(d).join(DOT) }],
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Dossier", "File"), d.dossier_ref, { mono: true }],
      [L("Demande de décaissement", "Payment Request"), d.request_number, { mono: true }],
      [L("Compte", "Account"), d.treasury_account],
      [L("À justifier avant le", "Account For It By"), k.dateFmt(d.due_on)],
    ]),
    s.summary([], { label: inUnit(L("Montant de l'avance", "Advance Amount")), value: k.figure(d.amount, ccy, cfg), words: p.inWords(d.amount, d, ccy, cfg) }),
    settled ? s.summary([
      [L("Justifié", "Accounted For"), k.figure(d.justified, ccy, cfg)],
      [L("Rendu", "Handed Back"), k.figure(d.returned, ccy, cfg)],
    ], { label: inUnit(L("Reste à justifier", "Still to Account For")), value: k.figure(d.left, ccy, cfg) }) : null,
    s.text(L("Objet", "Purpose"), [{ typed: d.purpose }]),
    p.signers([
      [L("Remise par", "Given By"), null, null, (sig) => !taken(sig)],
      p.outside([L("Reçue par", "Received By"), nameOf(d), null, taken]),
    ], cfg, { seals: d.seals, signable: true }),
  ];
});

/* ── what the Studio shows a company that has none yet ─────────────────────── */

const claimed = (label, amount, owed) => ({
  label, qty: 1, unit: amount, tax: null, justification_required: owed, amount, claim: amount, budget: { approved: amount, committed: 0, remaining: amount, after: 0 },
});
const requestSample = {
  number: "DF-2026-0007", date: "2026-07-27", status: "PARTIALLY_DISBURSED", status_words: { fr: "Partiellement payée", en: "Part paid" },
  dossier_ref: "OPS-2026-0001", costing_ref: "CST-2026-0012", costing_revision: 2, category: "OPS", amount: 2848000, method: "BANK",
  method_details: { bank_name: "Example Bank", account_number: "00012 98765432101 77", account_name: samples.SUPPLIER.name },
  requisitioner: { name: samples.PERSON, staff_no: "EMP-137", department: "Opérations", job_title: "Chef de quai" }, party: { name: samples.PERSON, lines: [] },
  lines: [claimed("Frais portuaires", 150000, true), claimed("Droits de douane", 2500000, true), claimed("Manutention au terminal", 198000, false)],
  totals: { subtotal: 2848000, vat_total: 0, total_payable: 2848000 },
  payments: [{ no: 1, paid_on: "2026-07-28", amount: 1000000, balance: 1848000, received_at: "2026-07-28", received_ack_kind: "IN_APP" }],
  paid_total: 1000000, balance: 1848000, amount_in_words: 2848000, beneficiary: samples.SUPPLIER.name,
  remarks: "Joindre les factures acquittées au dossier.", seals: [], currency: "XAF",
};
const receiptSample = {
  number: "DF-2026-0007 / R1", instalment_no: 1, instalment_count: 2, date: "2026-07-28", request_number: "DF-2026-0007", request_approved_at: "2026-07-27",
  dossier_ref: "OPS-2026-0001", amount: 1000000, request_total: 2848000, paid_to_date: 1000000, balance: 1848000, amount_in_words: 1000000, method: "CASH",
  treasury_account: "Caisse principale", beneficiary: samples.SUPPLIER.name, memo: "Première tranche, droits de douane",
  party: { name: samples.PERSON, lines: ["EMP-137", "Chef de quai"] }, paid_by_name: samples.PERSON, paid_by_title: "Caissier", seals: [], currency: "XAF",
};
const advanceSample = {
  number: "RG-2026-0004", date: "2026-07-27", due_on: "2026-08-10", amount: 1000000, justified: 640000, returned: 0, left: 360000, purpose: "Menues dépenses de quai",
  dossier_ref: "OPS-2026-0001", request_number: "DF-2026-0009", treasury_account: "Caisse principale",
  party: { name: samples.PERSON, lines: ["EMP-137", "Chef de quai"] }, currency: "XAF",
};

module.exports = { cashRequest, cashReceipt, cashAdvance, requestSample, receiptSample, advanceSample };
