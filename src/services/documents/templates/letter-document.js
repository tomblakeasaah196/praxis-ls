/**
 * THE LETTERS, on the approved design (priced-document.js):
 *
 *   DUNNING_LETTER      to a client, about the invoices not paid yet
 *   BANK_AUTHORISATION  to a bank, naming who may sign on an account, up to what
 *                       amount, alone or with somebody else (meeting 5, 21/09/2026).
 *                       Built from the account and its signatories in force, so the
 *                       letter and the Signatories tab cannot disagree.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L, has } = s;
/** A letter's list ends with its last row: no empty line under it for a name to be added to. */
const CLOSED = { grow: false };
const lang = (cfg) => (cfg.language === "fr" ? "fr" : "en");
/** It has no effect until it is approved (services/documents/company-letter.js), and says so across the page. */
const WAITS = { stamp: (d) => (d.draft ? p.NOT_APPROVED : null) };
/** The words of a letter, a paragraph each, at the size a letter is read in. */
const words = (...paragraphs) => s.text(null, paragraphs.filter(has).map((text) => ({ text })), { pt: s.LETTER });

const REMINDS = {
  fr: ["Madame, Monsieur,", "Sauf erreur de notre part, les factures ci-dessous ne sont pas encore réglées. Nous vous prions de bien vouloir procéder à leur règlement dans les meilleurs délais.",
    "Si votre règlement est déjà parti, merci de ne pas tenir compte de cette lettre."],
  en: ["Dear Sir or Madam,", "Unless we are mistaken, the invoices below have not been paid yet. Please arrange their payment as soon as you can.",
    "If you have already paid, please disregard this letter, with our thanks."],
};

const reminder = p.paper(L("Lettre de relance", "Payment Reminder"), (d, cfg, entity) => {
  const ccy = p.currencyOf(d, cfg);
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  return [
    s.facts([
      [L("À l'attention de", "To"), d.client, { span: 3, sub: s.underName(d.client_lines) }],
      [L("Date", "Date"), k.dateFmt(d.date)],
    ]),
    has(d.body) ? s.text(null, [{ typed: d.body }], { pt: s.LETTER }) : words(...REMINDS[lang(cfg)]),
    s.table([
      { key: "ref", label: L("Facture", "Invoice") },
      { key: "date", label: L("Date", "Date"), weight: 0.6 },
      { key: "days", label: L("Jours de retard", "Days Late"), num: true },
      { key: "amount", label: inUnit(L("Reste à payer", "Left to Pay")), num: true },
    ], (d.invoices || []).map((i) => ({ ref: i.ref, date: k.dateFmt(i.date), days: s.typedFigure(i.days_late, 0, cfg), amount: k.figure(i.amount, ccy, cfg) })), CLOSED),
    s.summary([], { label: inUnit(L("Total dû", "Total Due")), value: k.figure(d.total, ccy, cfg), words: p.inWords(d.total, d, ccy, cfg) }),
    p.bankDetails(d, cfg, entity),
    p.signatures(d, cfg, entity, { alone: true }),
  ];
}, WAITS);

