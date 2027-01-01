/**
 * The public signing page (MOD-64) — doc/SIGNATURE_ENGINEERING_GUIDE.md §6.6.
 *
 * A counterparty on a phone, with no account, holding a link. This is what
 * answers them.
 *
 * ══════════════════════════════════════════════════════════════════════════
 * THE FOUR RULES THIS FILE EXISTS TO KEEP
 *
 * 1. NOTHING HERE READS AN ADDRESS FROM THE BODY. Q7 = C is forbidden
 *    (§6.3): there is no path where a signer supplies the address their own
 *    OTP goes to. `resolve()` returns the address MASKED and the validator
 *    has no `email` field at all — so a caller sending one is rejected, not
 *    ignored. What a signer MAY state is their name and role, which is
 *    `identity_source = 'DECLARED'`, and the portal and certificate both say
 *    the name is CLAIMED while the email is PROVED (§1.3(d)).
 *
 *    For a client or a lead the name also chooses WHO proves it (SIG-23): it
 *    must be one of the people they told us may sign, and the code goes to that
 *    person's own address, wherever the link itself was sent.
 *
 * 2. EVERY COMPLETION PASSES THROUGH VERIFICATION (Q1, §1.5(b)). STAMP and
 *    DRAWN both take the emailed code with the signature itself (SIG-35), with
 *    no threshold and no setting that disables it. The database says so too —
 *    `ck_sig_external_verified` in 10771 — so a future endpoint cannot get it
 *    wrong either.
 *
 *    A REFUSAL IS AN ANSWER TOO (SIG-30): `/decline` takes the name and the code
 *    in the same call. The link is also in the mailbox of everybody in copy.
 *
 * 3. `/complete` RE-DERIVES THE CANONICAL HASH (§1.3(a)). Mismatch → 409
 *    DOCUMENT_AMENDED, the request moves to AMENDED, every signed party is
 *    notified, a compliance flag is raised. This is what stops party B signing
 *    something party A never saw.
 *
 * 4. THE MENU IS RESOLVED SERVER-SIDE ON EVERY RENDER (§3.4). A menu resolved
 *    once at dispatch and trusted thereafter would keep offering a card after
 *    the tenant turned it off.
 * ══════════════════════════════════════════════════════════════════════════
 */
"use strict";

const crypto = require("crypto");
const requestService = require("../signature_request/signature_request.service");
const repo = require("../signature_request/signature_request.repo");
const mail = require("../signature_request/signature_request.mail");
const events = require("../signature_request/signature_request.events");
const sigRepo = require("../document_signature/document_signature.repo");
const wetRepo = require("../signature_wet/signature_wet.repo");
const sharp = require("sharp");
const { normalizeSignature, fromDataUrl } = require("../../../services/signatures/mark-normalize");

// The stored mark's ceiling, the same as the validator's mark_image_b64 cap.
const MARK_MAX_B64 = 200_000;
const sigService = require("../document_signature/document_signature.service");
const signatories = require("../../master/party_signatory/party_signatory.service");
const canonical = require("../../../services/signatures/canonical");
const tokens = require("../../../services/signatures/tokens");
const copies = () => require("../signature_wet/signed_copy.service");
const presets = require("../../../services/signatures/presets");
const otp = require("../../../services/signatures/otp");
const summary = require("../../../services/signatures/summary");
const { takesComments } = require("../../../services/signatures/paper-rules");
const { atomically } = require("../../../shared/db/tx");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

/**
 * One answer for every way a link can fail to resolve.
 *
 * Same reasoning as the verification portal's single 404 (§5.4): a caller must
 * not be able to tell "no such token" from "expired" from "already signed",
 * because each distinction is a free bit against a credential. The ONE
 * exception is a settled party, below — a counterparty who already signed
 * needs to be told so rather than left retrying.
 */
const notFound = () => new AppError("NOT_FOUND", "This signing link is not valid.", 404);

const langOf = (v) => (String(v || "").toLowerCase().startsWith("fr") ? "fr" : "en");

/**
 * A doc type as a person would say it, from the template registry's own
 * bilingual title. Falls back to the code humanised — never to the raw enum,
 * because a fallback that shows `FINAL_INVOICE` is the defect this exists to
 * remove.
 */
function docTypeLabel(docType, language) {
  try {
    const registry = require("../../../services/documents/templates/registry");
    const tpl = registry.get(docType);
    if (tpl && tpl.title) return language === "en" ? tpl.title.en : tpl.title.fr;
  } catch {
    /* @silent:parse — an unregistered doc type has no title to resolve; the
       humanised code below is a better answer than failing the page. */
  }
  return String(docType || "").toLowerCase().replace(/_/g, " ").replace(/^./, (m) => m.toUpperCase());
}

