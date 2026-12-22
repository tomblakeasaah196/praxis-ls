"use strict";
const service = require("./quote_request.service");
const rules = require("./quote_request.rules");
const sales360 = require("../sales-360.service");
const { canSeeFinancials } = require("../../master/_shared/confidential");
const { asyncHandler, AppError } = require("../../../utils/errors");
const actor = (req) => req.user || { user_id: null };

/** The export's columns, in the order an operator expects to read them. */
const EXPORT_COLUMNS = [
  "public_ref", "stage", "lead_company_name", "title", "estimated_value", "currency", "intake_channel", "service_category", "service_type", "hinterland_direction",
  // The client the request is for (14310), by name — an id means nothing in Excel.
  "client_name",
  // The route in the order the cargo travels it: door, port, port, door (14220).
  "incoterm", "collection_location", "origin_location", "destination_location",
  "delivery_location", "estimated_weight",
  "project_cargo_flag", "warehouse_location", "warehouse_duration",
  "requester_name", "requester_company", "requester_email", "requester_phone",
  "cargo_description", "created_at",
];

/**
 * RFC 4180 escaping, plus the leading-formula guard.
 *
 * A cell beginning = + - or @ is executed as a formula by Excel and Sheets when
 * the file is opened, and every text field here is attacker-supplied through
 * the public intake (F13). Prefixing a tab neutralises it and still displays as
 * typed. Without this, "=HYPERLINK(...)" typed into a website enquiry form runs
 * on the machine of whoever exports the register.
 */
function csvCell(v) {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "\t" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

module.exports = {
  /** { rows, total, kpi, limit, offset } — the list and its summary in one trip. */
  list: asyncHandler(async (req, res) => {
    res.json(await req.tenantDb((c) => service.list(c, req.query)));
  }),

  /**
   * The 360° dossier (GET /quote-requests/:id/360).
   *
   * `get` above already folds in attachments; this goes further — the company
   * row it sits on, the deal it carries, the proposals reached through that row,
   * and the audit history. Money follows the party masters' rule:
   * `canSeeFinancials` decides, and it is null rather than zero when refused.
   */
  dossier: asyncHandler(async (req, res) => {
    const canSee = await canSeeFinancials(req);
    res.json({
      data: await req.tenantDb((c) =>
        sales360.intakeDossier(c, { quoteRequestId: req.params.id, canSeeFinancials: canSee }),
      ),
    });
  }),

  get: asyncHandler(async (req, res) => {
    const out = await req.tenantDb(async (c) => {
      const row = await service.get(c, req.params.id);
      if (!row) return null;
      return { ...row, attachments: await service.listAttachments(c, req.params.id) };
    });
    if (!out) throw new AppError("NOT_FOUND", "Quote request not found", 404);
    res.json({ data: out });
  }),

  create: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => service.create(c, { data: req.body, actor: actor(req) })) }),
  ),

  update: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.update(c, { id: req.params.id, patch: req.body, actor: actor(req) })) }),
  ),

  /** Click a stage on the bar; Lost carries its reason. */
  moveStage: asyncHandler(async (req, res) =>
    res.json({
      data: await req.tenantDb((c) => service.moveStage(c, {
        id: req.params.id, stage: req.body.stage, lostReasonCode: req.body.lost_reason_code || null,
        lostReason: req.body.lost_reason || null, actor: actor(req),
      })),
    }),
  ),

  /** Mark Won: the request won, the client made, the operations file opened. */
  markWon: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.markWon(c, { id: req.params.id, entityId: req.body.entity_id || null, actor: actor(req) })) }),
  ),

  /** Open File: the operations file of a won request that has none (E2E-42). */
  openFile: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.openFile(c, { id: req.params.id, entityId: req.body.entity_id || null, actor: actor(req) })) }),
  ),

  /** The tile vocabulary (one per stage), so a screen does not hard-code its own copy. */
  tiles: asyncHandler(async (_req, res) =>
    res.json({ data: { keys: rules.KPI_TILES, labels: rules.TILE_LABELS, stages: rules.STAGES } }),
  ),

  listAttachments: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listAttachments(c, req.params.id)) }),
  ),

  /**
   * Upload. The file arrives as a base64 data URL, is sniffed, stored and
   * linked inside one transaction, and the stored object is deleted if that
   * transaction rolls back — see service.uploadAttachment. The old shape took a
   * `vault_id` the caller had somehow obtained elsewhere, which is both an
   * orphan factory and a way to attach another module's document.
   */
  addAttachment: asyncHandler(async (req, res) => {
    const { file, filename, kind, document_kind: documentKind } = req.body;
    const r = await req.tenantDb((c) => service.uploadAttachment(c, {
      id: req.params.id, dataUrl: file, filename: filename || null, kind: kind || "ADDITIONAL",
      documentKind: documentKind || null, slug: req.tenant && req.tenant.slug, actor: actor(req),
    }));
    res.status(201).json({ data: r });
  }),

  /**
   * "File on a quote request" from a client's chat (meeting 6, item 2.6): the
   * file the client sent, linked to one of their requests — the same vault
   * document, not a copy. The service checks the file is from THIS request's
   * client's conversation.
   */
  fileFromChat: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.fileFromChat(c, {
      id: req.params.id, chatAttachmentId: req.body.chat_attachment_id,
      documentKind: req.body.document_kind || null, actor: actor(req),
    }));
    res.status(r && r.already ? 200 : 201).json({ data: r });
  }),

  /** Files the company sent by mail that this caller may read (Request Documents). */
  mailFiles: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.mailFiles(c, { id: req.params.id, userId: actor(req).user_id })) }),
  ),

  /** One of those files, filed on the request: the same vault document, not a copy. */
  fileFromMail: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.fileFromMail(c, {
      id: req.params.id, emailAttachmentId: req.body.email_attachment_id,
      documentKind: req.body.document_kind || null, actor: actor(req),
    }));
    res.status(r && r.already ? 200 : 201).json({ data: r });
  }),

  /** Which client a requester's address belongs to — the form's one-tap suggestion. */
  clientMatch: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.clientMatch(c, { email: req.validatedQuery.email })) }),
  ),

  /** The services a request can name, each with its card, flow and Incoterms. */
  services: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.quoteServices(c)) }),
  ),

  removeAttachment: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.removeAttachment(c, { id: req.params.id, attachment_id: req.params.attachmentId, actor: actor(req) })) }),
  ),

  /**
   * CSV export of the current view.
   *
   * Unpaginated by way of service.listForExport — NOT list() with a large
   * page size. `page()` clamps every list to 200 rows and reads only
   * `limit`/`offset`, so the previous `pageSize: 100000` was ignored and the
   * export silently contained the first 50 rows. When the cap does bite, the
   * response says so in a header rather than handing over a prefix that looks
   * complete.
   */
  exportCsv: asyncHandler(async (req, res) => {
    const { rows, truncated } = await req.tenantDb((c) => service.listForExport(c, req.query));
    const lines = [EXPORT_COLUMNS.join(",")];
    for (const r of rows) lines.push(EXPORT_COLUMNS.map((h) => csvCell(r[h])).join(","));
    const filename = `quote_requests_${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-Export-Row-Count", String(rows.length));
    if (truncated) res.setHeader("X-Export-Truncated", `true; capped at ${service.EXPORT_CAP} rows — narrow the filter`);
    // CRLF per RFC 4180, and a UTF-8 BOM so Excel on Windows reads the accented
    // French place names as UTF-8 instead of Latin-1.
    res.send("﻿" + lines.join("\r\n"));
  }),
};
