/**
 * RECONCILIATION_STATEMENT, on the approved design (priced-document.js): what a
 * file was budgeted, what was paid out, what it really cost, and why the two
 * differ (MOD-76, owner decision Q19).
 *
 *   the reason       under every line that moved, with the names of the papers
 *                    that prove it. A difference with no sentence is the one
 *                    somebody writes to ask about.
 *   three questions  each with its own answer (Q17), never one mark for the file.
 *                    Whether the file made money is NOT said: the paper reaches
 *                    people whose role does not show them margins.
 *   two people       Operations prepared it, Finance settled it (Q6), each with
 *                    the day.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L, has } = s;
const TITLE = L("Rapprochement du dossier", "Budget Reconciliation Statement");

const statement = p.paper(TITLE, (d, cfg) => {
  const ccy = p.currencyOf(d, cfg);
  const t = d.totals || {};
  const inUnit = (label) => s.inCurrency(label, p.unitOf(ccy, cfg));
  const fig = (v) => k.figure(v, ccy, cfg);
  // Under the budget is a plus, over it a minus: an unsigned figure does not
  // say on which side it fell.
  const signed = (v) => `${Number(v) > 0 ? "+" : ""}${fig(v)}`;
  const why = (l) => [
    l.variance_reason,
    (l.proofs || []).length
      ? `${p.pick(L("Justificatifs :", "Proofs:"), cfg)} ${l.proofs.map((name) => (typeof name === "string" ? name : p.pick(name, cfg))).join(" · ")}`
      : l.justification_required && Number(l.actual_ttc) > 0 ? p.pick(L("Justificatif manquant", "Proof missing"), cfg) : null,
  ].filter(has).join("\n");
  return [
    s.facts([
      [L("Client", "Client"), d.party && d.party.name, { span: 2, sub: s.underName((d.party || {}).lines) }],
      [L("Dossier", "File"), d.dossier_ref, { mono: true }],
      [L("Statut", "Status"), d.status_words ? p.pick(d.status_words, cfg) : d.status],
      [L("Objet", "Subject"), d.dossier_title || (d.service ? p.pick(d.service, cfg) : null), { span: 2 }],
      [L("Date d'édition", "Printed On"), k.dateFmt(d.date)],
      [L("Soldé le", "Settled On"), k.dateFmt(d.settled_at)],
      [L("Révision", "Revision"), Number(d.revision) > 1 ? d.revision : null],
    ]),
    s.table([
      { key: "label", label: L("Ligne", "Line") },
      { key: "budget", label: L("Budget", "Budget"), num: true },
      { key: "disbursed", label: L("Décaissé", "Disbursed"), num: true },
      { key: "actual", label: L("Réel", "Actual"), num: true },
      { key: "variance", label: L("Écart", "Variance"), num: true },
    ], (d.lines || []).map((l) => ({
      label: l.label, tag: l.item_code, note: why(l),
      budget: fig(l.budget_ttc), disbursed: fig(l.disbursed), actual: fig(l.actual_ttc), variance: signed(l.variance),
    })), { label: inUnit(L("Budget et réel, TVA comprise", "Budget and Actual, VAT Included")) }),
    s.summary([
      [L("Budget", "Budget"), fig(t.budget_ttc)],
      [L("Décaissé", "Disbursed"), fig(t.disbursed)],
      [L("Écart", "Variance"), signed(t.variance)],
    ], { label: inUnit(L("Coût réel", "Actual Cost")), value: fig(t.actual_ttc) }),
    Number(t.returned) > 0 || Number(t.outstanding) > 0
      ? s.summary([[L("Rendu", "Handed Back"), fig(t.returned)]], { label: inUnit(L("Reste à justifier", "Still to Account For")), value: fig(t.outstanding) }, { under: 3 }) : null,
    s.text(L("Ce que dit le dossier", "How the File Reads"), (d.findings || []).map((f) => ({ label: f.question, text: p.pick(f.answer, cfg) }))),
    s.text(L("Note", "Note"), [{ typed: d.note }]),
    p.signers([
      [L("Préparé par (Opérations)", "Prepared By (Operations)"), d.prepared_by_name, k.dateFmt(d.prepared_at)],
      [L("Soldé par (Finance)", "Settled By (Finance)"), d.settled_by_name, k.dateFmt(d.settled_at), p.ours],
    ], cfg, { seals: d.seals, signable: true }),
  ];
});

/* ── what the Studio shows a company that has none yet ─────────────────────── */

const sampleData = {
  number: "REC-OPS-2026-0001-r1", date: "2026-07-31", dossier_ref: "OPS-2026-0001", status: "SETTLED", status_words: { fr: "Soldé", en: "Settled" }, revision: 1,
  currency: "XAF", party: samples.CLIENT, service: { fr: "Fret maritime import", en: "Sea freight import" },
  lines: [
    { item_code: "PORT", label: "Frais portuaires", budget_ttc: 150000, disbursed: 150000, actual_ttc: 162000, variance: -12000, variance_reason: "Une panne au bureau de douane a retenu le conteneur un jour de plus.", proofs: ["facture-du-port.pdf"], justification_required: true },
    { item_code: "CUST", label: "Droits de douane", budget_ttc: 2500000, disbursed: 2500000, actual_ttc: 2480000, variance: 20000, variance_reason: null, proofs: ["quittance-de-douane.pdf"], justification_required: true },
    { item_code: "DEM", label: "Surestaries, 2 jours", budget_ttc: 160000, disbursed: 160000, actual_ttc: 80000, variance: 80000, variance_reason: null, proofs: [], justification_required: false },
  ],
  totals: { budget_ttc: 2810000, disbursed: 2810000, actual_ttc: 2722000, variance: 88000, returned: 88000, outstanding: 0 },
  findings: [
    { question: L("Le budget a-t-il été tenu ?", "Did we execute to plan?"), answer: L("Oui, 88 000 XAF de moins que le budget.", "Yes, 88 000 XAF under the budget.") },
    { question: L("L'argent décaissé est-il justifié ?", "Is the cash accounted for?"), answer: L("Oui : ce qui n'a pas été dépensé a été rendu.", "Yes: what was not spent was handed back.") },
  ],
  prepared_by_name: samples.PERSON, prepared_at: "2026-07-30", settled_by_name: samples.COLLEAGUE, settled_at: "2026-07-31",
};

module.exports = { statement, sampleData };
