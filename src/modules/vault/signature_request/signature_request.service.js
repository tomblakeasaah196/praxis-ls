/**
 * Signature requests (MOD-64) — the chain.
 * doc/SIGNATURE_ENGINEERING_GUIDE.md §6.
 *
 * ══════════════════════════════════════════════════════════════════════════
 * THE FOUR RULES A REVIEWER SHOULD REJECT A PR OVER
 *
 * 1. THE PAYLOAD IS SNAPSHOTTED, AND EVERY SIGNING ACT RE-COMPARES (§1.3(a)).
 *    Party A signs an invoice for 1 607 900. Somebody edits a line. Party B
 *    must NOT be able to countersign 1 812 400 while believing they agreed to
 *    what A did. On mismatch: 409 DOCUMENT_AMENDED, the request moves to
 *    AMENDED, every pending party is barred, every signed party is notified,
 *    and a compliance flag is raised. Reissuing mints a NEW request — a
 *    reopened one is indistinguishable from "the figures moved while nobody
 *    was looking".
 *
 * 2. THE ISSUER SIGNS BEFORE DISPATCH, NOT AFTER (§6.6). `dispatch` refuses
 *    with 409 ISSUER_NOT_SIGNED while an ISSUER party at sequence 1 is still
 *    pending. A counterparty must never receive a link to countersign a
 *    document the issuing company has not signed — that is how a document goes
 *    out attested by nobody.
 *
 * 3. A SIGNER NEVER SUPPLIES AN ADDRESS (§6.3, Q7 = C is forbidden). There is
 *    no code path here that takes an email from a signing-page body. A signer
 *    states their NAME and ROLE; the address was put on file by the tenant, or
 *    typed by a tenant user who is named in the record.
 *
 * 4. AT MOST ONE OVERRIDE PER REQUEST, AND THE DATABASE IS WHAT SAYS SO. The
 *    validator gives the friendly error; `uq_sigparty_one_override` is what
 *    makes the rule true when a future import path forgets to ask.
 * ══════════════════════════════════════════════════════════════════════════
 */
"use strict";

const repo = require("./signature_request.repo");
const events = require("./signature_request.events");
const sigRepo = require("../document_signature/document_signature.repo");
const sigService = require("../document_signature/document_signature.service");
const canonical = require("../../../services/signatures/canonical");
const tokens = require("../../../services/signatures/tokens");
const presets = require("../../../services/signatures/presets");
const otpService = require("../../../services/signatures/otp");
const { signaturePolicyFor } = require("../document_vault/document_vault.types");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { getSetting } = require("../../../shared/config/settings");
const certificate = require("../../../services/signatures/certificate");
const verifyLink = require("../../../services/signatures/verify-link");
const signatories = require("../../master/party_signatory/party_signatory.service");
const recordLabel = require("../../../shared/notifications/record-label");
const { moduleKeyForDocType, alsoReadDocType } = require("../document_vault/document_vault.types");
const paperLanguage = require("../../../services/documents/paper-language");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

/** How long a signing link lives when the sender does not say. */
const DEFAULT_EXPIRY_DAYS = 14;

const lang = (v) => (String(v || "").toLowerCase().startsWith("fr") ? "fr" : "en");

// ───────────────────────────────────────────────────────────────────────────
// Funnel level 3 — the sender's two booleans (§1.5(a), Q16)
// ───────────────────────────────────────────────────────────────────────────

/**
 * Resolve what the sender may narrow the tenant menu to.
 *
 * The sender gets ONE BOOLEAN, not a menu. §1.5(a): every digital card is
 * AES_OTP, so STAMP and DRAWN differ in APPEARANCE and never in legal weight —
 * a sender picking between them is choosing a look on the signer's behalf,
 * which is precisely the choice the signer was meant to make. The only sender
 * decision that changes the EVIDENCE is whether paper is acceptable.
 *
 * Stored RESOLVED rather than as the boolean: the boolean is an input, and
 * storing an input means re-deriving the answer at every read against a tenant
 * menu that may have changed underneath it.
 */
async function resolveAllowedPresets(client, { docType, allowPaper = true, language = "en" }) {
  const menu = await presets.resolveMenu(client, { docType, language });
  let codes = menu.cards.map((c) => c.preset_code);

  if (!allowPaper) codes = codes.filter((c) => c !== "PRINT_SIGN");

  if (!codes.length) {
    throw new AppError(
      "EMPTY_SIGNATURE_MENU",
      "No signature method is available for this document with the options chosen.",
      422,
      { doc_type: docType },
    );
  }
  return codes;
}

// ───────────────────────────────────────────────────────────────────────────
// Creating a request
// ───────────────────────────────────────────────────────────────────────────

/** The language this person is asked in: the one rule (signature_request.language.js). */
const languageOf = (client, request, party) =>
  require("./signature_request.language").languageFor(client, { docType: request.doc_type, entityRef: request.entity_ref, party });

/**
 * Create a chain over a document.
 *
 * `parties` arrive ordered. Each is either ON_FILE — pulled from the tenant's
 * own records, carrying a source_ref naming the row — or the ONE override,
 * which must name the user who authorised it and why.
 *
 * What a client or a lead signs is signed by somebody they were listed for
 * (SIG-23): a request nobody could sign is refused until one is named, in
 * `signatory`, and so is one that asks somebody who is not on that list. A paper
 * emailed to a contact says itself who may sign it (`anyoneListed`): the contact
 * may be the one who passes it on. A caller whose paper has left already says itself whether it is
 * held to the rule (`requiresSignatory`), because there is no window to ask in.
 */
