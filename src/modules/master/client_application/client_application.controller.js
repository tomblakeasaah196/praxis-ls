/**
 * The staff side of the Account Opening Form B2B (15620): each company's link
 * and settings, the applications, and their decision.
 *
 * A decision is the chain's: Approve and Decline on the application ask the
 * same question Control · Approvals asks, of the same task (the 360's Pending
 * Approval card does the same for a master-data change, D1). Send Back is the
 * reviewer's own: the application goes back to the applicant to correct.
 */
"use strict";
const { asyncHandler, AppError } = require("../../../utils/errors");
const service = require("./client_application.service");
const repo = require("./client_application.repo");
const rules = require("./client_application.rules");
const careersLink = require("../../hr/careers/careers.link");
const paperLanguage = require("../../../services/documents/paper-language");

const actorOf = (req) => req.user || { user_id: null };

/** Where the public form lives: the tenant's own website, as careers links are. */
async function siteBase(req) {
  return req.tenantDb((c) => careersLink.careersBase(c, { origin: req.get("host") }));
}
const formUrl = (base, token) => (base && token ? `${base}/open-account/${token}` : null);

/** The register's `approve` grant, for a decision with no chain behind it. */
async function assertApproveGrant(req) {
  if (req.user && req.user.is_ceo) return;
  const identityCache = require("../../../shared/cache/identity-cache");
  const grants = await req.identityDb((c) => identityCache.getGrants(c, { role_ids: (req.user && req.user.role_ids) || [], module: "MOD-03" }));
  if (!grants.some((g) => g.can_approve === true)) {
    throw new AppError("PERMISSION_DENIED", "This approval is for someone else to decide.", 403);
  }
}

/** Approve or decline through the pending task: the chain's, or the record's own. */
async function decide(req, action) {
  const id = req.params.id;
  const note = req.body && typeof req.body.note === "string" ? req.body.note.trim() : null;
  const task = await req.tenantDb((c) => repo.pendingTask(c, rules.entityRef(id)));
  if (!task) throw new AppError("NOTHING_TO_DECIDE", "Nothing on this application is waiting for a decision.", 409);
  if (task.workflow_id) {
    const { assertMayDecide } = require("../../workflow/approval-permission");
    const { approvalActor } = require("../../workflow/workflow.controller");
    const workflow = require("../../workflow/workflow.service");
    await assertMayDecide(req, task.approval_task_id);
    const decider = await approvalActor(req);
    return req.tenantDb((c) => workflow.actApproval(c, {
      approvalTaskId: task.approval_task_id, action, note,
      ceoOverride: Boolean(req.body && req.body.ceo_override === true), actor: decider,
    }));
  }
  // No chain behind it (the company deleted its chain): decided on the record,
  // with the Clients `approve` grant.
  await assertApproveGrant(req);
  if (action === "reject" && String(note || "").length < 3) {
    throw new AppError("REASON_REQUIRED", "Say why this is declined", 422, { note: ["Say why this is declined."] });
  }
  const decisions = require("../../../services/workflow/decisions");
  return req.tenantDb(async (c) => {
    const out = action === "approve"
      ? await service.approve(c, { id, actor: actorOf(req) })
      : await service.reject(c, { id, actor: actorOf(req), note });
    await decisions.settle(c, rules.entityRef(id), { approved: action === "approve", actor: actorOf(req), note, notifyRequester: false });
    return out;
  });
}

