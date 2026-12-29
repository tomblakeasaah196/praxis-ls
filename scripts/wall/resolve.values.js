/** What a path or a query word means where the database cannot say. Short on purpose. */
"use strict";

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const PATH_WORDS = {
  lang: "en", language: "en", country: "CM", page: "1", tab: "wall", variant: "light", scope: "ENTITY",
  kind: "wall", "/api/tenant/timezones/*#0": "Africa/Douala", block: "costings", shelf: "vault",
  "/api/tenant/financial-dictionary/:id/usage/:kind#kind": "costings",
  "/api/tenant/contracts/templates/:kind/:language#kind": "EMPLOYMENT",
  "/api/tenant/reports/run/:key#key": "receivables_ageing", "/api/tenant/reports/run/:key/export#key": "receivables_ageing",
  "/api/tenant/compliance/parties/:kind/:partyId/request-options#kind": "client",
  "/api/tenant/reference/:scope/:documentId#scope": "own",
  slug: ["control-tower", "wall"], chapter: "control-tower", source: "wall", moduleKey: "MOD-02", section: "company", card: "wall",
};

const QUERY_WORDS = {
  from: day(-40), to: day(5), start: day(-40), end: day(5), date_from: day(-40), date_to: day(5), date: day(-3), on: day(-3), day: day(-3), as_of: day(0),
  month: "2026-12", period: "2026-12", period_code: "2026-12", year: "2026",
  currency: "EUR", from_currency: "EUR", quote: "EUR", base: "XAF", quote_code: "EUR", base_code: "XAF", country: "CM", country_code: "CM", lang: "en",
  q: ({ person }) => person.family, query: ({ person }) => person.family, search: ({ person }) => person.family, term: ({ person }) => person.family, text: ({ person }) => person.family,
  email: ({ person }) => person.email, address: ({ person }) => person.email, name: ({ person }) => person.full_name, company_name: "Wallcheck", limit: "50", route: "/hr", path: "/hr", module: "MOD-02", kind: "wall", "/api/tenant/timezones/*#0": "Africa/Douala", block: "costings", shelf: "vault",
  "/api/tenant/financial-dictionary/:id/usage/:kind#kind": "costings",
  "/api/tenant/contracts/templates/:kind/:language#kind": "PERMANENT",
  "/api/tenant/compliance/parties/:kind/:partyId/request-options#kind": "client",
  "/api/tenant/reference/:scope/:documentId#scope": "own",
  slug: ["control-tower", "wall"], chapter: "control-tower", type: "wall",
  amount: "1000", since: `${day(-40)}T00:00:00Z`, until: `${day(5)}T00:00:00Z`, ids: "0a11de00-0000-4000-8000-00000000dead",
  bucket: "current", doc_type: "INVOICE", ref: "employees.list",
  entity_ref: ({ person }) => `employee:${person.employee_id}`,
};

/** Path words whose table their name does not tell. */
const TABLE_OF = {
  file_id: "dossier", runItemId: "payroll_run_item", requestId: "salary_advance_request", advanceId: "salary_advance",
  "/api/tenant/intake/enquiries/:id#id": "contact_enquiry", "/api/tenant/intake/enquiries/:id/attachments/:docId#id": "contact_enquiry",
  "/api/tenant/intake/enquiries/:id/attachments/:docId#docId": "contact_enquiry_attachment",
  "/api/tenant/payment-requests/mine/:id#id": "cash_request", "/api/tenant/payment-requests/mine/:id/budget#id": "cash_request",
  "/api/tenant/portal/client-requests/:id/file#id": "client_request",
  "/api/tenant/leave/approval/:taskId#taskId": "approval_task", "/api/tenant/leave/approval/:taskId/document#taskId": "approval_task",
};

/** Routes whose questions no refusal names. */
Object.assign(QUERY_WORDS, {
  "/api/tenant/ai/options": { ref: "list_employees" },
  "/api/tenant/mail/autodiscover": { address: "someone@wallcheck.test" },
  "/api/tenant/mail/cpanel-preset": { email: "someone@wallcheck.test" },
  "/api/tenant/mail/zoho-preset": { email: "someone@wallcheck.test" },
  "/api/tenant/currencies/rate-history": { base: "XAF", quote: "EUR" },
  "/api/tenant/financial-dictionary/refs": { kind: "category" },
  "/api/tenant/smartcomm/search": { q: "wx" },
  "/api/tenant/smartcomm/erp/search": { q: "wx" },
});

/** The smallest picture there is. */
const PICTURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Words a form expects that its refusal does not spell out. */
const BODY_WORDS = {
  currency: "XAF", country: "CM", country_code: "CM", language: "en", lang: "en", locale: "en", period_code: "2026-12", reason: "Wall check reason, long enough to be accepted",
  password: "Wall-Check-An0ther!", new_password: "Wall-Check-An0ther!", color: "#336699", time: "09:00", year: 2026, month: 12, version: 1,
  lines: [{ description: "Wall check line", label: "Wall check line", quantity: 1, qty: 1, unit_price: 1000, amount: 1000 }],
  items: [{ description: "Wall check line", label: "Wall check line", quantity: 1, qty: 1, unit_price: 1000, amount: 1000 }],
  full_name: "Wall Check Person", name: () => `Wall check ${Date.now() % 1e7}`, title: "Wall check title", code: () => `WC${Date.now() % 1e7}`,
  dataUrl: PICTURE, data_url: PICTURE, image: PICTURE, file: PICTURE, photo: PICTURE, latitude: 4, longitude: 9.7, minutes: 15, class: 6, first_period_code: "2026-12",
  sections: ["identity"], sender: "someone@elsewhere.test", ops_reference_prefix: "WC", client_ref: () => require("crypto").randomUUID(), pinned_until: () => new Date(Date.now() + 9e8).toISOString(),
  to: ["someone@elsewhere.test"], subject: "Wall check subject", body: "Wall check words", body_text: "Wall check words", message: "Wall check words", content: "Wall check words",
};

module.exports = { BODY_WORDS, PATH_WORDS, QUERY_WORDS, TABLE_OF };
