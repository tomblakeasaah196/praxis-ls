"use strict";
/**
 * The two ports of a quote request, and which of them somebody still has to
 * confirm (tracker PRT-05).
 *
 * ── WHAT "PORT TO CONFIRM" MEANS ───────────────────────────────────────────
 *
 * A sea request runs between two seaports and an air request between two
 * airports. The form offers them from the port library; when the visitor's port
 * is not in it, their own words are kept (`origin_location`) and no place is
 * linked (`origin_place_id` is empty). That is a port to confirm: Sales read
 * what was typed, and pick the port or add it.
 *
 * It is WORKED OUT, not stored. A stored flag would have to be cleared by every
 * path that links a place (the request form, the request panel, the AI, the
 * portal), and the one that forgot would leave a confirmed port reading "to
 * confirm" for ever. The link itself is the record.
 *
 * A request already won or lost has none: its ports are the operations file's
 * business, where the same place is pinned.
 *
 * Every other card (rail, road, storage, customs) names towns, stations and
 * addresses, so nothing about it is a port to confirm.
 */

/** The ends of the main leg, as the columns are prefixed. */
const ENDS = ["origin", "destination"];

const KIND_OF_CARD = { SEA: "SEAPORT", AIR: "AIRPORT" };

/** SEAPORT for the sea card, AIRPORT for the air card, null for any other. */
const kindOfCard = (card) => KIND_OF_CARD[String(card || "").toUpperCase()] || null;

/**
 * The kind of port this request's two ends are. Reads the card of its service
 * type (`service_mode`); a website request the desk has not given a type yet
 * says which card it came through in `quote_routing`.
 */
function kindOf(request) {
  if (!request) return null;
  if (request.service_type_id) return kindOfCard(request.service_mode);
  const routing = request.quote_routing;
  return kindOfCard(routing && typeof routing === "object" ? routing.card : null);
}

const settled = (stage) => stage === "WON" || stage === "LOST";

/** The ends still to confirm: "origin", "destination", both or neither. */
function toConfirm(request) {
  if (!request || settled(request.stage) || !kindOf(request)) return [];
  return ENDS.filter((end) => String(request[`${end}_location`] || "").trim() && !request[`${end}_place_id`]);
}

module.exports = { ENDS, kindOfCard, kindOf, toConfirm };
