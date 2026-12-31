/**
 * Document signatures (MOD-64) — the choke point every signature passes
 * through. doc/SIGNATURE_ENGINEERING_GUIDE.md §4.5.
 *
 * ── The three rules a reviewer should reject a PR over ─────────────────────
 *
 * 1. IDENTITY IS RESOLVED, NEVER SUPPLIED. An internal signer's name and role
 *    come from `app_user` via the session. A request body carrying signer_name
 *    is REJECTED, not ignored — silently dropping it would let a caller believe
 *    it had been honoured, and "sign as the Managing Director by typing it into
 *    a form" is the exact attack this rule exists to stop.
 *
 * 2. assurance_level RECORDS EVIDENCE COLLECTED, never what was requested. The
 *    preset states a target; this service states the outcome.
 *
 * 3. A ROW IS NEVER DELETED OR OVERWRITTEN. Revocation sets a triple.
 *    Amendment changes nothing at all — it is derived on read.
 */
"use strict";

const repo = require("./document_signature.repo");
const vaultRepo = require("../document_vault/document_vault.repo");
const events = require("./document_signature.events");
const canonical = require("../../../services/signatures/canonical");
const tokens = require("../../../services/signatures/tokens");
const presets = require("../../../services/signatures/presets");
const verifyLink = require("../../../services/signatures/verify-link");
const registry = require("../../../services/tenant/registry.service");
const { maskIp, coarseUserAgent } = require("../../../services/signatures/mask");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { getSetting } = require("../../../shared/config/settings");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { atomically } = require("../../../shared/db/tx");
const signingWindow = require("./signing-window.service");

/** Plain-language assurance, for anything a non-engineer will read. */
const METHOD_WORDS = {
  SES:     { fr: "Signé depuis une session authentifiée", en: "Signed from an authenticated session" },
  AES_OTP: { fr: "Vérifié par code e-mail",               en: "Verified by email code" },
  AES_PASSKEY: { fr: "Vérifié par passkey",                en: "Verified by passkey" },
  // Meeting 6, F6: made under a 5-minute signing window that one passkey /
  // code proof opened — said as such, never as a fresh proof per document.
  AES_PASSKEY_WINDOW: { fr: "Vérifié par passkey, dans une fenêtre de signature de 5 minutes", en: "Verified by passkey, within a 5-minute signing window" },
  AES_OTP_WINDOW: { fr: "Vérifié par code e-mail, dans une fenêtre de signature de 5 minutes", en: "Verified by email code, within a 5-minute signing window" },
  // The login password (14800). Ranked below a passkey and a code, and the
  // paper no longer names the method, so the verification page MUST.
  AES_PASSWORD: { fr: "Vérifié par mot de passe", en: "Verified by password" },
  AES_PASSWORD_WINDOW: { fr: "Vérifié par mot de passe, dans une fenêtre de signature de 5 minutes", en: "Verified by password, within a 5-minute signing window" },
  WET:     { fr: "Signé à la main et rapproché",          en: "Signed by hand and reconciled" },
};
/** Every assurance a row may carry (migration 14210 moved this out of a CHECK). */
const ASSURANCE_LEVELS = new Set([
  "SES", "AES_PASSWORD", "AES_PASSWORD_WINDOW", "AES_OTP", "AES_PASSKEY", "AES_PASSKEY_WINDOW", "AES_OTP_WINDOW", "WET",
]);
/** Levels a proof hands over as is (14345, 14800): a passkey, a password, or a window one opened. */
const PROOF_LEVELS = new Set(["AES_PASSKEY", "AES_PASSKEY_WINDOW", "AES_OTP_WINDOW", "AES_PASSWORD", "AES_PASSWORD_WINDOW"]);
/**
 * The assurance ladder (guide §3.3). The password sits between a session and
 * an emailed code: it proves the person knows their secret, on a device that
 * is already signed in, which is less than proving they hold their mailbox or
 * their phone (owner decision, Dec 2026). A window ranks with its proof.
 */
const ASSURANCE_RANK = Object.freeze({
  SES: 1, AES_PASSWORD: 1.5, AES_PASSWORD_WINDOW: 1.5,
  AES_OTP: 2, AES_OTP_WINDOW: 2, AES_PASSKEY: 2, AES_PASSKEY_WINDOW: 2, WET: 2,
});
const methodWords = (level, lang) => (METHOD_WORDS[level] || METHOD_WORDS.SES)[lang === "fr" ? "fr" : "en"];

/**
 * Resolve the live document in the shape canonical.js expects — the same shape
 * the template registry renders from, so the hash covers what is on the page.
 * Injectable so a caller that already holds the record does not re-fetch it.
 */
