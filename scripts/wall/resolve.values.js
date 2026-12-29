/** What a path or a query word means where the database cannot say. Short on purpose. */
"use strict";

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const PATH_WORDS = {
  lang: "en", language: "en", country: "CM", page: "1", tab: "wall", variant: "light", scope: "ENTITY",
  kind: "wall", "/api/tenant/timezones/*#0": "Africa/Douala", block: "costings", shelf: "vault",
  "/api/tenant/financial-dictionary/:id/usage/:kind#kind": "costings",
  "/api/tenant/contracts/templates/:kind/:language#kind": "PERMANENT",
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
const TABLE_OF = { file_id: "dossier" };

/** Routes whose questions no refusal names. */
Object.assign(QUERY_WORDS, {
  "/api/tenant/ai/options": { ref: "employees.list" },
  "/api/tenant/mail/autodiscover": { address: "someone@wallcheck.test" },
  "/api/tenant/mail/cpanel-preset": { email: "someone@wallcheck.test" },
  "/api/tenant/mail/zoho-preset": { email: "someone@wallcheck.test" },
  "/api/tenant/currencies/rate-history": { base: "XAF", quote: "EUR" },
  "/api/tenant/financial-dictionary/refs": { kind: "category" },
  "/api/tenant/smartcomm/search": { q: "wx" },
  "/api/tenant/smartcomm/erp/search": { q: "wx" },
});

module.exports = { PATH_WORDS, QUERY_WORDS, TABLE_OF };
