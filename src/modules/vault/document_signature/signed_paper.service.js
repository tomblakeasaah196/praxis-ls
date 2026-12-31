/**
 * The life of a signed paper (SIG-01, SIG-03, owner decision D4 of 26/12/2026).
 *
 *   assertEditable  every edit of a signable paper asks this first. Signed, or
 *                   out for signature: refused, whoever asks.
 *   end             a correction ends the version in force: its signatures and
 *                   its file show as replaced, its signing requests are
 *                   cancelled, and the next version is one more.
 *   file            when the last person has signed, the PDF is made once and
 *                   filed in the Library. Its bytes and its fingerprint are then
 *                   final: a trigger refuses a change (15950).
 *   filed           that file, for whoever shows, prints or sends the paper.
 *
 * Before this, printing a signed paper wrote a new file over the signed one and
 * gave its signatures the new file's fingerprint, so a changed order still
 * checked as "the exact file"; and a paper signed online had no file at all.
 */
"use strict";

const { atomically, afterCommit } = require("../../../shared/db/tx");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");
const { AppError } = require("../../../utils/errors");
const storage = require("../../../services/storage.service");
const canonical = require("../../../services/signatures/canonical");
const rules = require("../../../services/signatures/paper-rules");
const sigRepo = require("./document_signature.repo");
const repo = require("./signed_paper.repo");
const events = require("./document_signature.events");

const hasBytes = (row) => Boolean(row && row.storage_path && !row.storage_path.startsWith("pending://"));

/**
 * Refuse to change a paper that is signed or out for signature.
 *
 * @param {boolean} [signedOnPaper]  its record keeps a scan signed by hand, which no signature row knows.
 */
async function assertEditable(client, docType, recordId, { signedOnPaper = false } = {}) {
  const now = await repo.held(client, rules.refOf(docType, recordId));
  const signed = now.signed || Boolean(signedOnPaper);
  if (signed || now.asked) throw rules.refusal(docType, { signed });
}

/** Refuse to sign a draft: it still changes, and it carries no check code (D5). Nor a paper past whoever approves it. */
async function assertIssued(client, docType, recordId, doc) {
  const no = require("./fact-papers").refusal(doc && doc.approval);
  if (no) throw no;
  rules.assertIssued(docType, { draft: await repo.isDraft(client, rules.ruleOf(docType), recordId), number: doc && doc.number });
}

/**
 * The last word before a signature, or a request for one, is written: in that
 * transaction, one at a time with whoever corrects or files this paper.
 *
 * What is signed was read a moment earlier. A correction saved in between would
 * leave a signature on the new draft: a paper nobody can change, because it is
 * signed, nor correct, because it is a draft.
 *
 * A caller that holds the paper's record takes that row first and this lock
 * after, as a correction does.
 *
 * @param {string} hash  the contents it is about to be signed on (canonical.build).
 */
async function assertUnmoved(client, { entityRef, docType, hash }) {
  await repo.lock(client, entityRef);
  const { recordId } = rules.split(entityRef);
  const { loadDoc } = require("./document_signature.service");
  const now = await loadDoc(client, { docType, entityRef });
  await assertIssued(client, docType, recordId, now);
  if (canonical.build(docType, now).hash !== hash) {
    throw new AppError("PAPER_CHANGED", "This paper was changed a moment ago. Open it again and read it first.", 409);
  }
}

/** Was this copy printed for a version that a correction has ended since? */
const printedBefore = (client, copy) => repo.endedSince(client, copy.entity_ref, copy.created_at);

/** The same last word for a copy signed by hand, whose scan has come back: a correction does not call back what was printed. */
async function assertCopyInForce(client, copy) {
  await repo.lock(client, copy.entity_ref);
  if (await printedBefore(client, copy)) {
    throw new AppError("COPY_OUT_OF_DATE", "This copy was printed before the paper was corrected. Print the new version and have that one signed.", 409);
  }
  const { recordId } = rules.split(copy.entity_ref);
  rules.assertIssued(copy.doc_type, { draft: await repo.isDraft(client, rules.ruleOf(copy.doc_type), recordId), number: true });
}

const isSigned = async (client, entityRef) => (await repo.held(client, entityRef)).signed;

/** Made under this version's rule (canonical.js), so its file is made in passing. */
const whole = (sig) => sig.payload_version >= canonical.currentVersion(sig.doc_type);

