"use strict";
/**
 * The public quotation link (lean revamp §3.4 "The link"): read, download,
 * accept on the signature programme, decline.
 *
 * PUBLIC ROUTES ARE PINNED TO LIVE, as every anonymous route is. These
 * endpoints are reachable with no session, so the caller is an anonymous
 * visitor. `req.tenantDb` resolves the environment from the `X-Praxis-Env`
 * header, which means that visitor chose it: sending `X-Praxis-Env: sandbox`
 * made a website submission land in the tenant's SANDBOX schema (verified on
 * the old public proposal link, which this module replaced) and made sandbox
 * rows publicly readable. `req.tenantDbIn("live", …)` is the same mechanism
 * the careers module uses for exactly this reason
 * (src/middleware/tenant-context.js). Every route is rate-limited; the
 * answering routes far tighter than the read, and keyed on the token, so one
 * link cannot be hammered from many addresses.
 */
const express = require("express");
const { quotation: shared, shipmentStart } = require("@praxis/shared");
const { makeLimiter } = require("../../../shared/http/rate-limit");
const { publicReader } = require("../../../middleware/public-reader");
const { asyncHandler } = require("../../../utils/errors");
const { body } = require("../../../shared/http/validate");
const { sendPictures } = require("../../../shared/http/send-pdf");
const s = require("./quotation_public.service");

const router = express.Router();
// Nobody is signed in here: the company wall is told so (ACC-09).
router.use(publicReader);
const limit = makeLimiter({ name: "quotation-public", max: 120, windowMs: 15 * 60 * 1000 });
const pdfLimit = makeLimiter({ name: "quotation-public-pdf", max: 20, windowMs: 15 * 60 * 1000 });
/**
 * Keyed on the link's token (read off the path: `req.params` is not set when a
 * limiter runs), so a client's office behind one NAT is not throttled by a
 * colleague; the IP when there is no token, which is what a scanner sends.
 */
const byToken = (req) => {
  const [, token] = String(req.path || "").split("/");
  return token ? `t:${token}` : `ip:${req.ip}`;
};
const answerLimit = makeLimiter({ name: "quotation-public-answer", max: 20, windowMs: 15 * 60 * 1000, keyGenerator: byToken });
/** Drawing a document's pages costs a second of a processor; the same pages again, nothing (pdf-cache.js). */
const pagesLimit = makeLimiter({ name: "quotation-public-pages", max: 60, windowMs: 15 * 60 * 1000, keyGenerator: byToken });

const lang = (req) => {
  const v = String(req.query.lang || "").toUpperCase().slice(0, 2);
  return v === "FR" || v === "EN" ? v : null;
};
const tenantName = (req) => (req.tenant && req.tenant.name) || "";
const live = (req, fn) => req.tenantDbIn("live", fn);

router.get("/:token", limit, asyncHandler(async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ data: await live(req, (c) => s.open(c, { token: req.params.token, language: lang(req), ip: req.ip, ua: req.get("user-agent") || "", html: req.query.html !== "0" })) });
}));

router.get("/:token/pages", limit, pagesLimit, asyncHandler(async (req, res) => {
  await sendPictures(req, res, await live(req, (c) => s.sheet(c, { token: req.params.token, language: lang(req) })));
}));

router.get("/:token/pdf", pdfLimit, asyncHandler(async (req, res) => {
  const { buffer, filename } = await live(req, (c) => s.download(c, { token: req.params.token, language: lang(req), ip: req.ip, ua: req.get("user-agent") || "" }));
  res.set("Cache-Control", "no-store").type("application/pdf").set("Content-Disposition", `attachment; filename="${filename}"`).send(buffer);
}));

router.post("/:token/accept/start", answerLimit, body(shared.linkAcceptStart), asyncHandler(async (req, res) => {
  res.json({ data: await live(req, (c) => s.startAccept(c, { token: req.params.token, fullName: req.body.full_name, role: req.body.role || null, lang: lang(req) || "EN", tenantName: tenantName(req) })) });
}));

router.post("/:token/accept/resend", answerLimit, body(shared.linkResend), asyncHandler(async (req, res) => {
  res.json({ data: await live(req, (c) => s.resendCode(c, { token: req.params.token, fullName: req.body.full_name || null, lang: lang(req) || "EN", tenantName: tenantName(req) })) });
}));

/** The code and the mark, as signature_public.complete takes them. */
const completion = (req) => ({
  token: req.params.token, code: req.body.code, presetCode: req.body.preset_code, fullName: req.body.full_name, role: req.body.role || null,
  markImageB64: req.body.mark_image_b64 || null, ip: req.ip, userAgent: req.get("user-agent") || null, lang: lang(req) || "EN",
  origin: `${req.protocol}://${req.get("host")}`,
});
router.post("/:token/accept/complete", answerLimit, body(shared.linkAcceptComplete), asyncHandler(async (req, res) => {
  res.json({ data: await live(req, (c) => s.completeAccept(c, completion(req))) });
}));

router.post("/:token/accept", answerLimit, body(shared.linkAcceptConfirm), asyncHandler(async (req, res) => {
  res.json({ data: await live(req, (c) => s.confirmAccept(c, { token: req.params.token, fullName: req.body.full_name, role: req.body.role || null, ip: req.ip, lang: lang(req) || "EN" })) });
}));

// The optional shipment answers after accepting (E2E-37).
router.post("/:token/shipment", answerLimit, body(shipmentStart.answers), asyncHandler(async (req, res) => {
  res.json({ data: await live(req, (c) => s.shipment(c, { token: req.params.token, answers: req.body })) });
}));

// Refusing takes a name and a code, as accepting does (SIG-30). Asked again, the code is sent again.
router.post("/:token/decline/start", answerLimit, body(shared.linkDeclineStart), asyncHandler(async (req, res) => {
  res.json({ data: await live(req, (c) => s.startDecline(c, { token: req.params.token, fullName: req.body.full_name, lang: lang(req) || "EN", tenantName: tenantName(req) })) });
}));

/** A refusal, as `s.decline` takes it. */
const refusal = (req) => ({
  token: req.params.token, reasonCode: req.body.reason_code, note: req.body.note || null, fullName: req.body.full_name || null, code: req.body.code || null,
  ip: req.ip, userAgent: req.get("user-agent") || null, lang: lang(req) || "EN",
});
router.post("/:token/decline", answerLimit, body(shared.clientDecline), asyncHandler(async (req, res) => {
  res.json({ data: await live(req, (c) => s.decline(c, refusal(req))) });
}));

module.exports = { basePath: "/public/quotations", feature: null, idParam: "text", router };