async function loadDoc(client, { docType, entityRef, doc = null }) {
  if (doc) return doc;
  const templateSvc = require("../../documents/template/template.service");
  // `loadRecord(client, docType, recordId)` — three positional arguments, and
  // the record id, not the entity ref. This called it as
  // `loadRecord(client, { docType, entityRef })` behind a
  // `typeof … === "function"` guard on a symbol the module did not export, so
  // the guard was always false and every caller landed on the throw below:
  // signing over HTTP returned 422 NO_DOCUMENT_LOADER, and every status read
  // degraded to UNKNOWN. Nothing failed loudly, because both callers treat a
  // failure to load as "cannot check" rather than as an error — which is the
  // right behaviour for a missing document and the wrong one for a wiring bug.
  const recordId = String(entityRef || "").split(":").slice(1).join(":");
  const rec = recordId ? await templateSvc.loadRecord(client, docType, recordId) : null;
  if (rec && rec.data) return rec.data;
  throw new AppError(
    "NO_DOCUMENT_LOADER",
    `Cannot load '${docType}' for signing. Pass the document explicitly, or add a loader to the template registry.`,
    422,
    { doc_type: docType, entity_ref: entityRef },
  );
}

/**
 * The live status of a stored signature. THIS is the staleness mechanism.
 *
 * `liveDoc` is null when the caller could not resolve the record — a deleted
 * or unloadable document reads UNKNOWN rather than AMENDED, because "we cannot
 * check" and "it changed" are different claims and only one of them accuses
 * somebody of something.
 */
function statusOf(sig, liveDoc) {
  if (sig.replaced_at) return "REPLACED";
  if (sig.revoked_at) return "REVOKED";
  if (!liveDoc) return "UNKNOWN";
  try {
    return canonical.stands(sig, liveDoc) ? "VALID" : "AMENDED";
  } catch {
    return "UNKNOWN";
  }
}

/**
 * Q5 = C: amendment is STALE AND LOUD. A signature that quietly stops counting
 * is worse than one that never existed, because nobody is told the document
 * they are relying on is no longer attested.
 *
 * Best-effort by design: this runs on a READ path, and a failure to raise the
 * flag must not stop the caller seeing that the document was amended. The
 * verdict is already computed; this is the alarm, not the finding.
 */
async function onAmendmentDetected(client, sig, liveDoc) {
  try {
    await repo.lockForAmendment(client, sig.signature_id);
    if (await repo.amendmentFlagExists(client, sig.entity_ref)) return;

    const changed = canonical.diff(sig.content_payload || {}, canonical.canonical(sig.doc_type, liveDoc, sig.payload_version, sig.content_payload));
    const fields = changed.map((c) => c.field).join(", ") || "unknown fields";
    await repo.raiseAmendmentFlag(client, {
      entityRef: sig.entity_ref,
      message: `${sig.doc_type} was signed by ${sig.signer_name} on ${new Date(sig.signed_at).toISOString().slice(0, 10)} and has changed since (${fields}). The signature no longer covers the current contents.`,
    });
    await emitEvent(client, {
      eventTypeKey: events.AMENDED, moduleKey: events.MODULE,
      entityRef: sig.entity_ref, actorUserId: null,
      payload: { signature_id: sig.signature_id, changed_fields: changed.map((c) => c.field) },
    });
    await audit(client, {
      actorUserId: null, action: events.STALE, moduleKey: events.MODULE, entityRef: sig.entity_ref,
      after: { signature_id: sig.signature_id, signed_hash: sig.content_hash, changed_fields: changed.map((c) => c.field) },
    });
  } catch (err) {
    logger.warn({ err: err && err.message, signature_id: sig.signature_id }, "amendment side effects failed");
  }
}

/** Shape a row for an authenticated caller. Full IP; the reveal is audited. */
/**
 * The tenant's own wording for a signing reason, by code.
 *
 * A Map, and read through `.get`: `sign_reason` originates in a request body,
 * and a plain object indexed by it answers `"constructor"` with a function —
 * the same shape that was a High CodeQL finding in canonical.js and is guarded
 * against in the client's `signature-vocab.look()`.
 */
async function reasonWordsMap(client, language) {
  try {
    const rows = await presets.reasons(client);
    return new Map(rows.map((r) => [r.reason_code, language === "en" ? r.label_en : r.label_fr]));
  } catch {
    /* @silent:parse — the reason vocabulary is a presentation lookup. A tenant
       whose settings table cannot be read still gets its signatures; the reason
       falls back to nothing rather than to a raw enum on a screen. */
    return new Map();
  }
}

/**
 * @param {Map<string,string>} [opts.reasonWords] resolved reason vocabulary.
 *   Passed in rather than looked up here because `present` is synchronous and
 *   is called once per row; one query per list, not one per signature.
 */