const authorisation = p.paper(L("Lettre d'habilitation des signataires", "Signatory Authorisation Letter"), (d, cfg, entity) => {
  const ccy = p.currencyOf(d, cfg);
  const list = d.signatories || [];
  const jointly = (x) => x.rule_type === "JOINT_REQUIRED";
  const joint = list.some(jointly);
  const holder = d.holder || entity.legal_name || "";
  const letter = {
    fr: ["Madame, Monsieur,",
      `Nous vous prions de bien vouloir noter que les personnes désignées ci-dessous sont habilitées à signer, au nom de ${holder}, tout ordre de paiement, chèque ou virement sur le compte ci-dessus, dans les limites et selon les modalités indiquées.`
      + (joint ? " Les opérations marquées « conjointe » requièrent la signature de deux personnes habilitées." : ""),
      "Cette liste annule et remplace toute autorisation antérieure pour ce compte."],
    en: ["Dear Sir or Madam,",
      `Please note that the persons named below are authorised to sign, on behalf of ${holder}, any payment order, cheque or transfer on the account above, within the limits and on the terms shown.`
      + (joint ? " Operations marked \"joint\" require the signatures of two authorised persons." : ""),
      "This list cancels and replaces any earlier authorisation on this account."],
  };
  return [
    s.facts([
      [L("À l'attention de", "To"), d.bank_name, { span: 3, sub: d.branch }],
      [L("Date", "Date"), k.dateFmt(d.date)],
      [L("Compte", "Account"), d.account_label, { span: 2 }],
      [L("Numéro de compte", "Account Number"), d.account_number, { mono: true, span: 2 }],
      [L("IBAN", "IBAN"), d.iban, { mono: true, span: 2 }],
      [L("SWIFT", "SWIFT"), d.swift_bic, { mono: true }],
      [L("Devise", "Currency"), d.currency],
    ]),
    words(...letter[lang(cfg)]),
    s.table([
      { key: "name", label: L("Nom", "Name"), weight: 1.4 },
      { key: "role", label: L("Fonction", "Role"), weight: 1.2 },
      { key: "mode", label: L("Signature", "Signing"), weight: 0.8 },
      { key: "from", label: L("À compter du", "From"), weight: 0.8 },
      { key: "limit", label: L("Plafond", "Limit"), num: true },
    ], list.map((x) => ({
      name: x.full_name, role: x.role_title, mode: p.pick(jointly(x) ? L("Conjointe", "Joint") : L("Seule", "Sole"), cfg), from: k.dateFmt(x.effective_from),
      limit: has(x.limit_amount) ? k.money(x.limit_amount, x.currency || ccy, cfg) : p.pick(L("Sans plafond", "No limit"), cfg),
    })), { label: L("Signataires habilités", "Authorised Signatories"), ...CLOSED }),
    words(p.pick(L("Veuillez agréer, Madame, Monsieur, l'expression de nos salutations distinguées.", "Yours faithfully,"), cfg)),
    p.signers([[L("Pour la société, le représentant légal", "For the Company, Legal Representative"), d.signed_by, null, p.ours]], cfg, { seals: d.seals, signable: true }),
  ];
}, WAITS);

/* ── what the Studio shows a company that has none yet ─────────────────────── */

const reminderSample = {
  number: "REL-2026-0011", date: "2026-07-27", client: samples.CLIENT.name, client_lines: samples.CLIENT.lines,
  body: "Sauf erreur de notre part, les factures ci-dessous ne sont pas encore réglées. Nous vous prions de bien vouloir procéder à leur règlement dans les meilleurs délais.",
  invoices: [{ ref: "FCT-2026-0001", date: "2026-06-15", days_late: 42, amount: 1607900 }, { ref: "FCT-2026-0009", date: "2026-07-01", days_late: 26, amount: 420000 }],
  total: 2027900, currency: "XAF",
};
const authorisationSample = {
  number: "AUT-2026-0001", date: "2026-09-27", bank_name: "Banque Exemple", branch: "Agence Akwa, Douala",
  account_label: "Compte courant principal", account_number: "10005 00001 01234567801 45", iban: "CM21 10005 00001 01234567801 45", swift_bic: "EXMPCMCX", currency: "XAF",
  holder: samples.COMPANY,
  signatories: [
    { full_name: samples.PERSON, role_title: "Gérant", rule_type: "SINGLE_SIGNATURE", limit_amount: null, currency: "XAF", effective_from: "2026-01-01" },
    { full_name: samples.COLLEAGUE, role_title: "Directrice financière", rule_type: "JOINT_REQUIRED", limit_amount: 25000000, currency: "XAF", effective_from: "2026-03-15" },
  ],
};

module.exports = { reminder, authorisation, reminderSample, authorisationSample };
