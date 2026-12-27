/**
 * THE STATEMENTS AND THE TAX RETURNS, on the approved design
 * (priced-document.js): what the books, the files and the payroll add up to, on
 * a sheet to hand to a bank, an auditor or the tax office.
 *
 * Each reads what its producer returns (financial_statement, smart_receivables,
 * report, tax_declaration, operations_file) and what report.paper.js puts beside
 * it (the period, the accounts' names, a group's companies), and its sample has
 * that same shape: what the Studio shows is what prints. A figure kept back, a
 * margin hidden from a role, leaves no row, and in a table an empty cell.
 *
 * They are worked out, not recorded: no number stands under the title, the
 * period does. The books are in francs whatever a company trades in, and so is
 * every amount here.
 */
"use strict";

const { rounding } = require("@praxis/shared");
const k = require("./kit");
const { routeInWords } = require("../../../modules/operations/_shared/file-route");
const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");
const { rateText } = require("./vat-amounts");

const { L, has } = s;
const BOOKS = "XAF";
const MONTHS = {
  fr: ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};

const francs = (v, cfg) => (has(v) ? k.figure(v, BOOKS, cfg) : "");
const inFrancs = (label, cfg) => s.inCurrency(label, p.unitOf(BOOKS, cfg));
/** A column's total. Blank when no line has the figure: a margin hidden from a role is not a margin of 0. */
const sum = (rows, key) => ((rows || []).some((r) => has(r[key])) ? rounding.sumOf(rows.map((r) => r[key]), 2) : null);

/** "2026-07" in words, a fiscal year as it is, and days as a person writes them. */
function periodOf(d, cfg) {
  const q = (d && d.period) || {};
  const [, year, month] = /^(\d{4})-(\d{2})$/.exec(String(q.period_code || "")) || [];
  if (month && MONTHS.en[Number(month) - 1]) return `${MONTHS[cfg.language === "fr" ? "fr" : "en"][Number(month) - 1]} ${year}`;
  if (has(q.period_code)) return String(q.period_code);
  const from = has(q.from) ? k.dateFmt(q.from) : "";
  const to = k.dateFmt(q.to || q.as_of || (d && d.as_of) || "") || "";
  if (from && to) return p.pick(L(`Du ${from} au ${to}`, `${from} to ${to}`), cfg);
  if (to) return p.pick(L(`Au ${to}`, `As of ${to}`), cfg);
  return from ? p.pick(L(`Depuis le ${from}`, `Since ${from}`), cfg) : "";
}

const printedOn = (_d, cfg) => p.pick(L(`Édité le ${k.dateFmt(new Date())}`, `Printed on ${k.dateFmt(new Date())}`), cfg);
const report = (title, body) => p.paper(title, body, { number: periodOf, provenance: printedOn });
/** A statement of one company, or of a group under a title of its own, with the companies it adds up. */
const ofGroup = (d) => (d.companies || []).length > 1;
const statement = (title, group, body) => report((d) => (ofGroup(d) ? group : title), (d, cfg, entity) => [
  ofGroup(d) ? s.facts([[L("Sociétés incluses", "Companies Included"), d.companies.join(", "), { span: 4 }]]) : null,
  ...body(d, cfg, entity),
].filter(Boolean));
/** What an account is called, in the paper's language. */
const accountName = (r, cfg) => (r.account_name && typeof r.account_name === "object" ? p.pick(r.account_name, cfg) : r.account_name) || "";

/**
 * A statement's lines, `[label, amount, { kind, indent, note }]`: a line whose
 * amount nobody gave is left out.
 */
const lines = (rows, cfg, { label = null } = {}) => s.table([
  { key: "label", label: L("Poste", "Item") },
  { key: "amount", label: inFrancs(L("Montant", "Amount"), cfg), num: true },
], rows.filter((r) => r && has(r[1])).map(([name, amount, opt]) => ({
  ...opt, label: typeof name === "string" ? name : p.pick(name, cfg), amount: francs(amount, cfg),
})), { label, grow: false });

