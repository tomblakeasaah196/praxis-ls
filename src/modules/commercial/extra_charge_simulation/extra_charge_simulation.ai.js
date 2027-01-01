"use strict";
const service = require("./extra_charge_simulation.service");
const papers = require("./extra_charge_simulation.papers");
const validator = require("./extra_charge_simulation.validator");
const { asks, idFrom } = require("../../../services/ai/read-facts");
module.exports = {
  entity: "extra_charge_simulation", module_key: "MOD-28", screens: [],
  // A read without a permission is refused by action-authz, so each names the
  // grant its route asks for.
  reads: [
    { key: "list_extra_charge_simulations", service: service.list, permission: { module: "MOD-28", action: "view" }, describe: "List the saved extra charge simulations (demurrage, storage, yard occupancy, plugging, detention)." },
    { key: "get_extra_charge_simulation", service: service.get, permission: { module: "MOD-28", action: "view" }, describe: "Get a saved extra charge simulation with its charges." },
    { key: "get_file_extra_charges", service: (c, p) => service.estimateFile(c, p.dossier_id), schema: asks({ dossier_id: idFrom("list_dossiers") }), permission: { module: "MOD-29", action: "view" }, describe: "Estimate the extra charges of a sea import operations file by dossier id, as of today: until when nothing is billed (a reefer's plugging apart), what it costs now, what each extra day adds, and each charge (demurrage, storage, yard occupancy, plugging, detention). `discount` is the one saved on the file as an estimate, with what is left to pay. `missing` names what the file still needs. Figures marked is_estimate are not confirmed rates or dates." },
    { key: "list_extra_charge_rates", service: (c) => service.rates(c), permission: { module: "MOD-28", action: "view" }, describe: "List the demurrage and detention rates of each shipping line and the storage, yard and plugging rates of each port. status ESTIMATE means the figures are borrowed or not confirmed." },
  ],
  writes: [
    { key: "update_costing_extra_charges", service: (c, { dossier_id: id, reason }, actor) => papers.updateCosting(c, id, { reason, mayCreate: false }, actor), schema: validator.schemas.updateCostingById, permission: { module: "MOD-46", action: "edit" }, confirm: true, describe: "Put the extra charges a sea import file has today, or on its saved estimated gate-out, on its costing: one disbursement line per charge, at cost. A draft costing is changed directly. An approved one stays in force as it is, and a new version goes for approval: give the reason. Read get_file_extra_charges first and tell the user the amounts. Refused while the costing waits for a decision, or when the file has none yet." },
    { key: "quote_file_extra_charges", service: (c, { dossier_id: id, quotation_id: q }, actor) => papers.putOnQuotation(c, { dossierId: id, quotationId: q }, actor), schema: validator.schemas.quoteFileById, permission: { module: "MOD-27", action: "edit" }, confirm: true, describe: "Put the extra charges of a sea import file on a DRAFT quotation (quotation_id), one disbursement line per charge at exact cost with the supplier's VAT. Lines of the same charges already there take the new amounts." },
    { key: "save_file_extra_charges", service: (c, { dossier_id: id, ...plan }, actor) => service.saveOnFile(c, id, plan, actor), schema: validator.schemas.saveOnFileById, permission: { module: "MOD-29", action: "edit" }, confirm: true, describe: "Keep on a sea import operations file what its extra charges depend on: leave_on (the estimated gate-out, YYYY-MM-DD), return_days (days the empty needs to come back), free_port_days and free_empty_days (the Free Time the shipping line agreed for this file), zone (the destination's code, one of the zones get_file_extra_charges gives), and discount_percent (the discount expected from the shipping line on demurrage and detention, printed as an estimate on the client's PDF and never on a costing or a quotation). Send only what changes; null goes back to the shipping line's own days, to the destination read from the file, or to no discount." },
    { key: "create_extra_charge_simulation", service: service.create, schema: validator.schemas.compute, permission: { module: "MOD-28", action: "create" }, confirm: true, describe: "Work out and save the extra charges of a sea import: the port, the shipping line, the containers by type and quantity, the day they were unloaded and the day they leave the port." },
  ],
};