/**
 * Resolve a presented token to its party and request.
 *
 * By HMAC over the pepper candidates — the plaintext was emailed once and
 * never stored, so this is the only way in. An expired link and a forged one
 * are the same 404.
 */
async function resolveToken(client, token) {
  if (!token || typeof token !== "string" || token.length < 20 || token.length > 200) throw notFound();
  let candidates;
  try {
    candidates = tokens.signTokenCandidates(token);
  } catch (err) {
    // The pepper is missing or too short. That is an operator error, not a
    // caller error, and it must be loud in the log. On the wire it is a 503
    // with a plain sentence (E2E-04): a 404 told a client holding a good link
    // that it was not valid, and the page offered nothing to do next.
    logger.error({ err: err && err.message }, "signing token pepper is not configured");
    // E2E-04: the signer is told signing is unavailable, not that their link
    // is invalid (it may well be valid). Nothing about the secret is said.
    throw new AppError(
      "SIGNING_UNAVAILABLE",
      "Online signing is not available right now. Reply to the email this came with and the team will help.",
      503,
    );
  }

  const party = await repo.getPartyByTokenHmac(client, candidates);
  if (!party) throw notFound();
  if (party.sign_expires_at && new Date(party.sign_expires_at).getTime() <= Date.now()) throw notFound();

  const request = await repo.getRequest(client, party.request_id);
  if (!request) throw notFound();

  // The language this person is asked in (signature_request.language.js): the
  // page, its emails and the document are in it. `only` when the company allows
  // this paper one language (LAN-02), and the page then offers no other.
  const { language, fixed } = await require("../signature_request/signature_request.language")
    .settle(client, { docType: request.doc_type, entityRef: request.entity_ref, party });
  return { party: { ...party, language }, request, only: fixed };
}

/** A settled party gets a plain answer rather than the signing form. */
function assertSignable(party, request) {
  if (party.status === "SIGNED") {
    throw new AppError("ALREADY_SIGNED", "You have already signed this document.", 409);
  }
  if (party.status === "DECLINED") {
    throw new AppError("ALREADY_DECLINED", "You have already declined this document.", 409);
  }
  if (["COMPLETED", "DECLINED", "VOIDED", "EXPIRED"].includes(request.status)) {
    throw new AppError("REQUEST_CLOSED", "This signature request is closed.", 409, { status: request.status });
  }
  if (request.status === "AMENDED") {
    throw new AppError(
      "DOCUMENT_AMENDED",
      "This document changed after the request was created. The sender has to reissue it.",
      409,
    );
  }
}

// ───────────────────────────────────────────────────────────────────────────
// GET /public/sign/:token
// ───────────────────────────────────────────────────────────────────────────

/** Where this link stands: what the page shows instead of a form that would be refused. */
function stateOf(party, request) {
  if (party.status === "SIGNED") return "SIGNED";
  if (party.status === "DECLINED") return "DECLINED";
  if (request.status === "AMENDED") return "AMENDED";
  return ["COMPLETED", "DECLINED", "VOIDED", "EXPIRED"].includes(request.status) ? "CLOSED" : "OPEN";
}

/**
 * The signature this person already gave, for whoever opens the link again.
 * `replaced`: the paper was corrected since (D4), so theirs is on the version before.
 */
async function givenBy(client, { party, request }) {
  const rows = (await sigRepo.listByRef(client, request.entity_ref))
    .filter((r) => r.signature_request_id === request.request_id && r.signer_email === party.email);
  const row = rows.find((r) => !r.revoked_at);
  return {
    replaced: !row && rows.some((r) => r.replaced_at),
    signed: row
      ? { name: row.signer_name, role: row.signer_role || null, signed_at: row.signed_at, verify_code: tokens.formatCode(row.verify_code) }
      : null,
  };
}

/** The ways this person can sign, and no other (SIG-06): the tenant's, narrowed to the sender's. */
async function waysToSign(client, { party, request, language }) {
  const menu = await presets.resolveMenu(client, { docType: request.doc_type, language });
  const allowed = new Set(party.allowed_presets || request.allowed_presets || []);
  const cards = menu.cards.filter((c) => allowed.has(c.preset_code));
  const first = cards.some((c) => c.preset_code === menu.default) ? menu.default : cards[0] && cards[0].preset_code;
  return menuOf(cards, first);
}

/**
 * `blocked` stays, always empty. A browser that had held the staff app before
 * 26/12/2026 can open a link already sent on the page it kept, and that page
 * counts this list: without it, it stopped on an error instead of opening.
 */
const menuOf = (cards = [], first = null) => ({ cards, default: first || null, blocked: [] });

/**
 * The signing page's payload: what is being signed, who the signer is, and
 * the ways they can sign.
 *
 * Rule 4 lives here — the ways are resolved through all four funnel levels on
 * every render, then narrowed to what the sender allowed. One that is not
 * available is left out (SIG-06, 26/12/2026): it used to come back greyed out
 * with a reason, and a client read it as a page that was broken.
 */
