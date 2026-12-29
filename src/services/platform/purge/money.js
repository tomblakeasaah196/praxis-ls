/**
 * Money, and what a purge may never undo about it (parts A and B of the brief
 * of 26/12/2026). Money RECEIVED is refused by the walk (plan.js,
 * PAYMENT_TABLES), and anything posted in a closed period by accounts.js. This
 * is money that LEFT, and it is refused in plain words, naming the paper.
 *
 * TWO THINGS LOOK LIKE IT AND ARE NOT:
 *
 *   - a treasury transfer: the money went from one of our accounts to another.
 *     Its bank fee did leave, on a payment request of its own, and is refused;
 *   - a cash advance brought back in full as cash: it was handed out and came
 *     home, so the advance and the payment request it was given on can go
 *     together. A receipt or a write-off is not cash back.
 *
 * THE BANK HAS THE LAST WORD. An entry somebody matched to a line of a bank
 * statement is refused until the match is undone in the app: the statement line
 * would stay marked as explained by nothing. A bank reconciliation or a cash
 * count approved with the money in it stays as it is, so the preview says that
 * it will no longer agree with the accounts (`counted`), and asks once more.
 */
"use strict";

const { dmy } = require("./signals");

/** Rows that are money paid out. The paper they were paid on is refused. */
const MONEY_OUT = {
  cash_request_payment: "cash_request_id",
  supplier_invoice_payment: "supplier_invoice_id",
  purchase_order_payment: "po_id",
};

/** Statuses a paper only reaches once money left on it, for rows older than the payment tables. */
const PAID = {
  cash_request: ["PARTIALLY_DISBURSED", "DISBURSED", "CLOSED_SHORT", "JUSTIFIED"],
  supplier_invoice: ["PAID"],
  purchase_order: ["PARTIAL", "PAID"],
};

const MONEY_COLUMNS = ["amount_paid", "disbursed_amount"];

/** Rows that only carry an entry for the paper above them. */
const STEPS = new Set(["journal_entry", "cash_request_payment", "regie_retirement"]);

const rowsOf = (h, table) => [...h.nodes.values()].filter((n) => n.table === table);
const paidRow = (n) => PAID[n.table].includes(n.row.status) || MONEY_COLUMNS.some((col) => Number(n.row[col]) > 0);

function paid(h, key) {
  h.block("paid", `Money already left on ${h.nameOf(key)}. ${h.undo(key)}`, { node: key });
}

/**
 * The cash advances of the plan: which came back in full, and which payment
 * requests were paid by handing out an advance and nothing else.
 */
async function advances(c, h) {
  const mine = rowsOf(h, "regie_advance");
  const back = new Set();
  if (mine.length) {
    const { rows } = await c.query(
      `SELECT a.regie_advance_id AS id FROM regie_advance a JOIN regie_retirement r ON r.regie_advance_id = a.regie_advance_id
        WHERE a.regie_advance_id = ANY($1::uuid[]) AND r.kind = 'CASH_RETURN'
        GROUP BY a.regie_advance_id, a.amount HAVING sum(r.amount) >= a.amount`,
      [mine.map((n) => n.id)],
    );
    for (const r of rows) back.add(r.id);
  }
  const givenOn = new Map(); // payment request id -> the advances it was paid with
  const requests = rowsOf(h, "cash_request");
  if (requests.length) {
    const { rows } = await c.query(
      `SELECT cash_request_id AS id, array_agg(regie_advance_id) AS advances FROM cash_request_payment
        WHERE cash_request_id = ANY($1::uuid[]) GROUP BY 1 HAVING bool_and(regie_advance_id IS NOT NULL)`,
      [requests.map((n) => n.id)],
    );
    for (const r of rows) givenOn.set(r.id, r.advances);
  }
  return {
    mine,
    back,
    /** Paid only by advances that go too: the advance's own rule answers for the money. */
    byAdvance: (id) => givenOn.has(id) && givenOn.get(id).every((a) => h.going(h.key("regie_advance", a))),
  };
}

