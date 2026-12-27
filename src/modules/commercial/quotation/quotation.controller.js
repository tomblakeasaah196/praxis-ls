"use strict";
const service = require("./quotation.service");
const sending = require("./quotation.send");
const templates = require("./quotation.templates");
const document = require("./quotation.document");
const generator = require("./quotation.generator");
const repo = require("./quotation.repo");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { canSeeFinancials } = require("../../master/_shared/confidential");
const { isMasked } = require("../../../shared/rbac/field-mask");
const { margins } = require("./quotation.margins");
const { page } = require("../../../shared/db/query-helpers");
const { sendContext } = require("../../operations/_shared/paper-request");
const { sendPdf } = require("../../../shared/http/send-pdf");
const actor = (req) => req.user || { user_id: null };
/** The host a link falls back to when the tenant has no public site on file. */
const originOf = (req) => `${req.protocol}://${req.get("host")}`;
const envOf = (req) => req.env || "live";
/** Margins need both: the figures, and a role Field Visibility does not hide them from. */
const canSeeMargins = async (req) => (await canSeeFinancials(req)) && !(await isMasked(req.identityDb, req.user, "dossier.margin"));
module.exports = {
  // One page, its total and whether totals are shown (§3.4: the total is money-gated).
  list: asyncHandler(async (req, res) => {
    const canSee = await canSeeFinancials(req);
    const canSeeMargin = canSee && (await canSeeMargins(req));
    const out = await req.tenantDb((c) => service.listPage(c, req.query, { canSeeFinancials: canSee, canSeeMargins: canSeeMargin }));
    const { limit, offset } = page(req.query);
    res.json({
      data: out.rows, total: out.total,
      meta: { total: out.total, limit, offset, has_more: offset + out.rows.length < out.total, money_visible: out.money_visible, margin_visible: out.margin_visible, totals: out.totals },
    });
  }),
  // Sales & CRM, Margins. Refused rather than emptied: it is nothing but margins.
  margins: asyncHandler(async (req, res) => {
    if (!(await canSeeMargins(req))) {
      throw new AppError("MARGIN_HIDDEN", "Your role does not show margins. An administrator can change this in Field Visibility.", 403);
    }
    res.json({ data: await req.tenantDb((c) => margins(c, req.validatedQuery)) });
  }),
  // The standard terms: read with `view`, saved with `approve` (the routes).
  settings: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.readTerms(c)) })),
  saveSettings: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.saveTerms(c, { data: req.body, actor: actor(req) })) })),
  submitForApproval: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.submitForApproval(c, { id: req.params.id, lossReason: req.body.loss_reason || null, actor: actor(req) })) })),
  withdrawApproval: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.withdrawApproval(c, { id: req.params.id, actor: actor(req) })) })),
  declineReasons: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.declineReasons(c)) })),
  decline: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => service.declineByStaff(c, { id: req.params.id, reasonCode: req.body.reason_code, note: req.body.note || null, actor: actor(req) })),
  })),
  get: asyncHandler(async (req, res) => { const r = await req.tenantDb((c) => service.get(c, req.params.id)); if (!r) throw new AppError("NOT_FOUND", "Quotation not found", 404); res.json({ data: r }); }),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.createDraft(c, { data: req.body, actor: actor(req) })) })),
  update: asyncHandler(async (req, res) => { const b = req.body; res.json({ data: await req.tenantDb((c) => service.updateDraft(c, { id: req.params.id, patch: b, lines: b.lines || null, actor: actor(req) })) }); }),
  transition: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.transition(c, { id: req.params.id, to: req.body.to, entityId: req.body.entity_id, actor: actor(req) })) })),
  // Record Acceptance (§3.4): the same `accept` the link and the portal call, so
  // every yes emits `quotation.accepted` and wins the request one way.
  accept: asyncHandler(async (req, res) => {
    const b = req.body;
    const by = b.by_name || b.by_email ? { name: b.by_name || null, email: b.by_email || null } : null;
    res.json({ data: await req.tenantDb((c) => service.accept(c, { id: req.params.id, convert: b.convert === true, actor: actor(req), by, via: "STAFF" })) });
  }),
  convert: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.convert(c, { id: req.params.id, actor: actor(req) })) })),
  fromCostingPreview: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.fromCostingPreview(c, { costingId: req.params.costingId })) })),
  fromCosting: asyncHandler(async (req, res) => res.status(201).json({
    data: await req.tenantDb((c) => service.createFromCosting(c, {
      costingId: req.params.costingId,
      quoteRequestId: Object.prototype.hasOwnProperty.call(req.body, "quote_request_id") ? req.body.quote_request_id : undefined,
      validUntil: req.body.valid_until || null,
      actor: actor(req),
    })),
  })),

  /* ── one document (lean revamp, PR 4) ─────────────────────────────────── */

  /** What the Send window opens on: the From list, the company's people and the conversation of its file. */
  sendDefaults: asyncHandler(async (req, res) => {
    const { mail } = await sendContext(req);
    res.json({ data: await req.tenantDb((c) => sending.defaults(c, { id: req.params.id, actor: actor(req), mail })) });
  }),
  /** The conversations of a `mailbox` it can be sent in: the company's latest, or what `q` finds. */
  conversations: asyncHandler(async (req, res) => {
    const { mail } = await sendContext(req);
    res.json({ data: await req.tenantDb((c) => sending.conversations(c, { id: req.params.id, q: req.query.q, mailbox: req.query.mailbox || null, actor: actor(req), mail })) });
  }),
  send: asyncHandler(async (req, res) => {
    const { mail, slug } = await sendContext(req);
    res.json({
      data: await req.tenantDb((c) => sending.send(c, { id: req.params.id, input: req.body, actor: actor(req), origin: originOf(req), env: envOf(req), mail, slug })),
    });
  }),
  share: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => sending.share(c, { id: req.params.id, expiresOn: req.body.expires_on || null, actor: actor(req), origin: originOf(req) })),
  })),
  revokeShare: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => sending.revokeShare(c, { id: req.params.id, actor: actor(req) })) })),
  revise: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => sending.revise(c, { id: req.params.id, actor: actor(req) })) })),
  draftSections: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => generator.draft(c, { quotationId: req.params.id, input: req.body, actor: actor(req), env: envOf(req) })),
  })),
  views: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => repo.listViews(c, req.params.id, 200)) })),
  // The one render (§3.4): the same HTML the link shows and the PDF prints.
  preview: asyncHandler(async (req, res) => {
    const { output = null, language = "EN" } = req.validatedQuery || {};
    const out = await req.tenantDb((c) => document.render(c, { id: req.params.id, output, language, origin: originOf(req), env: envOf(req) }));
    res.json({ data: { html: out.html, language: out.language, output: out.data && out.data.output } });
  }),
  // The draft on the worksheet, before it is saved (QUO-06): its pages, kept nowhere.
  unsavedPreview: asyncHandler(async (req, res) => {
    const { lines, language, ...patch } = req.body;
    const sheet = await req.tenantDb((c) => document.unsavedSheet(c, { id: req.params.id, lines, patch, language, origin: originOf(req), env: envOf(req), actor: actor(req) }));
    await sendPdf(req, res, sheet);
  }),
  pdf: asyncHandler(async (req, res) => {
    const { output = null, language = "EN" } = req.validatedQuery || {};
    const out = await req.tenantDb((c) => document.pdf(c, { id: req.params.id, output, language, origin: originOf(req), env: envOf(req), actor: actor(req) }));
    res.type("application/pdf").set("Content-Disposition", `attachment; filename="${out.name}"`).send(out.buffer);
  }),

  templates: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => templates.list(c, { includeInactive: req.query.include_inactive === "true" })) })),
  template: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => templates.get(c, req.params.templateId)) })),
  createTemplate: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => templates.create(c, { data: req.body, actor: actor(req) })) })),
  updateTemplate: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => templates.update(c, { id: req.params.templateId, patch: req.body, actor: actor(req) })) })),
  previewTemplate: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => templates.preview(c, { id: req.params.templateId, language: (req.validatedQuery && req.validatedQuery.language) || "EN" })),
  })),
};
