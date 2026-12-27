// search:none — milestone templates are configuration of a service type, which ⌘K finds.
"use strict";
const service = require("./milestone.service");
const { stageChanges } = require("./milestone.validator");
const { asyncHandler, AppError } = require("../../../utils/errors");
const actor = (req) => req.user || { user_id: null };
/** A day in an address, or nothing: what is not one is left out. */
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") && !Number.isNaN(Date.parse(v)) ? v : null);

module.exports = {
  listTemplates: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listTemplates(c, req.query)) })),
  saveStages: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.saveStages(c, { serviceTypeId: req.params.serviceTypeId, stages: req.body.stages, seen: req.body.seen, actor: actor(req) })) })),
  instantiate: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.instantiate(c, { dossierId: req.body.dossier_id, serviceTypeId: req.body.service_type_id, baseDate: req.body.base_date, actor: actor(req) })) })),
  /* D6 (ST-05): the service's active chain onto its open files that have none. */
  applyToOpenFiles: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.applyToOpenFiles(c, { serviceTypeId: req.body.service_type_id, actor: actor(req) })) })),
  byDossier: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.chain(c, req.params.dossierId)) })),
  alertRoles: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.alertRoles(c)) })),
  documents: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listDocuments(c, req.params.dossierId)) })),
  advance: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.advance(c, { instanceId: req.params.id, to: req.body.to, evidenceVaultId: req.body.evidence_vault_id, missingReason: req.body.evidence_missing_reason, showToClient: req.body.show_to_client, causeReasonCode: req.body.cause_reason_code, causeNote: req.body.cause_note, startNextId: req.body.start_next_id, actor: actor(req) })) })),
  addDocument: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.addDocument(c, { instanceId: req.params.id, evidenceVaultId: req.body.evidence_vault_id, showToClient: req.body.show_to_client, actor: actor(req) })) })),
  showDocument: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.showDocument(c, { instanceId: req.params.id, showToClient: req.body.show_to_client, actor: actor(req) })) })),
  updatePublicDetails: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.updatePublicDetails(c, { instanceId: req.params.id, details: req.body, actor: actor(req) })) })),
  reopen: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.reopen(c, { instanceId: req.params.id, reason: req.body.reason, actor: actor(req) })) })),
  addStage: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.addStage(c, { dossierId: req.params.dossierId, afterSeq: req.body.after_seq, code: req.body.code, label: req.body.label, labelEn: req.body.label_en, weight: req.body.weight, ownerTier: req.body.owner_tier, isClientVisible: req.body.is_client_visible, actor: actor(req) })) })),
  takenOff: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.takenOff(c, req.params.dossierId)) })),
  saveNote: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.saveNote(c, { instanceId: req.params.id, note: req.body.note, showToClient: req.body.show_to_client, actor: actor(req) })) })),
  saveFreeDays: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.saveFreeDays(c, { instanceId: req.params.id, days: req.body.days, leftOn: req.body.left_on, actor: actor(req) })) })),
  moveStage: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.moveStage(c, { instanceId: req.params.id, afterId: req.body.after_id, actor: actor(req) })) })),
  editStage: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.editStage(c, { instanceId: req.params.id, changes: stageChanges(req.body), actor: actor(req) })) })),
  takeStageOff: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.takeStageOff(c, { instanceId: req.params.id, reason: req.body.reason, actor: actor(req) })) })),
  putStageBack: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.putStageBack(c, { instanceId: req.params.id, actor: actor(req) })) })),
  // Asked for by a person, so the dates follow both ways. The scanner's never come earlier.
  recalculate: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.recalculate(c, { dossierId: req.params.dossierId, trigger: req.body.trigger || "MANUAL", replan: "SHARES", actor: actor(req) })) })),
  commitment: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.commitment(c, { dossierId: req.params.dossierId }));
    if (!data) throw new AppError("NOT_FOUND", "Operations file not found", 404);
    res.json({ data });
  }),
  changeCommittedDate: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.changeCommittedDate(c, { dossierId: req.params.dossierId, date: req.body.date, reason: req.body.reason, actor: actor(req) })) })),
  attribution: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.attribution(c, { from: day(req.query.from), to: day(req.query.to), serviceTypeId: req.query.service_type_id || null })) })),
  results: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.results(c, { from: day(req.query.from) })) })),
  systemDefault: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listSystemDefault(c, req.params.serviceTypeId)) })),
  assumptions: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listAssumptions(c, req.params.serviceTypeId)) })),
  saveAssumptions: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.saveAssumptions(c, { serviceTypeId: req.params.serviceTypeId, assumptions: req.body.assumptions, actor: actor(req) })) })),
};
