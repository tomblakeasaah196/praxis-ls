/**
 * Client and supplier bulk import: the HTTP handlers, built once for both
 * registers and spread into each master's controller, so the two imports
 * cannot answer differently.
 */
"use strict";

const importer = require("./party.import.service");
const { KIND } = require("./party.import.columns");
const { exportFilename } = require("../../../services/spreadsheet");
const { asyncHandler, AppError } = require("../../../utils/errors");

const actor = (req) => req.user || { user_id: null };

/** Base64 data URL → Buffer (the vault's and every importer's upload shape). */
function decodeUpload(file) {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(file || ""));
  const buffer = Buffer.from(m ? m[2] : String(file || ""), "base64");
  if (buffer.length === 0) throw new AppError("IMPORT_EMPTY_FILE", "Upload the filled .xlsx template", 400);
  return buffer;
}

function importHandlers(kind) {
  const k = KIND[kind];
  return {
    importTemplate: asyncHandler(async (req, res) => {
      const lang = req.query.lang === "fr" ? "fr" : "en";
      const base = lang === "fr" ? `modele-import-${k.fr.plural}` : `${k.label}-import-template`;
      const buffer = await req.tenantDb((c) => importer.template(c, kind, { lang }));
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${exportFilename({ base, env: req.env, extension: "xlsx" })}"`);
      res.send(Buffer.from(buffer));
    }),
    importPreview: asyncHandler(async (req, res) => {
      const data = await req.tenantDb((c) => importer.preview(c, kind, { buffer: decodeUpload(req.body.file) }));
      res.json({ data });
    }),
    importCommit: asyncHandler(async (req, res) => {
      const data = await req.tenantDb((c) => importer.commit(c, kind, {
        buffer: decodeUpload(req.body.file),
        decisions: req.body.decisions || {},
        actor: actor(req),
        env: req.env,
      }));
      res.json({ data });
    }),
  };
}

module.exports = { importHandlers, decodeUpload };