/** Money already paid out on a paper of the tree. */
function left(h, adv) {
  for (const n of [...h.nodes.values()]) {
    if (MONEY_OUT[n.table]) {
      if (n.table === "cash_request_payment" && adv.byAdvance(n.row.cash_request_id)) continue;
      paid(h, h.nodes.has(n.parent) ? n.parent : n.key);
    } else if (PAID[n.table] && paidRow(n)) {
      if (n.table === "cash_request" && adv.byAdvance(n.id)) continue;
      paid(h, n.key);
    }
  }
}

/**
 * Money a client paid on a deposit invoice. The link is a plain column
 * (`advance.deposit_invoice_id`), so the walk cannot see it and would only clear
 * it. With its operation file, the file has said it already.
 */
async function received(c, h) {
  if (h.blockers.some((b) => b.table === "advance")) return;
  for (const n of rowsOf(h, "deposit_invoice")) {
    const { rowCount } = await c.query("SELECT 1 FROM advance WHERE deposit_invoice_id = $1 LIMIT 1", [n.id]);
    if (rowCount) h.block("payment", `Money was received on ${h.nameOf(n.key)}, so it cannot be removed.`, { node: n.key, table: "advance" });
  }
}

/** A cash advance goes only when all of it came back as cash, and with the payment request it was handed out on. */
async function handedOut(c, h, adv) {
  for (const n of adv.mine) {
    const name = h.nameOf(n.key);
    if (!adv.back.has(n.id)) {
      h.block("advance", `${name} was not fully returned. Record the return of the cash in the app first, or keep it with its payment request.`, { node: n.key });
    }
    const { rows } = await c.query(
      `SELECT cash_request_id AS id, doc_number FROM cash_request
        WHERE regie_advance_id = $1 OR cash_request_id IN (SELECT cash_request_id FROM cash_request_payment WHERE regie_advance_id = $1)`,
      [n.id],
    );
    const stays = rows.find((r) => !h.going(h.key("cash_request", r.id)));
    if (stays) h.block("relied_on", `${name} was handed out on Payment Request${stays.doc_number ? ` ${stays.doc_number}` : ""}, which stays. Remove both, or keep both.`, { node: n.key });
  }
}

/** A salary advance that was paid, or that a payslip already takes back. */
async function toStaff(c, h) {
  for (const n of rowsOf(h, "salary_advance")) {
    const parent = h.nodes.get(n.parent);
    const key = parent && parent.table === "salary_advance_request" ? parent.key : n.key;
    const { rows } = await c.query(
      "SELECT cash_request_id AS id, status, disbursed_amount FROM cash_request WHERE source_kind = 'SALARY_ADVANCE' AND source_id = $1",
      [n.id],
    );
    // One that goes too says so itself (left).
    if (n.row.paid_outside || rows.some((r) => !h.going(h.key("cash_request", r.id)) && paidRow({ table: "cash_request", row: r }))) paid(h, key);
    const { rowCount } = await c.query(
      "SELECT 1 FROM salary_advance_repayment WHERE salary_advance_id = $1 AND payroll_run_id IS NOT NULL AND status IN ('PENDING', 'APPLIED') LIMIT 1",
      [n.id],
    );
    if (rowCount) h.block("payslip", `${h.nameOf(key)} is already being taken back on a payslip, so it cannot be removed. ${h.keep(key)}`, { node: key });
  }
}

/** The paper an entry is about, through the payments, returns and reversals in between. */
function behind(h, entry) {
  let at = h.nodes.get(entry.parent);
  while (at && STEPS.has(at.table) && h.nodes.has(at.parent)) at = h.nodes.get(at.parent);
  return at || null;
}

