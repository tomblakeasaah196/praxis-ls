// search:none — signatures are read on the signed document and verified by code on the verification portal.
"use strict";

const service = require("./document_signature.service");
const signingProof = require("./signing-proof.service");
const signingWindow = require("./signing-window.service");
const mySignature = require("../my_signature/my_signature.service");
const { asyncHandler } = require("../../../utils/errors");

const lang = (req) => (req.validatedQuery && req.validatedQuery.lang) || req.query.lang || "fr";

module.exports = {
  list: asyncHandler(async (req, res) => {
    const { entity_ref: entityRef } = req.validatedQuery;
    res.json({ data: await req.tenantDb((c) => service.listByRef(c, entityRef, { language: lang(req) })) });
  }),

  get: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.get(c, req.params.id, { language: lang(req) })) });
  }),

  menu: asyncHandler(async (req, res) => {
    const { doc_type: docType } = req.validatedQuery;
    res.json({ data: await req.tenantDb((c) => service.menu(c, { docType, language: lang(req) })) });
  }),

  /**
   * What the client needs to ask for the signer's fingerprint or face on ONE
   * document: the ceremony bound to its current content hash, or
   * `has_passkey: false` so the client offers the two-tap setup first.
   */
  proofOptions: asyncHandler(async (req, res) => {
    const { entity_ref: entityRef, doc_type: docType } = req.body;
    const contentHash = await req.tenantDb((c) => signingProof.currentHash(c, { docType, entityRef }));
    const data = await req.identityDb((c) => signingProof.passkeyOptions(c, {
      userId: req.user.user_id, entityRef, contentHash, req,
    }));
    res.json({ data });
  }),

  /**
   * The 5-minute signing window on THIS session (meeting 6, F6): open or not,
   * and until when — what "Signing unlocked · 4:12 · End now" counts down.
   */
  window: asyncHandler(async (req, res) => {
    const w = await req.tenantDb((c) => signingWindow.current(c, {
      userId: req.user.user_id, sessionId: req.user.session_id || null,
    }));
    res.json({ data: signingWindow.present(w) });
  }),

  /** "End now": close this session's window before its five minutes are up. */
  endWindow: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => signingWindow.end(c, {
      userId: req.user.user_id, sessionId: req.user.session_id || null,
    }));
    res.json({ data });
  }),

  /** The fallback: email the signer a six-digit code bound to this document. */
  proofOtp: asyncHandler(async (req, res) => {
    const { entity_ref: entityRef, doc_type: docType } = req.body;
    const data = await req.tenantDb((c) => signingProof.sendOtp(c, { actor: req.user || {}, docType, entityRef }));
    res.json({ data });
  }),

  sign: asyncHandler(async (req, res) => {
    const b = req.body;
    const proof = await signingProof.fromRequest(req);
    // The signer's own My Signature, from the session's user on the identity
    // connection: only when they ask to apply it or a stamp, or the type may
    // require the company seal (resolveMarks decides).
    const marks = await req.identityDb((c) => mySignature.forSigning(c, req.user.user_id));
    const data = await req.tenantDb(async (c) => service.signInternal(c, {
      settled: await signingProof.settle(c, { actor: req.user || {}, docType: b.doc_type, entityRef: b.entity_ref, proof }),
      entityRef: b.entity_ref,
      docType: b.doc_type,
      presetCode: b.preset_code,
      signReason: b.sign_reason || null,
      markImageB64: b.mark_image_b64 || null,
      marks,
      applyMySignature: b.apply_my_signature === true,
      addNameStamp: b.add_name_stamp === true,
      addCompanySeal: b.add_company_seal === true,
      actor: req.user || {},
      // §3.13: captured server-side from the connection, never from the body.
      ip: req.ip,
      userAgent: req.get("user-agent") || null,
      language: lang(req),
    }));
    res.status(201).json({ data });
  }),

  revoke: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.revoke(c, {
      id: req.params.id, reason: req.body.reason, actor: req.user || {}, ip: req.ip, language: lang(req),
    }));
    res.json({ data });
  }),

  presets: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.presets(c)) });
  }),

  reasons: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.reasons(c)) });
  }),

  /** Who verified this signature, when, and from how many distinct addresses. */
  scans: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.scans(c, req.params.id, { language: lang(req) })) });
  }),

  stats: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.stats(c)) });
  }),

  /**
   * Where this tenant's verification portal lives, for staff who need to hand
   * the address to somebody.
   *
   * ── WHY THIS IS AN ENDPOINT AND NOT A STRING IN THE FRONTEND ─────────────
   * The browser cannot work it out. The portal is on the tenant's own PUBLIC
   * website when they have one and on this workspace host when they do not,
   * and which of those is true lives in `platform.subdomain`, a platform-
   * database table no tenant-side screen can read.
   *
   * It resolves through `verifyLink.baseUrl` — THE SAME function that builds
   * the URL printed inside every QR — so the address an operator reads off the
   * hub and the address on the paper cannot disagree. A second derivation here
   * is exactly how a staff member ends up reading out a host that 404s.
   *
   * `/verify` and not `/v/`: this is the manual-entry form, for a counterparty
   * who will type a code. `/v/{code}` is for a scanner and is meaningless
   * without a code after it.
   */
  portal: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.portalUrl(c, { origin: req.get("host") }));
    res.json({ data });
  }),
};
