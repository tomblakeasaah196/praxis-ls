"use strict";
/**
 * A website service as the quote engine reads it (SmartLS website v2, PR 3).
 *
 * A website service is a published `service_type_web_profile` (its own service
 * type is always a member) plus the other service types it quotes for
 * (`service_type_web_member`, 14640). The engine
 * (`@praxis/shared` rules/quote-engine.js) needs each member's flow (from its
 * territory) and the Incoterms it quotes; the card is the website service's
 * own.
 *
 * ONE builder, used by the public services list (so the wizard runs the engine
 * on exactly what the API will) and by the quote intake (which runs it again
 * and stores what it says). Two builders would be two answers.
 */

const { serviceScope, incoterms, quoteEngine } = require("@praxis/shared");
const repo = require("./service_type_web.repo");

/** One member as the engine and the website read it. */
function memberOf(row) {
  return {
    id: row.service_type_id,
    name: row.name_en || row.name_fr || "",
    name_en: row.name_en || null,
    name_fr: row.name_fr || null,
    flow: serviceScope.flowOf(row.territory),
    incoterms: incoterms.normalise(row.incoterms || []),
  };
}

/**
 * The engine's descriptor for one website service.
 *
 * @param anchor   the profile's service type row (`transport_mode`, `key`)
 * @param members  repo.membersOf rows for this website service, anchor first
 */
function descriptorOf(anchor, members) {
  return {
    id: anchor.service_type_id,
    card: serviceScope.modeOf({ transport_mode: anchor.transport_mode, key: anchor.key || anchor.service_key }),
    members: members.map(memberOf),
  };
}

/** The rules that apply to one website service: the generic set and its own. */
const rulesFor = (rules, websiteServiceId) =>
  rules.filter((r) => !r.website_service_id || String(r.website_service_id) === String(websiteServiceId));

/** The wire shape of a rule (what the engine and the website read). */
const ruleOut = (r) => ({
  website_service_id: r.website_service_id || null,
  direction: r.direction,
  span: r.span,
  outcome: r.outcome,
  service_type_id: r.service_type_id || null,
});

/**
 * Descriptors for many website services in two queries, keyed by id.
 * `rows` are publicList-shaped (service_type_id, transport_mode, service_key).
 */
async function descriptorsFor(client, rows) {
  const ids = rows.map((r) => r.service_type_id);
  const [members, rules] = await Promise.all([repo.membersOf(client, ids), repo.routeRules(client, ids)]);
  const byService = new Map();
  for (const m of members) {
    const k = String(m.website_service_id);
    byService.set(k, [...(byService.get(k) || []), m]);
  }
  const out = new Map();
  for (const row of rows) {
    out.set(String(row.service_type_id), descriptorOf(row, byService.get(String(row.service_type_id)) || []));
  }
  return { descriptors: out, rules: rules.map(ruleOut) };
}

/**
 * What a quote form needs to know about one service: its name, the fields it
 * asks for (`enquiry_shape`) and the engine's view of it. The website's list and
 * the client portal's both send exactly this, so the one form they share reads
 * the same card in both places.
 *
 * `row` is publicList-shaped; `quote` is what `descriptorsFor` returned for it.
 */
function formCard(row, quote) {
  const descriptor = quote.descriptors.get(String(row.service_type_id));
  // Every rule that applies: the generic set, then the service's own (an own
  // rule wins for its cell). Sent whole so the website needs no code of its own
  // to assemble them; its first paint has no room.
  const rules = [
    ...quote.rules.filter((r) => !r.website_service_id),
    ...quote.rules.filter((r) => r.website_service_id && String(r.website_service_id) === String(row.service_type_id)),
  ];
  const card = serviceScope.modeOf({ transport_mode: row.transport_mode, key: row.service_key });
  return {
    service_type_id: row.service_type_id,
    // The website's name for the service ("Sea Freight") where one is set,
    // else the service type's own (14640).
    name_fr: row.web_name_fr || row.name_fr,
    name_en: row.web_name_en || row.name_en,
    quote: {
      card: descriptor.card,
      // Whether the wizard has questions to put for this service at all (a
      // direction, the Incoterm, two types to choose between). Decided by the
      // engine here so the form can lay out its steps before it loads it.
      asks: !quoteEngine.evaluate(descriptor, {}, rules).complete,
      members: descriptor.members.map((m) => ({
        service_type_id: m.id,
        name_en: m.name_en,
        name_fr: m.name_fr,
        flow: m.flow,
        incoterms: m.incoterms,
      })),
      rules,
    },
    // The card is the service's own `transport_mode` (14300), which the tenant
    // corrects in Service types; `mode` is the same fact in the glyph vocabulary
    // the pages draw with, and the flow comes from its territory.
    mode: serviceScope.glyphOf(card),
    card,
    flow: serviceScope.flowOf(row.territory),
    // With their names: the website does not import @praxis/shared's list.
    incoterms: incoterms.describe(row.incoterms || []),
    // Which fields the form asks for: AUTHORED by the tenant (12774), never
    // guessed from the mode. ROUTE when absent, the column's own default.
    enquiry_shape: row.enquiry_shape || "ROUTE",
  };
}

