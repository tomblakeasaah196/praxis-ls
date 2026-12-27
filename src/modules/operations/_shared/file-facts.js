/**
 * What a document of an operations file says about the shipment: each fact's
 * value, and what the file's OWN form calls it.
 *
 * ── THE FROZEN FACTS FIRST ─────────────────────────────────────────────────
 *
 * A document that has been issued carries `shipment_details_snapshot` (0661):
 * the facts as they stood when the client was asked to sign. Reading the live
 * file instead is the legacy defect, where a reprint after a vessel change
 * showed different facts than the stamped copy in the client's drawer. The live
 * file is read only for a draft, which nobody has been shown yet.
 *
 * ── AND THEIR NAMES ────────────────────────────────────────────────────────
 *
 * Facts are read BY ROLE, never by field key, so this works on a sea file, an
 * air file and a service type nobody has invented yet. Their labels come from
 * the same place, in both languages: "Vessel" by sea, "Flight No" by air,
 * "Truck plate" by road. Every document used to print "Vessel" and "Bill of
 * lading" whatever carried the goods.
 *
 * ── THE SHIPMENT BLOCK ─────────────────────────────────────────────────────
 *
 * `shipment` is the block every paper of a file gives its client (BIL-14; drawn
 * by services/documents/templates/shipment-block.js), or null. Null too on a
 * paper issued before it kept one: that paper says what it said when it was
 * given, whatever the file says since.
 */
"use strict";

const { logger } = require("../../../config/logger");
const { nameOf } = require("../shipment_details/shipment_details.rules");

/** `{ value(role), label(role), shipment }` over a projection already read. The first two answer null for a fact the file does not hold. */
function reader(details) {
  const { facets: en = null, facets_fr: fr = null, for_client: client = null } = details || {};
  // A paper that bills keeps only what its client reads, as the list it prints.
  const listed = (role) => (!en && client && client.facts ? client.facts.find((f) => f.role === role) : null);
  return {
    shipment: client,
    value(role) {
      const fact = listed(role);
      return (fact && fact.value.en) || (en && en[role] && en[role].value) || null;
    },
    /** { fr, en }, or null: one language stands in for the other when only one is known. */
    label(role) {
      const fact = listed(role);
      const [e, f] = fact ? [fact.label.en, fact.label.fr] : [nameOf(en || {}, role), nameOf(fr || {}, role)];
      return e || f ? { fr: f || e, en: e || f } : null;
    },
  };
}

/**
 * The facts of one document. `snapshot` is what it froze at issue, `dossierId`
 * the file a draft reads live, `issued` that it is no longer one, `what` names
 * it in the log.
 */
async function forDocument(client, { snapshot = null, dossierId = null, issued = false, what = "document" } = {}) {
  if (snapshot) return reader(snapshot);
  if (!dossierId) return reader(null);
  try {
    const shipmentDetails = require("../shipment_details/shipment_details.service");
    const live = reader(await shipmentDetails.forDossier(client, dossierId, { bothLanguages: true }));
    return issued ? { ...live, shipment: null } : live;
  } catch (err) {
    // A draft whose service type lost its form must still PRINT, without the
    // shipment facts: a 500 here would lock the one screen the file is fixed
    // from. Logged, because it is a real problem on that file.
    logger.warn({ err, dossier_id: dossierId, what }, "[operations] document printed without its shipment facts");
    return reader(null);
  }
}

module.exports = { forDocument, reader };
