/**
 * A client's postal address on a paper, on one line and in the sheet's language:
 * "12 rue de l'Exemple, Douala, Cameroon · PO Box 1234".
 *
 * `block` is what the loaders read (template.service.js `clientAddress`):
 * `address` the street and the city, `country` a { fr, en } pair, never a code,
 * and `po_box` the box as typed. Each part is optional; null when none is known.
 */
"use strict";

const k = require("./kit");
const { poBoxLine } = require("../../../modules/master/entity-letterhead.service");

function addressOnPaper(block, lang) {
  if (!block) return null;
  const place = [block.address, block.country && k.t(block.country, lang)].filter(Boolean).join(", ");
  return [place, poBoxLine(block.po_box, lang)].filter(Boolean).join(" · ") || null;
}

module.exports = { addressOnPaper };