async function read(client, docType, recordId) {
  const rule = rules.ruleOf(docType);
  const entityRef = rules.refOf(docType, recordId);
  const signatures = rule ? await repo.signatures(client, entityRef) : [];
  if (!signatures.length) return { entityRef, signatures, file: null, stands: "UNSIGNED" };
  const [now, reached, inForce] = [
    await repo.held(client, entityRef), await repo.reached(client, rule, recordId), await repo.fileOf(client, entityRef),
  ];
  return { entityRef, signatures, file: inForce, stands: rules.standing(docType, { signatures, asked: now.asked, reached, file: inForce, whole }) };
}

/**
 * Is what was stored before signed files were kept the file these signatures
 * were given? Then it is filed as it is, never made again. Printed before the
 * last of them signed, it is not: a signature used to take the fingerprint of
 * the file it found.
 */
function asSigned({ signatures, file: stored }) {
  const online = signatures.filter((s) => s.assurance_level !== "WET");
  return hasBytes(stored) && Boolean(stored.content_hash) && online.length > 0
    && online.every((s) => s.artifact_hash === stored.content_hash)
    && signatures.every((s) => new Date(s.signed_at) <= new Date(stored.updated_at));
}

/** Does the paper still say what each of them signed? */
async function unchanged(client, docType, recordId, signatures) {
  const { loadRecord } = require("../../documents/template/template.service");
  const rec = await loadRecord(client, docType, recordId);
  return Boolean(rec) && signatures.every((s) => canonical.stands(s, rec.data));
}

/**
 * What `file` would find: where the paper stands, CHANGED when it is ready but
 * no longer says what was signed, and `keep` when the print it already has is
 * the one its signatures were given. Reads only.
 */
async function examine(client, { docType, recordId, old = false }) {
  const now = await read(client, docType, recordId);
  if (now.stands !== "READY" && !(old && now.stands === "OLD")) return { ...now, ready: false, keep: false };
  if (!(await unchanged(client, docType, recordId, now.signatures))) return { ...now, stands: "CHANGED", ready: false, keep: false };
  return { ...now, ready: true, keep: asSigned(now) };
}

/**
 * The language a paper signed by somebody outside is filed in: the one they were
 * asked in, and so the one they read (signature_request.language.js). It was
 * filed in the company's own, so a client who signed a transit order in English
 * was sent back a French one. Null when only our own people signed it: it then
 * prints as the company set it.
 */
async function languageOf(client, { docType, recordId }) {
  const entityRef = rules.refOf(docType, recordId);
  const party = await repo.signedBy(client, entityRef);
  if (!party && !(await repo.signatures(client, entityRef)).some((s) => s.party === "EXTERNAL")) return null;
  return require("../signature_request/signature_request.language").languageFor(client, { docType, entityRef, party });
}

/**
 * The signed file: filed now when the last person has signed and it is not yet.
 *
 * Can be run again: a paper already filed answers with the file it has.
 *
 * @param {boolean} [old]  also a paper signed before signed files were kept.
 * @returns {Promise<{ stands: string, file: object|null }>} `stands` as in
 *   paper-rules.standing, and CHANGED for a paper that no longer says what was
 *   signed: it has no signed file to give, and none is invented for it.
 */
async function file(client, { docType, recordId, origin = null, env = "live", actor = {}, old = false }) {
  const before = await examine(client, { docType, recordId, old });
  if (before.stands === "CHANGED") {
    logger.warn({ entity_ref: before.entityRef }, "a signed paper no longer says what was signed: its signed file is not made");
  }
  if (!before.ready) return { stands: before.stands, file: before.stands === "FILED" ? before.file : null };

  const { keep } = before;
  let made = null;
  if (!keep) {
    // Drawn and stored before the lock is taken: it takes a second or two.
    const { drawPdf } = require("../../documents/template/template.service");
    const pdf = require("../../../services/pdf.service");
    const buffer = await drawPdf(client, { docType, recordId, origin, env, language: await languageOf(client, { docType, recordId }) });
    const stored = await storage.put(buffer, { key: `documents/${docType}/${recordId}-signed-${Date.now()}.pdf`, contentType: "application/pdf" });
    made = { storagePath: stored.key, contentHash: pdf.contentHash(buffer) };
  }

  const sealed = await atomically(client, async () => {
    await repo.lock(client, before.entityRef);
    const now = await read(client, docType, recordId);
    if (now.stands === "FILED") return now.file;
    // Somebody signed, or withdrew, while it was being drawn: not this file.
    if (now.signatures.map((s) => s.signature_id).join() !== before.signatures.map((s) => s.signature_id).join()) return null;
    const row = await put(client, { docType, now, keep, made });
    await repo.nameFile(client, now.signatures.filter((s) => s.assurance_level !== "WET").map((s) => s.signature_id),
      { docId: row.doc_id, contentHash: row.content_hash });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.FILED, moduleKey: events.MODULE, entityRef: before.entityRef,
      after: { doc_id: row.doc_id, content_hash: row.content_hash, signatures: now.signatures.length },
    });
    return row;
  });
  if (!sealed) return file(client, { docType, recordId, origin, env, actor, old });
  return { stands: "FILED", file: sealed };
}

