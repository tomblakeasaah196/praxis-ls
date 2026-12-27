/**
 * The data a payslip PDF prints (14790): one run item, joined to everything the
 * bulletin is legally required to state and the owner asked to see.
 *
 * ── WHERE EACH FACT COMES FROM ──────────────────────────────────────────────
 *
 *   the figures            payroll_run_item.breakdown, exactly as the run
 *                          computed it. The PDF never recomputes: a payslip
 *                          that disagreed with the ledger entry would be worse
 *                          than no payslip.
 *   the employee           the employee row, as it stands now
 *   category, language     the latest contract that is not a draft (14402)
 *   employer CNPS number,  the `hr_contract` settings section, the same place
 *   collective agreement,  the contract drafter reads them, so the contract and
 *   weekly hours           the payslip cannot name two different agreements
 *   leave                  the leave ledger to the END OF THE MONTH PAID, folded
 *                          by leave.rules.balanceFrom (`leaveAsOf`)
 *   payment                the employee's payment method, with the account
 *                          masked to its last four characters, and the day
 *                          Finance paid the run (its payment request)
 *   draft                  true until the run is validated: the PDF says DRAFT
 *                          and the document cannot be sent (PAY-42)
 *
 * The optional parts (contract, settings, leave) degrade to "not printed" when
 * they cannot be read. A payslip must render even for an employee with no
 * contract on file, which is most of the ones imported from a spreadsheet.
 */
"use strict";
const { getSection } = require("../../../shared/config/settings");
const { logger } = require("../../../config/logger");
const { monthLabel } = require("./payroll.posting");

const CONTRACT_TYPE = {
  CDI: { fr: "CDI", en: "Permanent (CDI)" },
  CDD: { fr: "CDD", en: "Fixed term (CDD)" },
  STAGE: { fr: "Stage", en: "Internship" },
  INTERIM: { fr: "Intérim", en: "Temporary agency" },
  CONSULTANT: { fr: "Consultant", en: "Consultant" },
  TEMPORARY: { fr: "Temporaire", en: "Temporary" },
};

/** The last four characters of an account, so the slip says WHERE without handing the number to whoever picks it up. */
function maskAccount(bank = {}, method) {
  const b = bank || {};
  const tail = (v) => {
    const s = String(v || "").replace(/\s+/g, "");
    return s.length > 4 ? `···· ${s.slice(-4)}` : s;
  };
  if (method === "MOBILE_MONEY") {
    const n = b.mobile_money_number || b.phone;
    if (!n) return null;
    return [b.mobile_money_operator, tail(n)].filter(Boolean).join(" ");
  }
  if (method === "BANK_TRANSFER") {
    const n = b.account_number || b.iban || b.account;
    if (!n) return b.bank_name || b.bank || null;
    return [b.bank_name || b.bank, tail(n)].filter(Boolean).join(" ");
  }
  return null;
}

