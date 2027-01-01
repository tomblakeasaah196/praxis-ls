// ai:none — the unauthenticated public signing page for an external counterparty: no session, so no actor the AI could act as.
"use strict";

const service = require("./signature_public.service");
const mail = require("../signature_request/signature_request.mail");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { originForSlug } = require("../../../services/signatures/verify-link");
const { signUrl } = require("../../../services/signatures/sign-link");
const { sendPictures, sendPdf } = require("../../../shared/http/send-pdf");
const { readUpload } = require("../../../shared/http/upload.middleware");

/**
 * ⚠ EVERY HANDLER READS THROUGH `req.tenantDbIn(env, …)`, NEVER `req.tenantDb`.
 *
 * `req.tenantDb` resolves the environment from the `X-Praxis-Env` header,
 * which on a route with no session means the anonymous visitor chooses it.
 *
 * `env` comes from the link's own `?e=sandbox`, put there when the link was
 * made in TEST (services/signatures/sign-link.js), as the check page's is. It
 * chooses nothing for a stranger: a token exists in the environment it was
 * minted in and in no other, so a LIVE link with `?e=sandbox` added to it is
 * simply not found. Before this, every link sent from TEST said "not valid".
 * The page says when a paper is a test.
 */
const envOf = (req) => (req.validatedQuery.e === "sandbox" ? "sandbox" : "live");
const within = (req, fn) => req.tenantDbIn(envOf(req), fn);

const token = (req) => req.validatedParams.token;
const lang = (req) => (req.body && req.body.lang) || req.validatedQuery.lang || null;

/**
 * §3.13 — captured from the connection, never from a header a caller controls.
 * `req.ip` is the address nginx actually saw: server.js sets a trust-proxy HOP
 * COUNT rather than `true`, which is what stops a client rotating its own
 * rate-limit key with a forged X-Forwarded-For.
 */
const wire = (req) => ({ ip: req.ip, userAgent: req.get("user-agent") || null });

/** The host the certificate's verification link should point at. */
const origin = (req) =>
  (req.tenant && req.tenant.slug ? originForSlug(req.tenant.slug) : `${req.protocol}://${req.get("host")}`);

/**
 * The mailer handed to the chain advance on an EXTERNAL completion.
 *
 * PR-4 found this missing and it mattered: `advance` dispatches the next
 * party's link only through a `sendEmail` it is given, and this controller
 * gave it none — so after a counterparty signed, the next party in the chain
 * was marked SENT with a token minted and nowhere delivered, and the tenant's
 * "send next link" button could not find them, because it looks for PENDING
 * parties. The chain advanced and stopped, silently, at the second signature.
 *
 * Same dispatcher shape as the internal dispatch (signature_request
 * controller): the plaintext token goes into exactly one email and nowhere
 * else, and it opens on the company's own website (sign-link.js).
 */
const chainMailer = (req, client) => async ({ party, request, token, language }) => {
  const url = await signUrl(client, token, { origin: origin(req), env: envOf(req) });
  const from = await mail.senderOf(client, request.entity_ref, (req.tenant && req.tenant.name) || "");
  const { subject, html, text } = mail.signingLinkEmail({
    // The next signer's own language, never what the person who just signed was reading.
    party, request, url, tenantName: from.company, language, brand: from.brand, docNumber: from.number, theirs: from.theirs,
  });
  await mail.send(client, {
    to: party.email, subject, html, text,
    entityRef: request.entity_ref, sendPoint: "signature.request", env: envOf(req), entityId: from.entityId,
  });
};

/**
 * What this person reads: the file on record, which is the one they sign, and
 * once they have signed, the paper with their signature on it.
 * `html` is a paper still to be printed; `buffer` a file.
 */
const documentOf = (req) => within(req, async (c) => {
  const { request, party } = await service.resolveToken(c, token(req));
  const signed = await service.signedSheet(c, { request, party, origin: origin(req), env: envOf(req) });
  if (signed) return { html: signed.html, buffer: signed.pdf, filename: signed.filename, docType: request.doc_type };
  const vaultId = await service.documentFor(c, { request, language: party.language, origin: origin(req), env: envOf(req) });
  if (!vaultId) {
    throw new AppError("NOT_READY", "The document could not be opened. Reply to the email this came with and the team will send it to you.", 409);
  }
  const vault = require("../document_vault/document_vault.service");
  const { buffer } = await vault.fetchBytes(c, vaultId);
  return { buffer, docType: request.doc_type };
});

