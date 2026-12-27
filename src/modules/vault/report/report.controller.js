// search:none — vault reports are generated on demand from Vault › Reports.
"use strict";
const service = require("./report.service");
const templateSvc = require("../../documents/template/template.service");
const { toPaper } = require("./report.paper");
const reportExport = require("./report-export");
const { resolveContext, exportFilename } = require("../../../services/spreadsheet");
const { canSeeRegistrations } = require("../../master/_shared/confidential");
const { maskForUserVia } = require("../../../shared/rbac/field-mask");
const { asyncHandler } = require("../../../utils/errors");
const actor = (req) => req.user || { user_id: null };

/**
 * A report as this reader may see it: what their role hides (a margin, the
 * accounts) is blank on screen, in a file and on paper alike. Read, masked, then
 * drawn, one after the other: `tenantDb` and `identityDb` share one connection,
 * and nested they both answer from the schema pinned last.
 */
async function forReader(req, read) {
  const report = await req.tenantDb(read);
  return { ...report, data: await maskForUserVia(req.identityDb, req.user, report.data) };
}

module.exports = {
  catalogue: asyncHandler(async (_req, res) => res.json({ data: service.catalogue() })),
  run: asyncHandler(async (req, res) => res.json({ data: await forReader(req, (c) => service.run(c, { reportKey: req.params.key, params: req.query })) })),
  // Run + render a branded PDF (kit + tenant config) and vault it.
  runPdf: asyncHandler(async (req, res) => {
    const report = await forReader(req, (c) => service.run(c, { reportKey: req.params.key, params: req.body.params || req.query }));
    const out = await req.tenantDb(async (c) => {
      const paper = await toPaper(c, report);
      return templateSvc.renderPdfFromData(c, { ...paper, entityId: req.body.entity_id || paper.entityId, actor: actor(req) });
    });
    res.status(201).json({ data: out });
  }),
  // Run + stream the report as csv or xlsx (?format=csv|xlsx). The branded
  // spreadsheet toolkit renders it; PDF keeps its own vaulting endpoint above.
  runExport: asyncHandler(async (req, res) => {
    const format = String(req.query.format || "csv").toLowerCase();
    const report = await forReader(req, (c) => service.run(c, { reportKey: req.params.key, params: req.query }));
    // registrationNumbers (PR-04): the cover's RCCM/NIU follow the caller's
    // MOD-01 view grant — the scheduled/job path resolves no requester and
    // fails closed inside resolveContext itself.
    const registrationNumbers = await canSeeRegistrations(req);
    const file = await req.tenantDb(async (c) => {
      // Brand/language/currency resolved on the SAME schema as the data, so a
      // sandbox request exports sandbox-branded output.
      const context = await resolveContext(c, {
        title: reportExport.sheetName(req.params.key),
        filters: req.query,
        actor: actor(req),
        registrationNumbers,
      });
      return reportExport.toExport(req.params.key, report.data, format, context);
    });
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${exportFilename({ base: req.params.key, env: req.env, extension: file.extension })}"`);
    res.send(file.buffer);
  }),
  listSaved: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listSaved(c, req.query, actor(req))) })),
  save: asyncHandler(async (req, res) => {
    const b = req.body;
    res.status(201).json({ data: await req.tenantDb((c) => service.saveReport(c, { name: b.name, reportKey: b.report_key, params: b.params, isShared: b.is_shared, actor: actor(req) })) });
  }),
  runSaved: asyncHandler(async (req, res) => res.json({ data: await forReader(req, (c) => service.runSaved(c, { id: req.params.id, overrides: req.query, actor: actor(req) })) })),
  deleteSaved: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.deleteSaved(c, { id: req.params.id, actor: actor(req) })) })),
  tiles: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listTiles(c, actor(req))) })),
  setTile: asyncHandler(async (req, res) => {
    const b = req.body;
    res.json({ data: await req.tenantDb((c) => service.setTile(c, { tileKey: b.tile_key, position: b.position, isVisible: b.is_visible, config: b.config, actor: actor(req) })) });
  }),

};