/** Whose return it is, as the tax office asks for it. */
const taxpayer = (entity, cfg, more = []) => s.facts([
  [L("Contribuable", "Taxpayer"), entity.legal_name || entity.trading_name, { span: 2 }],
  [L("NIU", "Tax ID (NIU)"), entity.niu, { mono: true }],
  [L("RCCM", "Trade Register"), entity.rccm, { mono: true }],
  ...more,
]);

/* ── the books ─────────────────────────────────────────────────────────────── */

const income = (d) => [
  [L("Produits", "Income"), d.produits],
  [L("Charges", "Expenses"), d.charges],
  [Number(d.result) < 0 ? L("Perte", "Loss") : L("Résultat", "Result"), d.result, { kind: "sub" }],
  // A net of income and expenses, both already counted above: a part of the result, not of the expenses.
  [L("Dont hors activités ordinaires (HAO), net", "Of Which Outside Ordinary Activities, Net"), Number(d.hao_net) ? d.hao_net : null, { indent: true }],
];
const balance = (d) => [
  [L("Actif", "Assets"), d.active, { kind: "sub" }],
  [L("Passif", "Liabilities and Equity"), d.passif, { kind: "sub" }],
  [L("Dont résultat de l'exercice", "Of Which Result for the Year"), d.result, { indent: true }],
  d.balanced === false ? [L("Écart entre l'actif et le passif", "Difference Between the Two"), Number(d.active) - Number(d.passif), { kind: "soft" }] : null,
];

const incomeStatement = statement(L("Compte de résultat", "Income Statement"), L("Compte de résultat consolidé", "Consolidated Income Statement"), (d, cfg) => [lines(income(d), cfg)]);
const balanceSheet = statement(L("Bilan", "Balance Sheet"), L("Bilan consolidé", "Consolidated Balance Sheet"), (d, cfg) => [lines(balance(d), cfg)]);

const trialBalance = statement(L("Balance générale", "Trial Balance"), L("Balance générale consolidée", "Consolidated Trial Balance"), (d, cfg) => {
  const t = d.totals || {};
  const total = has(t.debit) || has(t.credit) ? [{ kind: "sub", name: p.pick(L("Total", "Total"), cfg), debit: francs(t.debit, cfg), credit: francs(t.credit, cfg) }] : [];
  return [s.table([
    { key: "account", label: L("Compte", "Account"), code: true, ink: true },
    { key: "name", label: L("Intitulé", "Name") },
    { key: "debit", label: inFrancs(L("Débit", "Debit"), cfg), num: true },
    { key: "credit", label: inFrancs(L("Crédit", "Credit"), cfg), num: true },
  ], [...(d.rows || []).map((r) => ({ account: r.account_code, name: accountName(r, cfg), debit: francs(r.debit, cfg), credit: francs(r.credit, cfg) })), ...total], { grow: false })];
});

const cashFlow = report(L("Tableau des flux de trésorerie", "Cash Flow Statement"), (d, cfg) => {
  const out = d.outflow_lines || {};
  return [
    lines([
      [L("Trésorerie d'ouverture", "Opening Cash"), d.opening_cash],
      [L("Flux d'exploitation", "From Operations"), d.operating],
      [L("Flux d'investissement", "From Investing"), d.investing],
      [L("Flux de financement", "From Financing"), d.financing],
      [L("Variation de trésorerie", "Net Change in Cash"), d.net_change, { kind: "soft" }],
      [L("Trésorerie de clôture", "Closing Cash"), d.closing_cash, { kind: "sub" }],
    ], cfg),
    has(d.inflows) || has(d.outflows) ? lines([
      [L("Encaissements", "Money In"), d.inflows],
      [L("Décaissements", "Money Out"), d.outflows],
      [L("Dont exploitation", "Of Which Operations"), out.operating, { indent: true }],
      [L("Dont investissement", "Of Which Investing"), out.investing, { indent: true }],
      [L("Dont financement", "Of Which Financing"), out.financing, { indent: true }],
    ], cfg, { label: L("Encaissements et décaissements", "Money In and Money Out") }) : null,
  ];
});

