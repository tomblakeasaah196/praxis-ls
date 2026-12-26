/**
 * THE PAY LIST of a validated payroll (PAY-11), on the approved design: who to
 * pay, how, and how much. Not in the registry: it is made for whoever pays,
 * from a payroll that may still be paid, and it is never filed.
 *
 * The staff stand under the way they are paid, each way with its total: that is
 * what the transfer must come to, and what must be drawn in cash. What was
 * withheld for somebody else has a table of its own: it is paid too, and not to
 * the employee. Whoever has no account on file is said, never left blank.
 */
"use strict";

const { rounding } = require("@praxis/shared");
const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L, has } = s;
const TITLE = L("Liste de paie", "Pay List");
const MISSING = L("Absent de la fiche employé", "Not on the employee page");

/** The ways of paying, in the order they are listed. */
const WAYS = [
  ["BANK_TRANSFER", L("Virement bancaire", "Bank Transfer")],
  ["MOBILE_MONEY", L("Mobile money", "Mobile Money")],
  ["CHEQUE", L("Chèque", "Cheque")],
  ["CASH", L("Espèces", "Cash")],
];
const UNKNOWN = L("Mode de paiement à préciser", "Way of Paying Missing");
const STATUS = { VALIDATED: L("Validée, à payer", "Validated, to Pay"), DISBURSED: L("Payée", "Paid") };

/** What was withheld, in the paper's language: only a court attachment is the app's own wording. */
const withheld = (o, cfg) => (o.attachment_of === undefined ? o.label
  : [p.pick(L("Saisie-arrêt", "Court attachment"), cfg), o.attachment_of].filter(Boolean).join(", "));

const build = p.paper(TITLE, (d, cfg) => {
  const ccy = p.currencyOf(d, cfg);
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  const fig = (v) => k.figure(v, ccy, cfg);
  const total = (rows) => rounding.sumOf(rows.map((r) => Number(r.net_pay) || 0), 2);
  const known = WAYS.map(([way]) => way);
  const ways = [...WAYS, [null, UNKNOWN]]
    .map(([way, name]) => ({ name, rows: d.rows.filter((r) => (way ? r.payment_method === way : !known.includes(r.payment_method))) }))
    .filter((x) => x.rows.length);
  return [
    s.facts([
      [L("Mois", "Month"), d.month],
      [L("Personnes", "People"), d.rows.length],
      [L("Statut", "Status"), STATUS[d.status] ? p.pick(STATUS[d.status], cfg) : null, { span: 2 }],
    ]),
    s.table([
      { key: "name", label: L("Nom", "Name"), weight: 1.2 },
      { key: "bank", label: L("Banque ou opérateur", "Bank or Operator") },
      // Wide enough for a full account number (23 digits) on one line: it is copied from here.
      { key: "account", label: L("Compte ou numéro", "Account or Number"), weight: 1.45 },
      { key: "holder", label: L("Titulaire", "Account Holder") },
      { key: "net", label: inUnit(L("Net à payer", "Net Pay")), num: true },
    ], ways.flatMap((x) => [
      { kind: "group", name: p.pick(x.name, cfg), net: fig(total(x.rows)) },
      ...x.rows.map((r) => ({
        name: r.employee_name, note: has(r.staff_no) ? r.staff_no : null, bank: r.bank,
        account: r.missing ? p.pick(MISSING, cfg) : r.account, holder: r.holder, net: fig(r.net_pay),
      })),
    ]), { label: L("Personnel", "Staff") }),
    d.others.length ? s.table([
      { key: "payee", label: L("Pour", "For") },
      { key: "amount", label: inUnit(L("Montant", "Amount")), num: true },
    ], d.others.map((o) => ({ payee: withheld(o, cfg), amount: fig(o.amount) })), { label: L("Retenu pour des tiers", "Withheld for Others"), grow: false }) : null,
    s.summary(d.others.length ? [
      [L("Personnel", "Staff"), fig(d.total)],
      [L("Retenu pour des tiers", "Withheld for Others"), fig(d.others_total)],
    ] : [], { label: inUnit(L("Total à payer", "Total to Pay")), value: fig(rounding.sumOf([Number(d.total) || 0, Number(d.others_total) || 0], 2)) }),
  ];
}, { number: () => null });

const sampleData = {
  month: "2026-07", status: "VALIDATED", currency: "XAF", total: 1168000, others_total: 40000,
  rows: [
    { employee_name: samples.PERSON, staff_no: "EMP-0012", payment_method: "BANK_TRANSFER", net_pay: 448000, bank: "Example Bank", account: "10005 00123 01234567890 45", holder: samples.PERSON },
    { employee_name: samples.COLLEAGUE, staff_no: "EMP-0007", payment_method: "BANK_TRANSFER", net_pay: 520000, bank: "Example Bank", account: "10005 00123 09876543210 12", holder: samples.COLLEAGUE },
    { employee_name: "Paul Essomba", staff_no: "EMP-0021", payment_method: "MOBILE_MONEY", net_pay: 200000, bank: "MTN", account: "+237 600 000 000", holder: "Paul Essomba" },
  ],
  others: [{ attachment_of: samples.PERSON, label: "Court attachment", amount: 40000 }],
};

module.exports = { build, sampleData };
