// search:none — the client portal's rows (messages, requests) are read on the client's 360 and in the Client inbox, which ⌘K finds.
"use strict";
const service = require("./portal.service");
const quoteRequestService = require("../sales/quote_request/quote_request.service");
const quoteForm = require("./portal_quote_form.service");
const { readUpload } = require("../../shared/http/upload.middleware");
const { asyncHandler, AppError } = require("../../utils/errors");
const actor = (req) => req.user || { user_id: null };

/**
 * The scope for a portal data route comes from the GRANT, never from the
 * caller. `portalAuth("CLIENT")` resolved the portal_access row for the token
 * and put its client_id on `req.portal.clientId`; trusting a query parameter
 * here would let any CLIENT-granted user read another client's dossiers by
 * passing their id — the exact "scope: only the client's own data" promise
 * the portal exists to keep.
 */
const clientId = (req) => {
  const id = req.portal && req.portal.clientId;
  if (!id) throw new AppError("CLIENT_REQUIRED", "A CLIENT portal grant with a client scope is required", 422);
  return id;
};

/**
 * The client for a STAFF preview (`GET /api/tenant/portals/client…`). These
 * routes run under the staff session (authMiddleware + MOD-29 view), where
 * `req.portal` never exists, so `clientId(req)` above refused every preview
 * with CLIENT_REQUIRED. Staff choose the client they are previewing — the
 * access-management screen passes the grant's client_id — and MOD-29 already
 * lets them see every client, so the query parameter is the right source
 * here. The portal-user routes (portal_auth.routes.js) still take it from the
 * grant only. Checked as a UUID so a malformed id is a clear 422, not a
 * database error.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const staffClientId = (req) => {
  const id = req.query && req.query.client_id;
  if (!id || !UUID_RE.test(String(id))) {
    throw new AppError("CLIENT_REQUIRED", "Choose the client to preview (client_id must be a client's id)", 422);
  }
  return String(id);
};

module.exports = {
  listAccess: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listAccess(c, req.query)) })),
  grant: asyncHandler(async (req, res) => { const b = req.body; res.status(201).json({ data: await req.tenantDb((c) => service.grantAccess(c, { portal: b.portal, subjectEmail: b.subject_email, clientId: b.client_id, expiresAt: b.expires_at, accessScope: b.access_scope, isClientAdmin: b.is_client_admin, actor: actor(req) })) }); }),
  updateAuditor: asyncHandler(async (req, res) => {
    const b = req.body;
    const auth = require("../portal_auth/portal_auth.service");
    const row = await req.tenantDb((c) => service.updateAuditor(c, { id: req.params.id, email: b.subject_email, expiresAt: b.expires_at, actor: actor(req) }));
    if (row.moved_from || b.full_name) {
      await req.identityDb((c) => auth.loginFor(c, { email: row.subject_email, previousEmail: row.moved_from, fullName: b.full_name }));
    }
    res.json({ data: row });
  }),
  setTeamRole: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.setTeamRole(c, { id: req.params.id, accessScope: req.body.access_scope, isClientAdmin: req.body.is_client_admin, actor: actor(req) })) })),
  revoke: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.revokeAccess(c, { id: req.params.id, actor: actor(req) })) })),
  check: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.checkAccess(c, { email: req.query.email, portal: req.query.portal })) })),
  portals: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.portalsOn(c)) })),
  client: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientView(c, { clientId: clientId(req) })) })),
  clientChain: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientChain(c, { clientId: clientId(req), dossierId: req.params.dossierId })) })),
  clientDocuments: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientDocuments(c, { clientId: clientId(req) })) })),
  clientOnboarding: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientOnboarding(c, { clientId: clientId(req) })) })),
  clientMessages: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientMessages(c, { clientId: clientId(req), dossierId: req.query.dossier_id || null })) })),
  sendClientMessage: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.sendClientMessage(c, { clientId: clientId(req), body: req.body.body, dossierId: req.body.dossier_id || null, authorEmail: (req.portal && req.portal.user && req.portal.user.email) || null })) })),
  exportClientChat: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => service.exportClientChat(c, { clientId: clientId(req), language: ["en", "fr"].includes(req.query.lang) ? req.query.lang : null }));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'attachment; filename="client-conversation.pdf"');
    res.send(out.buffer);
  }),
  clientQuoteRequests: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientQuoteRequests(c, { clientId: clientId(req) })) })),
  // The signed-in PERSON is the requester (meeting 6, item 2.4) — their name
  // and address, never the company record's.
  createClientQuote: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => quoteForm.send(c, { clientId: clientId(req), data: req.body, user: req.portal.user || {}, language: (req.query && req.query.lang) || null })) })),
  /** What the New Quote form is drawn from: the services on offer, and who is asking. */
  clientQuoteForm: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => quoteForm.form(c, { clientId: clientId(req), user: req.portal.user || {} })) })),
  /** One request: scope, documents, stage timeline, the quotation that answered it. */
  clientQuoteRequest: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientQuoteRequest(c, { clientId: clientId(req), id: req.params.id })) })),
  /**
   * A document uploaded BEFORE the request is sent (multipart, one file): it
   * waits, owned by this client, until the request names it. The wizard shows
   * the upload's progress and preview while the client is still on the step.
   */
  stageQuoteDocument: asyncHandler(async (req, res) => {
    const file = readUpload(req);
    res.status(201).json({ data: await req.tenantDb((c) => quoteRequestService.stageClientDocument(c, { clientId: clientId(req), file, slug: req.tenant && req.tenant.slug })) });
  }),
  /** "Add a document" on a request already sent — at any time (owner decision Q4). */
  addQuoteDocument: asyncHandler(async (req, res) => {
    const user = (req.portal && req.portal.user) || {};
    const file = readUpload(req);
    const out = await req.tenantDb((c) => quoteRequestService.addClientDocument(c, {
      clientId: clientId(req), id: req.params.id, file, documentKind: req.body.document_kind || null,
      slug: req.tenant && req.tenant.slug, by: { name: user.full_name || null, email: user.email || null },
    }));
    res.status(201).json({ data: out });
  }),
  /** One of the request's documents — the client's own, re-checked in the service. */
  quoteDocumentDownload: asyncHandler(async (req, res) => {
    const { doc, buffer } = await req.tenantDb((c) => quoteRequestService.clientDocument(c, { clientId: clientId(req), id: req.params.id, attachmentId: req.params.attachmentId }));
    // Saved, never rendered: the vault sniffed the bytes at upload, and an
    // attachment disposition with nosniff keeps a browser from second-guessing.
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${String(doc.original_name || "document").replace(/[^\w.-]+/g, "_")}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
  }),
  // Staff-side handlers (MOD-67 gated in the routes file).
  staffClient: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientView(c, { clientId: staffClientId(req) })) })),
  staffClientChain: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientChain(c, { clientId: staffClientId(req), dossierId: req.params.dossierId })) })),
  staffClientInvoice: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientInvoice(c, { clientId: staffClientId(req), invoiceId: req.params.invoiceId, lang: req.query.lang })) })),
  staffMessages: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.staffMessages(c, { clientId: req.query.client_id, dossierId: req.query.dossier_id || null })) })),
  staffSendMessage: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.staffSendMessage(c, { clientId: req.body.client_id, body: req.body.body, dossierId: req.body.dossier_id || null, actor: actor(req) })) })),
  staffOnboarding: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.clientOnboarding(c, { clientId: req.query.client_id })) })),
  staffToggleOnboarding: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.toggleOnboardingStep(c, { clientId: req.params.clientId, stepKey: req.params.stepKey, actor: actor(req) })) })),
  clientDocumentDownload: asyncHandler(async (req, res) => {
    const { doc, buffer } = await req.tenantDb((c) => service.clientDocumentDownload(c, { clientId: clientId(req), docId: req.params.id }));
    const name = doc.original_name || `${doc.doc_type_code || doc.doc_type || "document"}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${name.replace(/[^\w.-]+/g, "_")}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
  }),
};