/** The headings the services below are listed under, one per card. */
const CARD_HEADINGS = {
  SEA: { en: "Sea", fr: "Maritime" },
  AIR: { en: "Air", fr: "Aérien" },
  RAIL: { en: "Rail", fr: "Ferroviaire" },
  ROAD: { en: "Road", fr: "Routier" },
  STORAGE: { en: "Storage", fr: "Entreposage" },
  CUSTOMS: { en: "Customs", fr: "Douane" },
  OTHER: { en: "Other Services", fr: "Autres services" },
};

/**
 * The active services no website service quotes for, as groups the quote form
 * lists after the website's own (POR-01). The website sells what the tenant
 * markets; a client may need, and is offered, everything it does. Each is a
 * service of one member: itself.
 */
async function unlistedGroups(client) {
  const rows = await repo.unlistedTypes(client);
  if (!rows.length) return [];
  const rules = (await repo.routeRules(client, [])).map(ruleOut);
  const descriptors = new Map(rows.map((r) => [String(r.service_type_id), descriptorOf(r, [r])]));
  const cards = rows.map((r) => formCard(r, { descriptors, rules }));
  return serviceScope.MODES.map((mode) => ({
    key: `unlisted-${mode}`,
    name_en: CARD_HEADINGS[mode].en,
    name_fr: CARD_HEADINGS[mode].fr,
    icon: null,
    services: cards.filter((c) => c.card === mode),
  })).filter((g) => g.services.length);
}

/**
 * Run the engine for a website request. Returns `{ service, name, result }`, or
 * null when the id is not a published, active website service.
 *
 * `everyActive` is the client portal's: any other ACTIVE service may be asked
 * for too, on its own (`unlistedGroups`).
 */
async function evaluateFor(client, websiteServiceId, answers, { everyActive = false } = {}) {
  const { rows } = await client.query(
    `SELECT p.service_type_id, p.web_name_en, p.web_name_fr,
            st.name_en, st.name_fr, st.key AS service_key, st.transport_mode, st.enquiry_shape
       FROM service_type_web_profile p
       JOIN service_type st ON st.service_type_id = p.service_type_id
      WHERE p.service_type_id = $1 AND p.is_published = true AND st.is_active = true`,
    [websiteServiceId],
  );
  const listed = rows[0];
  const row = listed || (everyActive ? await repo.activeType(client, websiteServiceId) : null);
  if (!row) return null;
  const { descriptors, rules } = listed
    ? await descriptorsFor(client, [row])
    : {
      descriptors: new Map([[String(row.service_type_id), descriptorOf(row, [row])]]),
      rules: (await repo.routeRules(client, [])).map(ruleOut),
    };
  const service = descriptors.get(String(row.service_type_id));
  const result = quoteEngine.evaluate(service, answers, rulesFor(rules, row.service_type_id));
  return {
    service,
    /** False for an active service the website does not offer (the portal's). */
    listed: Boolean(listed),
    enquiry_shape: row.enquiry_shape || "ROUTE",
    name: row.web_name_en || row.name_en || row.web_name_fr || row.name_fr || "",
    name_fr: row.web_name_fr || row.name_fr || null,
    result,
  };
}

module.exports = { memberOf, descriptorOf, descriptorsFor, rulesFor, ruleOut, formCard, unlistedGroups, evaluateFor };
