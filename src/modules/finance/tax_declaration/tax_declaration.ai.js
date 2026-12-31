"use strict";
const service = require("./tax_declaration.service");
const { asks, idFrom, day } = require("../../../services/ai/read-facts");
const { withCover } = require("../../../services/ai/figures-cover");

// The Tax center's own filters. A return is one company's: with none named, the
// figure is every company's together, and `covers` says so.
const ofTheBooks = asks({
  entity_id: idFrom("list_entities").optional(),
  from: day("The first day of the return").optional(),
  to: day("The last day of the return").optional(),
});

module.exports = {
  entity: "tax_declaration",
  module_key: "MOD-07",
  screens: [],
  reads: [
    { key: "get_vat_return", service: withCover(service.vatReturn), schema: ofTheBooks, permission: { module: "MOD-07", action: "view" }, describe: "TVA return over the GL: output − input VAT, net due/credit, of one company or of all of them, between two days. covers says whose and which. KB §16." },
    { key: "get_corporate_tax", service: withCover(service.corporateTax), schema: ofTheBooks, permission: { module: "MOD-07", action: "view" }, describe: "IS vs minimum tax (2.2% of turnover, débours excluded); greater is due. Of one company or of all of them, between two days. covers says whose and which. KB §15." },
  ],
  writes: [],
};
