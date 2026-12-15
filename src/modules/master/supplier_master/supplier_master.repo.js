/** Supplier master repository (MOD-04). All supplier_master SQL lives here. */
"use strict";
const { insertOne, getById, updateOne } = require("../../../shared/db/query-helpers");
const partyList = require("../_shared/party-list");
const insert = (client, data) => insertOne(client, "supplier_master", data);
const get = (client, id) => getById(client, "supplier_master", "supplier_id", id);
async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return get(client, id);
  return updateOne(client, "supplier_master", "supplier_id", id, fields, "*", null, { touch: "updated_at" });
}
// X-01/X-02/A-06: paged, searched over the whole register, ordered by name.
const SPEC = { table: "supplier_master", pk: "supplier_id" };
const list = (client, q = {}) => partyList.list(client, SPEC, q);
const listPaged = (client, q = {}) => partyList.listPaged(client, SPEC, q);
module.exports = { insert, get, update, list, listPaged };
