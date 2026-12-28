/**
 * What falls due across every loan (BIL-11), before it becomes a problem: which
 * day, how much, to whom, and is there enough on the account that pays.
 */
"use strict";

const { loan: rules, rounding: { round } } = require("@praxis/shared");
const repo = require("./debt.repo");
const { ofLoan } = require("./debt.due");
const { cover } = require("./debt.cover");
const numbering = require("../../../services/documents/numbering.service");
const fx = require("../../../shared/finance/foreign-currency");
const { decimalsTable } = require("../../../shared/finance/currency-decimals");

/**
 * Everything due in the next `days`, and what is late: ours to pay, and owed to
 * us. The totals are in francs; a currency with no rate is left out and named.
 * `short` names each account that does not hold what its loans take by then.
 */
async function within(client, { days = 30, accounts = true } = {}) {
  const decimals = await decimalsTable(client);
  const whole = (v) => round(v, decimals(fx.BASE));
  const rows = [];
  const total = { to_pay: 0, late: 0, to_receive: 0, late_to_us: 0 };
  const unconverted = new Set();
  const short = [];
  const seen = new Set();
  for (const loan of await repo.inStatus(client, ["ACTIVE"])) {
    const today = await numbering.companyToday(client, loan.entity_id);
    const by = rules.addDays(today, days);
    const due = await ofLoan(client, loan, { by, today });
    if (!due.length) continue;
    const ours = loan.direction !== "LENT";
    const rate = await fx.rateOrNull(client, loan.currency);
    if (rate === null) unconverted.add(String(loan.currency).toUpperCase());
    for (const d of due) {
      rows.push({
        ...d, debt_engagement_id: loan.debt_engagement_id, doc_number: loan.doc_number, party_name: loan.party_name, direction: loan.direction,
        facility: loan.facility, currency: loan.currency, in_francs: rate === null ? null : whole(d.amount * rate), treasury_account_label: loan.treasury_account_label || null,
      });
      if (rate === null) continue;
      total[ours ? "to_pay" : "to_receive"] += d.amount * rate;
      if (d.late) total[ours ? "late" : "late_to_us"] += d.amount * rate;
    }
    if (!accounts || !ours || !loan.treasury_account_id || seen.has(loan.treasury_account_id)) continue;
    seen.add(loan.treasury_account_id);
    const held = await cover(client, loan, { by, today });
    if (held && held.short > 0) short.push(held);
  }
  return {
    days, rows: rows.sort((a, b) => (a.due_on === b.due_on ? String(a.doc_number).localeCompare(String(b.doc_number)) : a.due_on < b.due_on ? -1 : 1)),
    to_pay: whole(total.to_pay), late: whole(total.late), to_receive: whole(total.to_receive), late_to_us: whole(total.late_to_us),
    short, unconverted: [...unconverted],
  };
}

module.exports = { within };
