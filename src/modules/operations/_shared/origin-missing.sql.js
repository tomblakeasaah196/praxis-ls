/**
 * Does the file `alias` lack the place its goods leave from, when its service
 * asks for one? (OPS-13)
 *
 * A file opened from a won request is created without its port of loading when
 * nobody knew it, and nothing said so afterwards: its page showed a "?" and the
 * map did not count it, because nothing had been typed that could be checked.
 *
 * The service says whether it needs one: its form has a required question on the
 * `pol` column (the port of loading at sea, the airport or the station of
 * departure). It is the form the file was opened with, else the live one, as
 * `leftOn` in shipment_details reads it. Warehousing, brokerage, a road transport
 * and a transit whose sea leg is optional ask none, so none is missing.
 */
"use strict";

const originMissingSql = (alias = "d") =>
  `(NULLIF(btrim(${alias}.pol), '') IS NULL AND ${alias}.pol_place_id IS NULL AND EXISTS (`
  + "SELECT 1 FROM service_type_field om_f "
  + "WHERE om_f.column_name = 'pol' AND om_f.is_active AND om_f.is_required "
  + `AND om_f.service_type_field_set_id = COALESCE(${alias}.service_type_field_set_id, (`
  + "SELECT om_s.service_type_field_set_id FROM service_type_field_set om_s "
  + `WHERE om_s.service_type_id = ${alias}.service_type_id AND om_s.is_active))))`;

/** The same, for a file that is still open: a closed one is not waiting for it any more. */
const originWantedSql = (alias = "d") => `(${alias}.status NOT IN ('COMPLETED','CANCELLED') AND ${originMissingSql(alias)})`;

module.exports = { originMissingSql, originWantedSql };
