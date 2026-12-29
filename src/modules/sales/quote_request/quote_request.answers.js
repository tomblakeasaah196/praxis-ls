/** Quote request (MOD-20-intake): what Sales answer when they ask for a costing (CST-05).
 *
 * Request Costing asks for the file's own fields (the ports, the Incoterm, the
 * goods, the weight) and keeps them in `file_details`. The request itself kept
 * reading what the client first sent, so its panel said "To be determined" and
 * showed no route a minute after Sales had answered both, and so did every list,
 * paper and file that reads the request.
 *
 * The answers are therefore written on the request too, the same act as Edit
 * Request, once, when the costing is asked for:
 *
 *   an answer        replaces the request's own value, because the form opened
 *                    with that value and Sales changed it;
 *   an empty box     changes nothing;
 *   the goods        only fill a blank. The form asks for a commodity in one line
 *                    and the client may have written a paragraph.
 *
 * A port is linked to its verified place, so nobody is asked to confirm a port
 * they have just picked from the library (PRT-05).
 */
"use strict";

const { quotePorts } = require("@praxis/shared");
const incoterms = require("@praxis/shared/data/incoterms");
const { kilogrammes } = require("../../operations/_shared/dossier-prefill");

/** File column to the request's own: the text, and the place it links to. */
const PLACE_OF_COLUMN = {
  pol: "origin", pod: "destination", place_receipt: "collection", place_delivery: "delivery",
};

const words = (v) => (v === null || v === undefined ? "" : String(v).trim());
/** A place answer is its name, or the picked place itself. */
const placeName = (v) => words(v && typeof v === "object" ? v.name : v);
const amount = (v) => (words(v) !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);
const sameAmount = (a, b) => amount(a) !== null && Math.abs(amount(a) - amount(b)) < 0.0005;

/**
 * The request columns the answers change. Pure.
 *
 * @param request  the request as `repo.view` reads it (its places, `port_kind`)
 * @param answers  the answers by FILE COLUMN, not by the form's key
 * @param places   Map of a place's name to its catalogue row, or null
 */
function patchFrom(request, answers, places = new Map()) {
  const patch = {};
  const portKind = quotePorts.kindOf(request);

  for (const [column, end] of Object.entries(PLACE_OF_COLUMN)) {
    const name = placeName(answers[column]);
    if (!name) continue;
    const renamed = name.toLowerCase() !== words(request[`${end}_location`]).toLowerCase();
    if (renamed) patch[`${end}_location`] = name;
    const found = places.get(name) || null;
    // On a sea or air request the two ends are ports: a town of the same name
    // is not the port, and saying so is what Port to Confirm is for.
    const fits = found && found.verified_at && found.is_active !== false
      && (!portKind || !quotePorts.ENDS.includes(end) || found.kind === portKind);
    if (fits && (renamed || !request[`${end}_place_id`])) patch[`${end}_place_id`] = found.geo_place_id;
    else if (renamed && request[`${end}_place_id`]) patch[`${end}_place_id`] = null;
  }

  const term = words(answers.incoterm).toUpperCase();
  if (incoterms.CODES.includes(term) && term !== words(request.incoterm).toUpperCase()) patch.incoterm = term;

  const weight = amount(answers.gross_weight);
  if (weight) {
    // A unit nobody can weigh changes nothing: a figure taken for kilogrammes would be wrong by a thousand.
    const kg = kilogrammes(weight, answers.weight_unit, answers.weight_unit_kg);
    if (kg !== null && !sameAmount(request.estimated_weight, kg)) patch.estimated_weight = kg;
  }
  const volume = amount(answers.volume_cbm);
  if (volume && !sameAmount(request.volume_cbm, volume)) patch.volume_cbm = volume;
  const packages = amount(answers.package_count);
  if (packages && Number.isInteger(packages) && !sameAmount(request.package_count, packages)) patch.package_count = packages;

  if (!words(request.cargo_description)) {
    const goods = words(answers.commodity_desc) || words(answers.commodity);
    if (goods) patch.cargo_description = goods;
  }
  return patch;
}

/** The names that have to be looked up in the port library. */
const placeNames = (answers) => Object.keys(PLACE_OF_COLUMN).map((c) => placeName(answers[c])).filter(Boolean);

module.exports = { patchFrom, placeNames };