async function resolve(client, { token, lang = null, markViewed = true, env = "live" }) {
  const { party, request, only } = await resolveToken(client, token);
  const about = await mail.aboutDocument(client, request.entity_ref);
  // The reader's own choice, else the language they are asked in.
  const language = langOf(only || lang || party.language);

  const settled = stateOf(party, request);
  const { signed, replaced } = settled === "SIGNED" ? await givenBy(client, { party, request }) : { signed: null, replaced: false };
  const state = replaced ? "AMENDED" : settled;
  const menu = state === "OPEN" ? await waysToSign(client, { party, request, language }) : menuOf();

  // The document AS REQUESTED: the contents kept with the request. One sent
  // before they were kept is read from the record, and only while it waits to be
  // signed: afterwards the record may be a later draft, which is nobody's to
  // read through an old link.
  let asRequested = null;
  try {
    let payload = await repo.requestPayload(client, request.request_id);
    if (!payload && state === "OPEN") {
      const liveDoc = await sigService.loadDoc(client, { docType: request.doc_type, entityRef: request.entity_ref });
      payload = canonical.canonical(request.doc_type, liveDoc, request.payload_version);
    }
    asRequested = payload && summary.summarise(request.doc_type, payload, language);
  } catch (err) {
    logger.warn({ err: err && err.message, request_id: request.request_id }, "signing page could not summarise the document");
  }

  if (markViewed && party.status === "SENT") {
    await repo.updateParty(client, party.party_id, { status: "VIEWED", viewed_at: new Date() })
      .catch(() => { /* @silent:storage — a view stamp is telemetry; failing to
        record it must not stop the counterparty seeing the document. */ });
    await emitEvent(client, {
      eventTypeKey: events.VIEWED, moduleKey: events.MODULE, entityRef: request.entity_ref,
      actorUserId: null, payload: { request_id: request.request_id, party_id: party.party_id },
    }).catch(() => { /* @silent:storage — same. */ });
  }

  const challenge = await repo.latestOtp(client, { partyId: party.party_id });
  const onPaper = state === "OPEN" && Boolean(await wetRepo.openJobForParty(client, party.party_id));

  /*
   * The decline vocabulary travels WITH the page.
   *
   * The obvious alternative — have the page fetch `/signatures/reasons` — does
   * not work and should not be made to: that route is MOD-64 `view` behind
   * authMiddleware, and the counterparty has no account. Opening a second
   * public endpoint to serve five labels would be a second anonymous surface
   * to rate-limit, log and reason about, for data this response is already
   * making a round trip for.
   */
  const declineReasons = (await presets.reasons(client, { kind: "DECLINE", docType: request.doc_type })).map((r) => ({
    reason_code: r.reason_code,
    label: language === "en" ? r.label_en : r.label_fr,
  }));

  return {
    language,
    // The company allows this paper one language: the page shows no other.
    language_fixed: Boolean(only),
    company: about.company,
    // The link says it was made in TEST: the page tells the reader so.
    test_environment: env === "sandbox",
    status: party.status,
    state,
    signed,
    request: {
      doc_type: request.doc_type,
      /*
       * The doc type in words. §3.12's rule — "MUST NOT print engineering
       * vocabulary" — is written about the seal, but it is the same reader:
       * a counterparty asked to sign `FINAL_INVOICE` is being shown an enum,
       * and a document a court reads should not need a glossary.
       *
       * Resolved from the template registry's own bilingual title, so a doc
       * type renamed there is renamed here too.
       */
      doc_type_label: docTypeLabel(request.doc_type, language),
      doc_number: about.number,
      message: request.message,
      expires_at: request.expires_at,
      sequence_no: party.sequence_no,
      party_count: (await repo.listParties(client, request.request_id)).length,
    },
    // Rule 1: MASKED, and there is no field anywhere that writes it back.
    signer: {
      full_name: party.full_name,
      party_role: party.party_role,
      email_masked: otp.maskEmail(party.email),
      party_kind: party.party_kind,
      // They sign only if they are listed: the page asks for their name before the code.
      listed_only: needsListed(party, request),
    },
    as_requested: asRequested,
    // A paper with a space for their comments: the page has one too.
    takes_comments: takesComments(request.doc_type),
    menu,
    // They chose to sign on paper, and that copy is not back: the page says so.
    paper: onPaper,
    // The copy they sent back: we are checking it, or we could not use it and why (SIG-27).
    copy: onPaper ? await copies().standing(client, party.party_id) : null,
    decline_reasons: declineReasons,
    // Only a code still to be typed (SIG-35): one already accepted is known to the page it was typed
    // on, and one sent to refuse is not one to sign with. For both, the page asks for another.
    otp: otp.present(challenge && !challenge.verified_at && challenge.content_hash === boundTo(request) ? challenge : null),
  };
}

