"use strict";

const service = require("./costing_request.service");
const vault = require("../../vault/document_vault/document_vault.controller");
const { asyncHandler, AppError } = require("../../../utils/errors");

const actor = (req) => req.user || { user_id: null };
const lang = (req) => (req.query && req.query.lang === "fr" ? "fr" : "en");

/**
 * A document of the request, served by the vault once it is known to be on the
 * request in the path: the same viewer, the same conversion, the same line in
 * the file's activity.
 */
const requestDocument = (serve) => asyncHandler(async (req, res, next) => {
  const { id, docId } = req.params;
  await req.tenantDb((c) => service.assertDocument(c, { id, docId }));
  req.params = { id: docId };
  return serve(req, res, next);
});

module.exports = {
  list: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => service.list(c, req.validQuery || {}, { userId: actor(req).user_id }));
    // `meta` carries the tiles in the envelope the client's paged fetch keeps
    // (api-client apiPaged), as the Leads list does.
    res.set("X-Total-Count", String(out.total));
    res.json({ data: out.rows, total: out.total, limit: out.limit, offset: out.offset, meta: { total: out.total, limit: out.limit, offset: out.offset, has_more: out.offset + out.rows.length < out.total, tiles: out.tiles } });
  }),
  kpis: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.kpis(c)) })),
  officers: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.officers(c)) })),
  whoCanPrice: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.whoCanPrice(c)) })),
  fileForm: asyncHandler(async (req, res) => {
    const id = String((req.query && req.query.quote_request_id) || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("VALIDATION_ERROR", "quote_request_id is required", 422, { quote_request_id: ["required"] });
    res.json({ data: await req.tenantDb((c) => service.fileForm(c, { quoteRequestId: id, lang: lang(req) })) });
  }),
  forLead: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.forLead(c, req.params.leadId)) })),
  get: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.detail(c, req.params.id, { lang: lang(req) }));
    if (!r) throw new AppError("NOT_FOUND", "Costing request not found", 404);
    res.json({ data: r });
  }),
  documentPreview: requestDocument(vault.preview),
  documentDownload: requestDocument(vault.download),
  remind: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.remind(c, { id: req.params.id, actor: actor(req) })) })),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.create(c, { data: req.body, actor: actor(req) })) })),
  cancel: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.cancel(c, { id: req.params.id, actor: actor(req) })) })),
  assign: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.assign(c, { id: req.params.id, assignedTo: req.body.assigned_to || null, actor: actor(req) })) })),
  start: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.start(c, { id: req.params.id, actor: actor(req) })) })),
  priced: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.markPriced(c, { id: req.params.id, actor: actor(req) })) })),
};
