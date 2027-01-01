// search:none — compliance flags point at a record (client, file) that ⌘K finds; the flags are a queue on Vault.
"use strict";
const service = require("./compliance_flag.service");
const requests = require("./compliance_request.service");
const emailPapers = require("./compliance_email_papers.service");
const vaultPreview = require("../document_vault/document_vault.preview");
const vault = require("../document_vault/document_vault.service");
const { contentDisposition } = require("../../../shared/http/content-disposition");
const { logger } = require("../../../config/logger");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendPaged } = require("../../../shared/http/paged");
const { readPermissions } = require("../../../middleware/rbac");
const actor = (req) => req.user || { user_id: null };
// Staff flags name an employee: shown only to a reader who may open Employees.
const seesStaff = async (req) => (await readPermissions(req, [["MOD-02", "view"]]))[0] === true;
// Whose email a file came in is for a reader who has Mail at all; whether they
// may open THAT email is asked row by row (compliance_email_papers.repo).
const readsMail = async (req) => (await readPermissions(req, [["MOD-72", "view"]]))[0] === true;
/** The file asked for and who asks: what they may read of the mail decides what they are shown. */
const paper = async (req) => ({
  clientId: req.params.partyId, attachmentId: req.params.attachmentId, actor: actor(req), readsMail: await readsMail(req),
});
/** Read from a client's page: written in the file's own activity, and never what fails the read. */
const opened = (req, docId, action) =>
  req.tenantDb((c) => vault.recordAccess(c, { docId, userId: req.user && req.user.user_id, action }))
    .catch((err) => logger.warn({ err, doc_id: docId }, "[compliance] access not recorded"));
// Mail is sent on identity storage and the request is recorded on the
// request's own schema; the service runs each step on the right one.
const dbs = (req) => ({ tenantDb: req.tenantDb, identityDb: req.identityDb });
const sendCtx = (req) => ({ actor: actor(req), env: req.env || "live", slug: req.tenant && req.tenant.slug });

module.exports = {
  catalogue: asyncHandler(async (_req, res) => res.json({ data: service.catalogue() })),
  // UI callers opt into paging with limit/offset. Calls without those params
  // retain the legacy full-array contract used by service and AI consumers.
  list: asyncHandler(async (req, res) => {
    if (req.query.limit !== undefined || req.query.offset !== undefined) {
      const result = await req.tenantDb((c) => service.listPaged(c, req.query));
      return sendPaged(res, result);
    }
    return res.json({ data: await req.tenantDb((c) => service.list(c, req.query)) });
  }),
  board: asyncHandler(async (req, res) => {
    const canSeeStaff = await seesStaff(req);
    return res.json({ data: await req.tenantDb((c) => service.board(c, req.query, { canSeeStaff })) });
  }),
  waivers: asyncHandler(async (req, res) => {
    const canSeeStaff = await seesStaff(req);
    return sendPaged(res, await req.tenantDb((c) => service.waivers(c, req.query, { canSeeStaff })));
  }),
  run: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.run(c, { rules: req.body.rules, actor: actor(req) })) })),
  waive: asyncHandler(async (req, res) => {
    const canSeeStaff = await seesStaff(req);
    return res.json({ data: await req.tenantDb((c) => service.waive(c, { id: req.params.id, reason: req.body.reason, actor: actor(req), canSeeStaff })) });
  }),
  revokeWaiver: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.revokeWaiver(c, { id: req.params.id, actor: actor(req) })) })),
  syncParty: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.syncParty(c, { kind: req.params.kind, partyId: req.params.partyId })) })),
  requestOptions: asyncHandler(async (req, res) => {
    const opts = await req.tenantDb((c) => requests.options(c, { kind: req.params.kind, partyId: req.params.partyId }));
    const mailboxes = await req.identityDb((c) => requests.senderMailboxes(c, actor(req)));
    return res.json({ data: { ...opts, mailboxes } });
  }),
  request: asyncHandler(async (req, res) => res.status(202).json({
    data: await requests.request(dbs(req), { kind: req.params.kind, partyId: req.params.partyId, input: req.body, ...sendCtx(req) }),
  })),
  chaseOptions: asyncHandler(async (req, res) => res.json({
    data: await requests.chaseOptions(dbs(req), { requestId: req.params.id, actor: actor(req) }),
  })),
  chase: asyncHandler(async (req, res) => res.status(202).json({
    data: await requests.chase(dbs(req), { requestId: req.params.id, input: req.body, ...sendCtx(req) }),
  })),
  approve: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => requests.approve(c, { receivedId: req.params.id, input: req.body, actor: actor(req) })),
  })),
  emailPapers: asyncHandler(async (req, res) => {
    const asked = await paper(req);
    res.json({ data: await req.tenantDb((c) => emailPapers.list(c, asked)) });
  }),
  emailPaperPreview: asyncHandler(async (req, res) => {
    const asked = await paper(req);
    const { file, doc } = await req.tenantDb(async (c) => {
      const found = await emailPapers.find(c, asked);
      return { file: found, doc: await vaultPreview.loadDocument(c, found.vault_id) };
    });
    if (!doc) throw new AppError("NOT_FOUND", "That file was not found", 404);
    // The same answer as the vault's own preview, which the preview window reads.
    const out = await vaultPreview.previewDocument(doc, { slug: req.tenant && req.tenant.slug });
    res.setHeader("X-Praxis-Preview", out.kind);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    if (out.buffer) {
      res.setHeader("Content-Type", out.kind === "pdf" ? "application/pdf" : out.contentType);
      res.setHeader("Content-Disposition", contentDisposition(file.filename, { fallback: "document", inline: true }));
      res.send(out.buffer);
    } else {
      res.json({ data: { kind: out.kind, html: out.html, truncated: out.truncated, reason: out.reason } });
    }
    await opened(req, file.vault_id, "OPENED");
  }),
  emailPaperDownload: asyncHandler(async (req, res) => {
    const asked = await paper(req);
    const { file, buffer } = await req.tenantDb(async (c) => {
      const found = await emailPapers.find(c, asked);
      return { file: found, buffer: (await vault.fetchBytes(c, found.vault_id)).buffer };
    });
    res.setHeader("Content-Type", file.content_type || "application/octet-stream");
    res.setHeader("Content-Disposition", contentDisposition(file.filename, { fallback: "attachment" }));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
    await opened(req, file.vault_id, "DOWNLOADED");
  }),
  matchEmailPaper: asyncHandler(async (req, res) => {
    const asked = await paper(req);
    res.status(201).json({ data: await req.tenantDb((c) => emailPapers.match(c, { ...asked, input: req.body })) });
  }),
  dismissEmailPaper: asyncHandler(async (req, res) => {
    const asked = await paper(req);
    res.json({ data: await req.tenantDb((c) => emailPapers.dismiss(c, asked)) });
  }),
  sendBack: asyncHandler(async (req, res) => res.status(202).json({
    data: await requests.sendBack(dbs(req), { receivedId: req.params.id, input: req.body, ...sendCtx(req) }),
  })),
};