const cashPosition = report(L("Position de trésorerie", "Cash Position"), (d, cfg) => [lines([
  ...(d.accounts || []).map((a) => [[a.account_code, accountName(a, cfg)].filter(has).join(" "), a.balance]),
  [L("Trésorerie disponible", "Cash Available"), d.total_cash, { kind: "sub" }],
], cfg)]);

/* ── what clients owe, what suppliers billed ───────────────────────────────── */

const ageing = report(L("Balance âgée clients", "Receivables Ageing"), (d, cfg) => [
  s.facts([[L("Factures non soldées", "Unpaid Invoices"), d.open_count]]),
  lines([
    [L("Non échu", "Not Due Yet"), d.current],
    [L("1 à 30 jours de retard", "1 to 30 Days Late"), d.d1_30],
    [L("31 à 60 jours de retard", "31 to 60 Days Late"), d.d31_60],
    [L("61 à 90 jours de retard", "61 to 90 Days Late"), d.d61_90],
    [L("Plus de 90 jours de retard", "Over 90 Days Late"), d.d90_plus],
    [L("Reste à payer par les clients", "Still Owed by Clients"), d.total, { kind: "sub" }],
  ], cfg),
]);

const reminders = report(L("Relances clients", "Client Reminders"), (d, cfg) => {
  const rows = d.reminders || [];
  const named = rows.some((r) => has(r.client_name));
  const total = rows.length ? [{ kind: "sub", invoice: p.pick(L("Total", "Total"), cfg), owed: francs(sum(rows, "outstanding"), cfg) }] : [];
  return [s.table([
    { key: "invoice", label: L("Facture", "Invoice") },
    named ? { key: "client", label: L("Client", "Client"), weight: 2 } : null,
    { key: "level", label: L("Relance", "Reminder"), num: true },
    { key: "days", label: L("Jours de retard", "Days Late"), num: true },
    { key: "owed", label: inFrancs(L("Reste à payer", "Still Owed"), cfg), num: true },
  ], [...rows.map((r) => ({ invoice: r.doc_number, client: r.client_name, level: r.level, days: r.days_overdue, owed: francs(r.outstanding, cfg) })), ...total],
  { empty: L("Aucune facture à relancer", "No invoice to chase"), grow: false })];
});

const spend = report(L("Dépenses d'achat", "Procurement Spend"), (d, cfg) => {
  const po = d.purchase_orders || {};
  const bills = d.supplier_invoices || {};
  const left = Number(po.no_rate) || 0;
  return [s.table([
    { key: "label", label: L("Poste", "Item") },
    { key: "count", label: L("Nombre", "Count"), num: true },
    { key: "amount", label: inFrancs(L("Montant TTC", "Amount With VAT"), cfg), num: true },
  ], [
    {
      label: p.pick(L("Commandes fournisseurs", "Purchase Orders"), cfg), count: po.count, amount: francs(po.total_ttc, cfg),
      note: left ? p.pick(L(`${left} sans taux de change, hors du total`, `${left} without an exchange rate, left out of the total`), cfg) : null,
    },
    {
      label: p.pick(L("Factures fournisseurs", "Supplier Invoices"), cfg), count: bills.count, amount: francs(bills.total_ttc, cfg),
      note: Number(bills.wht_withheld) ? `${p.pick(L("Dont retenue à la source :", "Tax withheld:"), cfg)} ${francs(bills.wht_withheld, cfg)}` : null,
    },
  ], { grow: false })];
});

/* ── the operations files ──────────────────────────────────────────────────── */

const FILE_STATUS = {
  DRAFT: L("Brouillon", "Draft"), OPEN: L("Ouvert", "Open"), IN_PROGRESS: L("En cours", "In Progress"),
  COMPLETED: L("Terminé", "Completed"), CANCELLED: L("Annulé", "Cancelled"),
};
const statusOf = (code, cfg) => (FILE_STATUS[code] ? p.pick(FILE_STATUS[code], cfg) : code);
const percent = (v, cfg) => (has(v) ? rateText(v, cfg.language) : "");

