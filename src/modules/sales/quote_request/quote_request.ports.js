/** Quote request (MOD-20-intake): the ports of a sea or air request (tracker PRT-05).
 *
 * Two rules live here, and which one applies is one setting
 * (`website_messages.quote_ports`, Settings, Website):
 *
 *   A. a port that is not in the library is kept as it was typed. The request
 *      then has a "port to confirm" (quote_request.port-rules.js, worked out
 *      from the missing link) until Sales pick or add it. The default.
 *   B. the visitor must choose the port from the library, and a request that
 *      names none is refused before anything is stored for it.
 *
 * Sales confirm a port by linking a VERIFIED place, never by typing: the pick is
 * an id, checked here, and the request then reads the place's own name.
 */
"use strict";
const quotePorts = require("./quote_request.port-rules");
const { AppError } = require("../../../utils/errors");
const geoRepo = require("../../operations/geo_place/geo_place.repo");

/** Rule B's words, per field, for the form that sent the request. */
const CHOOSE = { SEAPORT: "choose the port from the list", AIRPORT: "choose the airport from the list" };

/**
 * Under rule B, refuse a request whose sea or air ports were not picked.
 *
 * It asks whether a port was PICKED, not whether the pick still resolves: a
 * place retired between the pick and the send must not cost the visitor their
 * request, and leaves a port to confirm like any other.
 */
async function assertPicked(client, { kind, data }) {
  if (!kind) return;
  const missing = quotePorts.ENDS.filter((end) => !(data[`${end}_place`] && data[`${end}_place`].geo_place_id));
  if (!missing.length) return;
  // Read only when it decides something; required here because the settings
  // module and this one meet through the public intake.
  const settings = require("../public_intake/website-messages.settings");
  if (!(await settings.portMustBePicked(client))) return;
  throw new AppError(
    "PORT_NOT_PICKED",
    kind === "AIRPORT" ? "Choose the airports from the list" : "Choose the ports from the list",
    422,
    Object.fromEntries(missing.map((end) => [`${end}_location`, [CHOOSE[kind]]])),
  );
}

/** The verified place behind a pick of the desk's, or a 422 naming the field. */
async function pickedPlace(client, pick, field) {
  const [row] = await geoRepo.findByIds(client, [pick.geo_place_id]);
  if (!row || row.is_active === false || !row.verified_at) {
    throw new AppError("PORT_NOT_VERIFIED", "Choose a verified place", 422, { [field]: ["choose a verified place from the list"] });
  }
  return row;
}

/**
 * The columns a desk write sets for the two ends of the route.
 *
 *   a pick             links the place, and the text becomes the place's name;
 *   `null`             unlinks it, keeping the text;
 *   other words typed  unlinks it too: the link named the port the old words
 *                      named, and a file opened from it would say one place and
 *                      point at another (E2E-36).
 */
async function endFields(client, patch, before = null) {
  const out = {};
  for (const end of quotePorts.ENDS) {
    const pick = patch[`${end}_place`];
    const text = patch[`${end}_location`];
    if (pick) {
      const place = await pickedPlace(client, pick, `${end}_place`);
      out[`${end}_place_id`] = place.geo_place_id;
      out[`${end}_location`] = place.name;
    } else if (before && before[`${end}_place_id`] && (pick === null || (text !== undefined && (text || "") !== (before[`${end}_location`] || "")))) {
      out[`${end}_place_id`] = null;
    }
  }
  return out;
}

module.exports = { assertPicked, endFields };
