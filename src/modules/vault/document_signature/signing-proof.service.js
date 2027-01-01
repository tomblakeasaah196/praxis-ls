/**
 * Proof that the PERSON signed — not just their session (owner decision,
 * 28 Sep 2026: "passkey is the condition for signing documents henceforth";
 * the emailed code only where a device cannot do passkeys).
 *
 * ── THE MODEL: A BANK APPROVING A TRANSFER ─────────────────────────────────
 *
 * The signer presses Approve; the phone asks for their fingerprint or face;
 * the document is signed. The fingerprint never leaves the device — what the
 * server receives is a WebAuthn assertion, made with `userVerification:
 * required`, over a challenge that names:
 *
 *   · WHO   — the signer's user id (another person's passkey cannot answer it)
 *   · WHAT  — the document's entity_ref AND its canonical content hash as the
 *             signer SAW it. A sheet edited between the prompt and the tap
 *             no longer hashes the same, and the proof is refused as stale.
 *
 * So a passkey signature is evidence of a person, on one device, approving one
 * exact version of one document — `AES_PASSKEY`, above the session-only SES.
 *
 * ── WHY THE TWO HALVES RUN ON DIFFERENT CONNECTIONS ────────────────────────
 *
 * Passkeys are identity: they live in the LIVE schema (`req.identityDb`),
 * whichever environment the operator is working in. Documents live in the
 * tenant schema (`req.tenantDb`), which in TEST is the sandbox. So:
 *
 *   1. `verifyPasskey` runs on the identity connection — checks the assertion
 *      against the stored public key, burns the challenge, bumps the counter —
 *      and returns the BINDING it proved (user, entity_ref, content_hash).
 *   2. `settle` runs inside the signing transaction and checks that binding
 *      against the document as it stands now.
 *
 * The emailed code is the fallback, and it is bound the same way (otp.js,
 * rule 1: a code verifies one payload).
 *
 * ── THE 5-MINUTE WINDOW (meeting 6, F6) ────────────────────────────────────
 *
 * A passkey or code proof made from a signed-in browser session also OPENS a
 * signing window for that person on that session (signing-window.service,
 * migration 14345); for 5 minutes their next signatures send
 * `{ window: true }` instead of a new proof. Each such signature is still
 * bound to its own document's content hash at the moment of signing, and
 * records the window and the proof that opened it, under its own assurance
 * level (AES_PASSKEY_WINDOW / AES_OTP_WINDOW) — so the verification page says
 * what actually happened.
 *
 * Only `fromRequest` can produce a proof that opens or uses a window: it marks
 * the proof with a private symbol carrying the request's session, which no
 * JSON body can forge. The AI assistant (which calls services directly, with
 * no request) and an API token (whose access token names no session) therefore
 * can neither open a window nor sign under one.
 */
"use strict";

const crypto = require("crypto");
const argon2 = require("argon2");
const canonical = require("../../../services/signatures/canonical");
const otp = require("../../../services/signatures/otp");
const otpRepo = require("../signature_request/signature_request.repo");
const webauthn = require("../../security/app_user/webauthn.service");
const webauthnRepo = require("../../security/app_user/webauthn.repo");
const signingWindow = require("./signing-window.service");
const { personLanguage } = require("../../../shared/notifications/mail/language");
const { firstNameOf } = require("../../../shared/text/greeting");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

const KIND = "signing";
/**
 * The pseudo document a My Signature change is proved against (14800): setting
 * or replacing a signature or name stamp asks for the same proof as signing,
 * bound to `signature_mark:<the person's own user id>`. Never a window: a mark
 * change always asks afresh.
 */
const MARK_DOC_TYPE = "SIGNATURE_MARK";
const markRef = (userId) => "signature_mark:" + userId;

/*
 * The password as a signing proof (owner decision, Dec 2026): ranked BELOW a
 * passkey and an emailed code (AES_PASSWORD), and guarded. Five wrong
 * passwords inside the half hour pause signing for that person for fifteen
 * minutes, whatever proof they try next: somebody guessing at a password is
 * not stopped by switching them to a code they cannot read.
 */