async function create(client, opts) {
  const {
    entityRef, docType, parties = [], message = null,
    allowPaper = true, expiresInDays = DEFAULT_EXPIRY_DAYS,
    actor = {}, doc = null, language = "en", signatory = null, requiresSignatory = null, anyoneListed = false,
  } = opts;

  if (!entityRef) throw new AppError("NO_ENTITY_REF", "entity_ref is required", 422);
  if (!docType) throw new AppError("NO_DOC_TYPE", "doc_type is required", 422);
  if (!actor.user_id) throw new AppError("NO_ACTOR", "An authenticated user is required", 401);
  if (!parties.length) throw new AppError("NO_PARTIES", "A signature request needs at least one signatory", 422);

  const ceiling = signaturePolicyFor(docType);
  if (!ceiling.signable) {
    throw new AppError("NOT_SIGNABLE", `'${docType}' cannot be signed.`, 422, { doc_type: docType });
  }

  // Rule 1's snapshot. Taken from the SAME shape the templates render from, so
  // the hash covers what is on the page a person will sign.
  const liveDoc = await sigService.loadDoc(client, { docType, entityRef, doc });
  await require("../document_signature/signed_paper.service").assertIssued(client, docType, recordIdOf(entityRef), liveDoc);
  const { payload, hash, version } = canonical.build(docType, liveDoc);

  const askedIn = [];
  for (const p of parties) askedIn.push(await languageOf(client, { doc_type: docType, entity_ref: entityRef }, p));
  const allowedPresets = await resolveAllowedPresets(client, {
    docType, allowPaper, language,
  });

  // The friendly half of rule 4. `uq_sigparty_one_override` is the half that
  // is true whatever calls this.
  const overrides = parties.filter((p) => p.source === "OVERRIDE");
  if (overrides.length > 1) {
    throw new AppError(
      "TOO_MANY_OVERRIDES",
      "Only one signatory may be entered by hand. Everyone else must come from your records.",
      422,
      { count: overrides.length },
    );
  }

  /*
   * `created_by` is REFERENCES app_user(user_id), and identity lives in the
   * LIVE schema. A request created in SANDBOX would otherwise raise 23503 for
   * a user who is perfectly real — the row just is not in that schema. DATA 2.4,
   * and scripts/check-actor-fk-guard.js is the gate.
   *
   * Degrading to NULL is not an option here: `created_by` is NOT NULL, because
   * a signing chain nobody created is not a record anyone can act on. So the
   * resolution is asserted instead, and a sandbox that cannot see the user
   * fails with a sentence rather than a constraint name.
   */
  const createdBy = await resolveActorId(client, actor.user_id);
  if (!createdBy) {
    throw new AppError(
      "NO_ACTOR",
      "The signing user could not be resolved in this environment.",
      401,
      { user_id: actor.user_id },
    );
  }

  // One of ours who has already signed these very contents is not asked twice,
  // and a request that leaves nobody to ask is not made: it could only answer
  // "every party has already been sent their link", for ever.
  const already = [];
  for (const p of parties) {
    const ourUser = p.party_kind === "ISSUER" ? userIdOf(p.source_ref) : null;
    const ours = ourUser ? await repo.ourSignatures(client, { entityRef, userId: ourUser }) : [];
    already.push(ours.find((s) => canonical.stands(s, liveDoc)) || null);
  }
  if (already.every(Boolean)) {
    throw new AppError("ALREADY_SIGNED", parties.length === 1
      ? `${parties[0].full_name} has already signed this version.`
      : "Everybody you chose has already signed this version.", 409);
  }

  let seq = 0;
  const theirs = parties.filter((p) => p.party_kind === "COUNTERPARTY");
  const request = await atomically(client, async () => {
    const listed = requiresSignatory === null && theirs.length
      ? Boolean(await signatories.ensure(client, { docType, entityRef, named: signatory, signers: anyoneListed ? [] : theirs, actor }))
      : requiresSignatory === true;
    await require("../document_signature/signed_paper.service").assertUnmoved(client, { entityRef, docType, hash });
    const made = await repo.insertRequest(client, {
      entity_ref: entityRef,
      doc_type: docType,
      payload_version: version,
      content_hash: hash,
      content_payload: JSON.stringify(payload),
      allowed_presets: allowedPresets,
      requires_signatory: listed,
      status: "DRAFT",
      message,
      expires_at: expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000) : null,
      created_by: createdBy,
    });

    for (const p of parties) {
      seq += 1;
      const signedAlready = already[seq - 1];
      await repo.insertParty(client, {
        request_id: made.request_id,
        sequence_no: seq,
        party_kind: p.party_kind,
        source: p.source,
        source_ref: p.source === "ON_FILE" ? p.source_ref || null : null,
        // Rule 3's other half: an override is ATTRIBUTED. The certificate prints
        // who stood behind the address and why, so a reader can weigh it.
        override_by_user_id: p.source === "OVERRIDE" ? actor.user_id : null,
        override_reason: p.source === "OVERRIDE" ? p.override_reason : null,
        full_name: p.full_name,
        party_role: p.party_role || null,
        email: p.email,
        language: askedIn[seq - 1],
        allowed_presets: allowedPresets,
        status: signedAlready ? "SIGNED" : "PENDING",
        ...(signedAlready ? { settled_at: signedAlready.signed_at } : {}),
      });
    }
    return made;
  });

  await emitEvent(client, {
    eventTypeKey: events.REQUESTED, moduleKey: events.MODULE, entityRef,
    actorUserId: actor.user_id,
    payload: { request_id: request.request_id, doc_type: docType, parties: seq },
  });
  await audit(client, {
    actorUserId: actor.user_id, action: events.REQUESTED, moduleKey: events.MODULE, entityRef,
    after: { request_id: request.request_id, content_hash: hash, allowed_presets: allowedPresets, parties: seq },
  });
  // Nobody of ours is emailed a link, so a colleague who signs first hears of it here.
  const first = await repo.nextPendingParty(client, request.request_id);
  if (first) await tellColleague(client, { request, next: first, askedBy: actor.user_id });

  return get(client, request.request_id, { language });
}