module.exports = {
  resolve: asyncHandler(async (req, res) => {
    const data = await within(req, (c) => service.resolve(c, { token: token(req), lang: lang(req), env: envOf(req) }));
    // Never cached by a proxy: the menu is resolved per render precisely
    // because a tenant can switch a card off, and a cached page would keep
    // offering it.
    res.set("Cache-Control", "no-store");
    res.json({ data });
  }),

  sendOtp: asyncHandler(async (req, res) => {
    const tenantName = (req.tenant && req.tenant.name) || "";
    const data = await within(req, (c) => service.sendOtp(c, { token: token(req), lang: lang(req), tenantName, fullName: req.body.full_name || null, purpose: req.body.purpose }));
    res.json({ data });
  }),

  verifyOtp: asyncHandler(async (req, res) => {
    const data = await within(req, (c) => service.verifyOtp(c, {
      token: token(req), code: req.body.code, ...wire(req),
    }));
    res.json({ data });
  }),

  complete: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await within(req, (c) => service.complete(c, {
      token: token(req),
      code: b.code || null,
      presetCode: b.preset_code,
      signReason: b.sign_reason || null,
      markImageB64: b.mark_image_b64 || null,
      markSource: b.mark_source || "DRAWN",
      fullName: b.full_name || null,
      partyRole: b.party_role === undefined ? null : b.party_role,
      comments: b.comments || null,
      lang: lang(req),
      origin: origin(req),
      // The next party's link, when the chain advances on this signature.
      // See chainMailer for why this used to be missing.
      sendEmail: chainMailer(req, c),
      ...wire(req),
    }));
    res.status(201).json({ data });
  }),

  decline: asyncHandler(async (req, res) => {
    const b = req.body;
    const out = await within(req, (c) => service.declineSigning(c, {
      token: token(req), reasonCode: b.reason_code, note: b.note || null, fullName: b.full_name || null, code: b.code || null, lang: lang(req), ...wire(req),
    }));
    res.json({ data: { declined: true, reason: out.reason } });
  }),

  /** The copy they signed by hand, sent back from the page: one file a request. */
  scan: asyncHandler(async (req, res) => {
    const file = readUpload(req);
    const slug = (req.tenant && req.tenant.slug) || "tenant";
    res.status(201).json({ data: await within(req, (c) => service.sendCopy(c, { token: token(req), file, slug, fullName: req.body.full_name || null, code: req.body.code || null })) });
  }),

  /**
   * Stream the PDF being signed.
   *
   * The VAULTED bytes, never a re-render: a re-render produces different bytes
   * (Puppeteer stamps /CreationDate) and therefore a different artifact hash,
   * so the signer would be looking at a file that will never match the one the
   * portal verifies (§1.3(e)). A request sent before its document was filed has
   * it made here, once (`documentFor`).
   *
   * Afterwards it is the signed paper, not the file they read before signing.
   */
  document: asyncHandler(async (req, res) => {
    const out = await documentOf(req);
    if (out.html) {
      await sendPdf(req, res, { html: out.html, filename: out.filename });
      return;
    }
    res
      .type("application/pdf")
      .set("Cache-Control", "no-store")
      .set("Content-Disposition", `inline; filename="${out.docType.toLowerCase()}.pdf"`)
      .send(out.buffer);
  }),

  /** The same file's pages as pictures, which any phone shows (services/pdf-pictures.js). */
  pages: asyncHandler(async (req, res) => {
    const { html, buffer } = await documentOf(req);
    await sendPictures(req, res, { html, pdf: buffer });
  }),

  /** The copy to print, once this person has chosen to sign on paper. */
  print: asyncHandler(async (req, res) => {
    const sheet = await within(req, async (c) => {
      const { request, party } = await service.resolveToken(c, token(req));
      return service.printCopy(c, { request, party, origin: origin(req), env: envOf(req) });
    });
    if (!sheet) throw new AppError("NOT_FOUND", "There is no copy to print for this link.", 404);
    await sendPdf(req, res, sheet);
  }),
};
