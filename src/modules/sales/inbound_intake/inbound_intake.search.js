/**
 * ⌘K search provider: messages from the website's contact form (MOD-25), by the
 * reference the visitor was given, by who wrote, or by the subject. A result opens
 * the message on its own page. One that became a lead is found here too: the
 * visitor quotes the reference of the message, not the name of our lead.
 *
 * Gated on the module's `view` grant by the search service, run on the
 * request's LIVE or TEST connection, bounded by the service's limit
 * (src/services/search/provider.js has the contract).
 */
"use strict";
const { recordProvider } = require("../../../services/search/provider.js");

module.exports = recordProvider({
  type: "contact_enquiry",
  module: "MOD-25",
  label: { en: "General Enquiries", fr: "Demandes de contact" },
  route: "/sales/enquiries",
  from: "contact_enquiry e",
  columns: ["e.public_ref", "e.name", "e.company_name", "e.subject", "e.email::text"],
  select: "e.contact_enquiry_id AS id, e.public_ref AS ref, COALESCE(NULLIF(e.subject, ''), NULLIF(e.name, ''), NULLIF(e.company_name, ''), e.public_ref) AS title, NULLIF(concat_ws(' · ', e.public_ref, NULLIF(e.name, ''), NULLIF(e.company_name, '')), '') AS sub, e.status AS status, e.created_at AS date",
  order: "e.created_at DESC",
  url: (r) => `/sales/enquiries/${encodeURIComponent(r.id)}`,
});
