/**
 * The copy signed by hand that its signer sends back from the signing page
 * (SIG-27, owner, 31/12/2026).
 *
 * Before this the page said "reply to the email you received": the scan reached
 * a mailbox, somebody had to save it, open the paper and record it.
 *
 *   receive   their files are kept on the paper and on its file, and the people
 *             on it are told. Nothing is signed: nobody has looked at them yet.
 *   confirm   one of us has: the paper is signed in the name of the person the
 *             link was sent to, exactly as when staff match a scan by its code.
 *   refuse    the wrong page, or a stamp is missing. The signer is told why,
 *             with a new link, and sends another.
 *
 * Which printed copy it is needs no code read off the picture: the link says.
 * That is also why a picture is never confirmed by itself: the code they typed
 * proves who sent it, and not what is on it.
 */
"use strict";

const repo = require("./signature_wet.repo");
const events = require("./signature_wet.events");
const wet = require("./signature_wet.service");
const requestRepo = require("../signature_request/signature_request.repo");
const vaultService = require("../document_vault/document_vault.service");
const recordLabel = require("../../../shared/notifications/record-label");
const { peopleOn } = require("../../../shared/notifications/paper-people");
const { atomically } = require("../../../shared/db/tx");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");
const { AppError } = require("../../../utils/errors");

/** A photo per page, and room to send them again. The page says ten megabytes as well. */
const MAX_WAITING = 10;
const MAX_BYTES = 10 * 1024 * 1024;
const WAITS = ["SENT", "PARTIALLY_SIGNED"];

const envOf = (client) => (client && client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live");

/** One file of the copy, kept. The caller has checked the link, that they chose paper, and who sends it (`by`, proved by `proof`). */
async function receive(client, { job, party, request, file, slug, by, proof }) {
  const waiting = await repo.waitingCopies(client, job.print_job_id);
  if (waiting.length >= MAX_WAITING) {
    throw new AppError("COPY_FULL", "We already have your signed copy, and are checking it.", 409);
  }
  const doc = await vaultService.createDocument(client, {
    file, slug, actor: {}, outsider: true,
    entityRef: job.entity_ref, dossierId: await repo.fileOfPaper(client, job.entity_ref), docType: `${job.doc_type}_SIGNED`,
    originalName: file.originalname || null,
    // Nobody has looked at it yet, as for every file a client sends (14150).
    status: "PENDING",
    maxBytes: MAX_BYTES, allowedTypes: wet.UPLOAD_TYPES, sniff: true, exact: true,
  });
  const row = await repo.insertIngest(client, {
    source: "UPLOAD", source_ref: repo.fromSigner(party.party_id), document_vault_id: doc.doc_id,
    print_job_id: job.print_job_id, match_status: "REVIEW",
  });
  await repo.transitionJob(client, job.print_job_id, "REVIEW", ["ISSUED", "PRINTED"], { scan_vault_id: doc.doc_id });
  await emitEvent(client, {
    eventTypeKey: events.SCANNED_RETURNED, moduleKey: events.MODULE, entityRef: job.entity_ref, actorUserId: null,
    payload: { ingest_id: row.ingest_id, request_id: request.request_id, party_id: party.party_id, from_signer: true },
  });
  await audit(client, {
    actorUserId: null, outsider: true, action: events.SCANNED_RETURNED, moduleKey: events.MODULE, entityRef: job.entity_ref,
    after: { ingest_id: row.ingest_id, doc_id: doc.doc_id, request_id: request.request_id, party_id: party.party_id, sent_by: by.full_name, ...proof },
  });
  // The pages of one copy are one piece of news.
  if (!waiting.length) await tellPeople(client, { row, by, request });
  return row;
}

/**
 * Whoever is waiting for it: the sender, the officer of the file, the client's
 * salesperson (SIG-25). A paper of no client, a contract of employment say, is
 * the business of whoever asked for the signature, and of nobody else.
 * Never thrown: their copy is here, told or not.
 */
async function tellPeople(client, { row, by, request }) {
  const { isolated } = require("../../hr/payroll/payslip.seal");
  try {
    await isolated(client, async () => {
      const [prefix, id] = String(request.entity_ref).split(":");
      const onIt = await peopleOn(client, { prefix, id, requestId: request.request_id });
      const people = onIt.length ? onIt : [request.created_by].filter(Boolean);
      const paper = recordLabel.describe(await recordLabel.resolve(client, request.entity_ref)) || null;
      const { notify } = require("../../notification/notification.service");
      for (const userId of people) {
        await notify(client, {
          userId, eventTypeKey: events.SCANNED_RETURNED, category: "clients", entityRef: request.entity_ref,
          title: `${by.full_name} sent back the signed copy${paper ? `: ${paper}` : ""}`,
          body: "Check it, then confirm it on the document.",
          about: { person: by.full_name },
          dedupeKey: `${events.SCANNED_RETURNED}:${row.ingest_id}:${userId}`,
          ctx: { env: envOf(client) },
        });
      }
    });
  } catch (err) {
    logger.warn({ err: err && err.message, request_id: request.request_id }, "nobody could be told that the signed copy is back");
  }
}

/** The files of this copy that nobody has answered yet, with the paper and the person they are for. */
async function waitingFor(client, ingestId) {
  const row = await repo.getIngest(client, ingestId);
  const partyId = repo.signerOf(row);
  // A scan staff brought in is matched by its code (`bind`), never here.
  if (!partyId) throw new AppError("NOT_FOUND", "This signed copy was not found.", 404);
  await repo.lockJob(client, row.print_job_id);
  const files = await repo.waitingCopies(client, row.print_job_id);
  if (!files.some((f) => f.ingest_id === ingestId)) {
    throw new AppError("COPY_ANSWERED", "This signed copy has already been answered. Open the document again.", 409);
  }
  const job = await repo.getJob(client, row.print_job_id);
  const request = await requestRepo.getRequest(client, job.request_id);
  if (!request || !WAITS.includes(request.status)) {
    throw new AppError("REQUEST_CLOSED", "This request to sign is closed, so its copy can no longer be answered.", 409, { status: request && request.status });
  }
  return { files, job, request, party: await requestRepo.getParty(client, partyId) };
}

/** Every file of the copy gets the same answer. */
async function answer(client, { files, status, notes = null, vault, actor }) {
  for (const f of files) {
    await repo.updateIngest(client, f.ingest_id, { match_status: status, match_notes: notes, processed_at: new Date() });
  }
  await repo.reviewFiles(client, files.map((f) => f.document_vault_id), { status: vault, by: await resolveActorId(client, actor.user_id) });
}

/**
 * We have looked, and it is signed. `comments`: what they wrote by hand on it,
 * for a paper that prints it (a delivery note's reservations).
 */
async function confirm(client, { ingestId, comments = null, actor = {} }) {
  const { files, job } = await waitingFor(client, ingestId);
  // The first page is the signature's file; the others stay beside it.
  const done = await wet.bind(client, {
    ingestId: files[0].ingest_id, printJobId: job.print_job_id, comments, actor,
    notes: "Sent back by the signer from the signing page, and confirmed by us.",
  });
  await atomically(client, () => answer(client, { files, status: "MANUAL", vault: "VERIFIED", actor }));
  return { confirmed: true, signature_id: done.signature_id };
}

/** We cannot use it. They read why, on their page and by email, and send another. */
async function refuse(client, { ingestId, reason, actor = {} }) {
  const { files, job, request, party } = await waitingFor(client, ingestId);
  await atomically(client, async () => {
    await answer(client, { files, status: "REJECTED", notes: reason, vault: "REJECTED", actor });
    // The copy they printed is still the right one: it is only awaited again.
    await repo.transitionJob(client, job.print_job_id, "PRINTED", ["REVIEW"]);
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.COPY_REFUSED, moduleKey: events.MODULE, entityRef: job.entity_ref,
      after: { request_id: request.request_id, party_id: party.party_id, reason },
    });
  });
  return { refused: true, emailed: await tellSigner(client, { party, request, reason }) };
}

