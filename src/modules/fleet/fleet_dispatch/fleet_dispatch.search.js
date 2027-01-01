/**
 * ⌘K search provider: trips by number, vehicle, driver or file (MOD-42).
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "trip_sheet",
  module: "MOD-42",
  label: { en: "Trips", fr: "Trajets" },
  route: "/fleet/dispatch",
  from: `fleet_dispatch fd
         LEFT JOIN vehicle v ON v.vehicle_id = fd.vehicle_id
         LEFT JOIN staff_seen e ON e.employee_id = fd.driver_employee_id
         LEFT JOIN dossier_visible d ON d.dossier_id = fd.dossier_id`,
  columns: ["fd.doc_number", "v.registration", "e.full_name", "d.ref"],
  select: "fd.fleet_dispatch_id AS id, fd.doc_number AS ref, COALESCE(concat_ws(' · ', v.registration, e.full_name), fd.doc_number) AS title, d.ref AS sub, fd.status AS status",
  order: "fd.created_at DESC",
  // No page of its own yet: its list, this record first and ringed.
  url: (r) => `/fleet/dispatch?focus=${encodeURIComponent(r.id)}`,
});