// ───────────────────────────────────────────────────────────────────────────
// POST /public/sign/:token/otp  and  /verify
// ───────────────────────────────────────────────────────────────────────────

/** Only somebody on their company's list signs this (SIG-23): a colleague of ours, and a request made before the rule, are not looked for. */
const needsListed = (party, request) => request.requires_signatory === true && party.party_kind === "COUNTERPARTY";

/** The person on the list this name is, or null when this paper has no list. Anybody else is refused. */
const listedPerson = (client, { party, request, fullName }) =>
  (needsListed(party, request)
    ? signatories.assertListed(client, { docType: request.doc_type, entityRef: request.entity_ref, fullName: fullName || party.full_name, sentTo: party.email })
    : null);

/** A code is somebody's: with no name typed there is nobody to send it to, whatever the page let through. */
function assertNamed(fullName) {
  if (String(fullName || "").trim().length < 2) throw new AppError("NAME_REQUIRED", "Enter your full name first. The code is for the person who answers.", 422);
}

/**
 * What a code is tied to. One sent to sign is tied to the contents, as it
 * always was; one sent to refuse ("decline"), or to send back the copy signed
 * by hand ("copy"), is tied to doing that with those contents, so none can be
 * used for another: its email told the reader what it does.
 */
const boundTo = (request, purpose = "sign") => (purpose === "sign"
  ? request.content_hash
  : crypto.createHash("sha256").update(`${purpose}:${request.content_hash}`).digest("hex"));

/**
 * Who refuses, or sends back the copy signed by hand, and the one address their
 * code goes to. Somebody on the list answers from their own address there.
 * Anybody else answers from the address this was sent to, which is the party's
 * and never that of a person in copy: neither signs anything by itself (one of
 * us looks at the copy first), so they are not turned away for not being listed.
 */
async function whoAnswers(client, { party, request, fullName }) {
  assertNamed(fullName);
  const person = needsListed(party, request)
    ? await signatories.listed(client, { docType: request.doc_type, entityRef: request.entity_ref, fullName })
    : null;
  return { person, full_name: person ? person.full_name : String(fullName).trim().slice(0, 200), email: person ? person.email : party.email };
}

/**
 * Send or resend the code: to sign, to refuse, or to send back the copy signed
 * by hand (`purpose`).
 *
 * The address comes from the list of signatories, or from the PARTY ROW where
 * there is no list; never from the caller. The code is bound to the request's
 * snapshotted `content_hash`, so it verifies one payload and cannot be replayed
 * against another document in the same window.
 */
async function sendOtp(client, { token, lang = null, tenantName = "", fullName = null, purpose = "sign" }) {
  const { party: asked, request, only } = await resolveToken(client, token);
  assertSignable(asked, request);
  assertNamed(fullName);
  if (purpose === "copy") await paperJob(client, asked);
  const signs = purpose === "sign";
  const person = !signs
    ? await whoAnswers(client, { party: asked, request, fullName })
    : await listedPerson(client, { party: asked, request, fullName });
  const party = person ? { ...asked, full_name: person.full_name, email: person.email } : asked;

  const { code, otp: row, resent } = await otp.issue(repo, client, {
    partyId: party.party_id,
    entityRef: request.entity_ref,
    contentHash: boundTo(request, purpose),
    sentTo: party.email,
  });

  const about = await mail.senderOf(client, request.entity_ref, tenantName);
  const { subject, html, text } = mail.otpEmail({
    party, request, code, tenantName, language: langOf(only || lang || party.language),
    docNumber: about.number, company: about.company, brand: about.brand, theirs: about.theirs, purpose,
  });
  await mail.send(client, {
    to: party.email, subject, html, text,
    entityRef: request.entity_ref, sendPoint: "signature.otp", entityId: about.entityId,
  });

  await audit(client, {
    actorUserId: null, action: "document_signature.otp_sent", moduleKey: events.MODULE,
    entityRef: request.entity_ref,
    after: { request_id: request.request_id, party_id: party.party_id, otp_id: row.otp_id, resent, ...(signs ? {} : { purpose }) },
  });

  return otp.present(row);
}

/** Verify the code. Returns the challenge's public shape; never the code. */
async function verifyOtp(client, { token, code, again = false, ip = null, userAgent = null }) {
  const { party, request } = await resolveToken(client, token);
  assertSignable(party, request);
  return otp.present(await codeToSign(client, { party, request, code, again, ip, userAgent }));
}

/**
 * The code to sign with, checked. `again` is the signature itself (SIG-35):
 * the page may have had it checked as it was typed, before the mark was drawn.
 */
