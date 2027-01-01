/**
 * The next version of an approved costing (15872, owner 26/12/2026).
 *
 * "An approved costing is not touched when the date moves: a new version is
 * proposed for approval." Unlocking a costing takes its approved budget away
 * until it is approved again, and no cash request passes meanwhile. A version
 * waits BESIDE the approved sheet, which stays APPROVED_LOCKED, stays in force
 * and keeps funding the file, and takes its place only when it is approved.
 *
 * It is decided exactly as the costing is: the same approval chain
 * (`costing.submitted`), the same task on the costing itself, the same Approve
 * and Reject. So the Approvals list, its alerts, its reminders and the rights on
 * MOD-46 need to know nothing new; `costing.service.setStatus` sees that a
 * version waits and hands the decision here.
 *
 * One version waits at a time. The day a container leaves moves often, so a
 * newer one replaces the one still waiting, and its approval starts again.
 */
"use strict";
const repo = require("./costing.version.repo");
const costings = require("./costing.repo");
const events = require("./costing.events");
const { computeCosting, toXaf, snapshotLines, diffLines, markLines, listChanges, sinceRefused, planLineWrites } = require("./costing.rules");
const executor = require("../../../services/workflow/executor");
const decisions = require("../../../services/workflow/decisions");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { guarded } = require("../../../shared/db/savepoint");
const { assertOffered } = require("../../../shared/finance/retired-charges");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

/** costing.service requires this file, so it is reached when it is needed. */
const sheet = () => require("./costing.service");
const refOf = (costingId) => "costing:" + costingId;

/** What a line keeps: the columns written on it. */
const keptLines = (lines, decimals) => lines.map((l, i) => sheet().lineFields(l, i + 1, decimals));

/** Approved, with nothing else asked of it. */
function assertApproved(costing) {
  if (!costing) throw new AppError("NOT_FOUND", "Costing not found", 404);
  if (costing.status !== "APPROVED_LOCKED") {
    throw new AppError("NOT_APPROVED", "Only an approved costing takes a new version. A draft is changed directly.", 422);
  }
}

/**
 * Propose `lines` (the whole sheet as it would be) as the next version of an
 * approved costing, and send it to the costing's approval.
 */
async function propose(client, { costingId, lines, reason, actor = {} }) {
  const why = String(reason || "").trim();
  if (!why) throw new AppError("REASON_REQUIRED", "Say why the costing changes", 422, { reason: ["Say why the costing changes."] });
  return atomically(client, async () => {
    const costing = await repo.lock(client, costingId);
    assertApproved(costing);
    const now = await costings.listLines(client, costingId);
    await assertOffered(client, lines, { kept: now });
    // A line money was already asked against stays on the sheet, at zero if need be.
    await sheet().assertNoClaims(client, planLineWrites(now, lines).dropped);

    const decimals = await decimalsOf(client, costing.currency);
    const kept = keptLines(await sheet().withCompanyVat(client, costing, lines, now), decimals);
    const diff = diffLines(snapshotLines(now, decimals), kept, decimals);
    const totals = computeCosting(kept, decimals);
    // The VAT we recover from a supplier is no cost, and still money to approve.
    if (!diff.has_changes && totals.total_ttc === Number(costing.total_ttc) && totals.cash_budget === computeCosting(now, decimals).cash_budget) {
      throw new AppError("NOTHING_CHANGED", "The approved costing already says this.", 409);
    }

    if (await repo.waiting(client, costingId)) {
      await repo.settle(client, costingId, { status: "REPLACED" });
      await decisions.cancel(client, refOf(costingId), "Replaced by a newer version of the costing.");
    }
    const asker = await resolveActorId(client, actor.user_id);
    const version = await repo.insert(client, {
      costing_id: costingId,
      reason: why,
      lines: JSON.stringify(kept),
      total_ht: totals.total_ht,
      total_vat: totals.vat_total,
      total_ttc: totals.total_ttc,
      total_ttc_xaf: toXaf(totals.total_ttc, costing.exchange_rate_to_xaf, await decimalsOf(client, "XAF")),
      requested_by: asker,
    });
    await executor.start(client, {
      eventTypeKey: "costing.submitted",
      entityRef: refOf(costingId),
      amountXaf: Number(version.total_ttc_xaf) || null,
      actorUserId: actor.user_id || null,
      fallback: { moduleKey: events.MODULE, label: "New costing version" },
    });
    // The engine keeps the first person who submitted the costing as the one who
    // asked. This time it is whoever proposed the version.
    if (asker) await repo.askedBy(client, refOf(costingId), asker);
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.VERSION_PROPOSED, moduleKey: events.MODULE, entityRef: refOf(costingId),
      before: { total_ttc: costing.total_ttc }, after: { total_ttc: version.total_ttc, reason: why },
    });
    return version;
  });
}

