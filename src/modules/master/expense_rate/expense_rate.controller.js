// search:none — expense rates are a reference grid edited on Master data › Expense rates.
"use strict";
const service = require("./expense_rate.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { exportFilename } = require("../../../services/spreadsheet");
const actor = (req) => req.user || { user_id: null };
module.exports = {
  list: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.list(c, req.query)) })),
  get: asyncHandler(async (req, res) => { const r = await req.tenantDb((c) => service.get(c, req.params.id)); if (!r) throw new AppError("NOT_FOUND", "Expense rate not found", 404); res.json({ data: r }); }),
  resolve: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => service.resolve(c, {
      dictionaryItemId: req.query.dictionary_item_id,
      date: req.query.date,
      rateProviderId: req.query.rate_provider_id,
      containerTypeRefId: req.query.container_type_ref_id,
    })),
  })),
  create: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.create(c, {
      dictionaryItemId: b.dictionary_item_id,
      rateProviderId: b.rate_provider_id,
      containerTypeRefId: b.container_type_ref_id,
      rate: b.rate, currency: b.currency,
      effectiveFrom: b.effective_from, effectiveTo: b.effective_to,
      note: b.note,
      priceIncludesVat: b.price_includes_vat === true,
      actor: actor(req),
    }));
    res.status(201).json({ data });
  }),
  // Meeting 6, F4 — the rate dialog's preview, and the review list.
  vatBasis: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => service.vatBasisFor(c, { dictionaryItemId: req.query.dictionary_item_id, date: req.query.date })),
  })),
  vatReview: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.vatReview(c)) })),
  update: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.update(c, { id: req.params.id, patch: req.body, actor: actor(req) })) })),
  remove: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.remove(c, { id: req.params.id, actor: actor(req) })) })),

  // ── G7: bulk Excel import ────────────────────────────────────────────────
  importTemplate: asyncHandler(async (req, res) => {
    const lang = req.query.lang === "fr" ? "fr" : "en";
    const base = lang === "fr" ? "modele-taux-de-frais" : "expense-rate-template";
    const buffer = await req.tenantDb((c) => service.importTemplate(c, { lang }));
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${exportFilename({ base, env: req.env, extension: "xlsx" })}"`);
    res.send(Buffer.from(buffer));
  }),
  importValidate: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.importValidate(c, { buffer: decodeUpload(req.body.file) })) })),
  importCommit: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => service.importCommit(c, { rows: req.body.rows, actor: actor(req) })) })),
};

/** Decode the base64 data-URL the client sends (same convention as the vault
 *  and the financial-dictionary importer). */
function decodeUpload(file) {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(file || ""));
  const b64 = m ? m[2] : String(file || "");
  const buffer = Buffer.from(b64, "base64");
  if (buffer.length === 0) {
    const e = new Error("That file could not be read as an .xlsx workbook");
    e.status = 400;
    throw e;
  }
  return buffer;
}