async function codeToSign(client, { party, request, code, again = false, ip = null, userAgent = null }) {
  const before = await repo.latestOtp(client, { partyId: party.party_id });
  const row = await otp.verify(repo, client, {
    partyId: party.party_id,
    entityRef: request.entity_ref,
    contentHash: request.content_hash,
    code,
    again,
  });

  // §3.13: captured at the moment of OTP VERIFICATION — not page load, not
  // request creation. The evidentiary claim is about the act of signing.
  if (!(before && before.verified_at)) {
    await audit(client, {
      actorUserId: null, action: "document_signature.otp_verified", moduleKey: events.MODULE,
      entityRef: request.entity_ref,
      after: { request_id: request.request_id, party_id: party.party_id, otp_id: row.otp_id, user_agent: userAgent },
      ip,
    });
  }
  return row;
}

// ───────────────────────────────────────────────────────────────────────────
// POST /public/sign/:token/complete
// ───────────────────────────────────────────────────────────────────────────

/**
 * An uploaded picture of a signature, through the clean-up engine My Signature
 * uses (SET-02): the paper made transparent and the picture trimmed to the ink,
 * so it prints at the size of the signature and not of the sheet it was on.
 * The ink's colour is never changed. Returns a PNG data URL.
 */
async function cleanUploadedMark(markImageB64, language) {
  const src = fromDataUrl(markImageB64);
  if (!src) return null;
  try {
    let png = await normalizeSignature(src.buffer);
    // The mark is stored on the row (the validator's 200 KB cap). A trimmed
    // signature is far under it; a dense one is brought down to print size.
    for (const edge of [900, 600, 400]) {
      if (Math.ceil(png.length / 3) * 4 <= MARK_MAX_B64) break;
      png = await sharp(png).resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true }).png().toBuffer();
    }
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch (err) {
    if (err && err.code === "EMPTY_SIGNATURE") {
      throw new AppError(
        "EMPTY_SIGNATURE",
        language === "en"
          ? "We could not find a signature in that picture. Sign on plain paper and photograph it closer, or draw your signature."
          // @french:keep French already: the signer reads this page in the language of the request
          : "Nous ne trouvons pas de signature sur cette image. Signez sur une feuille blanche et photographiez-la de plus près, ou dessinez votre signature.",
        422,
      );
    }
    throw err;
  }
}

/**
 * Sign.
 *
 * Rules 2 and 3 both land here, in this order: the amendment check first
 * (there is no point verifying a code against a document that has moved), then
 * the OTP requirement, then the write.
 */
