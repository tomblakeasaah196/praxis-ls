/**
 * Send to Client for a delivery note: the way both papers of a file go out
 * (_shared/paper-send.js), with what is its own.
 */
"use strict";

const repo = require("./delivery_note.repo");
const events = require("./delivery_note.events");
const service = require("./delivery_note.service");
const document = require("./delivery_note.document");
const { paperSend } = require("../_shared/paper-send");

module.exports = paperSend({
  docType: "DELIVERY_NOTE",
  prefix: "delivery_note",
  name: "delivery note",
  events,
  sendPoint: "delivery_note.sent",
  sendable: new Set(["DRAFT", "ISSUED", "DELIVERED"]),
  numberOf: (row) => row.doc_number || null,
  lock: (client, id) => repo.lockDN(client, id),
  update: (client, id, fields) => repo.update(client, id, fields),
  issue: (client, args) => service.issue(client, args),
  read: (client, id) => service.get(client, id),
  data: (client, id) => document.data(client, id),
  draft: "This delivery note is a draft. Send it from its own page, where it gets its number.",
  signature: service.signature,
  unsigned: "Your company has not signed this delivery note yet. Sign it first, then send it to the client.",
});