const fileSheet = p.paper(L("Synthèse du dossier d'opérations", "Operations File Summary"), (d, cfg) => {
  const f = d.dossier || {};
  const m = d.money || {};
  const route = routeInWords(f.pol || f.place_receipt, f.pod || f.place_delivery, cfg.language);
  return [
    s.facts([
      [L("Client", "Client"), f.client_name, { span: 2 }],
      [L("Statut", "Status"), statusOf(f.status, cfg)],
      [L("Étapes faites", "Milestones Done"), Number(f.milestone_total) ? `${Number(f.milestone_done) || 0} / ${f.milestone_total}` : null],
      [L("Service", "Service"), cfg.language === "fr" ? f.service_name_fr || f.service_name_en : f.service_name_en || f.service_name_fr, { span: 2 }],
      [L("Arrivée prévue", "Expected Arrival"), has(f.eta) ? k.dateFmt(f.eta) : null],
      [L("Responsable", "Person in Charge"), f.in_charge_name],
      [L("Trajet", "Route"), route, { span: 4 }],
    ]),
    lines([
      [L("Nos prestations, hors TVA", "Our Services, Before VAT"), m.service_ht],
      [L("Débours", "Paid for the Client"), m.disbursement_total],
      [L("TVA", "VAT"), m.vat_total],
      [L("Facturé TTC", "Billed With VAT"), m.billed_ttc, { kind: "sub" }],
      [L("Coût prévu", "Planned Cost"), m.planned_cost],
      [L("Coût réel", "Actual Cost"), m.actual_cost],
      [L("Marge du dossier", "File Margin"), m.dossier_margin, { kind: "sub", note: percent(m.margin_percent, cfg) || null }],
    ], cfg),
  ];
}, { number: (d) => (d.dossier || {}).ref || "", provenance: printedOn });

const margins = report(L("Marges par dossier", "Margin by File"), (d, cfg) => {
  const rows = d.rows || [];
  const total = rows.length ? [{
    kind: "sub", ref: p.pick(L("Total", "Total"), cfg),
    billed: francs(sum(rows, "billed_ht"), cfg), cost: francs(sum(rows, "actual_cost"), cfg), margin: francs(sum(rows, "gross_margin"), cfg),
  }] : [];
  return [s.table([
    { key: "ref", label: L("Dossier", "File") },
    { key: "status", label: L("Statut", "Status"), muted: true },
    { key: "billed", label: inFrancs(L("Facturé HT", "Billed, No VAT"), cfg), num: true },
    { key: "cost", label: inFrancs(L("Coût réel", "Actual Cost"), cfg), num: true },
    { key: "margin", label: inFrancs(L("Marge", "Margin"), cfg), num: true },
    { key: "rate", label: L("Taux", "Rate"), num: true },
  ], [...rows.map((r) => ({
    ref: r.ref, status: statusOf(r.status, cfg), billed: francs(r.billed_ht, cfg), cost: francs(r.actual_cost, cfg),
    margin: francs(r.gross_margin, cfg), rate: percent(r.margin_percent, cfg),
  })), ...total], { grow: false })];
});

/* ── the tax returns ───────────────────────────────────────────────────────── */

const vatReturn = report(L("Déclaration de TVA", "VAT Return"), (d, cfg, entity) => [
  taxpayer(entity, cfg),
  lines([
    [L("TVA collectée sur les ventes", "VAT Collected on Sales"), d.output_vat],
    [L("TVA déductible sur les achats", "VAT Deductible on Purchases"), d.input_vat],
    Number(d.vat_credit) > 0
      ? [L("Crédit de TVA à reporter", "VAT Credit Carried Forward"), d.vat_credit, { kind: "sub" }]
      : [L("TVA à payer", "VAT to Pay"), d.vat_due, { kind: "sub" }],
  ], cfg),
]);