async function complete(client, opts) {
  const {
    token, code = null, presetCode, signReason = null, markImageB64 = null, markSource = "DRAWN",
    fullName = null, partyRole = null, comments = null,
    ip = null, userAgent = null, lang = null, sendEmail = null, origin = null,
  } = opts;
  const { party, request, only } = await resolveToken(client, token);
  const language = langOf(only || lang || party.language);
  assertSignable(party, request);

  // RULE 3 — before anything else.
  const liveDoc = await requestService.assertUnamended(client, request);
  // Everybody a request asks signs the page it was made over.
  const asked = await repo.requestPayload(client, request.request_id);
  const { payload, hash, version } = canonical.build(request.doc_type, liveDoc, asked ? request.payload_version : null, asked);

  // Words a paper has nowhere to print are refused, not lost.
  if (comments && !takesComments(request.doc_type)) {
    throw new AppError("COMMENTS_NOT_KEPT", "This document has no space for comments. Write to the sender instead.", 422);
  }

  // The card must be one the sender allowed AND one the tenant still offers.
  const menu = await presets.resolveMenu(client, { docType: request.doc_type, language });
  const senderAllowed = new Set(party.allowed_presets || request.allowed_presets || []);
  if (!senderAllowed.has(presetCode)) {
    throw new AppError("PRESET_NOT_ALLOWED", "That signature method is not available for this document.", 422,
      { preset_code: presetCode, allowed: [...senderAllowed] });
  }
  const card = presets.assertAllowed(menu, presetCode);

  // The paper card (PR-5): PRINT_SIGN is settled by returned-paper
  // reconciliation, not by an email OTP act. The signing link is still the
  // credential that lets the counterparty choose paper, but no
  // document_signature row exists until the physical copy comes back and
  // passes §8.6's corroborating checks.
  if (card.assurance_level === "WET") {
    const wet = require("../signature_wet/signature_wet.service");
    const job = await wet.issue(client, {
      requestId: request.request_id,
      partyId: party.party_id,
      entityRef: request.entity_ref,
      docType: request.doc_type,
      documentVaultId: request.document_vault_id || null,
      doc: liveDoc,
      actor: {},
    });
    return { paper: true, print_job: job, completed: false };
  }

  // RULE 2 — no threshold, no setting, no exception. This is the requirement
  // for the DIGITAL cards (STAMP, DRAWN): both are AES_OTP, and the code is
  // what makes them true. It runs after the paper branch above because the
  // paper card settles out of band, and that ordering is asserted by the
  // wiring test, so it cannot drift back.
  //
  // THE CODE COMES WITH THE SIGNATURE (SIG-35), as it does to refuse (SIG-30):
  // it is checked here, in the call it proves, against the same record, the
  // same five attempts and its time.
  if (!code) {
    throw new AppError(
      "OTP_REQUIRED",
      "Enter the code we emailed you before signing.",
      403,
      { party_id: party.party_id },
    );
  }
  const challenge = await codeToSign(client, { party, request, code, again: true, ip, userAgent });
  // The person the code was sent to is the person who signs: another name on
  // the list asks for a code of their own.
  const person = await listedPerson(client, { party, request, fullName });
  if (person && String(person.email).toLowerCase() !== String(challenge.sent_to).toLowerCase()) {
    throw new AppError("OTP_REQUIRED", "That code was sent to somebody else. Ask for a new code in your own name.", 403, { party_id: party.party_id });
  }

  if (signReason) {
    const allowed = await presets.reasons(client);
    if (!allowed.some((r) => r.reason_code === signReason)) {
      throw new AppError("UNKNOWN_SIGN_REASON", `'${signReason}' is not a configured signing reason.`, 422,
        { available: allowed.map((r) => r.reason_code) });
    }
  }

  // An uploaded picture of a signature is cleaned before anything settles, so
  // a picture with no signature in it is refused while the signer can still
  // pick another one.
  const mark = card.visual_mark === "DRAWN"
    ? (markSource === "UPLOADED" ? await cleanUploadedMark(markImageB64, language) : markImageB64)
    : null;

  // Rule 1's other half. The signer MAY refine their own name and role — that
  // is the DECLARED identity, and the portal says the name is claimed. They
  // may not touch the address, and there is no field here that would let them.
  // Somebody on the list signs under the name and the role they are listed with.
  const signerName = person ? person.full_name : String(fullName || party.full_name).trim().slice(0, 200) || party.full_name;
  const statedRole = partyRole === null ? party.party_role : String(partyRole).trim().slice(0, 120) || null;
  const signerRole = person ? person.role || statedRole : statedRole;

  const vaultDoc = await sigRepo.listByRef(client, request.entity_ref).catch(() => []);
  /*
   * "You have signed" and the signature itself, together or not at all
   * (PEO-12). The mark was saved first and on its own: had the second write
   * failed, the person was told they had already signed, there was no
   * signature, and nothing let them try again.
   */
  const { settled, row } = await atomically(client, async () => {
    const done = await repo.settleParty(client, party.party_id, "SIGNED", {
      ...(comments ? { signer_note: comments } : {}),
      // Who signed, where it said who was asked. The address the link went to stays in the audit trail (`sent_to`).
      ...(person ? requestService.answeredBy(person, signerRole) : {}),
    });
    if (!done) throw new AppError("ALREADY_SETTLED", "This party has already responded.", 409);
    // They had asked for a copy to sign by hand: nobody waits for it any more.
    await copies().putAway(client, party.party_id);
    const signature = await sigRepo.insert(client, {
      entity_ref: request.entity_ref,
      doc_type: request.doc_type,
      document_vault_id: request.document_vault_id || (vaultDoc[0] && vaultDoc[0].document_vault_id) || null,
      payload_version: version,
      content_hash: hash,
      content_payload: JSON.stringify(payload),
      assurance_level: "AES_OTP",
      visual_mark: card.visual_mark,
      preset_code: card.preset_code,
      sign_reason: signReason,
      party: "EXTERNAL",
      identity_source: "DECLARED",
      signer_name: signerName,
      signer_role: signerRole,
      signer_email: person ? person.email : party.email,
      signature_request_id: request.request_id,
      mark_image_b64: mark,
      verify_code: tokens.mintVerifyCode(),
      ip,
      user_agent: userAgent,
      otp_challenge_id: challenge.otp_id,
    });

    await emitEvent(client, {
      eventTypeKey: events.SIGNED, moduleKey: events.MODULE, entityRef: request.entity_ref,
      actorUserId: null,
      payload: {
        signature_id: signature.signature_id, request_id: request.request_id,
        party_id: party.party_id, preset_code: card.preset_code, assurance_level: "AES_OTP",
      },
    });
    await audit(client, {
      actorUserId: null, outsider: true, action: events.SIGNED, moduleKey: events.MODULE, entityRef: request.entity_ref,
      after: {
        signature_id: signature.signature_id, request_id: request.request_id, party_id: party.party_id,
        content_hash: hash, assurance_level: "AES_OTP", otp_id: challenge.otp_id,
        ...(person ? { signatory_id: person.signatory_id, link_sent_to: party.email } : {}),
      },
      ip,
    });
    return { settled: done, row: signature };
  });

  const advanced = await requestService.advance(client, {
    request, party: settled, sendEmail, language,
  });
  await require("../document_signature/signed_paper.service").fileSoon(client, request.entity_ref);

  /*
   * The certificate, on the final signature (§6.7).
   *
   * In the request path, not a queued job, and deliberately: with no PAdES
   * seal this document IS the evidentiary case, so a queue that is down means
   * a completed chain with no evidence and nobody watching for it. It is
   * idempotent on request_id, so a retry is free.
   *
   * Best-effort against the SIGNATURE, though — the signature row is written
   * and the chain is complete by this point, and failing the counterparty's
   * request because a PDF renderer hiccuped would lose an act that has already
   * legally happened. A missing certificate is recoverable by re-running
   * generateCertificate; a lost signature is not.
   */
  let certificate = null;
  if (advanced.completed === true) {
    try {
      certificate = await requestService.generateCertificate(client, {
        id: request.request_id, origin, language,
      });
    } catch (err) {
      logger.error(
        { err: err && err.message, request_id: request.request_id },
        "certificate of completion could not be generated — re-run signature_request.generateCertificate",
      );
    }
  }

  return {
    signed: true,
    certificate_doc_id: certificate ? certificate.doc_id : null,
    verify_code: tokens.formatCode(row.verify_code),
    completed: advanced.completed === true,
  };
}