// ───────────────────────────────────────────────────────────────────────────
// Reading
// ───────────────────────────────────────────────────────────────────────────

/** A party, as a tenant user may see it. The token never appears. */
function presentParty(p, language) {
  return {
    party_id: p.party_id,
    sequence_no: p.sequence_no,
    party_kind: p.party_kind,
    source: p.source,
    // §6.3: the reader gets to weigh an override; the system does not pretend
    // the two kinds of address are identical.
    source_words: p.source === "ON_FILE"
      ? (language === "en" ? "Address on file" : "Adresse au dossier")
      : (language === "en" ? "Address entered by a colleague" : "Adresse saisie par un collègue"),
    override_reason: p.override_reason || null,
    full_name: p.full_name,
    party_role: p.party_role,
    email: p.email,
    status: p.status,
    decline_reason: p.decline_reason || null,
    sent_at: p.sent_at,
    viewed_at: p.viewed_at,
    settled_at: p.settled_at,
  };
}

async function get(client, id, { language = "en" } = {}) {
  const request = await repo.getRequest(client, id);
  if (!request) throw new AppError("NOT_FOUND", "Signature request not found", 404);
  const parties = await repo.listParties(client, id);
  return {
    ...request,
    parties: parties.map((p) => presentParty(p, lang(language))),
    signed_count: parties.filter((p) => p.status === "SIGNED").length,
    party_count: parties.length,
  };
}

const list = (client, filters) => repo.listRequests(client, filters || {});

// ───────────────────────────────────────────────────────────────────────────
// Dispatch
// ───────────────────────────────────────────────────────────────────────────

/**
 * Send the next party their link.
 *
 * Rule 2 lives here. One of ours signs through the INTERNAL path
 * (`POST /signatures/internal`) — they are already authenticated, and emailing
 * them a token would be theatre — so `dispatch` refuses while they are the next
 * one awaited, wherever they stand in the order.
 */
async function dispatch(client, { id, actor = {}, language = "en", sendEmail = null, movedOn = false }) {
  await repo.lockRequest(client, id);
  const request = await repo.getRequest(client, id);
  if (!request) throw new AppError("NOT_FOUND", "Signature request not found", 404);
  if (!["DRAFT", "SENT", "PARTIALLY_SIGNED"].includes(request.status)) {
    throw new AppError("NOT_DISPATCHABLE", `A ${request.status} request cannot be dispatched.`, 409,
      { status: request.status });
  }

  const parties = await repo.listParties(client, id);
  const next = parties.find((p) => p.status === "PENDING");
  const ours = next && next.party_kind === "ISSUER"
    ? next
    : parties.find((p) => p.party_kind === "ISSUER" && p.sequence_no === 1 && p.status !== "SIGNED");
  if (ours) {
    throw new AppError(
      "ISSUER_NOT_SIGNED",
      `${ours.full_name} signs next, on the document itself. Send the next link once they have signed.`,
      409,
      { party_id: ours.party_id },
    );
  }

  if (!next) throw new AppError("NOTHING_TO_DISPATCH", "Every party has already been sent their link.", 409);
  // A link emailed to somebody who has come off the list since, or never was on it, would only end in a refusal.
  // Not when the chain moves on by itself (`movedOn`): the one before has just signed, and a refusal here would
  // undo their signature. Whoever opens that link is refused there, and the sender is told.
  if (sendEmail && !movedOn && request.requires_signatory && next.party_kind === "COUNTERPARTY") {
    await signatories.ensure(client, { docType: request.doc_type, entityRef: request.entity_ref, signers: [next], actor });
  }

  // A DIFFERENT secret from the verify code, minted here and emailed once.
  // §3.7: a leaked verify code shows somebody a summary the tenant chose to
  // publish; a leaked sign token IS a forged signature.
  const { token, hmac } = tokens.mintSignToken();
  const party = await repo.updateParty(client, next.party_id, {
    sign_token_hmac: hmac,
    sign_expires_at: request.expires_at || new Date(Date.now() + DEFAULT_EXPIRY_DAYS * 86_400_000),
    status: "SENT",
    sent_at: new Date(),
  });

  if (request.status === "DRAFT") {
    await repo.transitionRequest(client, id, "SENT", ["DRAFT"]);
  }

  await emitEvent(client, {
    eventTypeKey: events.DISPATCHED, moduleKey: events.MODULE, entityRef: request.entity_ref,
    actorUserId: actor.user_id || null,
    payload: { request_id: id, party_id: party.party_id, sequence_no: party.sequence_no },
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.DISPATCHED, moduleKey: events.MODULE,
    entityRef: request.entity_ref,
    after: { request_id: id, party_id: party.party_id, sent_to: party.email },
  });

  // The caller supplies the mailer so this stays testable without a transport.
  if (typeof sendEmail === "function") {
    const theirs = await languageOf(client, request, party);
    await sendEmail({ party: { ...party, language: theirs }, request, token, language: theirs });
  }

  // The plaintext token is returned ONCE, for the caller to put in a link. It
  // is never stored and cannot be recovered.
  return { party: presentParty(party, lang(language)), token };
}