/** The Library row that holds the signed file: the paper's own, or a new one after an earlier signed file. */
async function put(client, { docType, now, keep, made }) {
  if (keep) return repo.seal(client, now.file.doc_id);
  if (now.file && !now.file.sealed_at) return repo.seal(client, now.file.doc_id, made);
  // One more person signed after it was filed: a new file, and the first one stays as it was.
  if (now.file) await repo.retire(client, now.file.doc_id);
  const vault = require("../document_vault/document_vault.service");
  const row = await vault.capture(client, { entityRef: now.entityRef, docType, ...made, status: "VERIFIED" });
  return repo.seal(client, row.doc_id);
}

/**
 * The bytes everybody is shown, prints and sends: the signed file, or null when
 * the paper has none and is drawn from its record as before.
 *
 * A paper signed before signed files were kept, and not changed since it was
 * printed, answers with that print: drawing it again would put today's page
 * under yesterday's signatures.
 */
async function filed(client, { docType, recordId, origin = null, env = "live", actor = {} }) {
  if (!recordId || !rules.ruleOf(docType)) return null;
  const made = await file(client, { docType, recordId, origin, env, actor });
  const { stands } = made;
  let row = made.file;
  if (stands === "OLD" || stands === "WAITING") {
    const now = await read(client, docType, recordId);
    // WAITING: filed with the signatures it has, and one more person is asked.
    if (stands === "OLD" ? asSigned(now) : now.file && now.file.sealed_at) row = now.file;
  }
  if (!row) return null;
  return {
    doc_id: row.doc_id, key: row.storage_path, content_hash: row.content_hash, buffer: await storage.get(row.storage_path),
    language: await languageOf(client, { docType, recordId }),
  };
}

/**
 * File it once what this connection is writing is saved. In the worker, so the
 * person who signed does not wait for a PDF; here when the queue cannot take it.
 */
function fileSoon(client, entityRef) {
  const registry = require("../../../services/tenant/registry.service");
  const { docType, recordId } = rules.split(entityRef);
  if (!rules.ruleOf(docType)) return Promise.resolve();
  let tenantId = null;
  try {
    tenantId = registry.tenantIdOf(client);
  } catch {
    // @silent:parse a connection that names no company (a test double) files nothing
  }
  if (!tenantId) return Promise.resolve();
  // Read off the connection NOW: it may serve another company by the time this runs.
  const env = client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live";
  return afterCommit(client, async () => {
    const tenantMeta = await registry.resolveById(tenantId);
    if (!tenantMeta) return;
    try {
      await require("../../../jobs/queue-producer").enqueue("pdf", "document", { tenantMeta, env, docType, recordId });
    } catch (err) {
      logger.warn({ err: err && err.message, entity_ref: entityRef }, "the signed file could not be queued; it is made here");
      const { originForSlug } = require("../../../services/signatures/verify-link");
      await registry.withTenantConnection(tenantMeta, env, (c) => file(c, { docType, recordId, env, origin: originForSlug(tenantMeta.slug) }));
    }
  });
}

/**
 * A correction ends the version in force (D4). In the caller's transaction, so
 * the paper opens and its signatures close together or not at all.
 *
 * With nobody's signature on it there is no version to end: the signing
 * requests are cancelled, and it stays the version it is. Nor when it comes back
 * before its last approver signed (paper-rules `approval`): the seals of its
 * steps are replaced, and there is nothing to call "Version 2" of.
 *
 * @param {boolean} [approved]  the caller knows it was approved, whatever became of that signature.
 * @param {number|null} [nextVersion]  the version the next one prints, when the paper numbers its own (paper-rules
 *   `says`): the check page names that one. Null when it prints none.
 * @param {string} [nextRef]  the record that replaces it, when it is another one.
 * @param {string} [scan]  the scan signed by hand that its record keeps, which no signature row knows: it is what this version leaves behind.
 * @returns {Promise<{ version: number, signature_ids: string[] }>} the version now in force.
 */