/**
 * Who does this, proved in this call and never by an earlier one: their name,
 * and the code emailed to them for it. Refuses with `ask` when there is none.
 */
async function proved(client, { party, request, fullName, code, purpose, ask, again = false }) {
  const who = await whoAnswers(client, { party, request, fullName });
  if (!code) throw new AppError("OTP_REQUIRED", ask, 403, { party_id: party.party_id });
  const sent = await repo.latestOtp(client, { partyId: party.party_id });
  if (sent && String(sent.sent_to).toLowerCase() !== String(who.email).toLowerCase()) {
    throw new AppError("OTP_REQUIRED", "That code was sent to somebody else. Ask for a new code in your own name.", 403, { party_id: party.party_id });
  }
  const proof = await otp.verify(repo, client, {
    partyId: party.party_id, entityRef: request.entity_ref, contentHash: boundTo(request, purpose), code, again,
  });
  return { who, proof };
}

/**
 * Decline, with a reason from the controlled list.
 *
 * Free text on a decline is the same liability as free text on a seal (§3.12):
 * somebody eventually types something that contradicts the document, or names
 * a person. The list is in `signature_reason` with `kind = 'DECLINE'`.
 *
 * A decline does NOT cancel earlier signatures. They remain valid records of
 * what those parties attested to, and the verification portal keeps saying so.
 *
 * RULE 2 HOLDS HERE (SIG-30). It took the link alone, and the link is also in
 * the mailbox of everybody in copy: one of them refused a paper in the client's
 * name. The name and the code come in this call and are checked in it, never
 * "a code was typed on this link earlier", which whoever opens it next inherits.
 */
async function declineSigning(client, { token, reasonCode, note = null, fullName = null, code = null, lang = null, ip = null, userAgent = null }) {
  const { party, request, only } = await resolveToken(client, token);
  const language = langOf(only || lang || party.language);
  assertSignable(party, request);

  const allowed = await presets.reasons(client, { kind: "DECLINE", docType: request.doc_type });
  const chosen = allowed.find((r) => r.reason_code === reasonCode);
  if (!chosen) {
    throw new AppError("UNKNOWN_DECLINE_REASON", "Choose a reason from the list.", 422,
      { available: allowed.map((r) => r.reason_code) });
  }

  const label = language === "en" ? chosen.label_en : chosen.label_fr;
  const reason = note ? `${label}: ${String(note).slice(0, 400)}` : label;

  const { who, proof } = await proved(client, {
    party, request, fullName, code, purpose: "decline", ask: "To refuse, we check it is you, as for a signature. Enter the code we emailed you.",
  });

  await requestService.decline(client, { request, party, reason, by: who, proof: { otp_id: proof.otp_id, sent_to: who.email, user_agent: userAgent }, ip });
  return { declined: true, reason, by: { name: who.full_name, email: who.email } };
}

/**
 * The document of a request that was sent without one (PEO-01).
 *
 * "Read the full document" answered "not rendered yet", and nothing ever did
 * render it. A contract now files its PDF when it is sent; this covers the
 * links already out, and every other document sent for signature. Made once,
 * under the request's own lock, and kept on the request, so what the signer
 * reads is the file the signature is recorded against.
 *
 * In the language this person is asked in: a client written to in English
 * opened a French transit order.
 */