function present(sig, status, { language = "en", full = false, reasonWords = null } = {}) {
  return {
    signature_id: sig.signature_id,
    entity_ref: sig.entity_ref,
    doc_type: sig.doc_type,
    status,
    party: sig.party,
    identity_source: sig.identity_source,
    signer_name: sig.signer_name,
    signer_role: sig.signer_role,
    signer_email: sig.signer_email,
    preset_code: sig.preset_code,
    assurance_level: sig.assurance_level,
    assurance_words: methodWords(sig.assurance_level, language),
    // Meeting 6, F6: the 5-minute window this signature opened or was made
    // under, and when its proof was given (14345).
    signing_window_id: sig.signing_window_id || null,
    window_opened_at: sig.window_opened_at || null,
    visual_mark: sig.visual_mark,
    sign_reason: sig.sign_reason,
    /*
     * The attestation IN WORDS, in the caller's language.
     *
     * The row stores a code, the seal prints the tenant's wording for it, and
     * until now the API returned only the code — so any screen showing the
     * reason showed `APPROVED_DISPATCH`. An enum must never reach a person
     * (client/src/features/vault/signature-vocab.ts opens with that rule);
     * the seal already obeyed it and the API did not.
     */
    sign_reason_words: (reasonWords && sig.sign_reason && reasonWords.get(sig.sign_reason)) || null,
    signed_at: sig.signed_at,
    verify_code: tokens.formatCode(sig.verify_code),
    content_hash: sig.content_hash,
    artifact_hash: sig.artifact_hash,
    document_vault_id: sig.document_vault_id,
    revoked_at: sig.revoked_at,
    revoke_reason: sig.disowned_at ? disownWords(language) : sig.revoke_reason,
    disowned_at: sig.disowned_at || null,
    // The paper was corrected since (15950): by which version, and when.
    replaced_at: sig.replaced_at || null,
    replaced_by_version: sig.replaced_by_version || null,
    // What printed beside the signature (14800), as facts, not the images.
    with_signature_image: Boolean(sig.mark_image_b64),
    with_name_stamp: Boolean(sig.name_stamp_b64),
    with_company_seal: Boolean(sig.company_seal_b64),
    ip: full ? sig.ip : maskIp(sig.ip),
    device: coarseUserAgent(sig.user_agent, language),
    ...(full ? { content_payload: sig.content_payload, user_agent: sig.user_agent } : {}),
  };
}

/** Signatures on a document, each with its live status. */
async function listByRef(client, entityRef, { language = "en", doc = null } = {}) {
  if (!entityRef) throw new AppError("NO_ENTITY_REF", "entity_ref is required", 422);
  const rows = await repo.listByRef(client, entityRef);
  if (!rows.length) return [];

  let liveDoc = doc;
  if (!liveDoc) {
    try {
      liveDoc = await loadDoc(client, { docType: rows[0].doc_type, entityRef });
    } catch {
      liveDoc = null; // → UNKNOWN, never a false accusation of amendment
    }
  }

  const reasonWords = await reasonWordsMap(client, language);
  const out = [];
  for (const sig of rows) {
    const status = statusOf(sig, liveDoc);
    if (status === "AMENDED") await onAmendmentDetected(client, sig, liveDoc);
    out.push(present(sig, status, { language, reasonWords }));
  }
  return out;
}

async function get(client, id, { language = "en", full = false } = {}) {
  const sig = await repo.getById(client, id);
  if (!sig) throw new AppError("NOT_FOUND", "Signature not found", 404);
  let liveDoc = null;
  try {
    liveDoc = await loadDoc(client, { docType: sig.doc_type, entityRef: sig.entity_ref });
  } catch { /* @silent:parse — unloadable document reads UNKNOWN, not AMENDED */ }
  const status = statusOf(sig, liveDoc);
  if (status === "AMENDED") await onAmendmentDetected(client, sig, liveDoc);
  return present(sig, status, { language, full, reasonWords: await reasonWordsMap(client, language) });
}

/** The controlled signing-reason vocabulary (§3.12). Never free text. */
const reasons = (client) => presets.reasons(client);

/** The resolved card menu for a document (funnel levels 1–2). */
async function menu(client, { docType, language = "en" }) {
  return presets.resolveMenu(client, { docType, language });
}

/**
 * Sign as the session user.
 *
 * `actor` is the resolved req.user. NOTHING about the signer comes from the
 * request body — see rule 1 in the file header. The validator rejects a body
 * carrying signer_name before this is reached.
 */