/** The sheet as the version leaves it, a line money was asked against since kept at zero. */
async function linesToWrite(client, version) {
  const now = await costings.listLines(client, version.costing_id);
  const { dropped } = planLineWrites(now, version.lines);
  if (!dropped.length) return version.lines;
  const claimed = new Set((await costings.claimsOnLines(client, dropped.map((l) => l.costing_line_id))).map((c) => String(c.costing_line_id)));
  return [...version.lines, ...dropped.filter((l) => claimed.has(String(l.costing_line_id))).map((l) => ({ ...l, unit_cost: 0, upstream_vat_amount: null }))];
}

/**
 * Decide the version that waits. Approved, it becomes the costing; refused, the
 * approved costing goes on as it was.
 */
async function decide(client, { before, version, to, actor = {}, viaChain = false, proof = null, reason = null }) {
  const id = before.costing_id;
  const ref = refOf(id);
  await assertNoPendingChain(client, ref, { viaChain, what: "costing" });
  const approved = to === "APPROVE";
  // Whoever proposed it reads why it was refused, as for the costing itself.
  const refusal = approved ? null : sheet().rejectionReason(reason, viaChain);
  let settled = null;
  if (approved && !viaChain) {
    if (!(await costings.isSuperAdmin(client, actor.user_id))) {
      const { makerCheck } = require("../../../services/workflow/maker-checker");
      await makerCheck(client, {
        actor, makerId: version.requested_by, entityRef: ref, moduleKey: events.MODULE,
        message: "You proposed this version, so someone else must approve it.", what: "costing version approval",
      });
    }
    const signingProof = require("../../vault/document_signature/signing-proof.service");
    settled = await signingProof.settle(client, { actor, docType: "COSTING", entityRef: ref, proof });
  }

  const row = await atomically(client, async () => {
    await repo.lock(client, id);
    const done = await repo.settle(client, id, {
      status: approved ? "APPROVED" : "REJECTED", decidedBy: await resolveActorId(client, actor.user_id),
    });
    if (!done) throw new AppError("ALREADY_ACTED", "This version was already decided.", 409);
    let after = before;
    if (approved) {
      // The version in force ends here, its signatures shown as replaced by this one (SIG-01).
      await sheet().endSigned(client, id, { actor, reason: version.reason, approved: true });
      await sheet().replaceLines(client, before, await linesToWrite(client, version), { checked: true });
      await sheet().persistTotals(client, before, before.exchange_rate_to_xaf);
      const at = new Date().toISOString();
      after = await costings.update(client, id, { approver_id: await resolveActorId(client, actor.user_id), approved_at: at, locked_at: at });
    }
    await decisions.settle(client, ref, { approved, actor, note: refusal, notifyRequester: !viaChain });
    await audit(client, {
      actorUserId: actor.user_id || null, action: approved ? events.VERSION_APPROVED : events.VERSION_REJECTED,
      moduleKey: events.MODULE, entityRef: ref, before, after: { ...after, reason: refusal || version.reason },
    });
    return after;
  });
  if (!approved) return row;

  await sheet().afterApproval(client, { before, row, actor });
  await sheet().sealTransition(client, { id, to: "APPROVE", doc: await sheet().sealDoc(client, row), actor, settled });
  // The price Sales quote from is no longer the one they were given.
  await sheet().giveToSales(client, { id, actor });
  return row;
}

