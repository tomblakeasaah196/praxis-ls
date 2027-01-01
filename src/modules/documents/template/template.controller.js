"use strict";
const { asyncHandler, AppError } = require("../../../utils/errors");
const service = require("./template.service");
const view = require("./template.view");
const { logger } = require("../../../config/logger");
const { sendPdf } = require("../../../shared/http/send-pdf");
const { pendingApprovalFor } = require("../../workflow/pending-approval");
const { withTurnToSign } = require("../../vault/signature_request/signature_request.turn");
const factPapers = require("../../vault/document_signature/fact-papers");
const paperLanguage = require("../../../services/documents/paper-language");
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
  /** The languages allowed for each kind of paper, for the screens that offer one. */
  languages: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => paperLanguage.byDocType(c)) })),
  getConfig: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.getConfig(c, { docType: req.params.docType, entityId: req.query.entity_id || null })) })),
  setConfig: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.setConfig(c, { docType: req.params.docType, entityId: req.body.entity_id || null, config: req.body.config || {}, actor: actor(req) })) })),
  // A caller let in by the Studio grant alone sees no real records (DT-02).
  records: asyncHandler(async (req, res) =>
    res.json({ data: req.docAccess && req.docAccess.owning === false ? [] : await req.tenantDb((c) => service.records(c, req.params.docType)) })),
  preview: asyncHandler(async (req, res) => {
    const { html, ...facts } = await req.tenantDb((c) => service.preview(c, { docType: req.params.docType, entityId: req.body.entity_id || null, recordId: req.body.record_id || null, config: req.body.config || null, origin: origin(req), language: req.body.language || null, env: req.env }));
    // The Studio shows the PDF's pages and asks for the rest without the page's
    // own HTML, which is half a megabyte.
    res.json({ data: req.query.html === "0" ? facts : { html, ...facts } });
  }),
  /**
   * The Studio's PDF: what the preview shows, as a file, kept nowhere (DT-01,
   * DT-09). Sent as bytes because there is no vault row to download from.
   */
  studioPdf: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => service.studioSheet(c, { docType: req.params.docType, entityId: req.body.entity_id || null, recordId: req.body.record_id || null, config: req.body.config || null, origin: origin(req), language: req.body.language || null, env: req.env, sampleMark: !req.body.on_screen }));
    await sendPdf(req, res, { ...out, inline: Boolean(req.body.on_screen) });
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
    const { message_ids: messageIds, ...data } = await req.tenantDb((c) => view.summary(c, { docType, recordId: id, language }));
    let mail = [];
    try {
      const userId = req.user && req.user.user_id;
      if (userId) mail = await req.identityDb((c) => view.mailHistory(c, { ref: data.ref, userId, messageIds }));
    } catch (err) {
      /* @silent:storage the history is a convenience beside the document; a
         reader whose mail cannot be read still gets the page and its file. */
      logger.warn({ err: err && err.message, doc_type: docType }, "[documents] view history without mail");
    }
    // Whose turn it is, and whether the reader may answer it here.
    const turn = data.approval && data.approval.state === "WAITING" ? await pendingApprovalFor(req, data.ref) : null;
    const approval = turn ? { ...data.approval, ...turn } : data.approval;
    res.json({ data: await withTurnToSign(req, { ...data, approval, history: view.sortHistory([...data.history, ...mail]) }, data.ref) });
  }),
  /** A paper that was refused, or made before its kind was approved, goes to its approver. */
  askApproval: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => factPapers.askAgain(c, { docType: req.params.docType, id: req.params.id, actor: actor(req) })) })),
  /**
   * The document as it prints, for the View page to show page by page. The
   * same render as Download, kept nowhere: viewing a record must not replace
   * its stored copy or the hash its signatures attest to.
   */
  pdf: asyncHandler(async (req, res) => {
    const { docType, id } = req.params;
    const language = (req.viewQuery && req.viewQuery.language) || null;
    const out = await req.tenantDb((c) => service.documentSheet(c, { docType, recordId: id, origin: origin(req), language, env: req.env }));
    await sendPdf(req, res, out);
  }),
  send: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.send(c, { docType: req.params.docType, recordId: req.params.id, entityId: req.body.entity_id || null, to: req.body.to, subject: req.body.subject, actor: actor(req), origin: origin(req), language: req.body.language || null })) })),
};
