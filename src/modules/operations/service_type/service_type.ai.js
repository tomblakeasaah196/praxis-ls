"use strict";
/**
 * AI manifest for the service taxonomy.
 *
 * READ-ONLY on purpose. Service types are configuration that everything else
 * classifies against — milestone templates hang off them,
 * `dictionary_item.service_type_key` references them, and they drive the Control
 * Tower's transport mode. `key` is immutable after creation precisely because a
 * rename orphans those references, so this is not a surface the assistant should
 * be proposing changes to on a user's behalf. Reads let it answer "which
 * services do we sell, which are missing a milestone template, and what is
 * classified under a given one".
 *
 * Still read-only after meeting 6 gave each service a quote-form card and its
 * own Incoterms (14300): a card decides which questions a client is asked, so
 * it is set by a person in Service types, with the collision warning in front
 * of them. The AI can read where every service lands (`list_service_quote_cards`).
 *
 * The screen is `master/service-types` — the taxonomy lives in the Master Data
 * hub in the UI; the backend module stays under `operations` because it rides
 * MOD-79 (Master Data: Service Types, USR-02); the website reads are MOD-80 (Website)
 * (see service_type.events.js).
 */
const service = require("./service_type.service");
const dossier360 = require("./service_type_360.service");
const commercial = require("./service_type_commercial.service");
const { serviceScope, quoteEngine } = require("@praxis/shared");
const validator = require("./service_type.validator");
const { AppError } = require("../../../utils/errors");
const webRepo = require("../service_type_web/service_type_web.repo");
const websiteService = require("../service_type_web/website-service");
const { asks, idFrom, oneOf, word } = require("../../../services/ai/read-facts");

/**
 * The website services (14640): each published profile with the ERP types it
 * quotes for and its own routing rules, plus the generic rules. Read-only for
 * the same reason as the rest of this manifest: where a quote lands is set by a
 * person in Master Data, with the preview in front of them.
 */
async function websiteServices(c) {
  const list = await webRepo.publicList(c);
  const { descriptors, rules } = await websiteService.descriptorsFor(c, list);
  return {
    services: list.map((row) => ({
      website_service_id: row.service_type_id,
      name: row.web_name_en || row.name_en || row.web_name_fr || row.name_fr,
      is_featured: row.is_featured === true,
      ...descriptors.get(String(row.service_type_id)),
      rules: rules.filter((r) => r.website_service_id && String(r.website_service_id) === String(row.service_type_id)),
    })),
    generic_rules: rules.filter((r) => !r.website_service_id),
  };
}

/**
 * The Commercial tab reads are declared on MOD-09 `view`, not MOD-79.
 *
 * On the HTTP path each of the nine money blocks is gated on the module that
 * owns it, and finance visibility (a Treasury read, MOD-09) is the OR that
 * unlocks all of them — see service_type_commercial.service.js. The AI
 * executor has one `required_permission` per action and no request to resolve
 * nine grants against, so the honest mapping is the single grant that would
 * open every block anyway. Declaring these on MOD-79 instead would hand the
 * assistant's every caller the invoice and supplier-invoice figures that the
 * screen refuses them, which is the exact bypass action-authz.js was written
 * to close.
 */
const ALL_BLOCKS = Object.fromEntries(commercial.BLOCKS.map((b) => [b, true]));

/** What the quote form asks, in the engine's own words. NOT_SURE answers any of them but `knows`. */
const orNotSure = (words, about) => oneOf([...words, quoteEngine.NOT_SURE], about).optional();
const ROUTE_ANSWERS = {
  direction: orNotSure(quoteEngine.DIRECTIONS, "Whether the goods come in or go out"),
  knows: oneOf(quoteEngine.KNOWS, "Whether they know their Incoterm").optional(),
  incoterm: orNotSure(quoteEngine.INCOTERM_CODES, "The Incoterm, when knows is YES"),
  party: orNotSure(quoteEngine.PARTIES, "Whether they buy or sell the goods"),
  start: orNotSure(quoteEngine.STARTS, "Where our work begins"),
  end: orNotSure(quoteEngine.ENDS, "Where it ends"),
  insured: orNotSure(quoteEngine.INSURED, "Whether the seller insures the voyage, for a C term"),
  member: word("The service they picked when two are equally right: its id among that website service's members").optional(),
};

/**
 * One page of one Commercial block, validated the way the route validates it
 * (ST-20). The HTTP path runs `validator.commercialBlock` first; this read did
 * not, so an unknown block reached the repo's plain `Error` (a 500) and `limit`
 * went uncapped. Same schema and same block list as the route, not a copy.
 */
async function commercialBlockPage(c, p) {
  const block = p && p.block;
  if (!commercial.BLOCKS.includes(block)) {
    throw new AppError("NOT_FOUND", "Unknown commercial block", 404, { block: [`one of: ${commercial.BLOCKS.join(", ")}`] });
  }
  const parsed = validator.schemas.commercialQuery.safeParse({ limit: p.limit, offset: p.offset });
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", "Invalid query", 422, parsed.error.flatten().fieldErrors);
  }
  const data = await commercial.blockPage(c, p.service_type_id, block, parsed.data);
  if (!data) throw new AppError("NOT_FOUND", "Service type not found", 404);
  return data;
}

/**
 * Where each active service lands in a quote request (meeting 6, PR 2): its
 * card (transport_mode) and flow (from territory), the Incoterms it offers,
 * and any pair that would collapse into one chip on the wizard.
 */