/**
 * What the sheet says about the version that waits: why, by whom, and the whole
 * sheet as approving it would write it, each line with what changes on it (CST-18).
 * `total` is the planned cost in use and the one it would be: one total everywhere.
 */
async function describe(client, costing, lines, decimals) {
  if (costing.status !== "APPROVED_LOCKED") return null;
  const v = await repo.waiting(client, costing.costing_id);
  if (!v) return null;
  const next = await costings.describeLines(client, await linesToWrite(client, v));
  const marked = markLines(lines, next, decimals);
  const totals = computeCosting(next, decimals);
  return {
    costing_version_id: v.costing_version_id,
    reason: v.reason,
    requested_at: v.requested_at,
    requested_by: v.requested_by_name,
    total_ttc: Number(v.total_ttc),
    totals,
    lines: marked.lines,
    dropped: marked.dropped.map((l) => l.costing_line_id),
    currency: costing.currency,
    total: { from: Number(costing.total_ttc), to: totals.total_ttc },
    ...listChanges(marked, decimals),
  };
}

/* ── The costing itself, sent back and sent again (16643, CST-39) ─────────── */

/** A costing waiting for its approver: the only time anybody asks what was corrected. */
const WAITS = new Set(["SUBMITTED_FOR_VALIDATION", "SUBMITTED_FOR_APPROVAL"]);

/**
 * Keep a costing as its approver refuses it, before its author writes over it.
 * The refusal stands without it: a sheet that could not be kept is logged, and
 * nobody is told later what changed in it.
 */
async function keepRefused(client, { costing, reason = null, actor = {} }) {
  try {
    await guarded(client, async () => {
      const decimals = await decimalsOf(client, costing.currency);
      const lines = await costings.listLines(client, costing.costing_id);
      await repo.insert(client, {
        costing_id: costing.costing_id,
        status: "REJECTED",
        sent_back: true,
        reason: reason || "",
        lines: JSON.stringify(keptLines(lines, decimals)),
        currency: costing.currency,
        exchange_rate_to_xaf: costing.exchange_rate_to_xaf,
        remarks: costing.remarks,
        total_ht: costing.total_ht,
        total_vat: costing.total_vat,
        total_ttc: costing.total_ttc,
        total_ttc_xaf: costing.total_ttc_xaf,
        decided_by: await resolveActorId(client, actor.user_id),
        decided_at: new Date().toISOString(),
      });
    });
  } catch (err) {
    logger.error({ err, costing_id: costing.costing_id }, "[costing] the refused costing could not be kept; its approver will not be told what changed in it");
  }
}

/**
 * What changed in a costing since its approver refused it, and why they did: for
 * its page and for the Review window, so both say one thing. Null unless it was
 * sent again and waits, and null when the refused one was not kept.
 */
async function sinceRefusal(client, costing, { lines = null } = {}) {
  if (!costing || !WAITS.has(costing.status)) return null;
  const refused = await repo.lastRefused(client, costing.costing_id);
  if (!refused) return null;
  const now = { ...costing, lines: lines || (await costings.listLines(client, costing.costing_id)) };
  return {
    reason: refused.reason || null,
    by_name: refused.decided_by_name || null,
    at: refused.decided_at,
    ...sinceRefused(refused, now, await decimalsOf(client, costing.currency)),
  };
}

const time = (at) => (at ? new Date(at).getTime() : 0);

/** The round of approvals that signed the sheet in force starts at its last unlock, or when its version was proposed. */
const roundStart = (row, versionAt) => (time(versionAt) > time(row.unlocked_at) ? versionAt : row.unlocked_at);

/** The approvals asked for after the sheet was approved are a later version's, not its own. */
function roundsInForce(row, tasks) {
  if (row.status !== "APPROVED_LOCKED" || !row.approved_at) return tasks;
  return tasks.filter((t) => time(t.created_at) <= time(row.approved_at));
}

module.exports = {
  roundStart, roundsInForce, propose, decide, describe, keepRefused, sinceRefusal, lock: repo.lock, waiting: repo.waiting, lastApproved: repo.lastApproved, assertApproved };
