"use strict";
/**
 * The two ends of a file's route, in SQL, for a screen with room for one line.
 *
 * A file that sails, flies or goes by rail names two ports. A road file has none:
 * it runs from its place of collection to its place of delivery, so a screen that
 * read the ports alone showed it with no route at all. That was the Control Tower,
 * the client portal, the portal's emails and a file's card in the chat (23/12/2026).
 *
 * The port comes first because the arrival date shown beside the route is the
 * arrival at that port. A screen with room for every stop draws them all:
 * `routeLabel` in client/src/features/operations/shared.ts.
 */
const end = (alias, port, door) => `COALESCE(NULLIF(${alias}.${port}, ''), NULLIF(${alias}.${door}, ''))`;

/** Where it starts. `alias` is the operations file's own alias in the query. */
const routeFrom = (alias) => end(alias, "pol", "place_receipt");
/** Where it ends. */
const routeTo = (alias) => end(alias, "pod", "place_delivery");

const has = (v) => v !== null && v !== undefined && String(v).trim() !== "";

/** A route as a paper says it: "Shanghai to Douala", "Shanghai vers Douala". A screen and an email draw an arrow. */
const routeInWords = (from, to, language) => [from, to].filter(has).join(language === "fr" ? " vers " : " to ");

/** What a paper is about: the title somebody typed, else the service and its route. */
const subjectInWords = ({ title, service, from, to }, language) => (has(title)
  ? String(title).trim()
  : [service, routeInWords(from, to, language)].filter(has).join(", "));

module.exports = { routeFrom, routeTo, routeInWords, subjectInWords };
