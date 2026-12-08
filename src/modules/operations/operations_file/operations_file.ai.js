"use strict";
const service = require("./operations_file.service");
const validator = require("./operations_file.validator");
const itinerary = require("../itinerary/itinerary.service");
const itineraryValidator = require("../itinerary/itinerary.validator");
const { z } = require("zod");
module.exports = {
  entity: "dossier", module_key: "MOD-29", screens: [],
  reads: [
    { key: "list_dossiers", service: service.list, permission: { module: "MOD-29", action: "view" }, describe: "List operations files." },
    { key: "get_dossier", service: service.get, permission: { module: "MOD-29", action: "view" }, describe: "Get an operations file by id." },
    // `get_` so the registrar passes the dossier id through as a scalar.
    { key: "get_dossier_itinerary", service: (c, id) => itinerary.list(c, id), permission: { module: "MOD-29", action: "view" }, describe: "Get an operations file's itinerary by dossier id: its base route (source TEMPLATE, derived from the file's places) and any legs added before or after it (source MANUAL)." },
  ],
  writes: [
    { key: "open_dossier", service: service.create, schema: validator.schemas.create, permission: { module: "MOD-29", action: "create" }, confirm: true, describe: "Open a new operations file." },
    { key: "update_dossier", service: service.update, schema: validator.schemas.aiUpdate, permission: { module: "MOD-29", action: "edit" }, confirm: true, describe: "Update an open operations file (payload includes its id)." },
    { key: "transition_dossier", service: service.transition, schema: validator.schemas.aiTransition, permission: { module: "MOD-29", action: "edit" }, confirm: true, describe: "Advance an operations file by id one step along OPEN→IN_PROGRESS→COMPLETED (CANCELLED allowed from OPEN or IN_PROGRESS). Cannot skip states." },
    { key: "add_itinerary_leg", service: (c, p, actor) => itinerary.addLeg(c, p.dossier_id, { ...p, actor }), schema: itineraryValidator.schemas.addLegBody.extend({ dossier_id: z.string().guid() }), permission: { module: "MOD-29", action: "edit" }, confirm: true, describe: "Add one leg to an operations file's itinerary, before or after its base route (position 'before' or 'after'). Give both ends as catalogue places; the base route itself follows the file's places and cannot be changed here." },
  ],
};