async function quoteCards(c) {
  const rows = (await service.list(c, {})).filter((r) => r.is_active !== false);
  const services = rows.map((r) => ({
    service_type_id: r.service_type_id,
    key: r.key,
    name: r.name_en || r.name_fr,
    ...serviceScope.placementOf(r),
    incoterms: r.incoterms || [],
    enquiry_shape: r.enquiry_shape,
  }));
  const names = new Map(services.map((s) => [s.service_type_id, s.name]));
  return {
    services,
    collisions: serviceScope.collisions(rows).map((g) => ({ ...g, names: g.ids.map((id) => names.get(id)) })),
  };
}

module.exports = {
  entity: "service_type",
  module_key: "MOD-79",
  screens: ["master/service-types"],
  reads: [
    {
      key: "list_service_types",
      service: service.list, permission: { module: "MOD-79", action: "view" },
      describe: "List the service taxonomy, with milestone-template coverage per service type, each service's quote-form card (transport_mode: SEA / AIR / RAIL / ROAD / STORAGE / CUSTOMS / OTHER) and the Incoterms it offers.",
    },
    {
      key: "list_service_quote_cards",
      service: (c) => quoteCards(c), permission: { module: "MOD-79", action: "view" },
      describe: "Where each active service type lands on the quote request wizard (website, client portal, desk): its card (mode), its flow (IMPORT / EXPORT / END_TO_END / INLAND / HINTERLAND, from territory; null shows the service by name), the Incoterms it offers, and any pair of services sharing one card and one flow (collisions) that Service types warns about.",
    },
    {
      key: "list_website_services",
      service: (c) => websiteServices(c), permission: { module: "MOD-80", action: "view" },
      describe: "The website services a visitor can ask a quote for (Sea Freight, Air Freight, ...): each with the ERP service types it quotes for (members: id, name, flow, Incoterms), its own quote routing rules, and the generic routing rules (direction IMPORT/EXPORT by span O/M/D/OM/MD/OMD of the work, to END_TO_END, IMPORT, EXPORT, a named TYPE or DESK review).",
    },
    {
      key: "preview_quote_route",
      service: async (c, p) => {
        const found = await websiteService.evaluateFor(c, p.website_service_id, p.answers || {});
        return found ? { website_service: found.name, ...found.result } : { error: "not a published website service" };
      },
      schema: asks({
        website_service_id: idFrom("list_website_services"),
        answers: asks(ROUTE_ANSWERS).optional(),
      }),
      permission: { module: "MOD-80", action: "view" },
      describe: "Run the quote engine without filing anything: give website_service_id and answers { direction IMPORT|EXPORT, knows YES|NO, incoterm (when knows YES), party BUYER|SELLER, start SUPPLIER_PREMISES|ORIGIN_PORT|DESTINATION_PORT, end ORIGIN_PORT|DESTINATION_PORT|PREMISES|PREMISES_DUTY_PAID, insured YES|NO (C terms), member (when two types tie) }, any of them NOT_SURE. Returns the next question when incomplete; else the outcome (RESOLVED with service_type_id, or DESK with a reason), the Incoterm and how it was reached, the scope of work and the sentence a visitor reads.",
    },
    {
      key: "get_service_type",
      service: service.get, permission: { module: "MOD-79", action: "view" },
      describe: "Get a service type by id.",
    },
    {
      // Payload accepts `service_type_id` (the AI's usual field name) or the
      // raw id string, matching how the entity-360 read is called
      // (corporate_entity.ai.js:26). Money keys arrive masked because the AI
      // read does not carry a request context to resolve MOD-09 grants against
      // — a caller who needs the money should open the screen.
      key: "get_service_type_360",
      service: (c, p) => dossier360.dossier(c, (p && p.service_type_id) || p, { canSeeFinancials: false }), permission: { module: "MOD-79", action: "view" },
      describe: "Full 360 for one service type: milestone templates and their stages, applicable financial dictionary items, recent operations files, and the money rollup (billed after credit notes, planned, actual — masked without finance visibility).",
    },
    {
      // Same payload convention as the 360 read above: `service_type_id`, or
      // the bare id. Every block is allowed because the declared permission IS
      // the finance-visibility grant that allows them all.
      key: "get_service_type_commercial",
      service: (c, p) => commercial.overview(c, (p && p.service_type_id) || p, { allowed: ALL_BLOCKS, finance: true }),
      permission: { module: "MOD-09", action: "view" },
      describe: "The money rollup for one service type: quoted value and win rate, planned and actual cost, billed net of credit notes, realised margin, and the per-currency subtotal under each of the nine commercial blocks (quotations, proforma, extra charges, FINAL invoices, credit notes, collections, costings, payment requests, supplier invoices). Figures are reported per currency and never converted.",
    },
    {
      key: "list_service_type_commercial_block",
      service: (c, p) => commercialBlockPage(c, p),
      schema: asks({ service_type_id: idFrom("list_service_types"), block: oneOf(commercial.BLOCKS, "Which money block") }),
      permission: { module: "MOD-09", action: "view" },
      describe: `One page of one money block for a service type. \`block\` is one of: ${commercial.BLOCKS.join(", ")}. Takes service_type_id, block, and optional limit (default 50, max 100) and offset; returns { rows, total } so the caller can page rather than see a truncated prefix.`,
    },
  ],
  writes: [],
};
