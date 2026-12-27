/**
 * Send for Approval, on a paper of an operations file: the transit order and
 * the delivery note (owner decision, 23/12/2026: "then approval chain, then
 * sending via email as we do with quotations").
 *
 * ── HOW IT GOES ─────────────────────────────────────────────────────────────
 *
 * A DRAFT is sent for approval on its own chain (migration 15754, the CEO
 * first; edited in Control, Approval Chains). While it waits it is LOCKED, so
 * what is approved is what was read; Withdraw unlocks it. A refusal comes back
 * to the draft with the approver's reason. Once approved it can be issued, by
 * hand or by sending it to the client, and any change to it clears the
 * approval: nobody approved the changed paper.
 *
 * ── APPROVED, NUMBERED, SIGNED ──────────────────────────────────────────────
 *
 * A paper that gives `issue` is numbered by its approval: nobody clicks to get
 * a number (owner decision, 26/12/2026, TRO-02). A paper that also gives
 * `signature` (paper-signature.js) is signed by the last approver in the same
 * move: they confirm it is them, and their name and job title are on the paper
 * before it can leave. Both happen in the transaction of the decision, so there
 * is never an approved paper without its number. The transit order gives both;
 * a paper that gives neither is approved, and issued by hand or by its email.
 *
 * ── LOCKED, AND OPENED AGAIN ────────────────────────────────────────────────
 *
 * A paper that gives `unlocking` does not change once it is approved. Somebody
 * opens it again and says why (`unlock`, owner decision, 26/12/2026): it goes
 * back to a draft, keeps the number the client was told, loses its approval and
 * our signature, and the link the client was sent stops working. It is then
 * corrected, approved, signed and sent again. Nobody approves the unlocking
 * itself: what it leads to is approved. Once the client has signed, it is not
 * opened again at all.
 *
 * The state lives BESIDE the status (`approval_state`), so the lifecycle, the
 * numbering and every reader of `status` are unchanged. When no chain applies
 * (retired, or none above this amount) the paper is approved as it stands, as
 * everywhere else in the product.
 *
 * ── A CLOSED FILE SENDS NOTHING MORE ────────────────────────────────────────
 *
 * Once its file is completed or cancelled (15758) a draft can be read and
 * cancelled, and no longer changed, approved, issued or sent; one that was
 * waiting for approval leaves the approver's list with the file. What had gone
 * out before may still be signed, declared or delivered: that news arrives
 * when it arrives.
 *
 * ── ONE COPY ────────────────────────────────────────────────────────────────
 *
 * Both papers are drafted, approved, issued and sent the same way, so the way
 * is written once and each module says only what is its own: its table, its
 * event, what makes it ready, and the amount its chain's thresholds read.
 */
"use strict";

