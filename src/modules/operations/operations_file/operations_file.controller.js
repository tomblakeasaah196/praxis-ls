"use strict";
const service = require("./operations_file.service");
const { MONEY_MODULES } = require("./operations_file.closing");
const fileReport = require("./operations_file.report");
const supporting = require("./operations_file.supporting");
const vault = require("../../vault/document_vault/document_vault.service");
const { readPermissions } = require("../../../middleware/rbac");
const details = require("../shipment_details/shipment_details.service");
const containers = require("../dossier_container/dossier_container.service");
const itinerary = require("../itinerary/itinerary.service");
const { maskForUserVia } = require("../../../shared/rbac/field-mask");
const pdf = require("../../../services/pdf.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { sendPaged } = require("../../../shared/http/paged");
const { fileHistory } = require("../_shared/paper-history");
const actor = (req) => req.user || { user_id: null };
/** Who reads the file's documents, and what they may open. Asked first: the two databases share one
 *  connection, so they are never nested. */
const readerOf = async (req) => ({ user: req.user, reach: await req.identityDb((c) => vault.readerReach(c, req.user)) });
/** May this person close a file that is not finished, and what of its money may they read? */
async function closingRights(req) {
  const [mayApprove, ...reads] = await readPermissions(req, [["MOD-29", "approve"], ...MONEY_MODULES.map((m) => [m, "view"])]);
  return { mayApprove, readable: MONEY_MODULES.filter((_, i) => reads[i]) };
}
module.exports = {
  // Body is unchanged ({ data: [...] }); the true match count rides along as
  // X-Total-Count so the screen can page instead of filtering a truncated 50.
  list: asyncHandler(async (req, res) =>
    sendPaged(res, await req.tenantDb((c) => service.listPaged(c, req.query)))),
  inChargeCandidates: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.inChargeCandidates(c, { q: req.query.q, limit: req.query.limit, offset: req.query.offset })) })),
  get: asyncHandler(async (req, res) => { const r = await req.tenantDb((c) => service.get(c, req.params.id)); if (!r) throw new AppError("NOT_FOUND", "Operations file not found", 404); res.json({ data: r }); }),
  /** Who did what to it, and when. What was done on its milestones is theirs to show. */
  history: asyncHandler(async (req, res) => {
    const [milestones] = await readPermissions(req, [["MOD-31", "view"]]);
    res.json({ data: await req.tenantDb((c) => fileHistory(c, { id: req.params.id, milestones })) });
  }),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.create(c, { data: req.body, actor: actor(req) })) })),
  // The creation wizard: open a draft, then promote it. See the service.
  createDraft: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.createDraft(c, { data: req.body, actor: actor(req) })) })),
  saveDraft: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.saveDraft(c, { id: req.params.id, data: req.body, actor: actor(req) })) })),
  promote: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.promote(c, { id: req.params.id, data: req.body, actor: actor(req) })) })),
  update: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.update(c, { id: req.params.id, patch: req.body, actor: actor(req) })) })),
  /** What closing the file would close it over: the window's one read (15758). */
  closing: asyncHandler(async (req, res) => {
    const rights = await closingRights(req);
    res.json({ data: await req.tenantDb((c) => service.closingCheck(c, { id: req.params.id, to: req.query.to, ...rights })) });
  }),
  transition: asyncHandler(async (req, res) => {
    const { mayApprove } = await closingRights(req);
    res.json({ data: await req.tenantDb((c) => service.transition(c, { id: req.params.id, to: req.body.to, reason: req.body.reason, mayApprove, actor: actor(req) })) });
  }),
  /** One PDF of the whole file, for us or for the client. Printed once the database is let go. */
  report: asyncHandler(async (req, res) => {
    const [whole] = await readPermissions(req, [["MOD-64C", "view"]]);
    const { html, filename } = await req.tenantDb((c) => fileReport.compose(c, {
      id: req.params.id, reader: req.query.for, lang: req.query.lang, whole, actor: actor(req),
    }));
    const buffer = await pdf.renderHtml(html);
    res.type("application/pdf").set("Content-Disposition", `attachment; filename="${filename.replace(/[^\w.-]+/g, "-")}"`).send(buffer);
  }),
  /** The proofs of the file's costs, cost line by cost line (BIL-04). */
  supportingDocuments: asyncHandler(async (req, res) => {
    const reader = await readerOf(req);
    res.json({ data: await req.tenantDb((c) => supporting.list(c, { id: req.params.id, ...reader })) });
  }),
  /** All of them in one ZIP. Read from the storage once the database is let go. */
  supportingDownload: asyncHandler(async (req, res) => {
    const reader = await readerOf(req);
    const out = await supporting.pack(await req.tenantDb((c) => supporting.archive(c, { id: req.params.id, ...reader, lang: req.query.lang })));
    res.type("application/zip").set("Content-Disposition", `attachment; filename="${out.name.replace(/[^\w.-]+/g, "-")}"`)
      .set("X-Content-Type-Options", "nosniff").send(out.buffer);
    // Each document's own history says who took it, as when it is downloaded from the library.
    try {
      await req.tenantDb(async (c) => {
        for (const docId of out.documents) await vault.recordAccess(c, { docId, userId: req.user && req.user.user_id, action: "DOWNLOADED" });
      });
    } catch (err) {
      logger.warn({ err, dossier_id: req.params.id }, "[operations-file] the download is not recorded on its documents");
    }
  }),
  // 360° modal is role-gated on money (PRD §7.3/§11.3): Sales/Ops never see margin.
  // Data on the env client; masked field_keys resolved from the identity schema.
  overview: asyncHandler(async (req, res) => {
    const reader = await readerOf(req);
    res.json({ data: await maskForUserVia(req.identityDb, req.user, await req.tenantDb((c) => service.overview(c, req.params.id, reader))) });
  }),
  itinerary: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => itinerary.list(c, req.params.id)) })),
  replaceItinerary: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => itinerary.replace(c, req.params.id, req.body.legs)) })),
  addItineraryLeg: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => itinerary.addLeg(c, req.params.id, req.body)) })),
  updateItineraryLeg: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => itinerary.updateLeg(c, req.params.id, req.params.legId, req.body)) })),
  removeItineraryLeg: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => itinerary.removeLeg(c, req.params.id, req.params.legId)) })),
  /**
   * The SSDC projection. `?lang=fr` picks the label language — the field
   * definitions carry both, so a French document and an English one read the
   * same values under different headings without either side reformatting.
   * No money is involved, so no field mask: this is what is being shipped, not
   * what it costs.
   */
  shipmentDetails: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => details.forDossier(c, req.params.id, { lang: req.query.lang })) })),
  containers: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => containers.list(c, req.params.id)) })),
  /** The file's vault documents — what the transit-order checklist previews. */
  documents: asyncHandler(async (req, res) => {
    const reader = await readerOf(req);
    res.json({ data: await req.tenantDb((c) => service.listDocuments(c, req.params.id, reader)) });
  }),
  replaceContainers: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => containers.replace(c, { dossierId: req.params.id, lines: req.body.lines, actor: actor(req) })) })),

  addContainerNumber: asyncHandler(async (req, res) =>
    res.status(201).json({
      data: await req.tenantDb((c) => containers.addNumber(c, {
        dossierId: req.params.id, containerNo: req.body.container_no, containerTypeId: req.body.container_type_ref_id, actor: actor(req),
      })),
    })),
};