async function signInternal(client, opts) {
  const {
    entityRef, docType, presetCode, signReason = null,
    markImageB64 = null, actor = {}, ip = null, userAgent = null,
    language = "en", doc = null, otpChallengeId = null,
    // One live seal per step: re-signing a step supersedes the earlier seal
    // for it instead of printing beside it (14190). Opt-in, because other
    // documents can legitimately carry two parties signing for one reason.
    supersedeStep = false,
    // The signer's proof, already settled by signing-proof.settle():
    // { assurance, otpChallengeId, passkeyCredentialId }. Required unless the
    // caller marks the seal `silent` — a hand-off (a costing's submission),
    // not an approval (owner decision, 28 Sep 2026).
    settled = null,
    silent = false,
    /*
     * "Apply My Signature" (14800). `marks` is the signer's OWN My Signature,
     * loaded on the identity connection by the caller from the session's user
     * (my_signature.service forSigning) — never from a request body. Only the
     * person can apply their signature or their name stamp: there is no
     * delegation (owner decision, Dec 2026).
     */
    marks = null,
    applyMySignature = false,
    addNameStamp = false,
    addCompanySeal = false,
    /*
     * The RECEIVING party's signature (14820): an employee acknowledging their
     * payslip. A type's "requires the company seal" binds whoever issues the
     * document in the company's name, never the person receiving it, who has
     * no company seal to give.
     */
    receipt = false,
    // The caller locked the record in this transaction before it read `doc`:
    // nobody can have changed it since, so it is not read a second time.
    held = false,
  } = opts;

  if (!entityRef) throw new AppError("NO_ENTITY_REF", "entity_ref is required", 422);
  if (!docType) throw new AppError("NO_DOC_TYPE", "doc_type is required", 422);
  if (!actor.user_id) throw new AppError("NO_ACTOR", "An authenticated user is required to sign", 401);
  if (marks && String(marks.user_id) !== String(actor.user_id)) {
    throw new AppError("NOT_YOUR_SIGNATURE", "Only you can apply your own signature.", 403);
  }

  const resolved = await presets.resolveMenu(client, { docType, language });
  // Apply My Signature takes the drawn card where the document type offers it,
  // and the type's default card otherwise (a policy that turned drawn marks off
  // for a document type still gets a signature, without the image).
  const chosenPreset = presetCode
    || (applyMySignature && resolved.cards.some((c) => c.preset_code === "DRAWN") ? "DRAWN" : resolved.default);
  const card = presets.assertAllowed(resolved, chosenPreset);

  if (signReason) {
    const allowed = await presets.reasons(client);
    if (!allowed.some((r) => r.reason_code === signReason)) {
      throw new AppError("UNKNOWN_SIGN_REASON", `'${signReason}' is not a configured signing reason.`, 422,
        { available: allowed.map((r) => r.reason_code) });
    }
  }

  const liveDoc = await loadDoc(client, { docType, entityRef, doc });
  // A person signs a paper that has been issued. A seal the system puts on a
  // step (`silent`) comes from that step, which knows its own number.
  if (!silent) await require("./signed_paper.service").assertIssued(client, docType, String(entityRef).split(":").slice(1).join(":"), liveDoc);
  const { payload, hash, version } = canonical.build(docType, liveDoc);

  // Identity, resolved server-side. A departure or a rename after this moment
  // must not rewrite a document that has already left the building, so these
  // are snapshots and not a join.
  /*
   * `job_title` IS NOT A COLUMN ON `app_user` — it is on `employee`, reached
   * through `app_user.employee_id`. This read asked for it anyway, so
   * `user.job_title` was always `undefined` and `signer_role` below was always
   * null: every seal ever issued printed a bare name where the legacy stamp
   * carried "Jean Mbarga · Chef de quai". Nothing failed, because a missing
   * column in a SELECT list is a Postgres error only when the parser can bind
   * it — and an unaliased single-table select of a non-existent column is
   * exactly the shape `check-query-columns` could not see either.
   *
   * `signatory_name` for the same reason the document projections use it: it
   * is the name a person wants ON PAPER, which is not always the one they log
   * in under. Both fall back, so a user with no employee record still signs.
   */
  const { rows: users } = await client.query(
    `SELECT u.user_id,
            COALESCE(NULLIF(btrim(e.signatory_name), ''), u.full_name) AS full_name,
            e.job_title,
            u.email
       FROM app_user u
       LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
      WHERE u.user_id = $1`,
    [actor.user_id],
  );
  const user = users[0];
  if (!user) throw new AppError("NO_ACTOR", "Signing user not found", 401);

  /*
   * Rule 2, and §6.5's step-up.
   *
   * `assurance_level` records the evidence ACTUALLY collected, never what the
   * preset asked for (§1.3(b)). A session alone is SES. A cleared step-up
   * supplies `otpChallengeId` and lifts the SAME preset to AES_OTP — which is
   * the mechanism working as designed rather than an inconsistency.
   *
   * Above the threshold the step-up is REQUIRED, and this is where that is
   * enforced. Refusing here rather than in the controller means an AI action
   * or a future endpoint cannot route around it: the choke point every
   * signature passes through is the one that asks.
   */
  if (!silent && !settled && !otpChallengeId) {
    throw new AppError(
      "SIGNING_PROOF_REQUIRED",
      "Confirm with your fingerprint or face to sign.",
      428,
      { doc_type: docType, entity_ref: entityRef },
    );
  }
  const proofOtp = otpChallengeId || (settled && settled.otpChallengeId) || null;
  const stepUp = await stepUpNeeded(client, { docType, doc: liveDoc });
  // A window opened by a passkey stands for that passkey (owner decision F6:
  // one confirmation covers the next 5 minutes); one opened by a code carries
  // that code's id in proofOtp.
  if (stepUp && !proofOtp && !(settled && (settled.assurance === "AES_PASSKEY" || settled.assurance === "AES_PASSKEY_WINDOW"))) {
    throw new AppError(
      "STEPUP_REQUIRED",
      "This document is above the amount that requires an emailed code as well as your password.",
      403,
      { doc_type: docType, entity_ref: entityRef },
    );
  }
  // What was COLLECTED (rule 2): a verified passkey, an emailed code, or
  // only the session.
  const assurance = settled && PROOF_LEVELS.has(settled.assurance)
    ? settled.assurance
    : proofOtp ? "AES_OTP" : "SES";
  // The column's CHECK was dropped by 14210 (the 13791 rule); this is the list.
  if (!ASSURANCE_LEVELS.has(assurance)) throw new AppError("BAD_ASSURANCE", "Unknown assurance level", 500);

  const vaultDoc = await vaultRepo.getByRef(client, entityRef).catch(() => null);

  // The marks this signature prints, snapshotted onto the row (14800).
  const applied = await resolveMarks(client, {
    docType, entityRef, liveDoc, card, marks, applyMySignature, addNameStamp, addCompanySeal, markImageB64, receipt,
  });

  // The 5-minute window (14345): a proof from a session opens one WITH this
  // signature, in one transaction, so a window exists only where a signature
  // proved it; a signature made under one records which (and is counted and
  // audited against it).
  const row = await atomically(client, async () => {
    const paper = require("./signed_paper.service");
    if (silent || held) await paper.lock(client, entityRef);
    else await paper.assertUnmoved(client, { entityRef, docType, hash });
    if (supersedeStep && signReason) {
      await repo.supersedeLive(client, {
        entityRef, signReason, actorUserId: user.user_id,
        reason: "Superseded: this step was signed again",
      });
    }
    let window = null;
    if (settled && settled.signingWindowId) {
      window = { window_id: settled.signingWindowId, opened_at: settled.windowOpenedAt || null };
    } else if (settled && settled.opensWindow) {
      window = await signingWindow.open(client, { ...settled.opensWindow, entityRef });
    }
    const inserted = await repo.insert(client, {
      entity_ref: entityRef,
      doc_type: docType,
      // No fingerprint of a file yet: the file on record was printed before
      // this signature. The signed one is made when the last person has signed.
      document_vault_id: vaultDoc ? vaultDoc.doc_id : null,
      payload_version: version,
      content_hash: hash,
      content_payload: JSON.stringify(payload),
      assurance_level: assurance,
      visual_mark: card.visual_mark,
      preset_code: card.preset_code,
      sign_reason: signReason,
      party: "INTERNAL",
      identity_source: "SESSION",
      signer_user_id: user.user_id,
      signer_name: user.full_name,
      signer_role: user.job_title || null,
      signer_email: user.email || null,
      mark_image_b64: applied.markImage,
      name_stamp_b64: applied.nameStamp,
      company_seal_b64: applied.sealImage,
      company_seal_entity_id: applied.sealEntityId,
      verify_code: tokens.mintVerifyCode(),
      ip,
      user_agent: userAgent,
      otp_challenge_id: proofOtp,
      passkey_credential_id: (settled && settled.passkeyCredentialId) || null,
      signing_window_id: window ? window.window_id : null,
      window_opened_at: window ? window.opened_at : null,
    });
    if (window) {
      await signingWindow.recordSignature(client, {
        windowId: window.window_id, userId: user.user_id, signatureId: inserted.signature_id, entityRef, contentHash: hash,
      });
    }
    // Their place in a signing request on this document, if they were asked.
    // Required here: the request service reads this one.
    await require("../signature_request/signature_request.service").settleOurs(client, {
      entityRef, userId: user.user_id, doc: liveDoc, actor,
    });
    return inserted;
  });

  await emitEvent(client, {
    eventTypeKey: events.SIGNED, moduleKey: events.MODULE, entityRef, actorUserId: user.user_id,
    payload: {
      signature_id: row.signature_id, doc_type: docType, preset_code: card.preset_code, assurance_level: assurance,
      name_stamp: Boolean(applied.nameStamp), company_seal: Boolean(applied.sealImage),
    },
  });
  await audit(client, {
    actorUserId: user.user_id, action: events.SIGNED, moduleKey: events.MODULE, entityRef,
    after: {
      signature_id: row.signature_id, content_hash: hash, assurance_level: assurance,
      visual_mark: card.visual_mark, preset_code: card.preset_code,
    },
    ip,
  });
  await require("./signed_paper.service").fileSoon(client, entityRef);

  return present(row, "VALID", { language });
}