// ───────────────────────────────────────────────────────────────────────────
// The amendment guard — rule 1
// ───────────────────────────────────────────────────────────────────────────

/**
 * Re-derive the canonical hash and compare it to the snapshot.
 *
 * Returns the live document on a match. On a mismatch it does the whole
 * §1.3(a) transition — bar the chain, notify who has already signed, raise the
 * flag — and then throws 409 DOCUMENT_AMENDED.
 */
async function assertUnamended(client, request, { doc = null } = {}) {
  let liveDoc = null;
  try {
    liveDoc = await sigService.loadDoc(client, {
      docType: request.doc_type, entityRef: request.entity_ref, doc,
    });
  } catch {
    /* @silent:parse — an unloadable record cannot be compared. It is handled
       below as a refusal to sign rather than as an amendment: "we cannot
       check" and "it changed" are different claims, and only one of them
       accuses somebody of something. */
  }
  if (!liveDoc) {
    throw new AppError(
      "DOCUMENT_UNREADABLE",
      "The document behind this request could not be read, so it cannot be signed right now.",
      409,
    );
  }

  const asked = await repo.requestPayload(client, request.request_id);
  const now = canonical.hash(request.doc_type, liveDoc, request.payload_version, asked);
  if (now === request.content_hash) return liveDoc;

  await onAmendment(client, request, liveDoc, now, asked);
  throw new AppError(
    "DOCUMENT_AMENDED",
    "This document changed after the signature request was created. It has to be reissued.",
    409,
    { request_id: request.request_id },
  );
}

/**
 * The amendment transition. Best-effort in its side effects, definite in its
 * state change: the request MUST leave the signable set even if the
 * notifications fail.
 */