const cnps = report(L("Déclaration CNPS (DIPE)", "CNPS Declaration (DIPE)"), (d, cfg, entity) => {
  const t = d.totals || {};
  const cols = [
    ["gross", L("Salaire brut", "Gross Pay")], ["cnps_base", L("Base plafonnée", "Capped Base")],
    ["employee_pension", L("Pension salarié", "Employee Pension")], ["employer_pension", L("Pension employeur", "Employer Pension")],
    ["employer_family", L("Famille", "Family")], ["employer_injury", L("Accidents", "Work Injury")],
  ];
  const row = (r) => Object.fromEntries(cols.map(([key]) => [key, francs(r[key], cfg)]));
  return [
    s.facts([
      [L("Employeur", "Employer"), entity.legal_name || entity.trading_name, { span: 2 }],
      [L("NIU", "Tax ID (NIU)"), entity.niu, { mono: true }],
      [L("Salariés", "Employees"), d.headcount],
    ]),
    s.table([
      { key: "name", label: L("Salarié", "Employee"), weight: 2 },
      ...cols.map(([key, label]) => ({ key, label, num: true })),
    ], [
      ...(d.lines || []).map((r) => ({ name: r.employee_name, note: has(r.cnps_number) ? `CNPS ${r.cnps_number}` : null, ...row(r) })),
      { kind: "sub", name: p.pick(L("Total", "Total"), cfg), ...row(t) },
    ], { label: inFrancs(L("Cotisations par salarié", "Contributions by Employee"), cfg) }),
    s.summary([
      [L("Part salariale", "Employee Share"), francs(t.employee_pension, cfg)],
      [L("Part patronale", "Employer Share"), francs(rounding.sumOf([t.employer_pension, t.employer_family, t.employer_injury], 2), cfg)],
    ], { label: inFrancs(L("Total à verser", "Total to Pay"), cfg), value: francs(t.total, cfg) }),
  ];
});

const CLASSES = [
  L("Comptes de ressources durables", "Long-Term Resources"), L("Comptes d'actif immobilisé", "Fixed Assets"),
  L("Comptes de stocks", "Inventory"), L("Comptes de tiers", "Third Parties"), L("Comptes de trésorerie", "Cash and Bank"),
  L("Comptes de charges des activités ordinaires", "Expenses of Ordinary Activities"),
  L("Comptes de produits des activités ordinaires", "Income of Ordinary Activities"),
  L("Comptes des autres charges et des autres produits", "Other Expenses and Other Income"),
  L("Comptes des engagements hors bilan et de la comptabilité analytique", "Off-Balance-Sheet and Management Accounts"),
];

const dsf = report(L("Déclaration Statistique et Fiscale (DSF)", "Statistical and Tax Return (DSF)"), (d, cfg, entity) => {
  const tax = d.corporate_tax;
  const classes = d.classes || {};
  const moved = CLASSES.map((name, i) => ({ name, ...(classes[i + 1] || {}), number: i + 1 })).filter((c) => Number(c.debit) || Number(c.credit));
  return [
    taxpayer(entity, cfg, [[L("Système comptable", "Accounting System"), p.pick(L("OHADA (SYSCOHADA révisé)", "OHADA (Revised SYSCOHADA)"), cfg), { span: 4 }]]),
    d.income_statement ? lines(income(d.income_statement), cfg, { label: L("A. Compte de résultat", "A. Income Statement") }) : null,
    d.balance_sheet ? lines(balance(d.balance_sheet), cfg, { label: L("B. Bilan", "B. Balance Sheet") }) : null,
    tax ? lines([
      [L("Chiffre d'affaires", "Turnover"), tax.turnover],
      [L("Bénéfice imposable", "Taxable Profit"), tax.taxable_profit],
      [L("Impôt sur le bénéfice", "Tax on the Profit"), tax.is_on_profit],
      [L("Minimum de perception", "Minimum Tax"), tax.minimum_tax],
      [L("Impôt sur les sociétés dû", "Corporate Income Tax Due"), tax.tax_due, { kind: "sub" }],
    ], cfg, { label: L("C. Détermination de l'impôt", "C. Tax Computation") }) : null,
    moved.length ? s.table([
      { key: "name", label: L("Classe", "Class") },
      { key: "debit", label: inFrancs(L("Débit", "Debit"), cfg), num: true },
      { key: "credit", label: inFrancs(L("Crédit", "Credit"), cfg), num: true },
      { key: "balance", label: inFrancs(L("Solde", "Balance"), cfg), num: true },
    ], moved.map((c) => ({ name: `${c.number}. ${p.pick(c.name, cfg)}`, debit: francs(c.debit, cfg), credit: francs(c.credit, cfg), balance: francs(c.balance, cfg) })),
    { label: L("D. Mouvements par classe de comptes", "D. Movements by Class of Accounts"), grow: false }) : null,
    s.text(null, [{ text: p.pick(L("Résumé structuré SYSCOHADA, à compléter sur la liasse officielle de la DGI.", "Structured SYSCOHADA summary, to complete on the tax office's official forms."), cfg) }]),
  ];
});

