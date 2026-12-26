/**
 * The Pay List of a validated payroll (PAY-11): who to pay, how, and how much.
 *
 * Finance had one figure and no way to reach anybody: the account numbers were
 * on the employee pages, one at a time, and masked on the payslips. This is the
 * one place they are printed in full, so the route asks for the right to approve
 * payroll or to approve payments, and every export is audited.
 *
 * The amounts are the payslips' net pay. What was withheld for somebody else (a
 * court attachment, union dues) is in its own table: it is paid too, and not to
 * the employee.
 */
"use strict";
const repo = require("./payroll.repo");
const posting = require("./payroll.posting");
const events = require("./payroll.events");
const { audit } = require("../../../shared/events/emit");
const paperLanguage = require("../../../services/documents/paper-language");
const { AppError } = require("../../../utils/errors");
const { buildWorkbook, resolveContext } = require("../../../services/spreadsheet");

const L = (en, fr) => ({ en, fr });
const METHOD = {
  BANK_TRANSFER: L("Bank transfer", "Virement bancaire"),
  MOBILE_MONEY: L("Mobile money", "Mobile money"),
  CASH: L("Cash", "Espèces"),
  CHEQUE: L("Cheque", "Chèque"),
};
const W = {
  title: L("Pay List", "Liste de paie"),
  name: L("Name", "Nom"),
  staff_no: L("Staff No.", "Matricule"),
  method: L("Paid By", "Mode de paiement"),
  bank: L("Bank or Operator", "Banque ou opérateur"),
  account: L("Account or Number", "Compte ou numéro"),
  holder: L("Account Holder", "Titulaire"),
  net: L("Net Pay", "Net à payer"),
  total: L("Total", "Total"),
  staff: L("Staff", "Personnel"),
  others: L("Withheld for Others", "Retenu pour des tiers"),
  payee: L("For", "Pour"),
  amount: L("Amount", "Montant"),
  month: L("Month", "Mois"),
  people: L("People", "Personnes"),
  missing: L("Not on the employee page", "Absent de la fiche employé"),
};
const t = (v, lang) => (v ? v[lang === "fr" ? "fr" : "en"] : "");

/** Where one person's pay goes, from their employee page. `missing` when nobody can tell. */
function destination(e) {
  const b = e.bank_block || {};
  if (e.payment_method === "MOBILE_MONEY") {
    const account = b.mobile_money_number || b.phone || null;
    return { bank: b.mobile_money_operator || null, account, holder: b.mobile_money_name || null, missing: !account };
  }
  if (e.payment_method === "BANK_TRANSFER") {
    const account = b.account_number || b.iban || b.account || null;
    return { bank: b.bank_name || b.bank || null, account, holder: b.account_name || null, missing: !account };
  }
  return { bank: null, account: null, holder: null, missing: !e.payment_method };
}

/** The list itself: `{ period_code, currency, rows, others, total, others_total }`. */
async function payList(client, { id }) {
  const run = await repo.findRun(client, id);
  if (!run) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
  if (!["VALIDATED", "DISBURSED"].includes(run.status)) {
    throw new AppError("RUN_NOT_VALIDATED", "The Pay List is ready once the payroll is validated. Until then the figures can change.", 422);
  }
  const rows = (await repo.payListRows(client, id))
    .filter((r) => Number(r.net_pay) > 0)
    .map(({ bank_block, ...r }) => ({ ...r, net_pay: Number(r.net_pay), ...destination({ ...r, bank_block }) }));
  const others = posting.payables(await repo.listItems(client, id)).filter((p) => p.key !== "net").map(({ label, amount }) => ({ label, amount }));
  const sum = (xs, k) => xs.reduce((n, x) => n + Number(x[k]), 0);
  return {
    payroll_run_id: id, entity_id: run.entity_id, period_code: run.period_code, status: run.status, currency: "XAF",
    rows, others, total: sum(rows, "net_pay"), others_total: sum(others, "amount"),
  };
}

