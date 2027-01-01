"use strict";
const service = require("./quotation.service");
const sending = require("./quotation.send");
const templates = require("./quotation.templates");
const document = require("./quotation.document");
const proForma = require("./quotation.pro-forma");
const acceptance = require("./quotation.acceptance");
const generator = require("./quotation.generator");
const repo = require("./quotation.repo");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { canSeeFinancials } = require("../../master/_shared/confidential");
const { isMasked } = require("../../../shared/rbac/field-mask");
const { margins } = require("./quotation.margins");
const { refusals } = require("./quotation.refusals");
const { page } = require("../../../shared/db/query-helpers");
const { withApproval } = require("../../workflow/pending-approval");
const { sendContext } = require("../../operations/_shared/paper-request");
const { sendPdf } = require("../../../shared/http/send-pdf");
const { sendPaged } = require("../../../shared/http/paged");
const { readUpload } = require("../../../shared/http/upload.middleware");
const { readPermissions } = require("../../../middleware/rbac");
const { companyTimeZone } = require("../../documents/template/template.service");
const actor = (req) => req.user || { user_id: null };
/** The host a link falls back to when the tenant has no public site on file. */
const originOf = (req) => `${req.protocol}://${req.get("host")}`;
const envOf = (req) => req.env || "live";
const slugOf = (req) => (req.tenant && req.tenant.slug) || null;
/** Emails are read with Mail's own right, in a company that has Mail on. */
const mayReadMail = async (req) =>
  (await readPermissions(req, [["MOD-72", "view"]]))[0]
  && (await req.identityDb((c) => c.query("SELECT 1 FROM feature_state WHERE feature_key = 'mail.core' AND state = 'on'"))).rows.length > 0;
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
  // Why clients refuse, above the declined quotations: counted for whoever reads the list, its amounts money-gated like the list's.
  refusals: asyncHandler(async (req, res) => {
    const canSee = await canSeeFinancials(req);
    res.json({ data: await req.tenantDb((c) => refusals(c, req.validatedQuery, { canSeeFinancials: canSee })) });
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
  get: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!r) throw new AppError("NOT_FOUND", "Quotation not found", 404);
    // Whose answer it waits for: the page offers Approve and Reject to them alone (APP-50).
    const waiting = r.status === "DRAFT" && r.approval_state === "PENDING";
    res.json({ data: await withApproval(req, r, `quotation:${req.params.id}`, waiting) });
  }),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.createDraft(c, { data: req.body, actor: actor(req) })) })),
  update: asyncHandler(async (req, res) => { const b = req.body; res.json({ data: await req.tenantDb((c) => service.updateDraft(c, { id: req.params.id, patch: b, lines: b.lines || null, actor: actor(req) })) }); }),
  transition: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.transition(c, { id: req.params.id, to: req.body.to, entityId: req.body.entity_id, actor: actor(req) })) })),
  // Record Acceptance (§3.4): the same `accept` the link and the portal call, so
  // every yes emits `quotation.accepted` and wins the request one way.
  // It asks how the client accepted, and keeps what proves it (QUO-8).
  accept: asyncHandler(async (req, res) => {
    const { id } = req.params;
    let email = null;
    let copy = null;
    if (req.body.how === "EMAIL") {
      if (!(await mayReadMail(req))) throw new AppError("FORBIDDEN", "You cannot open this company's emails. Upload the signed copy or the purchase order instead.", 403);
      const look = await req.tenantDb(async (c) => ({
        language: (await service.acceptable(c, id)).language, timeZone: await companyTimeZone(c),
      }));
      email = await req.identityDb((m) => acceptance.readEmail(m, { actor: actor(req), messageId: req.body.message_id }));
      copy = await acceptance.printEmail(email, look);
    }
    res.json({ data: await req.tenantDb((c) => acceptance.record(c, { id, input: req.body, email, copy, slug: slugOf(req), actor: actor(req) })) });
  }),
  /** The latest emails from the client, or what `q` finds in the mailboxes this person reads. */
  acceptanceEmails: asyncHandler(async (req, res) => {
    const about = await req.tenantDb((c) => acceptance.about(c, req.params.id));
    const rows = (await mayReadMail(req)) ? await req.identityDb((m) => acceptance.emails(m, { ...about, q: req.query.q, actor: actor(req) })) : [];
    res.json({ data: rows });
  }),
  acceptanceFile: asyncHandler(async (req, res) => {
    const doc = await req.tenantDb((c) => acceptance.keep(c, { id: req.params.id, how: req.body.how, file: readUpload(req), slug: slugOf(req), actor: actor(req) }));
    res.status(201).json({ data: { doc_id: doc.doc_id } });
  }),
  /** What its pro forma asks for (BIL-01). */
  proFormas: asyncHandler(async (req, res) => sendPaged(res, await req.tenantDb((c) => proForma.listPaged(c, req.validatedQuery)))),
  askDeposit: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => proForma.ask(c, { id: req.params.id, basis: req.body.basis, value: req.body.value ?? null, actor: actor(req) })),
  })),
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
