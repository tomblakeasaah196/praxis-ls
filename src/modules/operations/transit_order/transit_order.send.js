/**
 * Send to Client for a transit order: the way both papers of a file go out
 * (_shared/paper-send.js), with what is its own.
 */
"use strict";

const repo = require("./transit_order.repo");
const events = require("./transit_order.events");
const service = require("./transit_order.service");
const document = require("./transit_order.document");
const { paperSend } = require("../_shared/paper-send");

module.exports = paperSend({
  docType: "TRANSIT_ORDER",
  prefix: "transit_order",
  name: "transit order",
  events,
  sendPoint: "transit_order.sent",
  sendable: new Set(["DRAFT", "ISSUED", "SIGNED", "LODGED"]),
  numberOf: (row) => row.ot_number || null,
  lock: (client, id) => repo.lockTO(client, id),
  update: (client, id, fields) => repo.update(client, id, fields),
  issue: (client, args) => service.issue(client, args),
  read: (client, id) => service.get(client, id),
  data: (client, id) => document.data(client, id),
  draft: "This transit order is a draft. Send it from its own page, where it gets its number.",
  signature: service.signature,
  unsigned: "Your company has not signed this transit order yet. Sign it first, then send it to the client.",
});