async function end(client, { entityRef, nextRef = entityRef, reason, actor = {}, scan = null, approved = false, nextVersion = undefined }) {
  return atomically(client, async () => {
    await repo.lock(client, entityRef);
    const { docType, recordId } = rules.split(entityRef);
    const requests = require("../signature_request/signature_request.service");
    for (const id of await repo.openRequests(client, entityRef)) await requests.voidRequest(client, { id, reason, actor });

    const { signatures } = await read(client, docType, recordId);
    const from = await repo.version(client, entityRef);

    // The file it leaves behind, kept as it was signed.
    const row = await repo.fileOf(client, entityRef);
    if (row && !row.sealed_at && asSigned({ signatures, file: row })) await repo.seal(client, row.doc_id);
    const left = row && (row.sealed_at || asSigned({ signatures, file: row })) ? row.doc_id : null;
    // A link sent for signature still opens this very file, signed or not: the
    // draft that follows is never written over what its reader was shown.
    if (left || (row && (await repo.wasSent(client, row.doc_id)))) await repo.retire(client, row.doc_id);
    if (!signatures.length && !scan) return { version: from, signature_ids: [] };

    const actorUserId = await resolveActorId(client, actor.user_id);
    const counted = Boolean(scan || approved || rules.wasApproved(docType, signatures));
    const version = counted ? from + 1 : from;
    const ids = await sigRepo.supersedeLive(client, { entityRef, actorUserId, reason, replaced: true, replacedBy: !counted ? null : nextVersion === undefined ? version : nextVersion });
    if (counted) {
      await repo.endVersion(client, {
        entity_ref: entityRef, doc_type: docType, version_no: from, next_ref: nextRef, reason: reason || null, replaced_by: actorUserId, doc_id: scan || left,
      });
    }
    await emitEvent(client, {
      eventTypeKey: events.REPLACED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null,
      payload: { signature_ids: ids, version, next_ref: nextRef, reason },
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.REPLACED, moduleKey: events.MODULE, entityRef,
      before: { version: from }, after: { version, next_ref: nextRef, reason, signature_ids: ids, doc_id: scan || left },
    });
    return { version, signature_ids: ids };
  });
}

/**
 * Its signatures no longer stand and nothing replaces it: a payroll run that was
 * cancelled, an advance that was refused. The check page says "withdrawn".
 */
async function withdraw(client, { entityRef, reason, actor = {} }) {
  return atomically(client, async () => {
    await repo.lock(client, entityRef);
    const actorUserId = await resolveActorId(client, actor.user_id);
    const ids = await sigRepo.supersedeLive(client, { entityRef, actorUserId, reason });
    // Its signed file, and the one a signing link shows, stay as they were read:
    // what comes next is printed beside them, never over them.
    const row = await repo.fileOf(client, entityRef);
    if (row && (row.sealed_at || (await repo.wasSent(client, row.doc_id)))) await repo.retire(client, row.doc_id);
    if (!ids.length) return ids;
    await emitEvent(client, {
      eventTypeKey: events.REVOKED, moduleKey: events.MODULE, entityRef,
      actorUserId: actor.user_id || null, payload: { signature_ids: ids, reason },
    });
    return ids;
  });
}

/**
 * One signature was withdrawn, or disowned by its signer: the signed file that
 * carries it is no longer the paper's. The next print files it again with those
 * that still stand.
 */
async function oneWithdrawn(client, entityRef) {
  const row = await repo.fileOf(client, entityRef);
  if (!row || !row.sealed_at) return;
  await repo.retire(client, row.doc_id);
  await repo.unname(client, entityRef);
}

/**
 * Was this signature given before signed files were kept, on a paper that waits
 * for nobody? Its file is made by scripts/ops/file-signed-papers.js, if ever.
 */
async function signedBefore(client, sig) {
  if (whole(sig)) return false;
  const { docType, recordId } = rules.split(sig.entity_ref);
  return (await read(client, docType, recordId)).stands === "OLD";
}

/** What the paper's own screen says about it: the version, whether it is locked, and the way to correct it. */
async function facts(client, docType, recordId, { signedOnPaper = false } = {}) {
  const entityRef = rules.refOf(docType, recordId);
  const [now, version, earlier] = [await repo.held(client, entityRef), await repo.version(client, entityRef), await repo.earlier(client, entityRef)];
  const signed = now.signed || Boolean(signedOnPaper);
  return { signed, asked: now.asked, locked: signed || now.asked, version, door: rules.doorOf(docType), earlier };
}

module.exports = { assertEditable, assertIssued, assertUnmoved, assertCopyInForce, printedBefore, isSigned, lock: repo.lock, languageOf, file, filed, fileSoon, end, withdraw, oneWithdrawn, signedBefore, facts, examine };
