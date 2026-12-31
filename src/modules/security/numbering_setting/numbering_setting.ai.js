"use strict";
const service = require("./numbering_setting.service");
const validator = require("./numbering_setting.validator");
const { asks, word } = require("../../../services/ai/read-facts");
module.exports = {
  entity: "numbering_scheme",
  module_key: "MOD-70",
  screens: ["settings_numbering"],
  reads: [{ key: "get_numbering_scheme", service: (c, p) => service.get(c, p.module_key), schema: asks({ module_key: word("The document type's module, such as MOD-51 for final invoices or MOD-60 for purchase orders") }), permission: { module: "MOD-70", action: "view" }, describe: "Get a document type's numbering scheme and each company's next number." }],
  // A starting number (PUT /:moduleKey/start) is deliberately not offered: it
  // is a once-a-year act by a Super Admin, confirmed on the screen. Nor is
  // renumbering past codes (/:moduleKey/renumber): a person reads the whole
  // list, old code beside new, before any client's code changes.
  writes: [{
    key: "set_numbering_scheme", service: (c, p, actor) => service.put(c, { moduleKey: p.module_key, scheme: p.scheme, actor }), schema: validator.schemas.aiPut,
    permission: { module: "MOD-70", action: "edit" }, confirm: true,
    describe: "Change a document type's numbering scheme (code, padding, reset yearly or never, separator, year_digits 4 or 2, year_joined true to print the year against the code as in CL26). Only the fields given change. The prefix is each company's Document Prefix and cannot be set here.",
  }],
};
