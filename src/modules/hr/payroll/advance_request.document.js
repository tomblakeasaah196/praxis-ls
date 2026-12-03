/**
 * The salary advance agreement's data (14810): one request, as the PDF prints
 * it and as the signature hashes it.
 *
 * ── ONE PROJECTION FOR THE PAGE AND THE SEAL ──────────────────────────────
 *
 * template.service.loadRecord returns this for SALARY_ADVANCE_AGREEMENT, the
 * registry template renders it, and canonical.js hashes the same shape. So the
 * page the employee read and the payload their signature attests to are the
 * same object; a second, hand-rolled shape for the hash would let the two
 * drift apart.
 *
 * ── THE SCHEDULE IS ARITHMETIC, NOT A STORED LIST ─────────────────────────
 *
 * Whole francs, rounded UP, exactly as salary_advance.create does it: 100,000
 * over three months is 33,334 a month and a last instalment of 33,332. The
 * plan HR's approval creates takes the same instalment, so what the employee
 * signed for is what payroll recovers, to the franc.
 */
"use strict";
const { logger } = require("../../../config/logger");

const DOC_TYPE = "SALARY_ADVANCE_AGREEMENT";
const agreementRef = (id) => `salary_advance_agreement:${id}`;
const round = (n) => Math.round(Number(n || 0) * 100) / 100;

/** `2027-01` plus k months → `2027-0(1+k)`, rolling the year. */
function addMonths(code, k) {
  const [y, m] = String(code || "").split("-").map(Number);
  if (!y || !m) return String(code || "");
  const t = y * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/**
 * The repayment schedule for an amount over a number of months.
 *
 * `last_instalment_amount` is what the last month takes; it is never more than
 * the others and never nothing. A schedule whose last instalment would be zero
 * or negative (a tiny amount over many months) is refused by the caller: a
 * month that takes nothing is a month the employee did not agree to.
 */
function scheduleFor({ amount, instalments, firstPeriodCode, instalmentAmount = null }) {
  const n = Math.max(1, Math.trunc(Number(instalments) || 1));
  const total = round(amount);
  const each = instalmentAmount !== null && instalmentAmount !== undefined
    ? round(instalmentAmount)
    : Math.ceil(total / n);
  return {
    instalments: n,
    instalment_amount: each,
    last_instalment_amount: round(total - each * (n - 1)),
    first_period: firstPeriodCode,
    last_period: addMonths(firstPeriodCode, n - 1),
  };
}

const isoDay = (v) => {
  if (!v) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
};

/**
 * The language of the employee's current contract, or null. Same rule as the
 * payslip (payslip.document): the person who reads it reads it in their own
 * language, and an unreadable contract only means the entity default applies.
 */
async function readerLanguage(client, employeeId) {
  try {
    const { rows } = await client.query(
      `SELECT language FROM hr_contract
        WHERE employee_id = $1 AND status <> 'DRAFT' AND kind IN ('EMPLOYMENT', 'CONFIRMATION')
        ORDER BY effective_on DESC NULLS LAST, created_at DESC
        LIMIT 1`,
      [employeeId],
    );
    const lang = rows[0] && String(rows[0].language || "").trim();
    return lang === "fr" || lang === "en" ? lang : null;
  } catch (err) {
    logger.warn({ err: err && err.message, employee_id: employeeId }, "advance agreement: contract language unreadable");
    return null;
  }
}

/** 'en' / 'fr', or null for anything else. */
const asLang = (v) => (v === "en" || v === "fr" ? v : null);

/** The page's data, from a request row already read. Pure apart from the language.
 *
 *  `reader_language` is what a render with no language asked for comes out in:
 *  the language the agreement was SIGNED in once it is signed (B-09, 14860),
 *  so the copy the worker seals after signing, and every later download, is
 *  the one the employee read; before that, their contract's language.
 *  `bilingual` asks the template for both languages side by side. */
function fromRow(r, lang = null, { bilingual = false } = {}) {
  const signed = asLang(r.signed_language);
  const s = scheduleFor({
    amount: r.amount,
    instalments: r.instalments,
    firstPeriodCode: r.first_period_code,
    instalmentAmount: r.instalment_amount,
  });
  return {
    number: r.doc_number || String(r.salary_advance_request_id).slice(0, 8).toUpperCase(),
    date: isoDay(r.requested_on),
    employer: r.employer_name || "",
    employee: r.employee_name || "",
    staff_no: r.staff_no || "",
    currency: r.currency || "XAF",
    amount: Number(r.amount),
    instalments: s.instalments,
    instalment_amount: s.instalment_amount,
    last_instalment_amount: s.last_instalment_amount,
    first_period: s.first_period,
    last_period: s.last_period,
    reader_language: signed || lang,
    signed_language: signed,
    bilingual: Boolean(bilingual),
    status: r.status,
  };
}

/** template.service.loadRecord's branch for SALARY_ADVANCE_AGREEMENT.
 *  `opts.variant.bilingual` is the side-by-side printing (B-09). */
async function agreementData(client, id, opts = {}) {
  const { rows } = await client.query(
    "SELECT * FROM salary_advance_request WHERE salary_advance_request_id = $1",
    [id],
  );
  const r = rows[0];
  if (!r) return null;
  const bilingual = Boolean(opts && opts.variant && opts.variant.bilingual);
  const lang = asLang(r.signed_language) ? null : await readerLanguage(client, r.employee_id);
  return { entity_id: r.entity_id || null, data: fromRow(r, lang, { bilingual }) };
}

module.exports = { DOC_TYPE, agreementRef, addMonths, scheduleFor, fromRow, agreementData, readerLanguage, asLang };