/**
 * The two ticks' defaults for one document type, and whether it REQUIRES the
 * company seal (My Signature › Seal Rules, `signature_policy.stamp_defaults`).
 * Anywhere a type is not listed, both ticks are optional and start unticked.
 */
async function stampDefaults(client, docType) {
  let all = {};
  try {
    all = (await getSetting(client, "signature_policy", "stamp_defaults", {})) || {};
  } catch {
    /* @silent:parse — the defaults are a convenience; a settings read that
       fails leaves both ticks optional and unticked, which is the product's
       own default for any type nobody configured. */
    all = {};
  }
  const own = (all && typeof all === "object" && !Array.isArray(all) && Object.prototype.hasOwnProperty.call(all, docType))
    ? all[docType] || {}
    : {};
  const requireSeal = own.require_seal === true;
  return {
    require_seal: requireSeal,
    name_stamp: own.name_stamp === true,
    company_seal: requireSeal || own.company_seal === true,
  };
}

/** The corporate entity a document belongs to, when its loader knows it. */
async function docEntityId(client, { docType, entityRef, liveDoc }) {
  if (liveDoc && liveDoc.entity_id) return String(liveDoc.entity_id);
  try {
    const templateSvc = require("../../documents/template/template.service");
    const recordId = String(entityRef || "").split(":").slice(1).join(":");
    const rec = recordId ? await templateSvc.loadRecord(client, docType, recordId) : null;
    return rec && rec.entity_id ? String(rec.entity_id) : null;
  } catch {
    /* @silent:parse — no entity means the seal is chosen from the signer's
       own seals; resolveMarks refuses when that is ambiguous. */
    return null;
  }
}