const wordsFor = (r, lang) => ({
  name: r.employee_name,
  staff_no: r.staff_no || "",
  method: t(METHOD[r.payment_method], lang) || r.payment_method || "",
  bank: r.bank || "",
  // What Finance must ask for before it can pay: written, never left blank.
  account: r.missing ? t(W.missing, lang) : r.account || "",
  holder: r.holder || "",
});

async function toXlsx(client, list, { env, actor, registrationNumbers }) {
  const context = await resolveContext(client, {
    entityId: list.entity_id, title: `Pay List, ${posting.monthLabel(list.period_code)}`, env, actor, registrationNumbers,
  });
  const lang = context.language === "fr" ? "fr" : "en";
  const col = (key, width, extra = {}) => ({ key, header: t(W[key], lang), width, ...extra });
  const money = { format: "money", currency: list.currency };
  const sheets = [{
    name: t(W.title, lang),
    freeze: true,
    columns: [
      col("name", 30), col("staff_no", 12, { asText: true }), col("method", 16), col("bank", 24),
      // Text, or Excel drops the leading zeros of an account number.
      col("account", 32, { asText: true }), col("holder", 26), { ...col("net", 16), ...money },
    ],
    rows: [...list.rows.map((r) => ({ ...wordsFor(r, lang), net: r.net_pay })), { name: t(W.total, lang), net: list.total }],
  }];
  if (list.others.length) {
    sheets.push({
      name: t(W.others, lang),
      freeze: true,
      columns: [col("payee", 40), { ...col("amount", 16), ...money }],
      rows: [...list.others.map((o) => ({ payee: o.label, amount: o.amount })), { payee: t(W.total, lang), amount: list.others_total }],
    });
  }
  return buildWorkbook({ sheets, context, cover: true });
}

async function toPdf(client, list, { language }) {
  const templates = require("../../documents/template/template.service");
  const k = require("../../../services/documents/templates/kit");
  const pdf = require("../../../services/pdf.service");
  const { cfg, entity } = await paperLanguage.inLanguage(language, () => templates.resolveCfg(client, "PAYSLIP", list.entity_id, null, { language }));
  cfg.watermark = k.watermarkFor(client, "");
  const lang = cfg.language === "fr" ? "fr" : "en";
  const figure = (n) => k.money(n, list.currency, cfg);
  const cols = ["name", "staff_no", "method", "bank", "account"].map((key) => ({ key, label: W[key] }));
  const html = [
    k.standardHead(entity, cfg, {
      title: W.title,
      meta: [[W.month, posting.monthLabel(list.period_code, lang)], [W.people, String(list.rows.length)], [W.total, figure(list.total)]],
    }),
    k.section(W.staff, k.lineTable(
      [...cols, { key: "net", label: W.net, num: true }],
      [...list.rows.map((r) => ({ ...wordsFor(r, lang), net: figure(r.net_pay) })), { name: t(W.total, lang), net: figure(list.total) }], cfg,
    ), cfg),
    list.others.length ? k.section(W.others, k.lineTable(
      [{ key: "payee", label: W.payee }, { key: "amount", label: W.amount, num: true }],
      [...list.others.map((o) => ({ payee: o.label, amount: figure(o.amount) })), { payee: t(W.total, lang), amount: figure(list.others_total) }], cfg,
    ), cfg) : "",
    k.standardFoot(entity, cfg, null),
  ].join("");
  return pdf.renderHtml(k.shell(t(W.title, lang), html, cfg));
}

/** The list as a file. Audited before it is handed over: these are bank details. */
async function exportList(client, { id, format = "xlsx", language = null, env = null, actor = {}, registrationNumbers = false }) {
  const list = await payList(client, { id });
  const buffer = format === "pdf"
    ? await toPdf(client, list, { language: (await paperLanguage.fixed(client, "PAY_LIST")) || language })
    : await toXlsx(client, list, { env, actor, registrationNumbers });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.PAY_LIST_EXPORTED, moduleKey: events.MODULE, entityRef: `payroll:${id}`,
    after: { format, people: list.rows.length, total: list.total },
  });
  return {
    buffer,
    contentType: format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    filename: `pay-list-${list.period_code}${env === "sandbox" ? "-TEST" : ""}.${format}`,
  };
}

module.exports = { payList, exportList, destination };
