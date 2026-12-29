/**
 * THE TWO PAPERS OF A CLOSED MONTH, on the approved design (priced-document.js):
 * the bank reconciliation statement and the sheet of a cash count (MOD-83).
 *
 *   the reconciliation  is a walk, not a dashboard: from what our books say to
 *                       what the bank says, each step with the entries behind it,
 *                       so a reader follows it with a pen. What it fails to
 *                       explain stands last, zero or not.
 *   the cash count      prints every note and coin. A total is an assertion; the
 *                       breakdown is what lets somebody count again.
 *
 * A reconciliation nobody approved is a working paper: it says so across the
 * page and leaves no place to sign. The words are the ones on the screen
 * (client/src/features/master/treasury/reconciliation-tab.tsx).
 */
"use strict";

const { rounding } = require("@praxis/shared");
const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L, has } = s;
const APPROVED = "APPROVED_LOCKED";
const CANCELLED = "CANCELLED";
const VOID = L("ANNULÉ", "CANCELLED");

const RECONCILIATION = L("État de rapprochement bancaire", "Bank Reconciliation Statement");
const COUNT = L("Procès-verbal de comptage de caisse", "Cash Count Sheet");

/** The words of a status, for the two records. */
const STATUS = {
  DRAFT: L("Brouillon, non approuvé", "Draft, Not Approved"),
  SUBMITTED_FOR_VALIDATION: L("En attente d'approbation", "Waiting for Approval"),
  SUBMITTED_FOR_APPROVAL: L("En attente d'approbation", "Waiting for Approval"),
  ATTESTED: L("Attesté, en attente d'approbation", "Attested, Waiting for Approval"),
  APPROVED_LOCKED: L("Approuvé", "Approved"),
  CANCELLED: L("Annulé", "Cancelled"),
};
const statusWords = (d, cfg) => (STATUS[d.status] ? p.pick(STATUS[d.status], cfg) : null);

/** The ledger account under the name the company gives it. */
const accountCell = (label, d, cfg) => [label, d.account, {
  span: 2, sub: has(d.account_code) ? p.pick(L(`Compte comptable ${d.account_code}`, `Ledger account ${d.account_code}`), cfg) : null,
}];

/** A figure that says on which side it falls. */
const signed = (value, ccy, cfg) => `${Number(value) > 0 ? "+" : ""}${k.figure(value, ccy, cfg)}`;

/* ── from our books to the bank's statement ────────────────────────────────── */

/** `[what it is, its total, its entries, plus or minus]`, in the order the walk takes them. */
const STEPS = [
  [L("Remises non encore créditées", "Deposits in Transit"), "deposits_in_transit", 1],
  [L("Paiements non encore débités", "Unpresented Payments"), "outstanding_payments", -1],
  [L("Crédits que nous n'avons pas comptabilisés", "Credits We Have Not Booked"), "unrecorded_credits", 1],
  [L("Débits que nous n'avons pas comptabilisés", "Charges We Have Not Booked"), "unrecorded_debits", -1],
];

const bankReconciliation = p.paper(RECONCILIATION, (d, cfg) => {
  const ccy = p.currencyOf(d, cfg);
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  const fig = (v) => k.figure(v, ccy, cfg);
  const b = d.balances || {};
  const steps = STEPS.map(([name, key, way]) => ({ name, way, total: way * (Number(b[key]) || 0), entries: (d.outstanding || {})[key] || [] }));
  const reached = rounding.sumOf([Number(b.ledger_balance) || 0, ...steps.map((x) => x.total)], 2);
  const gap = Number(b.unexplained_difference) || 0;
  const approved = d.status === APPROVED;
  return [
    s.facts([
      accountCell(L("Compte", "Account"), d, cfg),
      [L("Période", "Period"), p.pick(L(`Du ${k.dateFmt(d.period_start)} au ${k.dateFmt(d.period_end)}`, `${k.dateFmt(d.period_start)} to ${k.dateFmt(d.period_end)}`), cfg), { span: 2 }],
      [L("Statut", "Status"), statusWords(d, cfg), { span: 2 }],
      [L("Lignes du relevé rapprochées", "Statement Lines Matched"), d.matched_count, { span: 2 }],
    ]),
    s.table([
      { key: "label", label: L("Opération", "Item") },
      { key: "date", label: L("Date", "Date"), num: true },
      { key: "detail", label: inUnit(L("Détail", "Detail")), num: true },
      { key: "amount", label: inUnit(L("Montant", "Amount")), num: true },
    ], [
      { kind: "group", label: p.pick(L("Solde selon notre comptabilité", "Balance per Our Ledger"), cfg), date: k.dateFmt(d.period_end), amount: fig(b.ledger_balance) },
      ...steps.flatMap((x) => [
        { kind: "group", label: p.pick(x.name, cfg), amount: signed(x.total, ccy, cfg) },
        ...x.entries.map((e) => ({ indent: true, label: e.label, date: k.dateFmt(e.date), detail: fig(e.amount) })),
      ]),
    ], { label: L("De notre comptabilité au relevé de la banque", "From Our Ledger to the Bank's Statement") }),
    s.summary([
      [L("Solde rapproché", "Reconciled Balance"), fig(reached)],
      [L("Solde selon le relevé", "Balance per the Statement"), fig(b.statement_balance)],
    ], {
      label: inUnit(L("Écart inexpliqué", "Unexplained Difference")), value: gap ? signed(gap, ccy, cfg) : fig(0),
      note: gap ? p.pick(L("À expliquer avant l'approbation.", "To be explained before the approval."), cfg) : null,
    }),
    approved || d.status === CANCELLED ? null : s.text(L("Document de travail", "Working Paper"), [{
      text: p.pick(L("Ce rapprochement n'est pas encore approuvé : à ne pas signer, à ne pas classer.", "This reconciliation is not approved yet: do not sign it, do not file it."), cfg),
    }]),
    approved ? p.signers([
      [L("Établi par", "Prepared By"), d.prepared_by_name, k.dateFmt(d.prepared_at)],
      [L("Approuvé par", "Approved By"), d.approved_by_name, k.dateFmt(d.approved_at), p.ours],
    ], cfg, { seals: d.seals, signable: true }) : null,
  ];
}, { stamp: (d) => (d.status === APPROVED ? null : d.status === CANCELLED ? VOID : L("BROUILLON", "DRAFT")) });