/** Last day of a YYYY-MM period, as ISO. */
function periodEnd(code) {
  const [y, m] = String(code || "").split("-").map(Number);
  if (!y || !m) return null;
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

/**
 * The flat fields the in-app document page reads (client
 * components/document-view.tsx, the generic card view): the period, the
 * employee as a party, the earnings and deductions as two lists, and the three
 * totals. The PDF reads `slip`; this is the same figures in the shape the
 * screen already knows, so opening a payslip in the app shows what it prints.
 */
function screenFields(data) {
  const s = data.slip || {};
  const ee = s.employee || {};
  const e = data.employee || {};
  const earnings = [{ label: "Base salary", amount: Number(s.base || 0) }]
    .concat((s.cash_lines || []).map((l) => ({ label: l.label, amount: Number(l.amount || 0) })));
  if (s.absence_deduction) earnings.push({ label: "Absence and lateness", amount: -Number(s.absence_deduction) });
  if (s.unpaid_leave_deduction) earnings.push({ label: "Unpaid leave", amount: -Number(s.unpaid_leave_deduction) });
  for (const l of s.late_time_off || []) {
    earnings.push({ label: `${l.kind === "UNPAID_LEAVE" ? "Unpaid leave" : "Absence and lateness"}, ${monthLabel(l.period)}`, amount: -Number(l.amount) });
  }
  const deductions = [
    ["CNPS pension", ee.cnps_pension], ["IRPP", ee.irpp], ["CAC", ee.cac],
    ["CFC", ee.cfc], ["RAV", ee.rav], ["TDL", ee.tdl],
  ].filter(([, v]) => Number(v) > 0).map(([label, amount]) => ({ label, amount: Number(amount) }))
    .concat((s.post_tax_deductions || []).filter((x) => Number(x.amount) > 0)
      .map((x) => ({ label: x.label, amount: Number(x.amount) })));
  return {
    period: data.period_code,
    staff_no: e.staff_no || null,
    department: e.department || null,
    party: { name: e.name || "", lines: [e.job_title, e.cnps_number && `CNPS ${e.cnps_number}`].filter(Boolean) },
    earnings,
    deductions,
    gross: Number(s.gross || 0),
    total_deductions: deductions.reduce((n, x) => n + x.amount, 0),
    net: Number(s.net_pay || 0),
  };
}

async function optional(what, fn, fallback) {
  try {
    return await fn();
  } catch (err) {
    logger.warn({ err: err && err.message, what }, "payslip: optional section could not be read");
    return fallback;
  }
}

/**
 * The leave balance at the end of the month a payslip pays for (PAY-43).
 *
 * It read "Earned 18, taken 8, balance 7" on a November payslip: December's
 * leave was counted, a cancelled request stood as taken, and the opening
 * balance was in the total but not on the line. So: accruals up to the month,
 * leave that has started by its last day (only the days up to it), and what a
 * cancelled request gave back comes off what was taken.
 */
function leaveAsOf(entries, requests, to, { counts_working_days = true } = {}) {
  const { balanceFrom, dayPortions, isoOf } = require("../leave_allowance/leave.rules");
  const month = Number(String(to).slice(5, 7));
  const byId = new Map(requests.map((r) => [r.leave_request_id, r]));
  const share = (r) => {
    if (isoOf(r.starts_on) > to) return 0;
    if (isoOf(r.ends_on) <= to) return 1;
    const all = dayPortions({ ...r, counts_working_days }) || [];
    const total = all.reduce((n, p) => n + p.days, 0);
    return total ? all.filter((p) => p.date <= to).reduce((n, p) => n + p.days, 0) / total : 0;
  };
  const kept = [];
  for (const e of entries) {
    if (e.leave_request_id && byId.has(e.leave_request_id)) {
      const part = share(byId.get(e.leave_request_id));
      if (part) kept.push({ ...e, days: Number(e.days) * part });
      continue;
    }
    if (e.period_month !== null && e.period_month !== undefined) {
      if (Number(e.period_month) <= month) kept.push(e);
      continue;
    }
    // What the year opened with is there from the start, whenever it was typed.
    const opening = e.kind === "CARRYOVER" || (e.kind === "ADJUSTMENT" && balanceFrom([e]).opening);
    if (opening || !e.created_at || new Date(e.created_at).toISOString().slice(0, 10) <= to) kept.push(e);
  }
  const b = balanceFrom(kept);
  return { ...b, taken: Math.round((b.taken - b.returned) * 100) / 100 };
}

/**
 * Everything PAYSLIP's template reads. Returns `{ entity_id, data }` or null.
 */
async function payslipData(client, itemId) {
  const { rows } = await client.query(
    `SELECT i.payroll_run_item_id, i.employee_id, i.gross, i.net_pay, i.breakdown,
            r.payroll_run_id, r.period_code, r.entity_id, r.status AS run_status, r.updated_at AS run_updated_at,
            (SELECT to_char(max(p.paid_on), 'YYYY-MM-DD') FROM cash_request_payment p
               JOIN cash_request c ON c.cash_request_id = p.cash_request_id
              WHERE c.source_kind = 'PAYROLL' AND c.source_id = r.payroll_run_id) AS paid_on,
            e.full_name, e.staff_no, e.cnps_number, e.niu, e.job_title, e.department,
            e.hired_on, e.terminated_on, e.employment_type, e.marital_status, e.dependent_children,
            e.payment_method, e.bank_block,
            ce.legal_name AS employer_name
       FROM payroll_run_item i
       JOIN payroll_run r ON r.payroll_run_id = i.payroll_run_id
       LEFT JOIN employee e ON e.employee_id = i.employee_id
       LEFT JOIN corporate_entity ce ON ce.entity_id = r.entity_id
      WHERE i.payroll_run_item_id = $1`,
    [itemId],
  );
  const it = rows[0];
  if (!it) return null;

  const contract = await optional("contract", async () => {
    const r = await client.query(
      `SELECT kind, language, professional_category, end_on
         FROM hr_contract
        WHERE employee_id = $1 AND status <> 'DRAFT' AND kind IN ('EMPLOYMENT', 'CONFIRMATION')
        ORDER BY effective_on DESC NULLS LAST, created_at DESC
        LIMIT 1`,
      [it.employee_id],
    );
    return r.rows[0] || null;
  }, null);

  const settings = await optional("hr_contract settings", () => getSection(client, "hr_contract"), {});
  const employerBlock = (settings && settings.employer) || {};
  const terms = (settings && settings.terms) || {};

  const year = Number(String(it.period_code).slice(0, 4));
  const leave = await optional("leave", async () => {
    const repo = require("../leave_allowance/leave_allowance.repo");
    const t = await client.query("SELECT leave_type_id, counts_working_days FROM leave_type WHERE code = 'ANNUAL' LIMIT 1");
    if (!t.rows[0]) return null;
    const entries = await repo.ledgerFor(client, { employeeId: it.employee_id, leaveTypeId: t.rows[0].leave_type_id, year });
    if (!entries.length) return null;
    const ids = [...new Set(entries.map((e) => e.leave_request_id).filter(Boolean))];
    const { rows: requests } = ids.length
      ? await client.query("SELECT leave_request_id, starts_on, ends_on, half_day_start, half_day_end FROM leave_request WHERE leave_request_id = ANY($1::uuid[])", [ids])
      : { rows: [] };
    return leaveAsOf(entries, requests, periodEnd(it.period_code), { counts_working_days: t.rows[0].counts_working_days !== false });
  }, null);

  const slip = it.breakdown || {};
  const lang = contract && ["en", "fr"].includes(String(contract.language || "").trim())
    ? String(contract.language).trim()
    : null;
  const type = CONTRACT_TYPE[String(it.employment_type || "").toUpperCase()];

  const data = {
    number: `BP-${it.period_code}-${String(it.staff_no || it.payroll_run_item_id).slice(0, 12)}`,
    period_code: it.period_code,
    party_ref: it.employee_id,
    period_from: `${it.period_code}-01`,
    period_to: periodEnd(it.period_code),
    weekly_hours: Number(terms.weekly_hours) > 0 ? Number(terms.weekly_hours) : null,
    // Payroll computes in francs and refuses a salary in another currency (PAY-40).
    currency: "XAF",
    draft: !["VALIDATED", "DISBURSED"].includes(it.run_status),
    // The employee reads their own payslip: their contract's language first,
    // then the entity default through template.service.resolveDocLanguage.
    reader_language: lang,
    employer: {
      // The employer as the seal names it (14820): the letterhead prints the
      // entity separately, but the signed payload and the verification page
      // need the name the payslip was issued under.
      name: it.employer_name || null,
      cnps_number: employerBlock.cnps_number || null,
      collective_agreement: settings && settings.collective_agreement ? settings.collective_agreement : null,
    },
    employee: {
      name: it.full_name,
      staff_no: it.staff_no,
      cnps_number: it.cnps_number,
      niu: it.niu,
      job_title: it.job_title,
      department: it.department,
      category: contract ? contract.professional_category : null,
      hired_on: it.hired_on,
      contract: type ? type : (it.employment_type || null),
      marital_status: it.marital_status,
      dependent_children: it.dependent_children,
    },
    leave,
    payment: {
      method: it.payment_method || null,
      // The day the money left (PAY-30). A run paid before payment requests
      // existed has none, and keeps the day it was marked paid.
      date: it.run_status !== "DISBURSED"
        ? null
        : it.paid_on || (it.run_updated_at ? new Date(it.run_updated_at).toISOString().slice(0, 10) : null),
      account: maskAccount(it.bank_block, it.payment_method),
    },
    slip,
  };
  return { entity_id: it.entity_id, data: { ...data, ...screenFields(data) } };
}

module.exports = { payslipData, screenFields, leaveAsOf, maskAccount, periodEnd, CONTRACT_TYPE };
