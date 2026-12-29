"use strict";
const service = require("./signature_box.service");
const validator = require("./signature_box.validator");

module.exports = {
  entity: "signature_box",
  module_key: "MOD-70",
  screens: ["settings_numbering"],
  reads: [{
    key: "list_signature_boxes", service: (c) => service.list(c), permission: { module: "MOD-70", action: "view" },
    describe: "Every paper the company prints with the signature boxes on it: ours, and theirs for whoever else signs (null when the paper has no such box). locked: always printed.",
  }],
  writes: [{
    key: "set_signature_box",
    service: (c, { doc_type: docType, ...patch }, actor) => service.put(c, { docType, patch, actor }),
    schema: validator.schemas.aiPut, permission: { module: "MOD-70", action: "edit" }, confirm: true,
    describe: "Print or leave out a paper's signature box: ours, theirs, or both. It changes only what is drawn on papers printed from now on, never who signs, and a signed paper keeps its code.",
  }],
};
