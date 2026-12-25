"use strict";
const { z } = require("zod");
const { serviceScope, incoterms } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
// The block names are the repo's, never a second list — see `commercialBlock`.
const commercialRepo = require("./service_type_commercial.repo");

/**
 * `key` is the stable machine identifier (citext UNIQUE). It ends up in
 * `dictionary_item.service_type_key` and drives the Control Tower map's
 * transport mode, so it is constrained to SCREAMING_SNAKE and is NOT editable
 * after creation — renaming one would orphan every reference silently.
 * Display names are freely editable; that's what `name_fr` / `name_en` are for.
 */
const KEY = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[A-Z][A-Z0-9_]*$/, "Use capital letters, digits and underscores, for example SEA_FREIGHT_IMPORT");

/**
 * Where the service happens. The last three landed with the seeded service
 * taxonomy (seeds/9080_seed_dictionary.sql) and are not synonyms of the first
 * four: hinterland transit is a bonded corridor to Chad/CAR rather than a plain
 * border crossing, a customs-brokerage file never leaves the port/airport zone,
 * and an end-to-end door-to-door movement is both an import and an export leg.
 * Without them a manager editing a seeded row is forced to re-label it wrongly.
 */
const TERRITORY = z.enum([
  "INTERNATIONAL_IMPORT",
  "INTERNATIONAL_EXPORT",
  "DOMESTIC_INLAND",
  "CROSS_BORDER",
  "TRANSIT_HINTERLAND",
  "PORT_AIRPORT_ZONE",
  "END_TO_END_INTERNATIONAL",
  "OTHER",
]);

/**
 * The two characters that close an operation-file reference (`SM` in
 * `SL7Z3K9QW2M4XBSM`). Uppercased on the way in, because a lowercase code would
 * satisfy nothing in the format and only produce a confusing 422 from the
 * database CHECK.
 *
 * Optional on both paths: leaving it blank is the normal case and the service
 * derives one from the key (`SEA_FREIGHT_IMPORT` → `SM`). It is here at all so
 * a tenant whose business already uses a particular code on its paperwork can
 * say so, rather than being given whatever the algorithm picked.
 */
const OPS_REFERENCE_CODE = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{2}$/, "Two characters, letters or digits, like SM");

/**
 * What a public quote enquiry has to ask for this service (migration 12774).
 *
 * NOT derived from the key, unlike the transport mode. Guessing from a string is
 * fine for a glyph, where being wrong costs an icon; it is not fine for deciding
 * which fields a stranger must fill before the form will let them talk to
 * anybody. The tenant knows, so the tenant says.
 */
const ENQUIRY_SHAPE = z.enum(["ROUTE", "STORAGE", "NONE"]);

/**
 * The quote form's card (14300): SEA, AIR, RAIL, ROAD, STORAGE, CUSTOMS or
 * OTHER — `@praxis/shared` serviceScope.MODES, the same list the form offers.
 * Optional on create: blank means "the key's reading", which the service fills
 * in (and the column's trigger would anyway). Not nullable: there is no
 * "no card" — a service that fits none is OTHER, listed under "Other services".
 */
const TRANSPORT_MODE = z.enum(serviceScope.MODES);

/**
 * The Incoterms the service offers (14300, owner decision Q3), as ICC 2020
 * codes from `@praxis/shared` incoterms.CODES. Empty is a real answer — a
 * storage service offers none. The service stores them de-duplicated and in
 * ICC order, so two lists with the same terms are the same list.
 */
const INCOTERMS = z.array(z.enum(incoterms.CODES)).max(incoterms.CODES.length);

/**
 * How long the service usually takes, which dates a new file nobody gave a date
 * to (milestone.service, `resolveTarget`). Not nullable on either path: a number
 * can be corrected, never removed, because a file opened without one has every
 * milestone due the day it opens. The units are `service_type_duration_basis_chk`'s.
 */
const USUAL_DURATION = z.number().int().min(1).max(365);
const DURATION_BASIS = z.enum(["WORKING_DAYS", "CALENDAR_DAYS", "MONTHS"]);

const create = z.object({
  key: KEY,
  name_fr: z.string().min(1),
  name_en: z.string().min(1).optional(),
  territory: TERRITORY.optional(),
  enquiry_shape: ENQUIRY_SHAPE.optional(),
  transport_mode: TRANSPORT_MODE.optional(),
  incoterms: INCOTERMS.optional(),
  is_active: z.boolean().optional(),
  ops_reference_code: OPS_REFERENCE_CODE.optional(),
  default_duration_days: USUAL_DURATION.optional(),
  duration_basis: DURATION_BASIS.optional(),
});

// No `key` and no `is_system`: the identifier is immutable (see above), and
// is_system marks rows shipped by provisioning — a client must not be able to
// promote its own row to system status and gain the delete protection.
const update = z.object({
  name_fr: z.string().min(1).optional(),
  name_en: z.string().min(1).nullable().optional(),
  territory: TERRITORY.nullable().optional(),
  // Not nullable: the column is NOT NULL with a default, so "no shape" is not a
  // state — ROUTE is.
  enquiry_shape: ENQUIRY_SHAPE.optional(),
  transport_mode: TRANSPORT_MODE.optional(),
  incoterms: INCOTERMS.optional(),
  is_active: z.boolean().optional(),
  // Editable only while no dossier has used it — the service enforces that.
  // Not nullable: a code can be corrected, never removed, because clearing it
  // would leave the next file with nothing to close its reference with.
  ops_reference_code: OPS_REFERENCE_CODE.optional(),
  default_duration_days: USUAL_DURATION.optional(),
  duration_basis: DURATION_BASIS.optional(),
});

/**
 * The tier matrix write. `tier` is the LOWEST bundle a line belongs to, because
 * the sets nest (BASIC ⊆ ADVANCED ⊆ FULL) — there is exactly one value per
 * (service, line), which is why this is a scalar and not a set of flags.
 */
const dictionaryTier = z.object({
  tier: z.enum(["BASIC", "ADVANCED", "FULL"]),
});

/**
 * The Commercial tab's page window. 25 is what the tab asks for; the ceiling is
 * 100 rather than the shared `page()` default of 200 because every one of the
 * nine blocks carries money columns a reader scans by eye, and a 200-row
 * money table is a scroll, not a report. A caller that wants more pages them.
 */
const commercialQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const schemas = { create, update, dictionaryTier, commercialQuery };
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};
/** Query-string validator — same shape as `mw`, but reads req.query. */
const qmw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.query = { ...req.query, ...p.data };
  return next();
};

/**
 * `:block` is one of the nine the Commercial tab renders; anything else is a
 * route that does not exist, so 404 rather than 422 — same call the dictionary
 * makes for its usage tiles (financial_dictionary.validator.js:229).
 *
 * The name is checked against the repo's own frozen map rather than a list
 * re-typed here, so adding a twelfth block cannot leave the two disagreeing.
 * It is also the reason no block name ever reaches SQL as a string.
 */
const commercialBlock = (req, res, next) => {
  if (!commercialRepo.BLOCKS.includes(req.params.block)) {
    return next(new AppError("NOT_FOUND", "Unknown commercial block", 404));
  }
  return qmw("commercialQuery")(req, res, next);
};

module.exports = {
  create: mw("create"), update: mw("update"), dictionaryTier: mw("dictionaryTier"),
  commercialBlock, commercialQuery: qmw("commercialQuery"),
  schemas, TERRITORIES: TERRITORY.options, ENQUIRY_SHAPES: ENQUIRY_SHAPE.options,
};
