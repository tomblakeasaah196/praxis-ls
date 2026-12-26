"use strict";
const service = require("./proforma.service");
const validator = require("./proforma.validator");
module.exports = {
  entity: "advance",
  module_key: "MOD-50",
  screens: [],
  reads: [{ key: "get_advance", service: service.get, permission: { module: "MOD-50", action: "view" }, describe: "Get a customer advance by id." }],
  writes: [{
    key: "record_proforma_payment", service: (c, p, actor) => service.recordPayment(c, { entityId: p.entity_id, clientId: p.client_id, dossierId: p.dossier_id, amount: p.amount, accountAmount: p.account_amount, treasuryCoa: p.treasury_coa, entryDate: p.entry_date, sourceDocRef: p.source_doc_ref, actor }), schema: validator.schemas.pay,
    permission: { module: "MOD-50", action: "create" }, confirm: true,
    describe: "Record a customer advance paid on a proforma (Dr treasury / Cr the client's own advance account under 4191). client_id and dossier_id are required: the operations file must be that client's, in the same company of the group, because an invoice deducts only the advances of its own file. When the client has no file yet, it is opened first. KB §8.1.",
  }],
};
