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
 */
"use strict";

const { logger } = require("../../../config/logger");

/** What a set of facets calls one role: "Vessel / Voyage No", "MAWB / HAWB". */
function nameOf(facets, role) {
  const parts = facets && facets[role] && Array.isArray(facets[role].parts) ? facets[role].parts : [];
  // Several fields behind one fact: each by its abbreviation, when its label gives one.
  const short = (label) => {
    const found = parts.length > 1 ? /\(([^()]+)\)\s*$/.exec(label) : null;
    return found ? found[1] : label;
  };
  return parts.map((p) => p && p.label).filter(Boolean).map((l) => short(String(l))).join(" / ") || null;
}

/** `{ value(role), label(role) }` over a projection already read. Both answer null for a fact the file does not hold. */
function reader(details) {
  const en = (details && details.facets) || {};
  const fr = (details && details.facets_fr) || {};
  return {
    value: (role) => (en[role] && en[role].value) || null,
    /** { fr, en }, or null: one language stands in for the other when only one is known. */
    label(role) {
      const [e, f] = [nameOf(en, role), nameOf(fr, role)];
      return e || f ? { fr: f || e, en: e || f } : null;
    },
  };
}

/**
 * The facts of one document. `snapshot` is what it froze at issue, `dossierId`
 * the file a draft reads live, `what` names it in the log.
 */
async function forDocument(client, { snapshot = null, dossierId = null, what = "document" } = {}) {
  if (snapshot) return reader(snapshot);
  if (!dossierId) return reader(null);
  try {
    const shipmentDetails = require("../shipment_details/shipment_details.service");
    // One after the other: a pooled connection runs one query at a time.
    const live = await shipmentDetails.forDossier(client, dossierId);
    const fr = await shipmentDetails.forDossier(client, dossierId, { lang: "fr" });
    return reader({ ...live, facets_fr: fr.facets });
  } catch (err) {
    // A draft whose service type lost its form must still PRINT, without the
    // shipment facts: a 500 here would lock the one screen the file is fixed
    // from. Logged, because it is a real problem on that file.
    logger.warn({ err, dossier_id: dossierId, what }, "[operations] document printed without its shipment facts");
    return reader(null);
  }
}

module.exports = { forDocument, reader };