/**
 * Which images this signature prints: the signer's signature, their name
 * stamp, the company seal. Each is copied onto the signature row, so a later
 * change to My Signature never rewrites a document already issued.
 *
 * A document type that REQUIRES the seal gets it whatever was ticked, and a
 * signer who has not been given it is told so plainly, before anything is
 * written. An automatic seal (a hand-off sealed on the session, `marks` null)
 * prints no images at all: only a person's own Apply My Signature does.
 */
async function resolveMarks(client, { docType, entityRef, liveDoc, card, marks, applyMySignature, addNameStamp, addCompanySeal, markImageB64, receipt = false }) {
  const out = { markImage: card.visual_mark === "DRAWN" ? markImageB64 || null : null, nameStamp: null, sealImage: null, sealEntityId: null };
  const policy = await stampDefaults(client, docType);
  const wantSeal = Boolean(addCompanySeal) || (!receipt && policy.require_seal && (applyMySignature || Boolean(marks)));

  if (applyMySignature) {
    if (!marks || !marks.signature || !marks.signature.image) {
      throw new AppError(
        "NO_SIGNATURE_ON_FILE",
        "You have not set up your signature yet. Add it on My Signature, then sign again.",
        422,
        { settings_route: "/workspace/my-signature" },
      );
    }
    if (card.visual_mark === "DRAWN") out.markImage = marks.signature.image;
  }
  if (addNameStamp) {
    if (!marks || !marks.name_stamp || !marks.name_stamp.image) {
      throw new AppError("NO_NAME_STAMP", "You have not uploaded a name stamp. Add it on My Signature.", 422,
        { settings_route: "/workspace/my-signature" });
    }
    out.nameStamp = marks.name_stamp.image;
  }
  if (wantSeal) {
    const held = (marks && Array.isArray(marks.seals) ? marks.seals : []).filter((x) => x && x.image);
    const entityId = await docEntityId(client, { docType, entityRef, liveDoc });
    const seal = entityId
      ? held.find((x) => String(x.entity_id) === entityId)
      : held.length === 1 ? held[0] : null;
    if (!seal) {
      throw new AppError(
        policy.require_seal ? "COMPANY_SEAL_REQUIRED" : "NO_COMPANY_SEAL",
        policy.require_seal
          ? "This document must carry the company seal, and you have not been given it. Ask an administrator to give you the seal on My Signature."
          : "You have not been given this company's seal.",
        422,
        { doc_type: docType, entity_id: entityId },
      );
    }
    out.sealImage = seal.image;
    out.sealEntityId = seal.entity_id;
  }
  return out;
}

/**
 * "That Wasn't Me" (14800): the signer says they did not make this signature.
 *
 * Revoked at once, so the verification page answers "revoked" with the reason,
 * and marked `disowned_at` so the history and the page can say WHY. Only the
 * signer can disown their own signature. Signing them out everywhere, the new
 * password and the administrators' alert are the caller's (my_signature
 * service), because those live on the identity connection.
 */
async function disown(client, { id, actor = {}, ip = null }) {
  const before = await repo.getById(client, id);
  if (!before || String(before.signer_user_id) !== String(actor.user_id)) {
    throw new AppError("NOT_FOUND", "Signature not found", 404);
  }
  if (before.disowned_at) throw new AppError("ALREADY_DISOWNED", "You have already reported this signature.", 409);
  const row = await repo.disown(client, { id, actorUserId: actor.user_id, reason: DISOWN_REASON });
  if (!row) throw new AppError("ALREADY_DISOWNED", "You have already reported this signature.", 409);
  await require("./signed_paper.service").oneWithdrawn(client, row.entity_ref);
  await emitEvent(client, {
    eventTypeKey: events.DISOWNED, moduleKey: events.MODULE, entityRef: row.entity_ref, actorUserId: actor.user_id,
    payload: { signature_id: id, doc_type: row.doc_type },
  });
  await audit(client, {
    actorUserId: actor.user_id, action: events.DISOWNED, moduleKey: events.MODULE, entityRef: row.entity_ref,
    before: { revoked_at: before.revoked_at }, after: { revoked_at: row.revoked_at, disowned_at: row.disowned_at },
    ip,
  });
  return row;
}

