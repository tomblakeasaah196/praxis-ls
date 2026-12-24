"use strict";
/**
 * AI manifest for the milestone engine.
 *
 * The reads are the interesting half: "which files are forecast to breach", and
 * "who is costing us time" are questions the assistant can now answer from the
 * chain itself, because the engine records variance and attribution rather than
 * just a status.
 *
 * `reopen` is deliberately NOT exposed as a write. Un-completing a milestone
 * rewrites the anchor every downstream date is measured from and voids the
 * variance already recorded against it; that needs a human who can state a
 * reason, not an assistant acting on an inferred one.
 */
const service = require("./milestone.service");
const validator = require("./milestone.validator");
module.exports = {
  entity: "milestone", module_key: "MOD-31", screens: [],
  reads: [
    { key: "list_milestone_templates", service: service.listTemplates, permission: { module: "MOD-31", action: "view" }, describe: "List milestone templates." },
    { key: "dossier_milestones", service: (c, p) => service.chain(c, (p && p.dossier_id) || p), permission: { module: "MOD-31", action: "view" }, describe: "List an operations file's milestone instances, with baseline / planned / forecast dates, health and delay attribution, the document each one asks for (required_document) and the one it has (document), or why it was completed without it (evidence_missing_reason)." },
    { key: "dossier_documents_for_milestones", service: (c, p) => service.listDocuments(c, (p && p.dossier_id) || p), permission: { module: "MOD-31", action: "view" }, describe: "The documents on an operations file that can be given to a milestone as its proof: id, name and type, newest first." },
    { key: "dossier_committed_date", service: (c, p) => service.commitment(c, { dossierId: (p && p.dossier_id) || p }), permission: { module: "MOD-31", action: "view" }, describe: "An operations file's committed delivery date, its forecast, whether it can be changed, and the history of every change with the reason." },
    { key: "service_type_assumptions", service: (c, p) => service.listAssumptions(c, (p && p.service_type_id) || p), permission: { module: "MOD-31", action: "view" }, describe: "The published scheduling assumptions for a service type (counterparty hours, free time, force-majeure exclusions)." },
  ],
  writes: [
    { key: "publish_milestone_template", service: (c, p, actor) => service.publishTemplate(c, { serviceTypeId: p.service_type_id, stages: p.stages, actor }), schema: validator.schemas.publishTemplate, permission: { module: "MOD-31", action: "create" }, confirm: true, describe: "Publish a new active milestone template version for a service type (3–15 stages)." },
    { key: "instantiate_milestones", service: (c, p, actor) => service.instantiate(c, { dossierId: p.dossier_id, serviceTypeId: p.service_type_id, baseDate: p.base_date, actor }), schema: validator.schemas.instantiate, permission: { module: "MOD-31", action: "create" }, confirm: true, describe: "Instantiate the active template's stages onto an operations file." },
    { key: "apply_chain_to_open_files", service: (c, p, actor) => service.applyToOpenFiles(c, { serviceTypeId: p.service_type_id, actor }), schema: validator.schemas.applyToOpenFiles, permission: { module: "MOD-31", action: "create" }, confirm: true, describe: "Give a service type's active milestone chain to its open and in-progress operations files that have none (files opened before the chain existed). Completed and cancelled files are left alone. Returns how many files got the chain and any that could not." },
    { key: "advance_milestone", service: (c, p, actor) => service.advance(c, { instanceId: p.milestone_instance_id, to: p.to, evidenceVaultId: p.evidence_vault_id, missingReason: p.evidence_missing_reason, causeReasonCode: p.cause_reason_code, causeNote: p.cause_note, startNextId: p.start_next_id, actor }), schema: validator.schemas.aiAdvance, permission: { module: "MOD-31", action: "edit" }, confirm: true, describe: "Advance a milestone stage (IN_PROGRESS/DONE/BLOCKED); completing one re-forecasts the rest of the chain. The first milestone is started by opening the file. A milestone that asks for a document takes the one on the file that fits, or evidence_vault_id; with neither, ask the person why it is missing and send their own words as evidence_missing_reason (at least 10 characters), never a reason of your own. When completing one, name the next milestone and ask whether to start it as well (start_next_id). A completed or cancelled file's milestones no longer move." },
    { key: "add_milestone_document", service: (c, p, actor) => service.addDocument(c, { instanceId: p.milestone_instance_id, evidenceVaultId: p.evidence_vault_id, actor }), schema: validator.schemas.aiStageDocument, permission: { module: "MOD-31", action: "edit" }, confirm: true, describe: "Give a milestone one of its file's documents as its proof, by document id, without moving the milestone. For a document that arrived after the milestone was completed; it works on a closed file too." },
    { key: "change_committed_date", service: (c, p, actor) => service.changeCommittedDate(c, { dossierId: p.dossier_id, date: p.date, reason: p.reason, source: "AI", actor }), schema: validator.schemas.aiCommittedDate, permission: { module: "MOD-31", action: "edit" }, confirm: true, describe: "Move an operations file's committed delivery date (YYYY-MM-DD) with a reason; the milestones behind it are re-forecast at once. It never emails the client: that is a person's choice on the Milestones screen." },
  ],
};