async function onAmendment(client, request, liveDoc, currentHash, asked = null) {
  await repo.transitionRequest(client, request.request_id, "AMENDED",
    ["DRAFT", "SENT", "PARTIALLY_SIGNED"]);

  try {
    const changed = canonical.diff(
      // A request made before it kept its contents (15950) has them on the
      // signatures: any signed party's payload is the one that was agreed.
      asked || (await sigRepo.listByRef(client, request.entity_ref))[0]?.content_payload || {},
      canonical.canonical(request.doc_type, liveDoc, request.payload_version, asked),
    );
    const fields = changed.map((c) => c.field).join(", ") || "unknown fields";

    if (!(await sigRepo.amendmentFlagExists(client, request.entity_ref))) {
      await sigRepo.raiseAmendmentFlag(client, {
        entityRef: request.entity_ref,
        message: `${request.doc_type} changed while a signature chain was open (${fields}). The chain has been stopped and must be reissued.`,
      });
    }

    await emitEvent(client, {
      eventTypeKey: events.AMENDED, moduleKey: events.MODULE, entityRef: request.entity_ref,
      actorUserId: null, priority: "HIGH",
      payload: {
        request_id: request.request_id,
        signed_hash: request.content_hash,
        current_hash: currentHash,
        changed_fields: changed.map((c) => c.field),
      },
    });
    await audit(client, {
      actorUserId: null, action: events.AMENDED, moduleKey: events.MODULE,
      entityRef: request.entity_ref,
      before: { content_hash: request.content_hash },
      after: { content_hash: currentHash, request_id: request.request_id },
    });
  } catch (err) {
    // The request is already out of the signable set by this point, which is
    // the part that must not fail. This is the alarm, not the finding.
    logger.warn({ err: err && err.message, request_id: request.request_id }, "amendment side effects failed");
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Chain advance
// ───────────────────────────────────────────────────────────────────────────

/**
 * Settle a party as SIGNED and move the chain on, in the caller's transaction.
 *
 * Either dispatches the next sequence or completes the request. The advisory
 * lock is what stops two simultaneous completions each enqueuing a
 * certificate.
 */
async function advance(client, { request, party, actor = {}, sendEmail = null, language = "en", via = null }) {
  await repo.lockRequest(client, request.request_id);

  const remaining = await repo.nextPendingParty(client, request.request_id);
  if (remaining) {
    await repo.transitionRequest(client, request.request_id, "PARTIALLY_SIGNED",
      ["DRAFT", "SENT", "PARTIALLY_SIGNED"]);
    // The next link goes out only for a party who has not been sent one; an
    // ISSUER is handled by the internal path, and told in the app.
    if (remaining.status === "PENDING" && remaining.party_kind !== "ISSUER") {
      await dispatch(client, { id: request.request_id, actor, language, sendEmail, movedOn: true });
    }
    await tellColleague(client, { request, next: remaining, signer: party });
    return { completed: false, next_party_id: remaining.party_id };
  }

  const completed = await repo.transitionRequest(
    client, request.request_id, "COMPLETED",
    ["DRAFT", "SENT", "PARTIALLY_SIGNED"], { completed_at: new Date() },
  );
  // No row means another transaction completed it first. Not an error — the
  // chain is complete either way, and the certificate is idempotent.
  if (!completed) return { completed: true, already: true };

  await emitEvent(client, {
    eventTypeKey: events.COMPLETED, moduleKey: events.MODULE, entityRef: request.entity_ref,
    actorUserId: actor.user_id || null,
    payload: { request_id: request.request_id, party_id: party ? party.party_id : null },
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.COMPLETED, moduleKey: events.MODULE,
    entityRef: request.entity_ref, after: { request_id: request.request_id, ...(via ? { via } : {}) },
  });
  await onChainComplete(client, request, actor);
  return { completed: true };
}

/** The record inside `transit_order:<uuid>`. */
const recordIdOf = (entityRef) => String(entityRef || "").split(":").slice(1).join(":");

/** The person inside a party's `app_user:<uuid>` reference, or null. */
function userIdOf(sourceRef) {
  const [table, id] = String(sourceRef || "").split(":");
  return table === "app_user" && id ? id : null;
}

/**
 * One of our own people signed in the app: their place in the chain is taken.
 *
 * They sign where they work, on the document, and no link is ever sent to them
 * (rule 2). Nothing told the chain, so a request that named a colleague waited
 * for them for ever and `dispatch` kept answering ISSUER_NOT_SIGNED (SIG-09).
 *
 * Only for the contents the request was made on: a signature on a changed
 * document is not the one that was asked for.
 *
 * The next link is not sent from here: there is no mailer in this path. The
 * chain is left ready, Send Next Link sends it, and whoever asked is told.
 */
async function settleOurs(client, { entityRef, userId, doc, actor = {} }) {
  const places = (await repo.awaitedFromUs(client, { entityRef, userId }))
    .filter((p) => canonical.stands(p, doc));
  for (const place of places) {
    await repo.lockRequest(client, place.request_id);
    const settled = await repo.settleParty(client, place.party_id, "SIGNED");
    if (!settled) continue;
    await moveOn(client, { request: await repo.getRequest(client, place.request_id), settled, actor, userId });
  }
  return places.length;
}

/**
 * A place was taken where there is no mailer: one of ours signed in the app, or
 * a copy signed by hand was confirmed (SIG-27). The last one completes the
 * request and its paper follows. Before the last, whoever asked is told that the
 * next link can be sent: `advance` would mark it sent, and email it to nobody.
 *
 * @param {string|null} [userId]  the one of ours who signed: not told what they just did.
 * @param {string|null} [via]     how, for the trail.
 */
async function moveOn(client, { request, settled, actor = {}, userId = null, via = null }) {
  const next = await repo.nextPendingParty(client, request.request_id);
  if (!next) return advance(client, { request, party: settled, actor, via });
  await repo.transitionRequest(client, request.request_id, "PARTIALLY_SIGNED", ["DRAFT", "SENT", "PARTIALLY_SIGNED"]);
  await tellSender(client, { request, next, signer: settled, userId });
  await tellColleague(client, { request, next, signer: settled });
  return { completed: false, next_party_id: next.party_id };
}

/**
 * A signature came in and somebody outside is next: whoever asked is told, since
 * only they can send that link. Nobody was, and the client waited for an email
 * that never came. Not when they signed it themselves: the page they are on says
 * who is next.
 *
 * Isolated and logged, never thrown: the signature stands, told or not.
 */
async function tellSender(client, { request, next, signer, userId }) {
  if (next.status !== "PENDING" || next.party_kind === "ISSUER" || !request.created_by || request.created_by === userId) return;
  const { isolated } = require("../../hr/payroll/payslip.seal");
  try {
    await isolated(client, () => require("../../notification/notification.service").notify(client, {
      userId: request.created_by, eventTypeKey: events.NEXT_LINK, category: "compliance", entityRef: request.entity_ref,
      title: `${signer.full_name} signed. The next link can be sent.`,
      body: `${next.full_name} signs next. Use Send Next Link.`,
      about: { actor: signer.full_name, person: next.full_name },
      dedupeKey: `${events.NEXT_LINK}:${request.request_id}:${next.party_id}`,
      ctx: { env: client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live" },
    }));
  } catch (err) {
    logger.warn({ err: err && err.message, request_id: request.request_id }, "the sender could not be told that the next link is due");
  }
}

/**
 * It is the turn of one of ours: they are told in the app, and the notice opens
 * the paper, with Sign beside it (SIG-10). They are never emailed a link (rule
 * 2), and nobody told them: the paper waited for somebody who did not know.
 *
 * Once per person and request, however many of the others sign meanwhile, and
 * not on a request past its day: their page would offer nothing to sign. Not
 * whoever has just put themselves first: the page they are on says so.
 *
 * Somebody who may not open it, or may not sign for the company, is not sent to
 * a page that refuses them: whoever asked is told that the paper waits for a
 * person who cannot sign it, since only they can ask somebody else.
 *
 * Isolated and logged, never thrown, as `tellSender`.
 *
 * @param {object} [signer]   who signed just before them; none when they are the first.
 * @param {string} [askedBy]  who made the request, in the call that makes it.
 */
async function tellColleague(client, { request, next, signer = null, askedBy = null }) {
  const userId = next.party_kind === "ISSUER" && next.status === "PENDING" ? userIdOf(next.source_ref) : null;
  if (!userId || userId === askedBy) return;
  // Somebody after them signed first: it was their turn already, and they know.
  if (signer && signer.sequence_no > next.sequence_no) return;
  if (request.expires_at && new Date(request.expires_at) <= new Date()) return;
  const { isolated } = require("../../hr/payroll/payslip.seal");
  try {
    await isolated(client, async () => {
      const modules = [moduleKeyForDocType(request.doc_type), ...alsoReadDocType(request.doc_type)];
      if (!(await repo.maySignHere(client, { userId, modules }))) {
        await tellCannotSign(client, { request, next });
        return;
      }
      const paper = recordLabel.named(await recordLabel.resolve(client, request.entity_ref));
      const [asker] = signer ? [] : await require("../../notification/notification.repo").namesOf(client, [request.created_by]);
      await require("../../notification/notification.service").notify(client, {
        userId, eventTypeKey: events.YOUR_TURN, category: "compliance", entityRef: request.entity_ref,
        title: `Your signature is needed${paper ? `: ${paper}` : ""}`,
        body: signer
          ? `${signer.full_name} signed. It is your turn: open it, read it, then sign it.`
          : `${asker || "A colleague"} asked you to sign it. Open it, read it, then sign it.`,
        url: `/documents/${request.doc_type}/${recordIdOf(request.entity_ref)}`,
        about: { actor: signer ? signer.full_name : asker || null, ...(signer ? { variant: "after" } : {}) },
        dedupeKey: `${events.YOUR_TURN}:${request.request_id}:${next.party_id}`,
        ctx: { env: client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live" },
      });
    });
  } catch (err) {
    logger.warn({ err: err && err.message, request_id: request.request_id }, "the colleague who signs next could not be told");
  }
}

/** The one whose turn it is may not sign: told to whoever asked, as the next link to send is. */
async function tellCannotSign(client, { request, next }) {
  if (!request.created_by) return;
  await require("../../notification/notification.service").notify(client, {
    userId: request.created_by, eventTypeKey: events.NEXT_LINK, category: "compliance", entityRef: request.entity_ref,
    title: `${next.full_name} cannot sign it yet`,
    body: `It is the turn of ${next.full_name}, who has no right to open or to sign it. Have the right given to them, or ask somebody else.`,
    about: { person: next.full_name, variant: "no_right" },
    dedupeKey: `${events.NEXT_LINK}:no_right:${request.request_id}:${next.party_id}`,
    ctx: { env: client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live" },
  });
}

/** Is this person the next one to sign it? Their page then offers Sign, whoever else of ours has signed. */
const isTurnOf = (client, { entityRef, userId }) => (userId ? repo.isTurnOf(client, { entityRef, userId }) : Promise.resolve(false));

/**
 * What a document's own module does once its chain is complete (14830).
 *
 * A contract moves to SIGNED when both the Company and the person have
 * signed, however each of them did. A person without an account signs here,
 * through the chain, so the contract has to hear about it from here.
 *
 * Isolated in a savepoint and logged, never thrown: the signatures are the
 * legal fact and they stand; a contract left ISSUED is moved by hand.
 */
const ON_COMPLETE = new Map([
  ["EMPLOYMENT_CONTRACT", (client, recordId, actor) =>
    require("../../hr/hr_contract/hr_contract.sign").completeIfBoth(client, recordId, actor)],
  // The client signed the transit order, online or on a copy of ours sent back, so
  // the order is signed (15754)
  // and its declaration may be recorded. A chain with nobody from outside on it
  // is our own signature, and moves nothing.
  ["TRANSIT_ORDER", async (client, recordId, actor, request) => {
    const theirs = await repo.outsideSignature(client, request.request_id);
    return theirs && require("../../operations/transit_order/transit_order.service").signedOnline(client, {
      id: recordId, requestId: request.request_id, signedByName: theirs.signer_name, signedAt: theirs.signed_at, byHand: theirs.by_hand, closedBy: actor.user_id,
    });
  }],
  // The client signed for the goods online, so the note is delivered (15911), and
  // the containers left on its file go down.
  ["DELIVERY_NOTE", async (client, recordId, actor, request) => {
    const theirs = await repo.outsideSignature(client, request.request_id);
    return theirs && require("../../operations/delivery_note/delivery_note.service").deliveredOnline(client, {
      id: recordId, requestId: request.request_id, signedByName: theirs.signer_name, signedAt: theirs.signed_at, byHand: theirs.by_hand, closedBy: actor.user_id,
      reservations: await repo.signerNotes(client, request.request_id),
    });
  }],
]);

async function onChainComplete(client, request, actor = {}) {
  const hook = ON_COMPLETE.get(request.doc_type);
  const recordId = recordIdOf(request.entity_ref);
  if (!hook || !recordId) return;
  const { isolated } = require("../../hr/payroll/payslip.seal");
  try {
    await isolated(client, () => hook(client, recordId, { user_id: actor.user_id || null }, request));
  } catch (err) {
    logger.error({ err, entity_ref: request.entity_ref, doc_type: request.doc_type },
      "signature chain completed, but the document's own status could not follow; move it by hand");
  }
}

/** A person on the list answered: who did, where the party said who was asked. */
const answeredBy = (person, role = person.role) => ({
  full_name: person.full_name, party_role: role, email: person.email,
  source: "ON_FILE", source_ref: `party_signatory:${person.signatory_id}`, override_by_user_id: null, override_reason: null,
});

/**
 * Decline, with a reason.
 *
 * `by` is who refused and `proof` how we know (SIG-30): the code they typed and
 * the address it went to. Whoever calls this has checked it; the signing page's
 * service is the one way in from outside.
 *
 * A decline does NOT silently cancel the earlier signatures: they remain valid
 * records of what those parties attested to, and the portal keeps reporting
 * them as such. What it stops is the chain.
 */
async function decline(client, { request, party, reason, by = null, proof = null, actor = {}, ip = null }) {
  if (!reason) throw new AppError("NO_REASON", "A reason is required to decline.", 422);

  const settled = await repo.settleParty(client, party.party_id, "DECLINED", {
    decline_reason: reason,
    ...(by && (by.person ? answeredBy(by.person, by.person.role || party.party_role) : { full_name: by.full_name })),
  });
  if (!settled) throw new AppError("ALREADY_SETTLED", "This party has already responded.", 409);

  await repo.transitionRequest(client, request.request_id, "DECLINED",
    ["DRAFT", "SENT", "PARTIALLY_SIGNED"]);

  await emitEvent(client, {
    eventTypeKey: events.DECLINED, moduleKey: events.MODULE, entityRef: request.entity_ref,
    actorUserId: actor.user_id || null, priority: "HIGH",
    payload: { request_id: request.request_id, party_id: party.party_id, reason },
  });
  await audit(client, {
    actorUserId: actor.user_id || null, outsider: !actor.user_id, action: events.DECLINED, moduleKey: events.MODULE,
    entityRef: request.entity_ref,
    after: {
      request_id: request.request_id, party_id: party.party_id, reason,
      ...(by ? { by_name: by.full_name, link_sent_to: party.email } : {}), ...(proof || {}),
    },
    ip,
  });
  return settled;
}

/**
 * Void a request the sender no longer wants. Signatures already taken survive.
 */
async function voidRequest(client, { id, reason = null, actor = {} }) {
  const request = await repo.getRequest(client, id);
  if (!request) throw new AppError("NOT_FOUND", "Signature request not found", 404);
  const voided = await repo.transitionRequest(client, id, "VOIDED",
    ["DRAFT", "SENT", "PARTIALLY_SIGNED", "AMENDED"]);
  if (!voided) {
    throw new AppError("NOT_VOIDABLE", `A ${request.status} request cannot be voided.`, 409,
      { status: request.status });
  }

  await audit(client, {
    actorUserId: actor.user_id || null, action: "document_signature.voided", moduleKey: events.MODULE,
    entityRef: request.entity_ref, after: { request_id: id, reason },
  });
  return voided;
}

// ───────────────────────────────────────────────────────────────────────────
// The Certificate of Completion (§6.7)
// ───────────────────────────────────────────────────────────────────────────

/**
 * Generate the certificate for a completed chain — ONCE.
 *
 * ⚠ IDEMPOTENT ON `request_id`, AND THAT IS NOT AN OPTIMISATION.
 *
 * A regenerated certificate produces different bytes (Puppeteer stamps
 * /CreationDate) and therefore a different artifact hash, so two "copies" of
 * one certificate would disagree about their own fingerprint — and a reader
 * comparing them would be right to conclude one had been tampered with. The
 * existing vault row is returned instead.
 *
 * The advisory lock is what makes that true under concurrency: the final
 * party's `/complete` and a retried job can arrive together, and without it
 * both would see `certificate_doc_id IS NULL`.
 */
async function generateCertificate(client, { id, origin = null, language: signedIn = null }) {
  await repo.lockRequest(client, id);

  const request = await repo.getRequest(client, id);
  if (!request) throw new AppError("NOT_FOUND", "Signature request not found", 404);
  if (request.certificate_doc_id) {
    return { doc_id: request.certificate_doc_id, already: true };
  }
  if (request.status !== "COMPLETED") {
    throw new AppError(
      "NOT_COMPLETED",
      "A certificate is issued when every party has signed.",
      409,
      { status: request.status },
    );
  }

  const [parties, signatures, otps, ledger] = await Promise.all([
    repo.listParties(client, id),
    sigRepo.listByRef(client, request.entity_ref),
    repo.otpsForRequest(client, id),
    repo.ledgerForRequest(client, request.entity_ref),
  ]);

  // The certificate is a paper of its own, and follows its own family. Else the
  // language it was signed in: what the reader chose, or what they were asked in.
  const language = (await paperLanguage.fixed(client, "SIGNATURE_CERTIFICATE")) || signedIn
    || (await languageOf(client, request, parties.find((p) => p.party_kind !== "ISSUER")));
  const templateSvc = require("../../documents/template/template.service");
  const entity = await entityForCertificate(client);
  const baseUrl = await verifyLink.baseUrl(client, { origin });

  const data = await certificate.build(client, {
    request, parties, signatures, otps, ledger, entity, language, baseUrl,
  });

  // Rendered through the SAME pipeline as every other document, so it is
  // captured, hashed and downloadable like one. An evidence document outside
  // the vault would be the only document here with no trail of its own.
  const out = await templateSvc.renderPdfFromData(client, {
    docType: "SIGNATURE_CERTIFICATE", data, entityId: null, actor: {},
  });

  await repo.updateRequest(client, id, { certificate_doc_id: out.doc_id });

  await emitEvent(client, {
    eventTypeKey: events.CERTIFICATE_ISSUED, moduleKey: events.MODULE, entityRef: request.entity_ref,
    actorUserId: null,
    payload: { request_id: id, doc_id: out.doc_id, artifact_hash: out.content_hash },
  });
  await audit(client, {
    actorUserId: null, action: events.CERTIFICATE_ISSUED, moduleKey: events.MODULE,
    entityRef: request.entity_ref,
    after: { request_id: id, doc_id: out.doc_id, artifact_hash: out.content_hash },
  });

  return { doc_id: out.doc_id, artifact_hash: out.content_hash, already: false };
}

/** The tenant's own legal block, for §6.7 item 7. */
async function entityForCertificate(client) {
  const { rows } = await client.query(
    "SELECT entity_id, legal_name FROM corporate_entity ORDER BY created_at LIMIT 1",
  );
  // EMP-08: RCCM, NIU and the registered office from their one home.
  return require("../../master/entity-facts").withFacts(client, rows[0] || null);
}

// ───────────────────────────────────────────────────────────────────────────
// Reminders (§6.8)
// ───────────────────────────────────────────────────────────────────────────

/**
 * Who is owed a nudge right now.
 *
 * Two per request, then silence — *"a third email teaches people to filter
 * you"*. The schedule is a setting (`reminder_days`, default `[2, 5]`) and an
 * empty array disables it, so a tenant that finds it intrusive turns it off
 * rather than asking us to.
 */
async function dueReminders(client) {
  const days = await getSetting(client, "signature_policy", "reminder_days", [2, 5]);
  if (!Array.isArray(days) || !days.length) return [];

  const seen = new Set();
  const out = [];
  // Ascending, so a party overdue on BOTH thresholds is nudged once for the
  // earlier one rather than twice in the same sweep.
  for (const d of [...days].map(Number).filter(Number.isFinite).sort((a, b) => a - b)) {
    // eslint-disable-next-line no-await-in-loop -- one query per threshold, and
    // there are two; running them concurrently would let the same party match
    // both before `seen` could exclude it.
    for (const row of await repo.partiesDueReminder(client, d)) {
      if (seen.has(row.party_id)) continue;
      seen.add(row.party_id);
      out.push({ ...row, language: await languageOf(client, row, row) });
    }
  }
  return out;
}

/**
 * Re-mint the signing token for a party who is being nudged.
 *
 * ── A decision the guide left open, and why it lands here ──────────────────
 * §6.8 says to remind a party after two days and again at five. It does not
 * say what LINK the reminder carries, and there are only three answers:
 *
 *   1. Re-send the original token. Impossible, and deliberately so: the
 *      plaintext is emailed once and never stored (§3.7) — only its HMAC is.
 *      Storing it to make reminders convenient would undo the reason the sign
 *      token is peppered while the verify code is not.
 *   2. Send no link, just a nudge. Honest, and bad: the counterparty then has
 *      to find a five-day-old email, which is most of why they had not signed.
 *   3. Mint a fresh token and say so. This.
 *
 * Rotation is also the better security answer. A signing credential that has
 * been sitting in an inbox for five days is exactly the one worth replacing,
 * and the old link stops working the moment this runs — which is what the
 * reminder email tells the reader, plainly, so a signer who still has the
 * first message is not left wondering why it 404s.
 *
 * Returns null for a party who has settled since the sweep selected them.
 */
async function remintSignToken(client, { partyId, expiresAt }) {
  const party = await repo.getParty(client, partyId);
  if (!party || !["SENT", "VIEWED"].includes(party.status)) return null;
  const { token, hmac } = tokens.mintSignToken();
  const updated = await repo.updateParty(client, partyId, {
    sign_token_hmac: hmac,
    sign_expires_at: expiresAt || party.sign_expires_at,
  });
  return { token, party: updated };
}

/** Record that a nudge went out. The cap lives on the request, not the party. */
async function recordReminder(client, { requestId, partyId, entityRef }) {
  const { rows } = await client.query(
    `UPDATE signature_request
        SET reminder_count = LEAST(reminder_count + 1, 2), last_reminder_at = now()
      WHERE request_id = $1 AND reminder_count < 2
      RETURNING request_id, reminder_count`,
    [requestId],
  );
  if (!rows[0]) return null;
  await emitEvent(client, {
    eventTypeKey: events.REMINDED, moduleKey: events.MODULE, entityRef,
    actorUserId: null, payload: { request_id: requestId, party_id: partyId, nudge: rows[0].reminder_count },
  });
  return rows[0];
}

/**
 * Expire requests past their date.
 *
 * Separate from the reminder sweep on purpose: a request expires whether or
 * not anybody was ever reminded, and folding the two would make an expiry
 * depend on a notification setting.
 */
async function expireOverdue(client) {
  const { rows } = await client.query(
    `UPDATE signature_request
        SET status = 'EXPIRED'
      WHERE status IN ('SENT','PARTIALLY_SIGNED')
        AND expires_at IS NOT NULL AND expires_at < now()
        -- Signed in time, and waiting for us to look at it.
        AND NOT EXISTS (SELECT 1 FROM signature_party p
                         WHERE p.request_id = signature_request.request_id AND EXISTS (SELECT 1 ${repo.COPY_WAITS}))
      RETURNING request_id, entity_ref`,
  );
  for (const r of rows) {
    // eslint-disable-next-line no-await-in-loop -- a handful of rows per sweep,
    // and each event is independent.
    await emitEvent(client, {
      eventTypeKey: events.EXPIRED, moduleKey: events.MODULE, entityRef: r.entity_ref,
      actorUserId: null, payload: { request_id: r.request_id },
    }).catch(() => { /* @silent:storage — the state change is the part that must
      not fail; the event is the announcement. */ });
  }
  return rows.length;
}

/*
 * The internal step-up (Q9 = C, §6.5) lives in document_signature.service, next
 * to the signing choke point it guards. A second copy here would be a second
 * place for the threshold to drift; it is re-exported below so a caller holding
 * a request does not have to know which module owns the rule.
 */

module.exports = {
  create, get, list, dispatch, advance, moveOn, settleOurs, isTurnOf, decline, answeredBy, voidRequest,
  generateCertificate, dueReminders, remintSignToken, recordReminder, expireOverdue,
  assertUnamended, onAmendment, resolveAllowedPresets, presentParty,
  stepUpNeeded: (client, args) => sigService.stepUpNeeded(client, args),
  documentTotalXaf: (docType, doc) => sigService.documentTotalXaf(docType, doc),
  DEFAULT_EXPIRY_DAYS,
  // Re-exported so the public signing module has one import for the whole
  // aggregate rather than reaching past this service into its repo.
  repo, otp: otpService,
};