/** Stored once, in English, and said in the reader's language on the page. */
const DISOWN_REASON = "The signer reported that they did not make this signature.";
const DISOWN_WORDS = {
  fr: "Le signataire a déclaré ne pas avoir fait cette signature.",
  en: DISOWN_REASON,
};
const disownWords = (lang) => (lang === "en" ? DISOWN_WORDS.en : DISOWN_WORDS.fr);

/**
 * Every signature one person made, newest first, for their own My Signature
 * page. Their OWN full IP address: a person may see where their signature was
 * used from (§3.13 masks it for everyone else).
 */
async function historyFor(client, { userId, language = "en", limit = 100, offset = 0 }) {
  const rows = await repo.listBySigner(client, { userId, limit, offset });
  const reasonWords = await reasonWordsMap(client, language);
  return rows.map((sig) => ({
    ...present(sig, sig.replaced_at ? "REPLACED" : sig.revoked_at ? "REVOKED" : "SIGNED", { language, reasonWords }),
    ip: sig.ip || null,
    user_agent: sig.user_agent || null,
    document_number: (sig.content_payload && sig.content_payload.number) || null,
    revoke_reason: sig.disowned_at ? disownWords(language) : sig.revoke_reason,
  }));
}

/**
 * Revoke. The row survives: the public portal must keep answering "revoked" for
 * anyone holding a PDF printed before this moment, rather than 404 — otherwise
 * the holder can claim the link is merely broken.
 */