/* ── what was in the box ───────────────────────────────────────────────────── */

const cashCount = p.paper(COUNT, (d, cfg) => {
  const ccy = p.currencyOf(d, cfg);
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  const fig = (v) => k.figure(v, ccy, cfg);
  const gap = Number(d.difference) || 0;
  return [
    s.facts([
      accountCell(L("Caisse", "Cash Account"), d, cfg),
      [L("Compté le", "Counted On"), k.dateFmt(d.counted_on)],
      [L("Attesté le", "Attested On"), k.dateFmt(d.attested_at)],
      [L("Statut", "Status"), statusWords(d, cfg), { span: 4 }],
    ]),
    s.table([
      { key: "piece", label: inUnit(L("Billet ou pièce", "Denomination")) },
      { key: "qty", label: L("Quantité", "Quantity"), num: true },
      { key: "amount", label: inUnit(L("Montant", "Amount")), num: true },
    ], (d.denominations || []).filter((x) => Number(x.qty) > 0).sort((a, b) => Number(b.note) - Number(a.note)).map((x) => ({
      piece: s.typedFigure(x.note, 2, cfg), qty: s.typedFigure(x.qty, 0, cfg), amount: fig(Number(x.note) * Number(x.qty)),
    })), { empty: L("La caisse était vide", "The box was empty") }),
    s.summary([
      [L("Solde selon notre comptabilité", "Balance per Our Ledger"), fig(d.ledger_balance)],
      [L("Écart", "Difference"), gap ? signed(gap, ccy, cfg) : fig(0), gap ? p.pick(gap < 0 ? L("Manquant", "Short") : L("Excédent", "Over"), cfg) : null],
    ], { label: inUnit(L("Total compté", "Counted Total")), value: fig(d.counted_total), words: p.inWords(d.counted_total, d, ccy, cfg) }),
    gap ? s.text(L("Motif de l'écart", "Reason for the Difference"), [{ typed: d.variance_reason }]) : null,
    d.status === CANCELLED ? null : p.signers([
      [L("Dépositaire", "Custodian"), d.custodian_name, k.dateFmt(d.attested_at)],
      [L("Témoin", "Witness"), d.witness_name],
      d.status === APPROVED ? [L("Approuvé par", "Approved By"), d.approved_by_name, k.dateFmt(d.approved_at), p.ours] : null,
    ], cfg, { seals: d.seals, signable: true }),
  ];
}, { stamp: (d) => (d.status === CANCELLED ? VOID : null) });

/* ── what the Studio shows a company that has none yet ─────────────────────── */

const bankReconciliationSample = {
  number: "RAP-2026-0007", status: APPROVED, currency: "XAF", account: "Compte courant principal", account_code: "5211",
  period_start: "2026-07-01", period_end: "2026-07-31", matched_count: 46,
  balances: {
    ledger_balance: 12480000, deposits_in_transit: 850000, outstanding_payments: 415000,
    unrecorded_credits: 120000, unrecorded_debits: 18500, statement_balance: 13016500, unexplained_difference: 0,
  },
  outstanding: {
    deposits_in_transit: [{ date: "2026-07-31", label: "BQ-118 · Remise de chèque", amount: 850000 }],
    outstanding_payments: [
      { date: "2026-07-29", label: "BQ-112 · Chèque 0445121, transport", amount: 240000 },
      { date: "2026-07-30", label: "BQ-115 · Chèque 0445122, manutention", amount: 175000 },
    ],
    unrecorded_credits: [{ date: "2026-07-30", label: "Virement reçu", amount: 120000 }],
    unrecorded_debits: [{ date: "2026-07-31", label: "Frais de tenue de compte", amount: 18500 }],
  },
  prepared_by_name: samples.PERSON, prepared_at: "2026-08-03", approved_by_name: samples.COLLEAGUE, approved_at: "2026-08-04",
};

const cashCountSample = {
  number: "RAP-2026-0008", status: "ATTESTED", currency: "XAF", account: "Caisse principale", account_code: "5711",
  counted_on: "2026-07-31", attested_at: "2026-07-31",
  denominations: [{ note: 10000, qty: 14 }, { note: 5000, qty: 3 }, { note: 2000, qty: 6 }, { note: 500, qty: 5 }, { note: 100, qty: 8 }],
  counted_total: 170300, ledger_balance: 175300, difference: -5000, variance_reason: "Reçu de taxi du 30/07 à retrouver.",
  custodian_name: samples.PERSON, witness_name: samples.COLLEAGUE,
};

module.exports = { bankReconciliation, bankReconciliationSample, cashCount, cashCountSample };
