/**
 * Outflows (MOD-77, Transact restructure §6, TRX-50 to TRX-56): the report of
 * money that left the company for good, read from payment requests and the
 * cash advances they paid out (outflow.rules has what counts and why).
 *
 * READ-ONLY. There is no create here and nothing here posts: money leaves only
 * through a payment request (BUILD_CONVENTIONS §1.1), and the report's only
 * action, Disburse, opens the requests waiting to be paid. The one write is
 * Finance's reclassification of a line, which is a label on this report and
 * is kept, with its reason, in the audit log.
 */
"use strict";

const repo = require("./outflow.repo");
const rules = require("./outflow.rules");
const events = require("./outflow.events");
const statements = require("../financial_statement/financial_statement.repo");
const regie = require("../../costing/regie/regie.service");
const { accountFor } = require("../../../shared/config/finance-accounts");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { outflow: shared } = require("@praxis/shared");
const { companyToday } = require("../../../services/documents/numbering.service");

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const yearStart = (iso) => iso.slice(0, 4) + "-01-01";
const monthStart = (iso) => iso.slice(0, 7) + "-01";

/** The period asked for; this year to date when none is. */
async function periodOf(client, q = {}) {
  const to = q.to || (await companyToday(client, q.entity_id || null));
  return { from: q.from || yearStart(to), to, entityId: q.entity_id || null };
}

/** The disbursement account a débours line settles (4731 on the seeded chart). */
async function disbursementAccount(client) {
  try {
    return await accountFor(client, "disbursement");
  } catch (err) {
    // @silent:expected: a tenant with no disbursement role configured posts no
    // débours either; the line keeps its own facts and is still Recoverable.
    if (err && err.code === "NO_ACCOUNT") return null;
    throw err;
  }
}

/** Every outflow row in a period, classified, oldest first. */
async function rowsFor(client, p) {
  const payments = await repo.directPayments(client, p);
  const ids = [...new Set(payments.map((x) => x.cash_request_id))];
  const lines = await repo.linesOf(client, ids);
  const disb = lines.some((l) => !l.settle_account && l.is_disbursement) ? await disbursementAccount(client) : null;
  const byRequest = new Map();
  for (const l of lines) {
    // The account the disbursement debited for this line (cash_request.service
    // settleAccounts): the line's own, a débours' 4731, else the purchase rule.
    const account = l.settle_account || (l.is_disbursement ? disb : null) || l.purchase_account || null;
    if (!byRequest.has(l.cash_request_id)) byRequest.set(l.cash_request_id, []);
    byRequest.get(l.cash_request_id).push({ ...l, account_code: account });
  }
  const legs = await repo.advanceLegs(client, p);
  const raw = [...rules.rowsFromPayments(payments, byRequest), ...rules.rowsFromLegs(legs)];
  return rules.classify(raw, await repo.overrides(client));
}

/** The family, sub-family and words filters, on classified rows. */
function filtered(rows, q = {}) {
  const needle = String(q.q || "").trim().toLowerCase();
  return rows.filter((r) => {
    if (q.family && r.family !== q.family) return false;
    if (q.sub_family && r.sub_family !== q.sub_family) return false;
    if (needle) {
      const hay = [r.payee, r.description, r.doc_number, r.dossier_ref, r.account_code].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

/** GET /outflows: the list, newest first, paged, with the slice's total. */
async function list(client, q = {}) {
  const p = await periodOf(client, q);
  const rows = filtered(await rowsFor(client, p), q).reverse();
  const limit = Number(q.limit || 100);
  const offset = Number(q.offset || 0);
  return {
    period: { from: p.from, to: p.to },
    count: rows.length,
    total: round2(rows.reduce((a, r) => a + r.amount, 0)),
    rows: rows.slice(offset, offset + limit),
  };
}

/**
 * GET /outflows/summary: the KPI strip (§6.1) and the charts' figures.
 *
 * Out this month and out this year are always "now", whatever period the
 * charts show, as a KPI reads. Held in advances is not an outflow: it is shown
 * so nothing hides (§6.1), from the Cash Advances page's own figures, as is
 * overdue.
 */
async function summary(client, q = {}) {
  const p = await periodOf(client, q);
  const today = await companyToday(client, p.entityId);
  const inPeriod = filtered(await rowsFor(client, p), q);
  const ytd = await rowsFor(client, { from: yearStart(today), to: today, entityId: p.entityId });
  const sum = (rows) => round2(rows.reduce((a, r) => a + r.amount, 0));
  const advances = await regie.kpis(client, { today });
  const waiting = await repo.waitingToBePaid(client);
  return {
    period: { from: p.from, to: p.to },
    kpis: {
      out_this_month: sum(ytd.filter((r) => String(r.date) >= monthStart(today))),
      out_this_year: sum(ytd),
      held_in_advances: advances.held,
      overdue_advances: advances.overdue,
      overdue_advances_count: advances.overdue_count,
      waiting_to_be_paid: round2(waiting.amount),
      waiting_to_be_paid_count: waiting.count,
    },
    ...rules.summarise(inPeriod),
  };
}

/**
 * GET /outflows/reconciliation: Outflows against the cash-flow statement's
 * outflow lines, section by section, for the period (§6.1). On the derived
 * family, never Finance's label, and on every row whatever the screen filters.
 */
async function reconciliation(client, q = {}) {
  const p = await periodOf(client, q);
  const rows = await rowsFor(client, p);
  const statement = await statements.cashFlowOutflows(client, p);
  const unmatched = [...(await repo.unmatchedOutflows(client, p)), ...rules.loansPlacedElsewhere(rows, await repo.loanPaymentsPlaced(client, p))];
  return { period: { from: p.from, to: p.to }, sections: rules.reconcile(rows, statement, unmatched) };
}

/**
 * Finance moves one line to another family and sub-family, or back to where
 * its source puts it (`family: null`). With a reason, kept in the audit log
 * beside the before and after. The ledger is never touched.
 */
async function reclassify(client, { lineKey, family = null, subFamily = null, reason, actor = {}, ip = null }) {
  if (!rules.isLineKey(lineKey)) throw new AppError("BAD_LINE", "That is not an outflow line", 422);
  const parsed = shared.reclassify.safeParse({ family, sub_family: subFamily, reason });
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid reclassification", 422, parsed.error.flatten().fieldErrors);
  if (!(await repo.lineExists(client, lineKey))) throw new AppError("NOT_FOUND", "Outflow line not found", 404);

  await client.query("BEGIN");
  try {
    const before = await repo.getOverride(client, lineKey);
    let after = null;
    if (parsed.data.family) {
      after = await repo.upsertOverride(client, {
        key: lineKey, family: parsed.data.family, subFamily: parsed.data.sub_family,
        reason: parsed.data.reason, setBy: await resolveActorId(client, actor.user_id),
      });
    } else if (before) {
      await repo.deleteOverride(client, lineKey);
    }
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.RECLASSIFIED, moduleKey: events.MODULE,
      entityRef: "outflow:" + lineKey,
      before: before ? { family: before.family, sub_family: before.sub_family, reason: before.reason } : { family: "derived" },
      after: after ? { family: after.family, sub_family: after.sub_family, reason: after.reason } : { family: "derived", reason: parsed.data.reason },
      ip,
    });
    await client.query("COMMIT");
    return { line_key: lineKey, override: after };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

module.exports = { list, summary, reconciliation, reclassify, rowsFor, periodOf };