async function documentFor(client, { request, language = null, origin = null, env = "live" }) {
  if (request.document_vault_id) return request.document_vault_id;
  const recordId = String(request.entity_ref || "").split(":").slice(1).join(":");
  if (!recordId || !["SENT", "PARTIALLY_SIGNED"].includes(request.status)) return null;
  // The document as it was sent, or the "it has changed" answer: never a newer
  // version under an older request. Outside the transaction, because that
  // answer records the change before it refuses.
  await requestService.assertUnamended(client, request);
  return atomically(client, async () => {
    await repo.lockRequest(client, request.request_id);
    const fresh = await repo.getRequest(client, request.request_id);
    if (fresh && fresh.document_vault_id) return fresh.document_vault_id;
    const templateSvc = require("../../documents/template/template.service");
    const made = await templateSvc.generate(client, { docType: request.doc_type, recordId, actor: {}, origin, language, env });
    await repo.updateRequest(client, request.request_id, { document_vault_id: made.doc_id });
    return made.doc_id;
  });
}

/**
 * What somebody who has signed reads and downloads: the paper with their
 * signature on it, the moment they sign.
 *
 * The file on the request was printed for them to read BEFORE they signed, and
 * the link went on giving that one: the page said "Signed" and the PDF under it
 * had an empty box (review of 26/12/2026). This is the paper as every other
 * screen prints it, with everybody who has signed so far.
 *
 * Null before they sign, when the file on the request is the one they are asked
 * to sign; and when the paper no longer says what was signed, because a later
 * version is nobody's to read through an old link.
 *
 * @returns {Promise<{ html: string|null, pdf: Buffer|null, filename: string }|null>}
 */
async function signedSheet(client, { request, party, origin = null, env = "live" }) {
  if (party.status !== "SIGNED") return null;
  const { doc_type: docType, entity_ref: entityRef } = request;
  let doc;
  try {
    doc = await sigService.loadDoc(client, { docType, entityRef });
  } catch (err) {
    logger.warn({ err: err && err.message, request_id: request.request_id }, "a signed paper could not be read for its signer: they get the file they were sent");
    return null;
  }
  const asked = await repo.requestPayload(client, request.request_id);
  if (!doc || canonical.hash(docType, doc, request.payload_version, asked) !== request.content_hash) return null;
  const templateSvc = require("../../documents/template/template.service");
  const sheet = await templateSvc.documentSheet(client, {
    docType, recordId: String(entityRef).split(":").slice(1).join(":"), origin, language: party.language, env,
  });
  return { html: sheet.html || null, pdf: sheet.pdf || null, filename: sheet.filename };
}

/**
 * The copy to print, for somebody who chose to sign on paper: the document as
 * it prints now, with the code that matches the signed sheet back to this
 * request when it returns. Printed for this one reader and kept nowhere, since
 * the file on record is the one the other signatures are checked against.
 * Null until this person has chosen paper.
 */
async function printCopy(client, { request, party, origin = null, env = "live" }) {
  if (!(await wetRepo.openJobForParty(client, party.party_id))) return null;
  await requestService.assertUnamended(client, request);
  const templateSvc = require("../../documents/template/template.service");
  // Drawn, never the file on record: that one has no code to match the sheet back by.
  return templateSvc.drawSheet(client, {
    docType: request.doc_type, recordId: String(request.entity_ref).split(":").slice(1).join(":"), origin, language: party.language, env,
  });
}

/** The copy this person was given to sign by hand, for as long as it is not back. */
async function paperJob(client, party) {
  const job = await wetRepo.openJobForParty(client, party.party_id);
  if (!job) throw new AppError("NOT_ON_PAPER", "Choose to sign on paper first, then send the signed copy here.", 409);
  return job;
}

/**
 * The copy they signed by hand, sent back from this page (SIG-27): one file at a
 * time, a scan or a photo. It is kept and we are told; nothing is signed until
 * one of us has looked at it.
 *
 * With a name and a code, as to refuse (SIG-33): the link alone let anybody in
 * copy send a paper back in the client's name. One code for the pages of a copy.
 */
async function sendCopy(client, { token, file, slug, fullName = null, code = null }) {
  const { party, request } = await resolveToken(client, token);
  assertSignable(party, request);
  const job = await paperJob(client, party);
  const { who, proof } = await proved(client, {
    party, request, fullName, code, purpose: "copy", again: true, ask: "To send the signed copy, we check it is you, as for a signature. Enter the code we emailed you.",
  });
  if (!file) throw new AppError("BAD_FILE", "Choose the scan or the photo of the signed copy.", 400);
  await requestService.assertUnamended(client, request);
  await copies().receive(client, { job, party, request, file, slug, by: who, proof: { otp_id: proof.otp_id, sent_to: who.email } });
  return { received: true };
}

module.exports = {
  resolve, sendOtp, verifyOtp, complete, declineSigning, sendCopy, documentFor, signedSheet, printCopy, stateOf,
  resolveToken, assertSignable, langOf,
  cleanUploadedMark,
};
