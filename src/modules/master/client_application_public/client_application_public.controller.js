/**
 * The public Account Opening Form (15620): what a stranger holding a
 * company's link, or their own follow-up link, may do.
 *
 * PINNED TO LIVE, every call: `req.tenantDbIn("live", …)`, never `req.tenantDb`,
 * so a visitor cannot pick the TEST schema with a header (public_intake's
 * reasoning, word for word).
 */
"use strict";
// ai:none the assistant works for staff, not for applicants; staff reach applications through client_application's manifest
// search:none every row here belongs to the staff module client_application, whose search provider finds it
const { asyncHandler } = require("../../../utils/errors");
const service = require("../client_application/client_application.service");
const careersLink = require("../../hr/careers/careers.link");

const live = (req, fn) => req.tenantDbIn("live", fn);
const tenantName = (req) => (req.tenant && req.tenant.name) || "";
const slug = (req) => (req.tenant && req.tenant.slug) || null;
const originOf = (req) => `${req.protocol}://${req.get("host")}`;
const lang = (req) => (["en", "fr", "de"].includes(String(req.query.lang)) ? String(req.query.lang) : "en");

/** A PDF, as a download the browser saves under its own name. */
function sendPdf(res, { buffer, filename }) {
  const name = filename || "document.pdf";
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.set("Cache-Control", "no-store");
  res.set("X-Content-Type-Options", "nosniff");
  res.type("application/pdf");
  res.set("Content-Disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.send(buffer);
}

module.exports = {
  config: asyncHandler(async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ data: await live(req, (c) => service.publicConfig(c, { token: req.params.token })) });
  }),
  companies: asyncHandler(async (req, res) => {
    res.set("Cache-Control", "public, max-age=120");
    res.json({ data: await live(req, (c) => service.openForms(c)) });
  }),
  followCountry: asyncHandler(async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ data: await live(req, (c) => service.followCountryRules(c, { token: req.params.token, country: req.params.country })) });
  }),
  country: asyncHandler(async (req, res) => {
    // Never cached: it carries the company's form, and an edit is live at once.
    res.set("Cache-Control", "no-store");
    res.json({ data: await live(req, (c) => service.countryRules(c, { token: req.params.token, country: req.params.country })) });
  }),
  blank: asyncHandler(async (req, res) => {
    const link = await live(req, async (c) => {
      const base = await careersLink.careersBase(c, { origin: req.get("host") });
      return base ? `${base}/open-account/${req.params.token}` : null;
    });
    sendPdf(res, await live(req, (c) => service.publicBlankPdf(c, { token: req.params.token, language: lang(req), link })));
  }),
  create: asyncHandler(async (req, res) => {
    res.status(201).json({ data: await live(req, (c) => service.create(c, { token: req.params.token, answers: req.body.answers, formVersion: req.body.form_version })) });
  }),
  view: asyncHandler(async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ data: await live(req, (c) => service.followView(c, { token: req.params.token })) });
  }),
  update: asyncHandler(async (req, res) => {
    res.json({ data: await live(req, (c) => service.updateAnswers(c, { token: req.params.token, answers: req.body.answers, formVersion: req.body.form_version })) });
  }),
  addDocument: asyncHandler(async (req, res) => {
    res.status(201).json({
      data: await live(req, (c) => service.addDocument(c, {
        token: req.params.token, kind: req.body.kind, filename: req.body.filename, dataUrl: req.body.data_url, slug: slug(req),
      })),
    });
  }),
  removeDocument: asyncHandler(async (req, res) => {
    res.json({ data: await live(req, (c) => service.removeDocument(c, { token: req.params.token, documentId: req.params.documentId })) });
  }),
  signStart: asyncHandler(async (req, res) => {
    res.json({ data: await live(req, (c) => service.signStart(c, { token: req.params.token, tenantName: tenantName(req) })) });
  }),
  signResend: asyncHandler(async (req, res) => {
    res.json({ data: await live(req, (c) => service.signResend(c, { token: req.params.token, tenantName: tenantName(req) })) });
  }),
  signComplete: asyncHandler(async (req, res) => {
    res.json({
      data: await live(req, (c) => service.signComplete(c, {
        token: req.params.token, code: req.body.code, presetCode: req.body.preset_code,
        markImageB64: req.body.mark_image_b64 || null, stampImageB64: req.body.stamp_image_b64 || null,
        ip: req.ip, userAgent: req.get("user-agent") || null, origin: originOf(req), slug: slug(req),
      })),
    });
  }),
  pdf: asyncHandler(async (req, res) => {
    sendPdf(res, await live(req, (c) => service.followPdf(c, { token: req.params.token, origin: originOf(req) })));
  }),
};