/** Their link was emailed once and is not kept, so this email carries a new one, as a reminder does. */
async function tellSigner(client, { party, request, reason }) {
  const mail = require("../signature_request/signature_request.mail");
  const { settle } = require("../signature_request/signature_request.language");
  const { signUrl } = require("../../../services/signatures/sign-link");
  try {
    const minted = await require("../signature_request/signature_request.service")
      .remintSignToken(client, { partyId: party.party_id, expiresAt: party.sign_expires_at });
    if (!minted) return false;
    const env = envOf(client);
    const { language } = await settle(client, { docType: request.doc_type, entityRef: request.entity_ref, party });
    const from = await mail.senderOf(client, request.entity_ref);
    const { subject, html, text } = mail.copyRefusedEmail({
      party, request, reason, language, url: await signUrl(client, minted.token, { env }),
      tenantName: from.company, brand: from.brand, docNumber: from.number, theirs: from.theirs,
    });
    await mail.send(client, { to: party.email, subject, html, text, entityRef: request.entity_ref, sendPoint: "signature.copy_refused", env, entityId: from.entityId });
    return true;
  } catch (err) {
    logger.warn({ err: err && err.message, request_id: request.request_id }, "the signer could not be emailed that their copy was refused");
    return false;
  }
}

/** Where the copy stands for its signer: with us, or refused and why. Null when they have sent none. */
async function standing(client, partyId) {
  const last = await repo.lastCopy(client, partyId);
  if (last && last.match_status === "REVIEW") return { state: "RECEIVED", at: last.created_at };
  return last && last.match_status === "REJECTED" ? { state: "REFUSED", at: last.processed_at, reason: last.match_notes } : null;
}

/** They signed online after all: the copy waits for nobody. */
async function putAway(client, partyId) {
  const job = await repo.openJobForParty(client, partyId);
  if (!job) return;
  await repo.transitionJob(client, job.print_job_id, "VOIDED", ["ISSUED", "PRINTED", "REVIEW"]);
  const files = await repo.waitingCopies(client, job.print_job_id);
  if (files.length) await answer(client, { files, status: "REJECTED", notes: "They signed online instead.", vault: "ARCHIVED", actor: {} });
}

module.exports = { receive, confirm, refuse, standing, putAway, MAX_BYTES };
