"use strict";
const service = require("./operations_file.service");
const validator = require("./operations_file.validator");
const itinerary = require("../itinerary/itinerary.service");
const itineraryValidator = require("../itinerary/itinerary.validator");
const { MONEY_MODULES } = require("./operations_file.closing");
const supporting = require("./operations_file.supporting");
const { AppError } = require("../../../utils/errors");
const { z } = require("zod");
const { asks, idFrom, oneOf } = require("../../../services/ai/read-facts");

/** What closing a file would close it over, cut to what this person may read. */
async function closingCheck(client, payload, user) {
  const { allows } = require("../../../services/ai/action-authz");
  const may = (permission) => allows(client, user, { action_key: "dossier_closing_check", required_permission: permission });
  const { to } = validator.schemas.closing.parse({ to: payload.to || "COMPLETED" });
  const readable = [];
  for (const m of MONEY_MODULES) if (await may(`${m}:view`)) readable.push(m);
  return service.closingCheck(client, { id: payload.dossier_id, to, mayApprove: await may("MOD-29:approve"), readable });
}

/** The proofs of a file's costs, for whoever reads one of the modules its money comes from, as on its tab. */
async function supportingDocuments(client, payload, user) {
  const { allows } = require("../../../services/ai/action-authz");
  const { readerReach } = require("../../vault/document_vault/document_vault.service");
  for (const m of ["MOD-46", "MOD-47", "MOD-49"]) {
    if (await allows(client, user, { action_key: "dossier_supporting_documents", required_permission: `${m}:view` })) {
      return supporting.list(client, { id: payload.dossier_id, user, reach: await readerReach(client, user) });
    }
  }
  throw new AppError("PERMISSION_DENIED", "Reading a file's supporting documents needs access to costings, cost tracking or payment requests.", 403);
}

module.exports = {
  entity: "dossier", module_key: "MOD-29", screens: [],
  reads: [
    { key: "list_dossiers", service: service.list, permission: { module: "MOD-29", action: "view" }, describe: "List operations files." },
    { key: "get_dossier", service: service.get, permission: { module: "MOD-29", action: "view" }, describe: "Get an operations file by id." },
    // `get_` so the registrar passes the dossier id through as a scalar.
    { key: "get_dossier_itinerary", service: (c, id) => itinerary.list(c, id), permission: { module: "MOD-29", action: "view" }, describe: "Get an operations file's itinerary by dossier id: its base route (source TEMPLATE, derived from the file's places) and any legs added before or after it (source MANUAL)." },
    { key: "dossier_closing_check", service: closingCheck, schema: asks({ dossier_id: idFrom("list_dossiers"), to: oneOf(["COMPLETED", "CANCELLED"], "What the file would become, COMPLETED when left out").optional() }), permission: { module: "MOD-29", action: "view" }, describe: "What is still open on an operations file before it is completed or cancelled: its unfinished milestones, the documents they ask for that are missing, its transit orders, delivery notes and money that are not settled, and how many tasks and events would close with it. needs_reason says a reason is required, may_close whether this person may close it. Payload: dossier_id, and to (COMPLETED or CANCELLED). Read it before transition_dossier." },
    { key: "dossier_supporting_documents", service: supportingDocuments, schema: asks({ dossier_id: idFrom("list_dossiers") }), permission: { module: "MOD-29", action: "view" }, describe: "The documents that prove what was spent on an operations file, cost line by cost line: where each came from (SHEET reconciliation, REQUEST payment request, ADVANCE cash advance, COST cost tracking, INVOICE a bill added on an invoice), its paper number, who added it and when. The last group, with no label, is on no budget line. Only the documents this person may open are listed: closed_to_reader says how many more there are, and nothing else about them can be told. They are downloaded together from the file's Supporting Documents tab. Payload: dossier_id." },
  ],
  writes: [
    { key: "open_dossier", service: service.create, schema: validator.schemas.create, permission: { module: "MOD-29", action: "create" }, confirm: true, describe: "Open a new operations file." },
    { key: "update_dossier", service: service.update, schema: validator.schemas.aiUpdate, permission: { module: "MOD-29", action: "edit" }, confirm: true, describe: "Update an open operations file (payload includes its id)." },
    { key: "transition_dossier", service: service.transition, schema: validator.schemas.aiTransition, permission: { module: "MOD-29", action: "edit" }, confirm: true, describe: "Advance an operations file by id one step along OPEN→IN_PROGRESS→COMPLETED (CANCELLED allowed from OPEN or IN_PROGRESS). Cannot skip states. A file goes to IN_PROGRESS by itself once its milestones move. Closing cannot be undone, and closes every open task and event on the file: read dossier_closing_check first and tell the person what is still open. When it says needs_reason, ask them why and send their own words as `reason` (at least 10 characters), never one of your own. A file with unfinished milestones, and any cancellation, needs the right to approve files." },
    { key: "add_itinerary_leg", service: (c, p, actor) => itinerary.addLeg(c, p.dossier_id, { ...p, actor }), schema: itineraryValidator.schemas.addLegBody.extend({ dossier_id: z.string().guid() }), permission: { module: "MOD-29", action: "edit" }, confirm: true, describe: "Add one leg to an operations file's itinerary, before or after its base route (position 'before' or 'after'). Give both ends as catalogue places; the base route itself follows the file's places and cannot be changed here." },
  ],
};