/* ── what the Studio shows ─────────────────────────────────────────────────── */

const MONTH = { period_code: "2026-07" };
const ACCOUNTS = {
  capital: L("Capital souscrit", "Subscribed Capital"), supplier: L(samples.SUPPLIER.name, samples.SUPPLIER.name), client: L(samples.CLIENT.name, samples.CLIENT.name),
  bank: L("Banque principale", "Main Bank Account"), mobile: L("Monnaie électronique", "Mobile Money"), cash: L("Caisse", "Cash Box"),
  purchases: L("Fournitures non stockables", "Supplies Not Kept in Stock"), freight: L("Transport, fret", "Transport, Freight"),
};
const incomeSample = { charges: 10300000, produits: 19400000, hao_net: 900000, result: 9100000 };
const balanceSample = { active: 21800000, passif: 21800000, result: 9100000, balanced: true };
const staff = (name, number, gross, base) => {
  const part = (rate) => rounding.round(base * rate, 0);
  const row = { employee_name: name, cnps_number: number, gross, cnps_base: base, employee_pension: part(0.042), employer_pension: part(0.042), employer_family: part(0.07), employer_injury: part(0.0175) };
  return { ...row, total_cnps: row.employee_pension + row.employer_pension + row.employer_family + row.employer_injury };
};
const STAFF = [staff(samples.PERSON, "000-1111111-2", 850000, 750000), staff(samples.COLLEAGUE, "000-3333333-4", 620000, 620000)];
const cnpsTotals = Object.fromEntries(["gross", "cnps_base", "employee_pension", "employer_pension", "employer_family", "employer_injury"].map((key) => [key, sum(STAFF, key)]));

