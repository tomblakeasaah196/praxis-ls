// search:none My Signature is the caller's own page, reached from the account menu; it holds no records anyone else searches for.
"use strict";

const service = require("./my_signature.service");
const signingProof = require("../document_signature/signing-proof.service");
const sigService = require("../document_signature/document_signature.service");
const { readUpload } = require("../../../shared/http/upload.middleware");
const { readPermissions } = require("../../../middleware/rbac");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { appLanguage } = require("../../../shared/notifications/mail/language");

const METHOD = { AES_PASSKEY: "PASSKEY", AES_PASSWORD: "PASSWORD", AES_OTP: "OTP" };

/**
 * A change to My Signature needs a FRESH proof bound to the caller's own mark
 * reference: never the 5-minute window, never somebody else's reference
 * (signing-proof.settle refuses both). Returns the proof method for the record.
 */
async function prove(req) {
  const proof = await signingProof.fromRequest(req);
  const settled = await req.tenantDb((c) => signingProof.settle(c, {
    actor: req.user || {},
    docType: signingProof.MARK_DOC_TYPE,
    entityRef: signingProof.markRef(req.user.user_id),
    proof,
  }));
  return METHOD[settled.assurance] || "OTP";
}

const canManageSeals = async (req) => (await readPermissions(req, [["MOD-70", "edit"]]))[0];

module.exports = {
  overview: asyncHandler(async (req, res) => {
    const manage = await canManageSeals(req);
    const data = await req.identityDb((c) => service.overview(c, { userId: req.user.user_id, canManageSeals: manage }));
    res.json({ data });
  }),

  /** The ticks the signing dialog offers. */
  applyOptions: asyncHandler(async (req, res) => {
    const docType = req.validatedQuery && req.validatedQuery.doc_type;
    const mine = await req.identityDb((c) => service.applyOptions(c, req.user.user_id));
    // Which ticks start ticked for this document type, and whether it must
    // carry the company seal (My Signature › Seal Rules, stamp_defaults).
    const defaults = docType
      ? await req.tenantDb((c) => sigService.stampDefaults(c, docType))
      : { require_seal: false, name_stamp: false, company_seal: false };
    res.json({ data: { ...mine, defaults } });
  }),

  setMark: asyncHandler(async (req, res) => {
    const file = readUpload(req);
    if (!file) throw new AppError("BAD_FILE", "Choose an image to upload.", 400);
    service.kindOf(req.params.kind);
    const proofMethod = await prove(req);
    const data = await req.identityDb((c) => service.setMark(c, {
      userId: req.user.user_id,
      kindParam: req.params.kind,
      source: req.body.source,
      file,
      proofMethod,
      ip: req.ip,
      userAgent: req.get("user-agent") || null,
      slug: req.tenant && req.tenant.slug,
    }));
    res.status(201).json({ data });
  }),

  removeMark: asyncHandler(async (req, res) => {
    service.kindOf(req.params.kind);
    const proofMethod = await prove(req);
    const data = await req.identityDb((c) => service.removeMark(c, {
      userId: req.user.user_id, kindParam: req.params.kind, proofMethod, ip: req.ip, userAgent: req.get("user-agent") || null,
    }));
    res.json({ data });
  }),

  /** Every signature this person made, with the full IP: their own. */
  history: asyncHandler(async (req, res) => {
    const q = req.validatedQuery || {};
    const userId = req.user.user_id;
    const data = await req.tenantDb(async (c) => sigService.historyFor(c, {
      userId, language: q.lang || await appLanguage(c, userId), limit: q.limit, offset: q.offset,
    }));
    res.json({ data });
  }),

  /**
   * "That Wasn't Me": revoke at once (tenant), then sign out everywhere, make
   * the password unusable, email a reset link and alert the administrators
   * (identity). The response is the last thing this session receives.
   */
  disown: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => sigService.disown(c, { id: req.params.id, actor: req.user || {}, ip: req.ip }));
    const proto = process.env.NODE_ENV === "production" ? "https" : req.protocol;
    const origin = `${proto}://${req.get("host")}`;
    const after = await req.identityDb((c) => service.afterDisown(c, {
      user: req.user, signature: row, ip: req.ip, origin,
    }));
    res.json({ data: { signature_id: row.signature_id, revoked_at: row.revoked_at, disowned_at: row.disowned_at, ...after } });
  }),

  seals: asyncHandler(async (req, res) => {
    res.json({ data: await req.identityDb((c) => service.sealBoard(c)) });
  }),

  setSeal: asyncHandler(async (req, res) => {
    const file = readUpload(req);
    if (!file) throw new AppError("BAD_FILE", "Choose an image to upload.", 400);
    const proofMethod = await prove(req);
    const data = await req.identityDb((c) => service.setSeal(c, {
      entityId: req.params.entityId, file, actor: req.user || {}, proofMethod, ip: req.ip, slug: req.tenant && req.tenant.slug,
    }));
    res.status(201).json({ data });
  }),

  // SIG-01: what the seal will look like once saved. No proof: nothing is
  // stored, and the save that follows asks for it as before.
  previewSeal: asyncHandler(async (req, res) => {
    const file = readUpload(req);
    if (!file) throw new AppError("BAD_FILE", "Choose an image to upload.", 400);
    const data = await req.identityDb((c) => service.previewSeal(c, { entityId: req.params.entityId, file }));
    res.json({ data });
  }),

  setHolders: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => service.setHolders(c, {
      entityId: req.params.entityId, userIds: req.body.user_ids, actor: req.user || {}, ip: req.ip,
    }));
    res.json({ data });
  }),
};
