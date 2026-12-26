"use strict";
/**
 * Two lines of the document list that are one paper (PPL-07): "Procuration"
 * beside "Power of Attorney". The list refuses the second one
 * (party_document_type.repo), and a list that already has both is put right by
 * the joining run (party_document_type.join).
 */
const { plain, paperOf } = require("@praxis/shared/rules/same-paper");
const { DOCUMENT_TYPES } = require("@praxis/shared/data/shipped-names");

/** Whose papers a line is about: two lists that share nobody may each have a passport. */
const SIDES = { BOTH: ["CLIENT", "SUPPLIER"], ALL: ["CLIENT", "SUPPLIER", "ENTITY", "EMPLOYEE"] };
const sidesOf = (line) => SIDES[line.applies_to || "BOTH"] || [line.applies_to];
const shareASide = (a, b) => sidesOf(a).some((s) => sidesOf(b).includes(s));

/** The same name, in English or as Praxis says it in French, or two names of one paper. */
function isSamePaper(a, b) {
  const names = (x) => [x.name, DOCUMENT_TYPES[x.name]].filter(Boolean).map(plain).filter(Boolean);
  const paper = paperOf(a.name);
  return names(a).some((n) => names(b).includes(n)) || (Boolean(paper) && paper === paperOf(b.name));
}

module.exports = { sidesOf, shareASide, isSamePaper };