/** [docType, title, producer, build, sample]: what the registry lists. */
const REPORTS = [
  ["income_statement", L("Compte de résultat", "Income Statement"), "vault/report", incomeStatement, { period: MONTH, ...incomeSample }],
  ["balance_sheet", L("Bilan", "Balance Sheet"), "vault/report", balanceSheet, { period: { to: "2026-07-31" }, ...balanceSample }],
  ["trial_balance", L("Balance générale", "Trial Balance"), "vault/report", trialBalance, {
    period: MONTH,
    rows: [
      ["1011", ACCOUNTS.capital, 0, 10000000], ["40110001", ACCOUNTS.supplier, 0, 2700000], ["41110001", ACCOUNTS.client, 4600000, 0],
      ["5211", ACCOUNTS.bank, 5200000, 0], ["6051", ACCOUNTS.purchases, 21400000, 0], ["7061", ACCOUNTS.freight, 0, 18500000],
    ].map(([account_code, account_name, debit, credit]) => ({ account_code, account_name, debit, credit })),
    totals: { debit: 31200000, credit: 31200000, balanced: true },
  }],
  ["cash_flow", L("Tableau des flux de trésorerie", "Cash Flow Statement"), "vault/report", cashFlow, {
    period: MONTH, inflows: 18200000, outflows: 13000000, opening_cash: 3600000, operating: 7200000, investing: -3000000, financing: 1000000, net_change: 5200000, closing_cash: 8800000,
    outflow_lines: { operating: 9600000, investing: 3000000, financing: 400000 },
  }],
  ["receivables_ageing", L("Balance âgée clients", "Receivables Ageing"), "vault/report", ageing, { as_of: "2026-07-31", current: 2100000, d1_30: 900000, d31_60: 600000, d61_90: 400000, d90_plus: 600000, total: 4600000, open_count: 7 }],
  ["receivables_reminders", L("Relances clients", "Client Reminders"), "vault/report", reminders, {
    as_of: "2026-07-31", count: 2,
    reminders: [{ doc_number: "FAC-2026-0001", client_name: samples.CLIENT.name, outstanding: 1607900, days_overdue: 42, level: 2 }, { doc_number: "FAC-2026-0014", client_name: "Exemple Négoce SA", outstanding: 480000, days_overdue: 12, level: 1 }],
  }],
  ["dossier_360", L("Synthèse du dossier d'opérations", "Operations File Summary"), "vault/report", fileSheet, {
    dossier: { ref: "OPS-2026-0001", status: "IN_PROGRESS", client_name: samples.CLIENT.name, service_name_fr: "Fret maritime import", service_name_en: "Sea Freight Import", pol: "Shanghai", pod: "Kribi", eta: "2026-08-14", in_charge_name: samples.PERSON, milestone_total: 8, milestone_done: 3 },
    money: { service_ht: 1200000, disbursement_total: 407900, vat_total: 231000, billed_ttc: 1838900, planned_cost: 950000, actual_cost: 987900, dossier_margin: 620000, margin_percent: 38.56 },
  }],
  ["cash_position", L("Position de trésorerie", "Cash Position"), "vault/report", cashPosition, { period: { to: "2026-07-31" }, accounts: [{ account_code: "5211", account_name: ACCOUNTS.bank, balance: 4200000 }, { account_code: "5381", account_name: ACCOUNTS.mobile, balance: 300000 }, { account_code: "5711", account_name: ACCOUNTS.cash, balance: 700000 }], total_cash: 5200000 }],
  ["procurement_spend", L("Dépenses d'achat", "Procurement Spend"), "vault/report", spend, { period: MONTH, purchase_orders: { count: 4, total_ttc: 4100000 }, supplier_invoices: { count: 3, total_ttc: 3200000, wht_withheld: 70400 } }],
  ["dossier_margin_portfolio", L("Marges par dossier", "Margin by File"), "vault/report", margins, { period: { to: "2026-07-31" }, rows: [
    { ref: "OPS-2026-0001", status: "COMPLETED", billed_ttc: 1838900, billed_ht: 1607900, actual_cost: 987900, gross_margin: 620000, margin_percent: 38.56 },
    { ref: "OPS-2026-0002", status: "IN_PROGRESS", billed_ttc: 954000, billed_ht: 800000, actual_cost: 560000, gross_margin: 240000, margin_percent: 30 },
  ] }],
  ["VAT_RETURN", L("Déclaration de TVA", "VAT Return"), "finance/tax_declaration", vatReturn, { period: MONTH, output_vat: 3560000, input_vat: 1193000, net: 2367000, vat_due: 2367000, vat_credit: 0 }],
  ["DSF", L("Déclaration Statistique et Fiscale (DSF)", "Statistical and Tax Return (DSF)"), "finance/tax_declaration", dsf, {
    period: { period_code: "2026" }, format: "OHADA_SYSCOHADA", income_statement: incomeSample, balance_sheet: balanceSample,
    corporate_tax: { taxable_profit: 9100000, turnover: 19400000, is_on_profit: 3003000, minimum_tax: 426800, tax_due: 3003000, basis: "IS" },
    classes: { 1: { debit: 0, credit: 10000000, balance: -10000000 }, 2: { debit: 12000000, credit: 0, balance: 12000000 }, 4: { debit: 4600000, credit: 2700000, balance: 1900000 }, 5: { debit: 18200000, credit: 13000000, balance: 5200000 }, 6: { debit: 10300000, credit: 0, balance: 10300000 }, 7: { debit: 0, credit: 19400000, balance: -19400000 } },
  }],
  ["CNPS_DECLARATION", L("Déclaration CNPS (DIPE)", "CNPS Declaration (DIPE)"), "finance/tax_declaration", cnps, {
    period: MONTH, run_status: "VALIDATED", headcount: STAFF.length, lines: STAFF, totals: { ...cnpsTotals, total: sum(STAFF, "total_cnps") },
  }],
];

module.exports = { REPORTS, periodOf };