const PASSWORD_MAX_FAILS = 5;
const PASSWORD_FAIL_WINDOW_MIN = 30;
const PAUSE_MINUTES = 15;
/** Set only by fromRequest: the session a proof came from (see the header). */
const FROM_REQUEST = Symbol("signing-proof.from-request");
const fromSession = (proof) => (proof && proof[FROM_REQUEST]) || null;

/** The document's canonical hash as it stands, on the connection given. */
async function currentHash(client, { docType, entityRef, doc = null }) {
  // A mark change has no document: the binding is the person's own ref.
  if (docType === MARK_DOC_TYPE) return crypto.createHash("sha256").update(String(entityRef)).digest("hex");
  const templateSvc = require("../../documents/template/template.service");
  let live = doc;
  if (!live) {
    const recordId = String(entityRef || "").split(":").slice(1).join(":");
    const rec = recordId ? await templateSvc.loadRecord(client, docType, recordId) : null;
    live = rec && rec.data;
  }
  if (!live) throw new AppError("NOT_FOUND", "Document not found", 404, { entity_ref: entityRef });
  return canonical.build(docType, require("./fact-papers").beforeItsApproval(docType, live)).hash;
}

/**
 * The ceremony's options. `hasPasskey: false` tells the client to offer the
 * two-tap setup first (or the emailed code on a device that cannot).
 */
async function passkeyOptions(identityClient, { userId, entityRef, contentHash, req }) {
  const creds = await webauthnRepo.listForUserWithKeys(identityClient, userId);
  if (!creds.length) return { has_passkey: false, options: null };

  const { rpID } = webauthn.getRpInfo(req);
  const { generateAuthenticationOptions } = webauthn.sw();
  const opts = await generateAuthenticationOptions({
    rpID,
    timeout: webauthn.CEREMONY_TIMEOUT_MS,
    // Only THIS person's keys: the OS goes straight to the fingerprint.
    allowCredentials: creds.map((c) => ({
      id: webauthn.credentialIdToBytes(c.credential_id),
      type: "public-key",
      transports: c.transports || undefined,
    })),
    userVerification: "required",
  });
  const token = webauthn.signChallenge({
    sub: String(userId),
    kind: KIND,
    challenge: opts.challenge,
    entity_ref: entityRef,
    content_hash: contentHash,
  });
  return { has_passkey: true, options: { ...opts, _challengeToken: token } };
}

/**
 * Verify the assertion on the identity connection. Returns the binding it
 * proved; `settle` checks that binding against the live document.
 */
async function verifyPasskey(identityClient, { userId, assertion, challengeToken, req }) {
  if (!assertion || !challengeToken) {
    throw new AppError("SIGNING_PROOF_INVALID", "Your fingerprint or face confirmation was incomplete. Try again.", 400);
  }
  const p = webauthn.verifyChallenge(challengeToken);
  if (p.kind !== KIND || String(p.sub) !== String(userId)) {
    throw new AppError("SIGNING_PROOF_INVALID", "That confirmation was not issued to you for signing. Try again.", 400);
  }

  const rawId = assertion.rawId || assertion.id;
  const credId = typeof rawId === "string" ? rawId : webauthn.toBase64URL(rawId);
  const stored = credId ? await webauthnRepo.getByCredentialId(identityClient, credId) : null;
  if (!stored || String(stored.user_id) !== String(userId)) {
    throw new AppError("SIGNING_PROOF_INVALID", "That passkey is not registered to you.", 400);
  }

  const { rpID, origin } = webauthn.getRpInfo(req);
  const { verifyAuthenticationResponse } = webauthn.sw();
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: assertion,
      expectedChallenge: p.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      authenticator: {
        credentialID: webauthn.credentialIdToBytes(stored.credential_id),
        credentialPublicKey: new Uint8Array(Buffer.from(stored.public_key, "base64url")),
        counter: Number(stored.counter) || 0,
        transports: stored.transports || undefined,
      },
      // The fingerprint / face / device PIN — the whole point.
      requireUserVerification: true,
    });
  } catch (e) {
    logger.warn({ err: e, credential_id: stored.credential_id }, "[signing-proof] passkey verify failed");
    throw new AppError("SIGNING_PROOF_INVALID", "Your passkey could not be verified. Try again.", 400);
  }
  if (!verification.verified) {
    throw new AppError("SIGNING_PROOF_INVALID", "Your passkey could not be verified. Try again.", 400);
  }
  await webauthn.consumeChallenge(p.challenge);
  await webauthnRepo.updateCounter(
    identityClient, stored.credential_id,
    verification.authenticationInfo?.newCounter ?? stored.counter,
  );
  return {
    method: "PASSKEY",
    user_id: String(userId),
    credential_id: stored.credential_id,
    entity_ref: p.entity_ref,
    content_hash: p.content_hash,
  };
}