const { audit, emitEvent, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const onApproved = require("../../../services/workflow/on-approved");
const { assertOpenFile } = require("../operations_file/operations_file.rules");

/** The approval engine, read when used: it reaches back into the modules. */
const executor = () => require("../../../services/workflow/executor");

/**
 * @param {object} paper
 *   prefix     the entity_ref prefix, `transit_order`
 *   name       how a person says it, "transit order"
 *   moduleKey  its module, for the audit trail
 *   chain      the approvable event its chain is on
 *   lock       (client, id) => the row, held until the transaction ends
 *   update     (client, id, fields) => the row
 *   read       (client, id) => the paper as its page reads it
 *   ready      (client, row) => throws when the draft is not complete
 *   amount     (row) => the amount in XAF for the chain's thresholds, or null
 *   issue      (client, { id, actor }) numbers an approved draft. Given, the
 *              approval does it; left out, somebody issues it afterwards
 *   signature  paperSignature(), for a paper its last approver signs
 *   unlocking  for a paper that is locked once approved, what is its own of
 *              opening it again: `eventKey`, the `fields` its next issue fills in,
 *              and what a refusal says, `signed` and `open`, each a whole
 *              sentence so that it has a whole one in French
 */
function paperApproval({
  prefix, name, moduleKey, chain, lock, update, read, ready, amount = () => null, issue = null, signature = null, unlocking = null,
}) {
  const ref = (id) => `${prefix}:${id}`;
  const noun = name.charAt(0).toUpperCase() + name.slice(1);
  const notFound = () => new AppError("NOT_FOUND", `${noun} not found`, 404);
  const record = (client, { id, actor, action, after }) =>
    audit(client, { actorUserId: actor.user_id || null, action: `${prefix}.${action}`, moduleKey, entityRef: ref(id), after });

  /** A draft being decided on does not change under the person deciding. */
  function assertUnlocked(row) {
    if (row && row.status === "DRAFT" && row.approval_state === "PENDING") {
      throw new AppError("PAPER_AWAITING_APPROVAL", `This ${name} is waiting for approval. Withdraw it from approval to change it.`, 422);
    }
  }

  /** The file a paper is on, or is moving to, is still open, and stays so until
   *  this change is saved: closing it waits, or is waited for. */
  async function assertFileOpen(client, dossierId) {
    if (!dossierId) return;
    const { rows } = await client.query("SELECT status FROM dossier_visible WHERE dossier_id = $1 FOR KEY SHARE", [dossierId]);
    if (rows[0]) assertOpenFile(rows[0].status);
  }

  /** Only an approved draft is numbered and leaves. A paper already issued was approved on its way out. */
  function assertApproved(row) {
    if (!row || row.status !== "DRAFT" || row.approval_state === "APPROVED") return;
    throw new AppError(
      "PAPER_NOT_APPROVED",
      row.approval_state === "PENDING"
        ? `This ${name} is still waiting for approval. It can go to the client once it is approved.`
        : `Send this ${name} for approval first. It can go to the client once it is approved.`,
      422,
      { approval_state: row.approval_state || null },
    );
  }

  /** What a change does to an approval already given: the changed paper is approved again. */
  const cleared = (row) =>
    (row && row.status === "DRAFT" && row.approval_state === "APPROVED"
      ? { approval_state: null, approval_note: null, approval_requested_at: null, approval_decided_at: null }
      : {});

  async function submit(client, { id, actor = {} }) {
    await atomically(client, async () => {
      const row = await lock(client, id);
      if (!row) throw notFound();
      if (row.status !== "DRAFT") throw new AppError("BAD_STATE", `Only a draft ${name} is sent for approval.`, 422, { status: row.status });
      if (row.approval_state === "PENDING") throw new AppError("PAPER_AWAITING_APPROVAL", `This ${name} is already waiting for approval.`, 409);
      if (row.approval_state === "APPROVED") throw new AppError("PAPER_ALREADY_APPROVED", `This ${name} is already approved. Send it to the client.`, 409);
      await assertFileOpen(client, row.dossier_id);
      await ready(client, row);
      await update(client, id, { approval_state: "PENDING", approval_note: null, approval_requested_at: new Date(), approval_decided_at: null });
      const started = await executor().start(client, {
        eventTypeKey: chain, entityRef: ref(id), amountXaf: amount(row), actorUserId: actor.user_id || null,
      });
      // No chain applies: approved as it stands.
      const asItStands = Boolean(started && started.autoApproved && !started.alreadyPending);
      if (asItStands) await update(client, id, { approval_state: "APPROVED", approval_decided_at: new Date() });
      await record(client, { id, actor, action: "submitted", after: { approval_state: asItStands ? "APPROVED" : "PENDING" } });
      // Nobody decided, so nobody signed: the paper asks for our signature next.
      if (asItStands && issue) await issue(client, { id, actor });
    });
    return read(client, id);
  }

  async function withdraw(client, { id, actor = {} }) {
    await atomically(client, async () => {
      const row = await lock(client, id);
      if (!row) throw notFound();
      if (row.status !== "DRAFT" || row.approval_state !== "PENDING") {
        throw new AppError("PAPER_NOT_AWAITING", `This ${name} is not waiting for approval.`, 409);
      }
      await executor().closeForEntity(client, ref(id), { note: `Withdrawn by Operations to change the ${name}.` });
      await update(client, id, { approval_state: null, approval_requested_at: null });
      await record(client, { id, actor, action: "approval_withdrawn", after: { approval_state: null } });
    });
    return read(client, id);
  }

  /** Open an approved paper again, to correct it. Its number stays; its approval and our signature do not.
   *  Within the caller's transaction, so that a correction can open the paper and be saved in one move. */
  async function open(client, { id, reason, actor = {} }) {
    await atomically(client, async () => {
      const row = await lock(client, id);
      if (!row) throw notFound();
      assertUnlocked(row);
      const signed = !["DRAFT", "ISSUED", "CANCELLED"].includes(row.status)
        || (row.status === "ISSUED" && signature && (await signature.read(client, id)).theirs);
      if (signed) throw new AppError("PAPER_SIGNED", unlocking.signed, 422, { status: row.status });
      if (row.status !== "ISSUED" && !(row.status === "DRAFT" && row.approval_state === "APPROVED")) {
        throw new AppError("PAPER_NOT_LOCKED", unlocking.open, 422, { status: row.status });
      }
      await assertFileOpen(client, row.dossier_id);
      if (signature) await signature.withdraw(client, { id, actor });
      await update(client, id, {
        ...unlocking.fields,
        status: "DRAFT",
        approval_state: null, approval_note: null, approval_requested_at: null, approval_decided_at: null,
        // What was sent is not this paper any more. Whom it went to is kept: the
        // next email starts from it.
        sent_at: null, sent_by: null,
        unlocked_at: new Date(), unlock_reason: reason, unlocked_by: await resolveActorId(client, actor.user_id),
      });
      await emitEvent(client, {
        eventTypeKey: unlocking.eventKey, moduleKey, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { reason },
      });
      await audit(client, {
        actorUserId: actor.user_id || null, action: unlocking.eventKey, moduleKey, entityRef: ref(id),
        before: { status: row.status, approval_state: row.approval_state, sent_at: row.sent_at, sent_to: row.sent_to },
        after: { status: "DRAFT", approval_state: null, reason },
      });
    });
  }

  async function unlock(client, args) {
    await open(client, args);
    return read(client, args.id);
  }

  /** Whether sending it for approval asks anybody. With no chain for it, or none
   *  for its amount, it is approved as it stands (`submit`). */
  async function asksSomebody(client, row) {
    const chainOf = await executor().workflowFor(client, chain);
    if (!chainOf) return false;
    return executor().applicableSteps(await executor().stepsOf(client, chainOf.workflow_id), amount(row)).length > 0;
  }

  /** The chain cleared: numbered and signed when it is that kind of paper, and
   *  ready to go to the client. `signing` is what the last approver confirmed. */
  async function approvedByChain(client, { id, actor = {}, signing = null }) {
    const row = await lock(client, id);
    if (!row || row.status !== "DRAFT") return null;
    const out = await update(client, id, { approval_state: "APPROVED", approval_note: null, approval_decided_at: new Date() });
    await record(client, { id, actor, action: "approved", after: { approval_state: "APPROVED" } });
    if (!issue) return out;
    await issue(client, { id, actor });
    const signed = Boolean(signing && signature
      && (await signature.seal(client, { id, entityId: row.entity_id, actor, settled: signing.settled, marks: signing.marks })));
    return { ...(await lock(client, id)), signed };
  }

  /** The chain refused: back to the draft, with the approver's reason. */
  async function rejectedByChain(client, { id, actor = {} }) {
    const row = await lock(client, id);
    if (!row || row.status !== "DRAFT") return null;
    const { rows } = await client.query(
      "SELECT note FROM approval_task WHERE entity_ref = $1 AND status = 'REJECTED' ORDER BY acted_at DESC NULLS LAST, created_at DESC LIMIT 1",
      [ref(id)],
    );
    const note = rows[0] && rows[0].note ? String(rows[0].note).slice(0, 2000) : null;
    const out = await update(client, id, { approval_state: "REJECTED", approval_note: note, approval_decided_at: new Date() });
    await record(client, { id, actor, action: "approval_rejected", after: { approval_state: "REJECTED", note } });
    return out;
  }

  /** A paper that is cancelled waits for nobody: its open task leaves the approver's list. */
  const close = (client, row) =>
    (row && row.approval_state === "PENDING"
      ? executor().closeForEntity(client, ref(row[`${prefix}_id`]), { note: `Closed because the ${name} was cancelled.` })
      : null);

  /** The same, for every paper of a file that is closing. Answers how many were waiting. */
  async function withdrawOnFile(client, { dossierId, actor = {} }) {
    const { rows } = await client.query(
      `SELECT ${prefix}_id AS id FROM ${prefix} WHERE dossier_id = $1 AND status = 'DRAFT' AND approval_state = 'PENDING' ORDER BY 1 FOR UPDATE`,
      [dossierId],
    );
    for (const { id } of rows) {
      await executor().closeForEntity(client, ref(id), { note: "Closed because its operations file was closed." });
      await update(client, id, { approval_state: null, approval_requested_at: null });
      await record(client, { id, actor, action: "approval_withdrawn", after: { approval_state: null, file_closed: dossierId } });
    }
    return rows.length;
  }

  // Transaction-safe (`atomically`, never a raw BEGIN), so the decision and
  // what it does to the paper commit together.
  onApproved.register(prefix, (client, { id, actor, signing }) => approvedByChain(client, { id, actor: actor || {}, signing }), { atomic: true });
  if (issue && signature) {
    onApproved.registerLast(prefix, (client, { id, actor, proof }) => signature.confirm(client, { id, actor: actor || {}, proof }));
  }
  onApproved.registerReject(prefix, (client, { id, actor }) => rejectedByChain(client, { id, actor: actor || {} }));

  return { submit, withdraw, open, unlock, asksSomebody, withdrawOnFile, approvedByChain, rejectedByChain, assertFileOpen, assertUnlocked, assertApproved, cleared, close };
}

module.exports = { paperApproval };