/** An entry that touches a cash or bank account is money that moved, unless it only went round. */
async function moved(c, h, adv) {
  const entries = rowsOf(h, "journal_entry");
  if (!entries.length) return;
  const { rows } = await c.query("SELECT DISTINCT entry_id FROM journal_line WHERE entry_id = ANY($1::uuid[]) AND account_code LIKE '5%'", [entries.map((n) => n.id)]);
  const cash = new Set(rows.map((r) => r.entry_id));
  if (!cash.size) return;
  const said = new Set(h.blockers.filter((b) => ["paid", "advance", "payment", "posted"].includes(b.code)).map((b) => b.node));
  for (const n of entries) {
    if (!cash.has(n.id)) continue;
    const about = behind(h, n);
    // The sale itself: an invoice's own entry (a payment on it is refused by the walk).
    if (about && about.table === "invoice") continue;
    if (about && about.table === "treasury_transfer") continue;
    if (about && about.table === "regie_advance" && adv.back.has(about.id)) continue;
    // Handed out as an advance: the advance answers for it (handedOut).
    if (about && about.table === "cash_request" && adv.byAdvance(about.id)) continue;
    const key = about ? about.key : n.parent;
    if (said.has(key)) continue;
    h.block("paid", `${h.nameOf(key)} moved money: journal entry #${n.row.entry_no} touches a cash or bank account. ${h.undo(key)}`, { node: key });
    said.add(key);
  }
  await matched(c, h, entries);
}

/** Somebody matched the money to a line of a bank statement. */
async function matched(c, h, entries) {
  if (!h.cat.pkOf("reconciliation_match")) return;
  const { rows } = await c.query(
    `SELECT DISTINCT l.entry_id FROM reconciliation_match m JOIN journal_line l ON l.line_id = m.journal_line_id
      WHERE m.status = 'CONFIRMED' AND l.entry_id = ANY($1::uuid[])`,
    [entries.map((n) => n.id)],
  );
  for (const r of rows) {
    const n = entries.find((x) => x.id === r.entry_id);
    const about = behind(h, n) || n;
    h.block("matched", `${h.nameOf(about.key)} is matched to a line of a bank statement. Undo the match in the app first.`, { node: about.key });
  }
}

/**
 * Everything about money that refuses the purge.
 * @param h      the plan being built (plan.js), once its tree is whole
 * @param party  a client's, supplier's or lead's purge refuses anything in the
 *               accounts already (accounts.js, refusePosted)
 */
async function refuse(c, h, { party }) {
  const adv = await advances(c, h);
  left(h, adv);
  await handedOut(c, h, adv);
  await toStaff(c, h);
  await received(c, h);
  if (!party) await moved(c, h, adv);
}

/**
 * The approved bank reconciliations and cash counts that counted this money:
 * one sentence per account, naming the first and how many came after. Money
 * that went out and came back before the count changes nothing it says.
 */
async function counted(c, h) {
  const entries = rowsOf(h, "journal_entry").map((n) => n.id);
  if (!entries.length || !h.cat.pkOf("reconciliation") || !h.cat.pkOf("cash_count")) return [];
  const { rows } = await c.query(
    `SELECT a.treasury_account_id AS account, a.label, k.what, k.doc_number, k.day
       FROM journal_line l
       JOIN journal_entry e ON e.entry_id = l.entry_id AND e.status = 'validated'
       JOIN treasury_account a ON a.coa_code = l.account_code
       JOIN (SELECT treasury_account_id, 'Bank Reconciliation' AS what, doc_number, period_end AS day FROM reconciliation WHERE status = 'APPROVED_LOCKED'
             UNION ALL
             SELECT treasury_account_id, 'Cash Count', doc_number, counted_on FROM cash_count WHERE status = 'APPROVED_LOCKED') k
         ON k.treasury_account_id = a.treasury_account_id AND k.day >= e.entry_date
      WHERE l.entry_id = ANY($1::uuid[])
      GROUP BY 1, 2, 3, 4, 5 HAVING sum(l.debit - l.credit) <> 0
      ORDER BY a.label, k.day, k.doc_number`,
    [entries],
  );
  const by = new Map();
  for (const r of rows) by.set(r.account, [...(by.get(r.account) || []), r]);
  return [...by.values()].map(([first, ...later]) => {
    const paper = `${first.what}${first.doc_number ? ` ${first.doc_number}` : ""} of ${dmy(first.day)}`;
    return `${first.label} was checked and approved with this money in it: ${paper}${later.length ? `, and ${later.length} later` : ""}. ${later.length ? "They stay as they are and" : "It stays as it is and"} will no longer agree with the accounts.`;
  });
}

module.exports = { refuse, counted, paidRow, MONEY_OUT, PAID };