async function revoke(client, { id, reason, actor = {}, ip = null, language = "en" }) {
  if (!reason || !String(reason).trim()) {
    throw new AppError("NO_REASON", "A revocation reason is required", 422);
  }
  const before = await repo.getById(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Signature not found", 404);
  if (before.revoked_at) throw new AppError("ALREADY_REVOKED", "This signature is already revoked", 409);

  const row = await repo.revoke(client, { id, actorUserId: actor.user_id || null, reason: String(reason).trim() });
  if (!row) throw new AppError("ALREADY_REVOKED", "This signature is already revoked", 409);
  await require("./signed_paper.service").oneWithdrawn(client, row.entity_ref);

  await emitEvent(client, {
    eventTypeKey: events.REVOKED, moduleKey: events.MODULE, entityRef: row.entity_ref,
    actorUserId: actor.user_id || null, payload: { signature_id: id, reason: row.revoke_reason },
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.REVOKED, moduleKey: events.MODULE,
    entityRef: row.entity_ref, before: { revoked_at: null }, after: { revoked_at: row.revoked_at, reason: row.revoke_reason }, ip,
  });
  return present(row, "REVOKED", { language });
}

/**
 * Every live signature on a paper that is withdrawn, with nothing in its place
 * (a payroll run cancelled before it was paid). A correction goes through
 * `signed_paper.end`, which makes the next version. Returns the ids.
 */
const supersedeAll = (client, args) => require("./signed_paper.service").withdraw(client, args);

/**
 * Who verified this signature, when, and from how many distinct addresses.
 *
 * This is what replaced the deleted "paste a hash" screen (§5.7, addition i).
 * That screen asked an operator to type a fingerprint into a box and told them
 * whether it matched — a mechanism this programme removes, and one that never
 * answered a question anybody actually had. The question they DO have is this
 * one: has anyone checked the document I sent out, and from where?
 *
 * IPs are masked here as well as on the portal. §3.13 grants the full value to
 * MOD-64 `view`, but as a DELIBERATE reveal that is itself audited — a list
 * that renders forty full addresses by default is not that reveal, it is a
 * standing disclosure nobody asked for.
 */
async function scans(client, signatureId, { language = "en" } = {}) {
  const sig = await repo.getById(client, signatureId);
  if (!sig) throw new AppError("NOT_FOUND", "Signature not found", 404);
  const [rows, totals] = await Promise.all([
    repo.listScans(client, signatureId),
    repo.scanSummary(client, signatureId),
  ]);
  return {
    ...totals,
    scans: rows.map((r) => ({
      scan_id: r.scan_id,
      scanned_at: r.scanned_at,
      via: r.via,
      is_new_ip: r.is_new_ip,
      ip: maskIp(r.ip),
      device: coarseUserAgent(r.user_agent, language),
    })),
  };
}

/**
 * Retention sweep for `signature_scan` (§5.4). `ip` is personal data and
 * `signature_policy.scan_retention_days` (default 400) is the tenant's answer
 * for how long it may be held; the portal's privacy notice states that it is
 * held at all. The immutable_ledger copy is governed by its own rules and is
 * NOT touched.
 *
 * Returns the row count so a run that deleted nothing is distinguishable from
 * one that never ran.
 */
async function pruneScans(client) {
  const days = Number(await getSetting(client, "signature_policy", "scan_retention_days", 400));
  if (!Number.isFinite(days) || days <= 0) return 0;
  return repo.pruneScans(client, days);
}

const stats = (client) => repo.stats(client);

/**
 * The address of this tenant's verification portal, for staff who need to hand
 * it to a counterparty.
 *
 * ── ONE DERIVATION, SHARED WITH THE PRINTED QR ────────────────────────────
 * It calls `verifyLink.baseUrl`, which is the function that builds the URL
 * baked into every QR we print. That is the entire point of routing through it
 * rather than assembling a host here: an operator reading the address off the
 * vault hub and a customs officer scanning the paper must arrive at the same
 * place, and two derivations of "the tenant's verify host" is how they stop
 * doing so.
 *
 * ── WHY THE SLUG IS RESOLVED WHEN NO ORIGIN IS GIVEN ──────────────────────
 * An HTTP caller passes `req.get("host")` and the chain has a real host to
 * fall back to. The AI manifest has no request at all, and without a slug the
 * chain would skip past the workspace host to the APEX — a platform hostname
 * that resolves no tenant, handed to a staff member as their own address.
 * Resolving the slug costs one cached registry read and keeps the two callers
 * answering identically.
 *
 * Never throws: a tenant with nothing on file gets the apex, which is wrong but
 * harmless, where an exception would redden a hub card over a hostname.
 */
async function portalUrl(client, { origin = null } = {}) {
  let slug = null;
  if (!origin) {
    try {
      const tenantId = registry.tenantIdOf(client);
      const meta = tenantId ? await registry.workspaceOrigin(tenantId) : null;
      slug = (meta && meta.slug) || null;
    } catch (err) {
      // Logged rather than swallowed. A tenant with no subdomain row resolves
      // to null WITHOUT throwing, so reaching here means the platform lookup
      // itself failed — not an ordinary absence. The call still continues,
      // because a hub card must not redden over a hostname, but a staff member
      // being shown a less specific address than their own is worth a line.
      logger.warn({ err }, "portal URL: tenant slug lookup failed — falling back");
    }
  }
  const base = await verifyLink.baseUrl(client, { origin, slug });
  return { url: `${base}/verify` };
}

/**
 * Is the internal step-up OTP required for this document? (Q9 = C, §6.5.)
 *
 * The total is DERIVED from the document rather than passed in. PR-1's version
 * took a `totalXaf` argument, which meant every caller had to compute the same
 * figure the same way — and a caller that computed it wrong, or passed zero,
 * silently skipped the control. Reading it from the canonical payload means it
 * is the same number the signature attests to.
 *
 * Default OFF, per §1.5(b): a dispatcher signing forty delivery notes a day
 * would do forty OTP round-trips, and a control that painful gets switched off
 * — which is how the predecessor system lost its OTP. Setting the threshold to
 * zero makes the product universal-OTP with no other change.
 */
async function stepUpNeeded(client, { docType, doc }) {
  const enabled = await getSetting(client, "signature_policy", "stepup_enabled", false);
  if (enabled !== true) return false;
  const threshold = await getSetting(client, "signature_policy", "stepup_threshold_xaf", null);
  if (threshold === null || threshold === undefined) return false;
  const total = documentTotalXaf(docType, doc);
  return total !== null && total >= Number(threshold);
}

/**
 * The figure the threshold compares against, read off the canonical payload.
 *
 * A doc type with no money on its face — a delivery note, a transit order —
 * returns null and never steps up. That is correct rather than a gap: the
 * threshold is about value at risk, and a waybill carries none.
 */
function documentTotalXaf(docType, doc) {
  try {
    const payload = canonical.canonical(docType, doc);
    if (payload.totals && Number.isFinite(Number(payload.totals.total_ttc))) {
      return Number(payload.totals.total_ttc);
    }
    if (Number.isFinite(Number(payload.gross_salary))) return Number(payload.gross_salary);
  } catch {
    /* @silent:parse — a doc type with no canonical builder cannot be signed at
       all; signInternal rejects it with NO_CANONICAL_PAYLOAD before the
       threshold could matter. */
  }
  return null;
}

/** Back-compat for callers that already hold a total. Prefer stepUpNeeded. */
async function stepUpRequired(client, { totalXaf }) {
  const enabled = await getSetting(client, "signature_policy", "stepup_enabled", false);
  if (enabled !== true) return false;
  const threshold = await getSetting(client, "signature_policy", "stepup_threshold_xaf", null);
  if (threshold === null || threshold === undefined) return false;
  return Number(totalXaf || 0) >= Number(threshold);
}

module.exports = {
  listByRef, get, menu, reasons, signInternal, revoke, supersedeAll, stats,
  disown, historyFor, stampDefaults, resolveMarks, disownWords, ASSURANCE_LEVELS, ASSURANCE_RANK, DISOWN_REASON,
  scans, pruneScans, portalUrl,
  // Exported for the public portal, which detects the same amendment from the
  // other side of the wall and must raise the same flag. One detector, two
  // entry points — two would drift.
  statusOf, present, methodWords, stepUpRequired, stepUpNeeded, documentTotalXaf, loadDoc, onAmendmentDetected,
};
