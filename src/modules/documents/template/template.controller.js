"use strict";
const { asyncHandler, AppError } = require("../../../utils/errors");
const service = require("./template.service");
const view = require("./template.view");
const { logger } = require("../../../config/logger");
const { contentDisposition } = require("../../../shared/http/content-disposition");
const actor = (req) => req.user || { user_id: null };

/**
 * The host a printed QR should resolve on.
 *
 * Taken from the request rather than from config: a tenant is reached at its
 * OWN subdomain (middleware/host-tenent-resolver.js), so by the time this
 * handler runs the request has already proved which host this tenant answers
 * on. Deriving it any other way would risk printing a QR for a host the tenant
 * is not served from — and a wrong host on paper cannot be corrected later.
 */
const origin = (req) => `${req.protocol}://${req.get("host")}`;

module.exports = {
  list: asyncHandler(async (_req, res) => res.json({ data: service.list() })),
  getConfig: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.getConfig(c, { docType: req.params.docType, entityId: req.query.entity_id || null })) })),
  setConfig: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.setConfig(c, { docType: req.params.docType, entityId: req.body.entity_id || null, config: req.body.config || {}, actor: actor(req) })) })),
  // A caller let in by the Studio grant alone sees no real records (DT-02).
  records: asyncHandler(async (req, res) =>
    res.json({ data: req.docAccess && req.docAccess.owning === false ? [] : await req.tenantDb((c) => service.records(c, req.params.docType)) })),
  preview: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.preview(c, { docType: req.params.docType, entityId: req.body.entity_id || null, recordId: req.body.record_id || null, config: req.body.config || null, origin: origin(req), language: req.body.language || null, env: req.env })) })),
  /**
   * The Studio's PDF: what the preview shows, as a file, kept nowhere (DT-01,
   * DT-09). Sent as bytes because there is no vault row to download from.
   */
  studioPdf: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => service.studioPdf(c, { docType: req.params.docType, entityId: req.body.entity_id || null, recordId: req.body.record_id || null, config: req.body.config || null, origin: origin(req), language: req.body.language || null, env: req.env }));
    res.set("Content-Type", "application/pdf");
    res.set("Content-Disposition", contentDisposition(out.filename, { fallback: "document.pdf" }));
    res.send(out.buffer);
  }),
  // A vaulted PDF is always of a real record. Sample data used to be stored
  // here as an unmarked document under "adhoc" (DT-09).
  generate: asyncHandler(async (req, res) => {
    if (!req.body.record_id) throw new AppError("RECORD_REQUIRED", "record_id is required to generate a stored document", 422);
    return res.status(201).json({ data: await req.tenantDb((c) => service.generate(c, { docType: req.params.docType, entityId: req.body.entity_id || null, recordId: req.body.record_id || null, actor: actor(req), origin: origin(req), language: req.body.language || null, env: req.env })) });
  }),
  /**
   * Open the composer on this document.
   *
   * `edit`, not `view` (see the route): it RENDERS and vaults a PDF, which is
   * the same side effect `generate` has and the same grant it is gated on.
   */
  composePrefill: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.composePrefill(c, { docType: req.params.docType, recordId: req.params.id, entityId: req.body.entity_id || null, actor: actor(req), origin: origin(req), language: req.body.language || null })) })),
  /**
   * What the View page shows beside the document. The history's mail rows are
   * identity data and are read on that connection, through the reader's own
   * mailbox visibility; a failure there costs those rows, not the page.
   */
  view: asyncHandler(async (req, res) => {
    const { docType, id } = req.params;
    const language = (req.viewQuery && req.viewQuery.language) || null;
    const data = await req.tenantDb((c) => view.summary(c, { docType, recordId: id, language }));
    let mail = [];
    try {
      const userId = req.user && req.user.user_id;
      if (userId) mail = await req.identityDb((c) => view.mailHistory(c, { ref: data.ref, userId }));
    } catch (err) {
      /* @silent:storage the history is a convenience beside the document; a
         reader whose mail cannot be read still gets the page and its file. */
      logger.warn({ err: err && err.message, doc_type: docType }, "[documents] view history without mail");
    }
    res.json({ data: { ...data, history: view.sortHistory([...data.history, ...mail]) } });
  }),
  /**
   * The document as it prints, for the View page to show page by page. The
   * same render as Download, kept nowhere: viewing a record must not replace
   * its stored copy or the hash its signatures attest to.
   */
  pdf: asyncHandler(async (req, res) => {
    const { docType, id } = req.params;
    const language = (req.viewQuery && req.viewQuery.language) || null;
    const out = await req.tenantDb((c) => service.generate(c, { docType, recordId: id, actor: actor(req), origin: origin(req), language, env: req.env, store: false }));
    res.set("Content-Type", "application/pdf");
    res.set("Content-Disposition", contentDisposition(out.filename, { fallback: "document.pdf", inline: true }));
    res.set("Cache-Control", "private, no-store");
    res.send(out.buffer);
  }),
  send: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.send(c, { docType: req.params.docType, recordId: req.params.id, entityId: req.body.entity_id || null, to: req.body.to, subject: req.body.subject, actor: actor(req), origin: origin(req), language: req.body.language || null })) })),
};
