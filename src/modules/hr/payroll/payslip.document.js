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
 *   leave                  the leave ledger, folded by leave.rules.balanceFrom
 *   payment                the employee's payment method, with the account
 *                          masked to its last four characters
 *
 * The optional parts (contract, settings, leave) degrade to "not printed" when
 * they cannot be read. A payslip must render even for an employee with no
 * contract on file, which is most of the ones imported from a spreadsheet.
 */
"use strict";
const { getSection } = require("../../../shared/config/settings");
const { logger } = require("../../../config/logger");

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

async function optional(what, fn, fallback) {
  try {
    return await fn();
  } catch (err) {
    logger.warn({ err: err && err.message, what }, "payslip: optional section could not be read");
    return fallback;
  }
}

/**
 * Everything PAYSLIP's template reads. Returns `{ entity_id, data }` or null.
 */
async function payslipData(client, itemId) {
  const { rows } = await client.query(
    `SELECT i.payroll_run_item_id, i.employee_id, i.gross, i.net_pay, i.breakdown,
            r.payroll_run_id, r.period_code, r.entity_id, r.status AS run_status, r.updated_at AS run_updated_at,
            e.full_name, e.staff_no, e.cnps_number, e.niu, e.job_title, e.department,
            e.hired_on, e.terminated_on, e.employment_type, e.marital_status, e.dependent_children,
            e.payment_method, e.bank_block, e.salary_currency
       FROM payroll_run_item i
       JOIN payroll_run r ON r.payroll_run_id = i.payroll_run_id
       LEFT JOIN employee e ON e.employee_id = i.employee_id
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
    const { balanceFrom } = require("../leave_allowance/leave.rules");
    const t = await client.query("SELECT leave_type_id FROM leave_type WHERE code = 'ANNUAL' LIMIT 1");
    if (!t.rows[0]) return null;
    const entries = await repo.ledgerFor(client, { employeeId: it.employee_id, leaveTypeId: t.rows[0].leave_type_id, year });
    if (!entries.length) return null;
    return balanceFrom(entries);
  }, null);

  const slip = it.breakdown || {};
  const lang = contract && ["en", "fr"].includes(String(contract.language || "").trim())
    ? String(contract.language).trim()
    : null;
  const type = CONTRACT_TYPE[String(it.employment_type || "").toUpperCase()];

  return {
    entity_id: it.entity_id,
    data: {
      number: `BP-${it.period_code}-${String(it.staff_no || it.payroll_run_item_id).slice(0, 12)}`,
      period_code: it.period_code,
      period_from: `${it.period_code}-01`,
      period_to: periodEnd(it.period_code),
      weekly_hours: Number(terms.weekly_hours) > 0 ? Number(terms.weekly_hours) : null,
      currency: it.salary_currency || "XAF",
      // The employee reads their own payslip: their contract's language first,
      // then the entity default through template.service.resolveDocLanguage.
      reader_language: lang,
      employer: {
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
        date: it.run_status === "DISBURSED" && it.run_updated_at
          ? new Date(it.run_updated_at).toISOString().slice(0, 10)
          : null,
        account: maskAccount(it.bank_block, it.payment_method),
      },
      slip,
    },
  };
}

module.exports = { payslipData, maskAccount, periodEnd, CONTRACT_TYPE };
