/**
 * The letters a company writes: to a bank, naming who may sign on an account,
 * and to a client, about invoices not paid yet (SIG-08, owner decisions,
 * 29/12/2026: "a credit note, bank letter or reminder has no effect until it is
 * approved").
 *
 *   write    keeps what the letter says as it stands that day, and sends it to
 *            its approver. In a company that asks nobody, it is issued at once.
 *   issue    approved: it takes its number, and what it was written for happens.
 *            Whoever approved it signs it (vault/document_signature/approver-signs.js).
 *   record   the letter as its page prints it.
 *
 * A letter is never edited. One that is refused stays refused, with the reason,
 * and a new one is written from the account or the invoices as they are by then.
 * It is numbered when it is approved, so a refusal leaves no gap in the series.
 */
"use strict";

const numbering = require("./numbering.service");
const executor = require("../workflow/executor");
const onApproved = require("../workflow/on-approved");
const rules = require("../signatures/paper-rules");
const { insertOne, updateOne } = require("../../shared/db/query-helpers");
const { atomically } = require("../../shared/db/tx");
const { audit, resolveActorId } = require("../../shared/events/emit");
const { AppError } = require("../../utils/errors");

/**
 * By document type: whose module it is, the event its chain hangs on, and its
 * number series. The module that writes one says what else its approval means
 * (`whenIssued`), in the transaction of the approval:
 *   check   what it says must still be true, or its approval is refused.
 *   done    what it was written for.
 */
const KINDS = new Map(Object.entries({
  BANK_AUTHORISATION: { module: "MOD-09", chain: "bank_authorisation.submitted", series: "MOD-09-AUT" },
  DUNNING_LETTER: { module: "MOD-52", chain: "dunning_letter.submitted", series: "MOD-52-REL" },
}));
const issued = new Map();
const whenIssued = (kind, { check = async () => {}, done = async () => {} }) => issued.set(kind, { check, done });

const FIELDS = ["kind", "entity_id", "treasury_account_id", "client_id", "written_on", "content", "status", "created_by"];
const get = async (client, id, { lock = false } = {}) =>
  (await client.query(`SELECT * FROM company_letter WHERE letter_id = $1${lock ? " FOR UPDATE" : ""}`, [id])).rows[0] || null;

async function issue(client, letter, { actor = {} } = {}) {
  const { module, series } = KINDS.get(letter.kind);
  const { check, done } = issued.get(letter.kind);
  await check(client, letter);
  const { number } = await numbering.allocate(client, { moduleKey: series, entityId: letter.entity_id, date: letter.written_on });
  const row = await updateOne(client, "company_letter", "letter_id", letter.letter_id, { status: "APPROVED", doc_number: number }, "*", ["status", "doc_number"]);
  await done(client, row, { actor });
  await audit(client, {
    actorUserId: actor.user_id || null, action: `${letter.kind.toLowerCase()}.issued`, moduleKey: module,
    entityRef: rules.refOf(letter.kind, letter.letter_id), after: { doc_number: number },
  });
  return row;
}

/**
 * @param {object} about      `{ treasury_account_id }` or `{ client_id }`
 * @param {object} content    what the page prints, as the template names it
 * @param {number|null} amount  in francs, for a chain with a threshold
 */
async function write(client, { kind, entityId, about, content, amount = null, actor = {} }) {
  const { module, chain } = KINDS.get(kind);
  // Numbered in its company's own series and printed on its letterhead.
  if (!entityId) throw new AppError("NO_COMPANY", "Say which company writes this letter first.", 422);
  return atomically(client, async () => {
    // One at a time: two of them would say two things about the same account or
    // the same invoices. The index of 16115 holds it against two people at once.
    const [[column, aboutId]] = Object.entries(about);
    const last = (await latest(client, kind, column, [aboutId])).get(keyOf({ about_id: aboutId, entity_id: entityId, currency: content.currency }));
    if (last && last.status === "SUBMITTED_FOR_APPROVAL") {
      throw new AppError("LETTER_AWAITING_APPROVAL", "A letter like this one is already waiting for approval.", 409, { letter_id: last.letter_id });
    }
    const letter = await insertOne(client, "company_letter", {
      kind, entity_id: entityId, ...about, written_on: await numbering.companyToday(client, entityId),
      content: JSON.stringify(content), status: "SUBMITTED_FOR_APPROVAL", created_by: await resolveActorId(client, actor.user_id),
    }, "*", FIELDS);
    const entityRef = rules.refOf(kind, letter.letter_id);
    await audit(client, { actorUserId: actor.user_id || null, action: chain, moduleKey: module, entityRef, after: { ...about, written_on: letter.written_on } });
    const approval = await executor.start(client, { eventTypeKey: chain, entityRef, amountXaf: amount, actorUserId: actor.user_id || null });
    return approval.autoApproved ? issue(client, letter, { actor }) : letter;
  });
}

/** The letter as its page prints it. */
async function record(client, kind, id) {
  const letter = await get(client, id);
  if (!letter || letter.kind !== kind) return null;
  return {
    entity_id: letter.entity_id,
    data: { ...letter.content, number: letter.doc_number || null, date: letter.written_on, status: letter.status, draft: letter.status !== "APPROVED" },
  };
}

/** One letter at a time by whom it is to, the company it is from, and the currency it speaks of. */
const keyOf = (r) => [r.about_id, r.entity_id, r.currency].join(":");

/** The last letter of each, by `keyOf`: the one that waits, or how the last one ended. */
async function latest(client, kind, column, ids) {
  if (!ids.length) return new Map();
  if (!["client_id", "treasury_account_id"].includes(column)) throw new Error("company-letter: unknown column " + column);
  const { rows } = await client.query(
    `SELECT DISTINCT ON (${column}, entity_id, content->>'currency') letter_id, ${column} AS about_id, entity_id, content->>'currency' AS currency, doc_number, status, written_on
       FROM company_letter WHERE kind = $1 AND ${column} = ANY($2::uuid[])
      ORDER BY ${column}, entity_id, content->>'currency', created_at DESC, letter_id`, [kind, ids]);
  return new Map(rows.map((r) => [keyOf(r), r]));
}

for (const kind of KINDS.keys()) {
  const waiting = async (client, id) => {
    const letter = await get(client, id, { lock: true });
    return letter && letter.status === "SUBMITTED_FOR_APPROVAL" ? letter : null;
  };
  // `atomic`: the decision, the number, what it was written for and the signature are one.
  onApproved.register(kind.toLowerCase(), async (client, { id, actor }) => {
    const letter = await waiting(client, id);
    return letter && issue(client, letter, { actor: actor || {} });
  }, { atomic: true });
  onApproved.registerReject(kind.toLowerCase(), async (client, { id, actor }) => {
    const letter = await waiting(client, id);
    if (!letter) return null;
    const { module } = KINDS.get(kind);
    await audit(client, { actorUserId: (actor && actor.user_id) || null, action: `${kind.toLowerCase()}.rejected`, moduleKey: module, entityRef: rules.refOf(kind, id), before: { status: letter.status }, after: { status: "REJECTED" } });
    return updateOne(client, "company_letter", "letter_id", id, { status: "REJECTED" }, "*", ["status"]);
  });
}

module.exports = { KINDS, whenIssued, write, record, latest, keyOf };
