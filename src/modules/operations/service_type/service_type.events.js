"use strict";
/**
 * Service taxonomy (sea import, air import, hinterland transit…).
 *
 * MODULE KEY: **MOD-79 "Master Data: Service Types"** since 10/12/2026 (USR-02).
 * It rode MOD-29 (operations files) until then, so anyone who could work on a
 * file could also create and change the service types every costing, form and
 * document of that type is built from. The owner's rule: not every operations
 * person edits Service Types. At start only the CEO and Super Admin hold it in
 * full and every other role reads (platform 0144, tenant 15250, seed 909992),
 * so nobody who could OPEN a service type yesterday is refused today.
 *
 * The Website tab of a service type (its public page, pillars and quote
 * routing) stays on MOD-29, as WEBSITE below: that is the website's own
 * permission (insights, pages), held by the people who run the site, and
 * moving it would take the site away from them.
 */
module.exports = {
  MODULE: "MOD-79",
  WEBSITE: "MOD-29",
  CREATED: "service_type.created",
  UPDATED: "service_type.updated",
  ARCHIVED: "service_type.archived",
  // Which dictionary lines a service pulls, and at which bundle, is a pricing
  // decision — it changes what every future costing sheet of this type loads.
  // Audited separately from the row's own edits so that history is readable.
  TIER_SET: "service_type.dictionary_tier_set",
  TIER_REMOVED: "service_type.dictionary_tier_removed",
};