/** Is signing paused for this person? Throws 423 SIGNING_PAUSED while it is. */
async function assertNotPaused(identityClient, userId) {
  if (!userId) return;
  const { rows } = await identityClient.query(
    "SELECT paused_until FROM signing_password_guard WHERE user_id = $1 AND paused_until > now()",
    [userId],
  );
  if (rows[0]) {
    const until = new Date(rows[0].paused_until);
    const minutes = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 60000));
    throw new AppError(
      "SIGNING_PAUSED",
      `Signing is paused after repeated wrong passwords. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      423,
      { paused_until: until.toISOString() },
    );
  }
}

/** One wrong password. Returns true when this one paused signing. */
async function recordPasswordFailure(identityClient, userId) {
  const { rows } = await identityClient.query(
    `INSERT INTO signing_password_guard (user_id, failures, last_failed_at)
     VALUES ($1, 1, now())
     ON CONFLICT (user_id) DO UPDATE
        SET failures = CASE
              WHEN signing_password_guard.last_failed_at > now() - make_interval(mins => $2::int)
              THEN signing_password_guard.failures + 1 ELSE 1 END,
            last_failed_at = now()
     RETURNING failures`,
    [userId, PASSWORD_FAIL_WINDOW_MIN],
  );
  const failures = rows[0] ? Number(rows[0].failures) : 0;
  if (failures < PASSWORD_MAX_FAILS) return false;
  await identityClient.query(
    `UPDATE signing_password_guard
        SET paused_until = now() + make_interval(mins => $2::int), failures = 0
      WHERE user_id = $1`,
    [userId, PAUSE_MINUTES],
  );
  try {
    const { audit } = require("../../../shared/events/emit");
    await audit(identityClient, {
      actorUserId: userId,
      action: "document_signature.signing_paused",
      moduleKey: "MOD-64",
      entityRef: "app_user:" + userId,
      after: { reason: "repeated_wrong_password", minutes: PAUSE_MINUTES },
    });
  } catch (err) {
    logger.warn({ err, user_id: userId }, "[signing-proof] pause could not be audited");
  }
  return true;
}

/**
 * The login password as a signing proof. Verified on the identity connection
 * (the password is identity, like a passkey); a wrong one is counted, and the
 * count commits whatever happens next because the identity connection runs
 * statements on their own, not inside the signing transaction.
 */
async function verifyPassword(identityClient, { userId, password }) {
  if (!userId) throw new AppError("NO_ACTOR", "Sign in to sign", 401);
  await assertNotPaused(identityClient, userId);
  const { rows } = await identityClient.query(
    "SELECT password_hash, status FROM app_user WHERE user_id = $1",
    [userId],
  );
  const user = rows[0];
  const ok = user && user.status === "ACTIVE" && user.password_hash
    ? await argon2.verify(user.password_hash, String(password || "")).catch(() => false)
    : false;
  if (!ok) {
    const paused = await recordPasswordFailure(identityClient, userId);
    if (paused) {
      throw new AppError(
        "SIGNING_PAUSED",
        `Too many wrong passwords. Signing is paused for ${PAUSE_MINUTES} minutes.`,
        423,
      );
    }
    // 403, not 401: the session is fine, the password typed is not.
    throw new AppError("SIGNING_PASSWORD_INVALID", "That's not your password.", 403);
  }
  await identityClient.query(
    "UPDATE signing_password_guard SET failures = 0 WHERE user_id = $1",
    [userId],
  );
  return { method: "PASSWORD", user_id: String(userId), verified_at: new Date().toISOString() };
}

/** Send (or resend) the emailed code for one document, to the signer's own address. */
async function sendOtp(client, { actor = {}, docType, entityRef }) {
  if (!actor.user_id) throw new AppError("NO_ACTOR", "Sign in to sign", 401);
  const { rows } = await client.query("SELECT email, full_name FROM app_user WHERE user_id = $1", [actor.user_id]);
  const email = rows[0] && rows[0].email;
  if (!email) throw new AppError("NO_RECIPIENT", "Your account has no email address for a code", 422);
  const contentHash = await currentHash(client, { docType, entityRef });
  const { code, otp: row } = await otp.issue(otpRepo, client, {
    userId: actor.user_id, entityRef, contentHash, sentTo: email,
  });
  // The same email a client signs with: it names the document the code signs.
  const mail = require("../signature_request/signature_request.mail");
  const from = await mail.senderOf(client, entityRef);
  const words = mail.otpEmail({
    party: { full_name: firstNameOf(rows[0].full_name) },
    request: { doc_type: docType },
    markChange: docType === MARK_DOC_TYPE,
    code, language: await personLanguage(client, actor.user_id),
    docNumber: from.number, company: from.company, brand: from.brand,
  });
  await mail.send(client, { to: email, ...words, entityRef, sendPoint: "signature.otp" });
  return otp.present(row);
}

/**
 * Inside the signing transaction: turn what the client sent into the evidence
 * the signature records, or refuse.
 *
 * `proof` is one of:
 *   { passkey: <verifyPasskey result> }   — already verified on identity
 *   { otp_code: "123456" }                 — verified here, bound to the hash
 *   { window: true }                       — this session's open signing window
 *
 * Returns { assurance, otpChallengeId, passkeyCredentialId } plus, for the
 * window, `signingWindowId` / `windowOpenedAt` (a signature under it) or
 * `opensWindow` (a proof from a session, which opens one when its signature
 * is written — document_signature.service signInternal).
 */
async function settle(client, { actor = {}, docType, entityRef, doc = null, proof }) {
  if (!proof || (!proof.passkey && !proof.otp_code && !proof.window && !proof.password)) {
    throw new AppError(
      "SIGNING_PROOF_REQUIRED",
      "Confirm with your fingerprint or face to sign.",
      428,
      { doc_type: docType, entity_ref: entityRef },
    );
  }
  const hash = await currentHash(client, { docType, entityRef, doc });
  const session = fromSession(proof);
  const isMark = docType === MARK_DOC_TYPE;
  if (isMark && entityRef !== markRef(actor.user_id)) {
    throw new AppError("SIGNING_PROOF_INVALID", "Only you can change your own signature.", 403);
  }

  if (proof.window && isMark) {
    // A signature or stamp change always asks afresh (owner decision, Dec 2026).
    throw new AppError(
      "SIGNING_PROOF_REQUIRED",
      "Confirm it's you to change your signature.",
      428,
      { doc_type: docType, entity_ref: entityRef },
    );
  }

  if (proof.window) {
    // Only a proof built from a signed-in request names a session; anything
    // else (an AI payload, a forged body, an API token) never reaches a window.
    if (!session || !session.sessionId) {
      throw new AppError(
        "SIGNING_PROOF_REQUIRED",
        "A signing window is only usable from the signed-in session that opened it. Confirm with your fingerprint or face to sign.",
        428,
        { doc_type: docType, entity_ref: entityRef },
      );
    }
    const w = await signingWindow.use(client, { userId: actor.user_id, sessionId: session.sessionId });
    return {
      assurance: WINDOW_LEVEL[w.proof_method] || "AES_OTP_WINDOW",
      otpChallengeId: w.otp_challenge_id || null,
      passkeyCredentialId: w.passkey_credential_id || null,
      signingWindowId: w.window_id,
      windowOpenedAt: w.opened_at,
      opensWindow: null,
    };
  }
  // A proof made from a session opens that session's window when it signs.
  // A mark change never does: it is not a signature.
  const opens = (method, ids) =>
    !isMark && session && session.sessionId && actor.user_id
      ? { userId: actor.user_id, sessionId: session.sessionId, method, ...ids }
      : null;

  if (proof.password) {
    // Verified on the identity connection by fromRequest; only its binding
    // reaches here. A bare `{ password: "…" }` (an AI payload, a forged body)
    // carries no verification and is refused.
    const b = proof.password;
    if (!session || !b || typeof b !== "object" || b.method !== "PASSWORD" || String(b.user_id) !== String(actor.user_id)) {
      throw new AppError("SIGNING_PROOF_INVALID", "Confirm with your password again.", 400);
    }
    return {
      assurance: "AES_PASSWORD", otpChallengeId: null, passkeyCredentialId: null,
      opensWindow: opens("PASSWORD", {}),
    };
  }

  if (proof.passkey) {
    const b = proof.passkey;
    if (String(b.user_id) !== String(actor.user_id) || b.entity_ref !== entityRef) {
      throw new AppError("SIGNING_PROOF_INVALID", "That confirmation was for a different document.", 400);
    }
    if (b.content_hash !== hash) {
      throw new AppError("SIGNING_PROOF_STALE", "This document changed while you were confirming. Check it and try again.", 409);
    }
    return {
      assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: b.credential_id,
      opensWindow: opens("PASSKEY", { passkeyCredentialId: b.credential_id }),
    };
  }

  const row = await otp.verify(otpRepo, client, {
    userId: actor.user_id, entityRef, contentHash: hash, code: String(proof.otp_code),
  });
  return {
    assurance: "AES_OTP", otpChallengeId: row.otp_id, passkeyCredentialId: null,
    opensWindow: opens("OTP", { otpChallengeId: row.otp_id }),
  };
}

/**
 * The controller half, shared by every route that signs: verify a passkey on
 * the identity connection BEFORE the tenant transaction, and hand the result
 * to the service as `proof`. An emailed code passes straight through.
 */
async function fromRequest(req) {
  let p = req.body && req.body.proof;
  // A multipart request (a signature upload) carries the proof as a JSON field.
  if (typeof p === "string") {
    try {
      p = JSON.parse(p);
    } catch {
      throw new AppError("SIGNING_PROOF_INVALID", "The confirmation could not be read. Try again.", 400);
    }
  }
  if (!p) return null;
  const userId = req.user && req.user.user_id;
  // Repeated wrong passwords pause EVERY way of signing for this person.
  await req.identityDb((c) => assertNotPaused(c, userId));
  // The session this request is signed in under — the access token's `sid`
  // (auth middleware). Null for a token that names none (an API token, a
  // token minted before SEC-C2): such a request can prove, but never opens or
  // uses a window.
  const mark = (proof) => {
    Object.defineProperty(proof, FROM_REQUEST, {
      value: { sessionId: (req.user && req.user.session_id) || null },
      enumerable: false,
    });
    return proof;
  };
  if (p.window === true) return mark({ window: true });
  if (p.passkey) {
    const verified = await req.identityDb((c) => verifyPasskey(c, {
      userId: req.user && req.user.user_id,
      assertion: p.passkey.assertion,
      challengeToken: p.passkey.challenge_token,
      req,
    }));
    return mark({ passkey: verified });
  }
  if (p.otp_code) return mark({ otp_code: String(p.otp_code) });
  if (typeof p.password === "string" && p.password) {
    const verified = await req.identityDb((c) => verifyPassword(c, { userId, password: p.password }));
    return mark({ password: verified });
  }
  return null;
}

/**
 * What a route that signs by approving hands its service: the confirmation, and
 * the person's own signature and stamps to put on the paper. Both from who is
 * signed in, never from the body. Nothing when nobody confirmed anything.
 */
async function withMarks(req) {
  const proof = await fromRequest(req);
  if (!proof) return { proof: null, marks: null };
  const mySignature = require("../my_signature/my_signature.service");
  return { proof, marks: await req.identityDb((c) => mySignature.forSigning(c, req.user.user_id)) };
}

/** The window's assurance, by the proof that opened it (14345, 14800). */
const WINDOW_LEVEL = { PASSKEY: "AES_PASSKEY_WINDOW", OTP: "AES_OTP_WINDOW", PASSWORD: "AES_PASSWORD_WINDOW" };

module.exports = {
  currentHash, passkeyOptions, verifyPasskey, verifyPassword, assertNotPaused, sendOtp, settle, fromRequest, withMarks,
  KIND, MARK_DOC_TYPE, markRef, PASSWORD_MAX_FAILS, PAUSE_MINUTES, WINDOW_LEVEL,
};