/** Bytes back to the browser as a download, never rendered inline. */
function sendFile(res, { buffer, filename, type = "application/octet-stream" }) {
  const name = filename || "document";
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.set("Cache-Control", "private, no-store");
  res.set("X-Content-Type-Options", "nosniff");
  res.type(type);
  res.set("Content-Disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.send(buffer);
}

module.exports = {
  forms: asyncHandler(async (req, res) => {
    const base = await siteBase(req);
    const rows = await req.tenantDb((c) => service.companies(c));
    res.json({ data: rows.map((r) => ({ ...r, link_url: formUrl(base, r.link_token), link_token: undefined })) });
  }),
  ensureForm: asyncHandler(async (req, res) => {
    const base = await siteBase(req);
    const row = await req.tenantDb((c) => service.ensureForm(c, { entityId: req.params.entityId, actor: actorOf(req) }));
    res.json({ data: { entity_id: row.entity_id, is_enabled: row.is_enabled, link_url: formUrl(base, row.link_token) } });
  }),
  updateForm: asyncHandler(async (req, res) => {
    const base = await siteBase(req);
    const row = await req.tenantDb((c) => service.updateForm(c, { entityId: req.params.entityId, data: req.body, actor: actorOf(req) }));
    res.json({ data: { entity_id: row.entity_id, is_enabled: row.is_enabled, link_url: formUrl(base, row.link_token) } });
  }),
  formEditor: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.formEditor(c, { entityId: req.params.entityId, actor: actorOf(req) })) });
  }),
  publishForm: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.publishForm(c, { entityId: req.params.entityId, layout: req.body.layout, version: req.body.version, actor: actorOf(req) })) });
  }),
  rotateLink: asyncHandler(async (req, res) => {
    const base = await siteBase(req);
    const row = await req.tenantDb((c) => service.rotateLink(c, { entityId: req.params.entityId, actor: actorOf(req) }));
    res.json({ data: { entity_id: row.entity_id, link_url: formUrl(base, row.link_token) } });
  }),
  /** The email that carries the link, ready for the composer: subject and body in the language picked. */
  shareMail: asyncHandler(async (req, res) => {
    const base = await siteBase(req);
    const out = await req.tenantDb(async (c) => {
      const row = await service.ensureForm(c, { entityId: req.params.entityId, actor: actorOf(req) });
      const { rows } = await c.query("SELECT legal_name, trading_name, default_language, country_code FROM corporate_entity WHERE entity_id = $1", [req.params.entityId]);
      return { row, entity: rows[0] || {}, only: await paperLanguage.fixed(c, "ACCOUNT_OPENING") };
    });
    const url = formUrl(base, out.row.link_token);
    if (!url) throw new AppError("LINK_UNAVAILABLE", "This workspace has no public website address yet, so the form has no link to send", 409);
    const language = out.only ? out.only : ["en", "fr", "de"].includes(String(req.query.language)) ? String(req.query.language) : rules.langOf(out.entity.default_language);
    const supplier = out.entity.trading_name || out.entity.legal_name || "";
    res.json({ data: { ...require("./client_application.mail").shareEmail({ supplier, url, language, form: rules.resolvedForm(out.row, null), home: out.entity.country_code }), link_url: url, is_enabled: out.row.is_enabled !== false } });
  }),
  blankPdf: asyncHandler(async (req, res) => {
    const base = await siteBase(req);
    const lang = ["en", "fr", "de"].includes(String(req.query.lang)) ? String(req.query.lang) : "en";
    const out = await req.tenantDb(async (c) => {
      const form = await repo.form(c, req.params.entityId);
      return service.blankPdf(c, { entityId: req.params.entityId, language: lang, link: form ? formUrl(base, form.link_token) : null });
    });
    sendFile(res, { ...out, type: "application/pdf" });
  }),
  list: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.list(c, req.query)) })),
  count: asyncHandler(async (req, res) => res.json({ data: { open: await req.tenantDb((c) => service.openCount(c)) } })),
  get: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.get(c, { id: req.params.id, viewer: req.user })) })),
  pdf: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => service.pdf(c, { id: req.params.id, origin: `${req.protocol}://${req.get("host")}` }));
    sendFile(res, { buffer: out.buffer, filename: out.filename, type: "application/pdf" });
  }),
  document: asyncHandler(async (req, res) => {
    const out = await req.tenantDb(async (c) => {
      const docs = await repo.documents(c, req.params.id);
      const d = docs.find((x) => String(x.application_document_id) === String(req.params.documentId));
      if (!d) throw new AppError("NOT_FOUND", "Document not found", 404);
      const vault = require("../../vault/document_vault/document_vault.service");
      const { buffer } = await vault.fetchBytes(c, d.doc_id);
      return { buffer, filename: d.original_name || `${d.kind}.pdf`, type: d.content_type || "application/octet-stream" };
    });
    sendFile(res, out);
  }),
  approve: asyncHandler(async (req, res) => res.json({ data: await decide(req, "approve") })),
  reject: asyncHandler(async (req, res) => res.json({ data: await decide(req, "reject") })),
  sendEmails: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.sendEmails(c, { id: req.params.id })) });
  }),
  returnForCorrections: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.returnForCorrections(c, { id: req.params.id, reason: req.body.reason, actor: actorOf(req) })) });
  }),
};
