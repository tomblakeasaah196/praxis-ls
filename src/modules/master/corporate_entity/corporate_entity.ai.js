"use strict";
const service = require("./corporate_entity.service");
const dossierService = require("../entity-360.service");
const validator = require("./corporate_entity.validator");
const { asks, idFrom, day, oneOf } = require("../../../services/ai/read-facts");

/**
 * AI surface for MOD-01.
 *
 * The reads are what let the assistant answer the questions this module exists
 * to make answerable — "who are the directors of SLAS", "which entities do we
 * have in France", "does our France entity's cap table balance". `get_entity_360`
 * is one call rather than five because the assistant should not have to know the
 * child-collection layout to describe an entity.
 *
 * `get_entity_360` here is the RAW aggregation: unlike the HTTP route it has no
 * `req` to resolve governance from, so it is registered with an edit permission
 * and returns the unredacted dossier. The permission is the gate.
 *
 * IT WAS NOT. Both governance reads were declared `action: "view"` while asking
 * for `governance: true`, so the sentence above described a gate that did not
 * exist: MOD-01 `view` — the grant a Sales user holds to see that an entity
 * exists — answered "who are the shareholders of SLAS and what are their ID
 * numbers" through the assistant, and returned the cap table that
 * `GET /:id/cap-table` refuses at `view` for exactly this reason. `edit` maps to
 * `can_update`, which is the column `canSeeGovernance` tests and the one the
 * HTTP routes require, so the three surfaces now agree.
 *
 * A view-only caller keeps `list_entities`, `get_entity`, `get_entity_renewals`
 * and `get_entity_letterhead`; none of those carries governance data, and the
 * letterhead read masks account identifiers by default.
 *
 * PR-04 (Decision Q3) — the tax half of the same alignment. Tax and
 * registration numbers are visible at MOD-01 `view`, so every read that can
 * name them passes `tax: true` BECAUSE its permission already demands at least
 * that grant: the view-gated tools demand exactly `view`, and `get_entity_360`
 * demands `edit` — the module's governance gate, which is what vouches for the
 * whole unredacted dossier in the first place. The services default `tax` to
 * false, so a future read registered below `view` fails closed: it hands back
 * redacted rows rather than numbers.
 */
module.exports = {
  entity: "corporate_entity", module_key: "MOD-01", screens: [],
  reads: [
    { key: "list_entities", service: service.list, permission: { module: "MOD-01", action: "view" }, describe: "List corporate entities (filter: q, country_code, registration_status, is_active)." },
    { key: "get_entity", service: service.get, permission: { module: "MOD-01", action: "view" }, describe: "Get a corporate entity by id." },
    {
      key: "get_entity_360",
      service: (c, p) => dossierService.dossier(c, p.entity_id || p, { governance: true, tax: true }), permission: { module: "MOD-01", action: "edit" },
      describe: "Full 360 for one entity: identity, group structure, people and shareholding, contacts, addresses, registrations, establishments, treasury accounts (read-only) and the readiness checklist.",
    },
    {
      key: "get_entity_cap_table",
      service: (c, p) => service.capTable(c, p.entity_id, p.as_of || null), schema: asks({ entity_id: idFrom("list_entities"), as_of: day("The shareholding on that day, today when left out").optional() }), permission: { module: "MOD-01", action: "edit" },
      describe: "Shareholding reconciliation for one entity: holders, totals and any mismatch findings, optionally as of a past date.",
    },
    {
      key: "get_entity_renewals",
      service: (c, p) => service.renewals(c, p.entity_id, p.as_of || null, { tax: true }), schema: asks({ entity_id: idFrom("list_entities"), as_of: day("What is lapsing as of that day, today when left out").optional() }), permission: { module: "MOD-01", action: "view" },
      describe: "Documents, registrations and tax registrations on one entity that have expired or are approaching expiry, most urgent first. Answers 'when does our France VAT certificate expire' and 'what is lapsing this quarter'.",
    },
    {
      key: "get_entity_letterhead",
      service: (c, p) => service.letterhead(c, p.entity_id, p.lang || null, { tax: true }), schema: asks({ entity_id: idFrom("list_entities"), lang: oneOf(["fr", "en"], "One language only, both when left out").optional() }), permission: { module: "MOD-01", action: "view" },
      describe: "The letterhead/footer configuration for one entity and the rendered header, footer and payment block in both languages.",
    },
  ],
  writes: [
    { key: "create_entity", service: service.create, schema: validator.schemas.create, permission: { module: "MOD-01", action: "create" }, confirm: true, describe: "Register a corporate entity (unique code, NIU/RCCM, fiscal year, accounting framework)." },
    { key: "update_entity", service: (c, p, actor) => (({ entity_id, ...patch }) => service.update(c, { id: entity_id, patch, actor }))(p), schema: validator.schemas.aiUpdate, permission: { module: "MOD-01", action: "edit" }, confirm: true, describe: "Edit a corporate entity by id." },
    { key: "set_entity_status", service: (c, p, actor) => service.setStatus(c, { id: p.entity_id, status: p.status, reason: p.reason || null, actor }), schema: validator.schemas.aiSetStatus, permission: { module: "MOD-01", action: "edit" }, confirm: true, describe: "Move an entity along its lifecycle (DRAFT, PENDING_REVIEW, ACTIVE, SUSPENDED, DEACTIVATED, ARCHIVED). A reason is required for the last three. In LIVE the move is sent to the Corporate Entities approval chain (the result has pending: true) instead of applying at once." },
    { key: "set_entity_active", service: (c, p, actor) => service.setActive(c, { id: p.entity_id, active: p.active, actor }), schema: validator.schemas.aiSetActive, permission: { module: "MOD-01", action: "edit" }, confirm: true, describe: "Activate/deactivate an entity by id." },
    // Re-parenting was the one entity mutation the assistant could read and not
    // perform: `get_entity_360` returns the group structure, and until now there
    // was no tool to correct it. The service runs the multi-hop cycle check, so
    // a loop comes back as a readable 422 rather than being accepted.
    {
      key: "set_entity_structure",
      service: (c, p, actor) => (({ entity_id, ...patch }) => service.setStructure(c, { id: entity_id, patch, actor }))(p),
      schema: validator.schemas.aiSetStructure,
      permission: { module: "MOD-01", action: "edit" },
      confirm: true,
      describe: "Set an entity's place in the group: parent entity, relationship to it (HEADQUARTERS, SUBSIDIARY, BRANCH, REPRESENTATIVE_OFFICE, JOINT_VENTURE, ASSOCIATE, SPV), ownership percentage, whether it consolidates into the parent, and whether it is the group parent. Pass parent_entity_id null to detach. Refuses a change that would create a loop in the group tree.",
    },
  ],
};
