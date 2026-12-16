/**
 * Tax jurisdiction / tax-code (MOD-07) — pure rules.
 *   assertRate            percent codes need a 0–100 rate; bracket codes use `brackets`
 *   assertEffectiveWindow effective_to (if set) must be >= effective_from
 *   assertPostingAccounts BOTH sides of the entry are named (meeting 7)
 *   assertAmountBands     a RAV or TDL table the payroll engine can read (PAY-06)
 *   pickEffective         the tax_code row effective at a date for one code key
 *   assertOption          Applies To and Base Rule come from the pick lists (D6)
 *   assertStartsAfter     an amended rate starts after the version it ends (TX-01)
 *
 * Messages are sentences a person reads on the screen (audit TX-11): no field
 * names, no codes, no dashes, and a date a person reads is day-first.
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const { APPLIES_TO, BASE_RULE } = require("./tax_jurisdiction.options");

/** "2027-01-01" → "01/01/2027", the way the screen shows a date. */
const dmy = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || "");
};
/** The ISO day after/before an ISO day, computed in UTC so no zone moves it. */
const shiftDay = (iso, days) => new Date(Date.parse(String(iso).slice(0, 10) + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);

const RATE_KINDS = new Set(["VAT", "WHT", "INCOME"]);

function assertRate({ kind, ratePercent, brackets }) {
  if (RATE_KINDS.has(kind)) {
    const hasBrackets = brackets && (Array.isArray(brackets) ? brackets.length : Object.keys(brackets).length);
    if ((ratePercent === null || ratePercent === undefined) && !hasBrackets) {
      throw new AppError("NO_RATE", "This tax code needs a rate or a scale.", 422, { rate_percent: ["Enter a rate or set a scale."] });
    }
    if (ratePercent !== null && ratePercent !== undefined) {
      const r = Number(ratePercent);
      if (!Number.isFinite(r) || r < 0 || r > 100) throw new AppError("BAD_RATE", "The rate must be between 0 and 100.", 422, { rate_percent: ["Enter a rate between 0 and 100."] });
    }
  }
  return true;
}

function assertEffectiveWindow({ effectiveFrom, effectiveTo }) {
  if (effectiveTo && effectiveFrom && Date.parse(effectiveTo) < Date.parse(effectiveFrom)) {
    throw new AppError("BAD_WINDOW", "The end date must be on or after the start date.", 422, { effective_to: ["Choose a day on or after the start date."] });
  }
  return true;
}

/**
 * A tax code says BOTH accounts it posts to, or it is not configuration — it is a
 * half-written rate card.
 *
 * ── WHY THIS IS A RULE AND NOT A PREFERENCE ────────────────────────────────
 *
 * Meeting 7 (1 Oct 2026), 01:25:15, live in front of the tenant: "I think
 * there's a problem here, it doesn't write the accounts it posts to, that means
 * accounts to be debited and credited … debit accounts none … So I'll ensure that
 * every account is actually mapped to their account." Nine of the twenty-one
 * seeded codes had one side NULL (repaired by seed 90999).
 *
 * Nothing caught it because `determination.compute` reads ONE side per context —
 * the credit on a sale, the debit on a purchase — and takes the counterpart from
 * the document. So the invoice path posted correctly while the rate card was
 * half-written, and every OTHER reader (this screen, the payroll posting, the
 * declaration pack, a person checking the mapping before go-live) read "none".
 * A gap that one code path happens not to need is still a gap the next one does.
 *
 * ── AND BOTH MUST BE POSTABLE LEAVES ───────────────────────────────────────
 *
 * Three seeded codes pointed at a non-postable HEADING (`62`, `447`, `521`),
 * which is worse than NULL because it looks mapped. The screen's own picker only
 * offers postable accounts, so those values were not even reachable from the UI
 * that maintains them. `postable` is the set of codes the caller resolved from
 * chart_of_accounts; pass null to skip the check (a caller with no account list
 * in hand still gets the presence check).
 */
function assertPostingAccounts({ postsDebitAccount, postsCreditAccount }, postable = null) {
  const missing = {};
  if (!postsDebitAccount) missing.posts_debit_account = ["required"];
  if (!postsCreditAccount) missing.posts_credit_account = ["required"];
  if (Object.keys(missing).length) {
    throw new AppError(
      "TAX_CODE_UNMAPPED",
      "Choose both the account the tax code debits and the account it credits. A code mapped on one side only posts nowhere.",
      422,
      missing,
    );
  }
  if (!postable) return true;
  const set = postable instanceof Set ? postable : new Set(postable);
  const bad = {};
  if (!set.has(String(postsDebitAccount))) bad.posts_debit_account = ["not a postable account"];
  if (!set.has(String(postsCreditAccount))) bad.posts_credit_account = ["not a postable account"];
  if (Object.keys(bad).length) {
    throw new AppError(
      "ACCOUNT_NOT_POSTABLE",
      "Both accounts must be postable accounts of the chart of accounts. A heading such as 44 or 52 cannot be posted to.",
      422,
      bad,
    );
  }
  return true;
}

/**
 * A table of fixed amounts by band (RAV, TDL: `brackets.amount_bands`) reads.
 *
 * The payroll engine falls back to its built-in figures when it cannot read a
 * table (`payroll-rates.readAmountBands`), which is right for a row nobody
 * touched and wrong for one somebody just typed: they would save a Finance Law
 * change, see it listed, and every payslip would go on charging the old
 * amounts. So a table that would be ignored is refused here, in words.
 */
function assertAmountBands(brackets) {
  const bands = brackets && brackets.amount_bands;
  if (bands === undefined || bands === null) return true;
  const refuse = (msg) => { throw new AppError("BAD_BANDS", msg, 422, { brackets: [msg] }); };
  if (!Array.isArray(bands) || !bands.length) refuse("The table of amounts by band is empty.");
  let last = 0;
  let top = 0;
  for (const b of bands) {
    const amount = Number(b && b.amount);
    if (!b || b.amount === null || b.amount === undefined || b.amount === "" || !Number.isFinite(amount) || amount < 0) {
      refuse("Every band needs an amount of 0 or more.");
    }
    const hasUpto = b.upto !== null && b.upto !== undefined;
    const hasAbove = b.above !== null && b.above !== undefined;
    if (hasAbove) { top += 1; continue; }
    const ceiling = Number(b.upto);
    if (!hasUpto || !Number.isFinite(ceiling) || ceiling <= last) {
      refuse("Each band's upper limit must be higher than the one before it.");
    }
    last = ceiling;
  }
  if (top !== 1) refuse("The table needs one top band, for everything above the last limit.");
  const period = brackets.amount_period;
  if (period !== undefined && period !== null && period !== "month" && period !== "year") {
    refuse("The amounts are either per month or per year.");
  }
  return true;
}

function pickEffective(rows, date) {
  const d = Date.parse(date);
  const eff = rows.filter((r) => {
    const from = r.effective_from ? Date.parse(r.effective_from) : -Infinity;
    const to = r.effective_to ? Date.parse(r.effective_to) : Infinity;
    return d >= from && d <= to;
  });
  if (eff.length === 0) throw new AppError("NO_EFFECTIVE_CODE", "No version of this tax code is in force on " + dmy(date) + ".", 422);
  eff.sort((a, b) => Date.parse(b.effective_from) - Date.parse(a.effective_from));
  return eff[0];
}

/**
 * Applies To and Base Rule are picked from a list (decision D6). Empty is
 * allowed; so is a value an earlier version of the same code already holds
 * (`keep`), because the screen shows a stored value that predates the list and
 * an Amend that leaves it alone must not be refused for it.
 */
const OPTION_FIELDS = {
  applies_to: { list: APPLIES_TO, message: "Choose what the tax code applies to from the list." },
  base_rule: { list: BASE_RULE, message: "Choose the base the tax is calculated on from the list." },
};
function assertOption(field, value, keep = null) {
  if (value === null || value === undefined || value === "") return true;
  const spec = OPTION_FIELDS[field];
  if (spec.list.includes(value)) return true;
  if (keep && (keep instanceof Set ? keep.has(value) : keep.includes(value))) return true;
  throw new AppError("BAD_OPTION", spec.message, 422, { [field]: [spec.message] });
}

/**
 * An amended rate starts AFTER the version it closes (audit TX-01, High).
 *
 * Amend Rate ends the open version the day before the new one starts. With a
 * start on or before the open version's own start, that version would end
 * before it began and the two would cover the same days, so the rate in force
 * on those days would depend on which row a reader happened to sort first.
 * `currentFrom` missing means there is nothing to order against.
 */
function assertStartsAfter({ currentFrom, effectiveFrom }) {
  if (!currentFrom || !effectiveFrom) return true;
  const from = String(currentFrom).slice(0, 10);
  if (String(effectiveFrom).slice(0, 10) > from) return true;
  const earliest = shiftDay(from, 1);
  const msg = `The new rate must start after ${dmy(from)}, the start of the latest version. The earliest date allowed is ${dmy(earliest)}.`;
  throw new AppError("EFFECTIVE_FROM_TOO_EARLY", msg, 422, { effective_from: [msg] });
}

module.exports = { assertRate, assertEffectiveWindow, assertPostingAccounts, assertAmountBands, pickEffective, assertOption, assertStartsAfter, dmy, shiftDay };
