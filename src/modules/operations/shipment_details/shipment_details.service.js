/**
 * Shared Shipment/Service Detail Component — the service layer.
 *
 * TWO JOBS, and they are the whole point of the module:
 *
 *   1. `applyValues` — the WRITE side. A dossier arrives carrying a bag of
 *      service-specific values keyed by field key. This splits them into the
 *      dossier columns some of them are bound to and the `details_json` the
 *      rest live in, validates every one against its definition, and refuses
 *      the ones that are not defined for this service type. Nothing else in the
 *      codebase is allowed to write `details_json` for a dossier, so there is
 *      exactly one place where "is this a legal value for this field" is
 *      decided.
 *
 *   2. `forDossier` — the READ side. The canonical projection every consumer
 *      binds to: facets (what this file's transport reference / route / cargo
 *      IS, whatever the service type), the rendered groups, the equipment, and
 *      a completeness figure. One shape, twelve service types, and any number
 *      of service types nobody has invented yet.
 *
 * WHY THE WRITE PATH IS STRICT AND THE READ PATH IS FORGIVING. A value that is
 * not defined for the service type is a bug in the caller and is rejected with
 * the field named. But a dossier whose service type has NO field set, or whose
 * set was retired, still reads: `forDossier` degrades to the core columns and
 * an empty facet map rather than throwing. Files must not become unreadable
 * because somebody archived a form.
 */
"use strict";

const { containerNumber, doorPlace } = require("@praxis/shared");
const repo = require("./shipment_details.repo");
const rules = require("./shipment_details.rules");
const paper = require("./shipment_details.paper");
const geoPlace = require("../geo_place/geo_place.service");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { guarded } = require("../../../shared/db/savepoint");

/**
 * The formats a field definition may require, BY NAME.
 *
 * WHY NOT A REGEX ON THE DEFINITION. The first version let a field carry its own
 * `pattern` string and did `new RegExp(pattern).test(value)`. That is regular
 * expression injection (CodeQL js/regex-injection, and it flagged it): the
 * pattern is authored by a tenant admin through the API, so a catastrophically
 * backtracking one — `(a+)+$` against a long value — would hang the save path
 * for everybody on that tenant. Node has no way to time a regex out.
 *
 * It also was not a feature anyone asked for. A named list is what an admin
 * actually wants ("this field is an email"), it cannot be weaponised, every
 * expression is owned and reviewed here, and adding a format is a one-line
 * change with a test rather than a support call.
 *
 * Each is anchored and linear — no nested quantifiers, nothing that can
 * backtrack super-linearly.
 */
const FORMATS = {
  EMAIL: { re: /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/, hint: "an email address", said: "Enter an email address." },
  PHONE: { re: /^\+?[0-9 ()-]{6,25}$/, hint: "a phone number", said: "Enter a phone number." },
  ALPHANUMERIC: { re: /^[A-Za-z0-9]{1,64}$/, hint: "letters and digits only", said: "Use letters and digits only." },
  UPPER_CODE: { re: /^[A-Z0-9_-]{1,40}$/, hint: "an uppercase code (A-Z, 0-9, _ or -)", said: "Use capital letters, digits, _ and - only." },
  // The rule of the file's Containers window (rules/container-number.js).
  CONTAINER_NO: { re: /^[A-Z]{4}[0-9]{7}$/, hint: "a container number like MSKU1234565", said: containerNumber.NOT_A_NUMBER },
  URL: { re: /^https?:\/\/[^\s]{3,300}$/, hint: "a URL starting http:// or https://", said: "Enter a link that starts with http:// or https://." },
};

/** Reference-typed fields carry a uuid, not a name — see the RATE_PROVIDER case. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ── Write side ────────────────────────────────────────────────────────────── */

const isBlank = rules.isBlank;

/**
 * Coerce and check one incoming value against its definition. Returns the
 * value to store; throws a 422 naming the field when it cannot.
 *
 * Every refusal is said twice. `msg` finishes "Gross weight: …" for a caller
 * reading the error itself (the API, the assistant). `said` is what a person
 * reads beside the control, in their own language: a whole sentence with
 * nothing filled in, because a sentence built here can only ever be English.
 *
 * `was` is what the file holds there today. The form sends every answer on every
 * save, so a container number written when six digits were enough is not asked
 * about again until somebody changes it.
 */
function coerce(field, value, was) {
  const label = field.label_en || field.label_fr || field.key;
  const fail = (msg, said) => {
    throw new AppError("VALIDATION_ERROR", `${label}: ${msg}`, 422, { [field.key]: [said] });
  };
  if (isBlank(value)) return null;

  const v = field.validation_json || {};

  switch (field.data_type) {
    case "NUMBER":
    case "INTEGER": {
      const n = Number(value);
      if (!Number.isFinite(n)) fail("must be a number", "Enter a number.");
      if (field.data_type === "INTEGER" && !Number.isInteger(n)) fail("must be a whole number", "Enter a whole number.");
      if (v.min !== undefined && n < v.min) fail(`must be at least ${v.min}`, v.min === 0 ? "Enter zero or more." : "This number is too low.");
      if (v.max !== undefined && n > v.max) fail(`must be at most ${v.max}`, "This number is too high.");
      return n;
    }
    case "BOOLEAN":
      if (typeof value === "boolean") return value;
      if (value === "true" || value === "false") return value === "true";
      fail("must be true or false", "Answer yes or no.");
      return null;
    case "DATE":
    case "DATETIME": {
      const s = String(value);
      // Accept the HTML date/datetime-local shapes and plain ISO; anything else
      // is a typo we should refuse rather than hand to Postgres to guess at.
      if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?/.test(s)) {
        fail("must be a date (YYYY-MM-DD)", "Enter a date.");
      }
      return field.data_type === "DATE" ? s.slice(0, 10) : s;
    }
    case "SELECT": {
      const opts = (field.options_json || []).map((o) => String(o.value));
      if (opts.length && !opts.includes(String(value))) fail(`must be one of: ${opts.join(", ")}`, "Choose one of the options.");
      return String(value);
    }
    case "MULTISELECT": {
      const arr = Array.isArray(value) ? value : [value];
      const opts = (field.options_json || []).map((o) => String(o.value));
      for (const x of arr) {
        if (opts.length && !opts.includes(String(x))) fail(`"${x}" is not one of: ${opts.join(", ")}`, "Choose one of the options.");
      }
      return arr.map(String);
    }
    // A carrier field binds to `dossier.rate_provider_id`, a uuid FK, so the
    // value has to BE a uuid. Until the browser had a picker for this type the
    // control was a plain text box, and "Maersk" reached Postgres as a uuid
    // literal — an opaque 500 with no field named, on the one field the whole
    // rate cascade depends on. Refusing it here says which field and why.
    case "RATE_PROVIDER":
      if (!UUID_RE.test(String(value).trim())) {
        fail("must be a carrier chosen from the list, not a typed name", "Choose a carrier from the list.");
      }
      return String(value).trim();
    // ISO 4217, normalised: "usd", "USD " and "USD" are one currency.
    case "CURRENCY": {
      const s = String(value).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(s)) fail("must be a 3-letter currency code (XAF, EUR, USD)", "Choose a currency from the list.");
      return s;
    }
    // Trimmed, unlike REF below. A place name is matched against the catalogue
    // by its normalised form, and the stored text has to be the thing that
    // matched — "  Douala " and "Douala" are one place, and storing the padded
    // form makes every later exact comparison (verification, the map's name
    // fallback, a report grouping by port) quietly miss.
    case "GEO_PLACE":
      return String(value).trim();
    case "REF":
      return String(value);
    default: {
      const s = String(value);
      if (v.max_length !== undefined && s.length > v.max_length) {
        fail(`must be at most ${v.max_length} characters`, "This text is too long.");
      }
      if (v.min_length !== undefined && s.length < v.min_length) {
        fail(`must be at least ${v.min_length} characters`, "This text is too short.");
      }
      if (v.format) {
        const fmt = FORMATS[v.format];
        // An unknown format is a definition that predates this list (or a typo).
        // Validating as free text is the safe direction to be wrong in: the save
        // succeeds and the definition is the thing to fix.
        const held = v.format === "CONTAINER_NO" && !isBlank(was) && s === String(was);
        if (fmt && !held && !fmt.re.test(s)) fail(`must be ${fmt.hint}`, fmt.said);
      }
      return s;
    }
  }
}

/**
 * Split a bag of field values into a dossier column patch and a details_json
 * object, validating as it goes.
 *
 * @param fields   the active field definitions of the service type's form
 * @param values   { [field key]: value } straight off the request
 * @param opts.existingDetails  merged under the incoming values, so a PATCH
 *                              that sends one field does not wipe the rest
 * @param opts.enforceRequired  true on create; on update a field can be
 *                              cleared temporarily without blocking the save —
 *                              completeness reports it instead
 */
function partition(fields, values, { existingDetails = {}, enforceRequired = false } = {}) {
  const incoming = values || {};
  const columns = {};
  const details = { ...existingDetails };

  /*
   * THE LOOP IS DRIVEN BY THE DEFINITIONS, NOT BY THE REQUEST — and that is a
   * correctness property, not a style choice.
   *
   * The first version iterated `Object.entries(values)` and wrote
   * `details[key] = clean`, where `key` came straight off the request body.
   * CodeQL called that remote property injection (js/remote-property-injection,
   * four high-severity alerts) and it was right: a property NAME taken from a
   * request and used as a write target reaches `Object.prototype` through
   * `__proto__`, and the `byKey.get(key)` guard above it is not something a
   * dataflow analyser can see through — nor should it have to.
   *
   * Iterating the fields instead means every property name written below comes
   * from a `service_type_field` row. An unknown key in the request is still
   * refused (see the check after the loop), but it is only ever reported as a
   * VALUE in a message — never used to index anything.
   */
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(incoming, field.key)) continue;
    // Marks & numbers is filled by the system on every service (OPS-02). What a
    // payload says about it is the form echoing what it was shown, not a value
    // somebody chose, so it is passed over rather than refused: refusing would
    // fail the save of whoever had the file open while a colleague added a box.
    if (rules.isSystemFilled(field)) continue;
    if (field.is_active === false) {
      throw new AppError(
        "RETIRED_FIELD",
        `"${field.key}" has been retired on this service type`,
        422,
        // `field.key` comes from a service_type_field ROW, not from the
        // request, so keying the detail map by it is safe and keeps the form
        // able to show the error against the control it belongs to.
        { [field.key]: ["This service no longer asks for this."] },
      );
    }
    const clean = coerce(field, incoming[field.key], existingDetails[field.key]);
    if (field.column_name) columns[field.column_name] = clean;
    else if (clean === null) delete details[field.key];
    else details[field.key] = clean;
  }

  // Anything sent that this service type does not define. Refused rather than
  // silently dropped — a caller that sends `sea_pol` to a warehousing file has
  // a bug, and a save that looks successful while discarding half the payload
  // is the worst way to find that out.
  const known = new Set(fields.map((f) => f.key));
  const unknown = Object.keys(incoming).filter((k) => !known.has(k));
  if (unknown.length) {
    throw new AppError(
      "UNKNOWN_FIELD",
      `${unknown.map((k) => `"${k}"`).join(", ")} ${unknown.length === 1 ? "is not a field" : "are not fields"} on this service type`,
      422,
      { details: unknown.map((k) => `"${k}" is not defined for this service type`) },
    );
  }

  if (enforceRequired) {
    const missing = fields
      .filter((f) => f.is_required && f.is_active !== false && !rules.isSystemFilled(f))
      .filter((f) => {
        const v = f.column_name ? columns[f.column_name] : details[f.key];
        return isBlank(v);
      })
      .map((f) => f.key);
    if (missing.length) {
      throw new AppError(
        "MISSING_REQUIRED_FIELDS",
        `This service type requires: ${missing.join(", ")}`,
        422,
        // Definition keys again, so the form can mark each missing control.
        missing.reduce((a, k) => ({ ...a, [k]: ["Fill this in to open the file."] }), {}),
      );
    }
  }

  return { columns, details };
}

/**
 * The facet roles that name a geographic point rather than describing one.
 *
 * Only these are verified. CARGO_DESC is prose and CUSTOMS_REF is a number; a
 * place check on either would refuse a perfectly good file. Matches the roles
 * migration 0676 converted to `GEO_PLACE`, and for the same reason: role, not
 * field key, so a tenant's own origin field is covered and a renamed one stays
 * covered.
 */
/**
 * The facet roles that mean "a geographic point".
 *
 * `COLLECTION` and `FINAL_DELIVERY` (0678) are the door legs either side of the
 * main carriage, and they are gated for exactly the reason the ports are: the
 * delivery address is the field a customer phones about, `legsFromTemplate` builds
 * the itinerary's delivery leg from it, and an unverified one is how a lane gets
 * drawn to a place nobody looked at.
 */
const PLACE_ROLES = new Set([
  "ORIGIN", "DESTINATION", "ROUTE_VIA", "CUSTODY_LOCATION", "COLLECTION", "FINAL_DELIVERY",
]);

const NOT_IN_CATALOGUE =
  "This place is not in the catalogue yet. Pick it from the place search, search worldwide, use a nearby reference point, or add it by hand.";

/**
 * A movement file may not be opened with an origin or destination that is not a
 * real place.
 *
 * ── WHAT THIS REPLACES ──────────────────────────────────────────────────────
 *
 * Before this, `pol` was a text column and the picker allowed free text, so
 * "Doula" (one letter short of Cameroon's main port) saved cleanly. What happened
 * next is the part that matters: `resolvePlaces` forward-geocoded it in the
 * background, Geoapify answered with something plausible, and the dossier was
 * silently linked to a coordinate nobody had looked at. No error, no flag, and a
 * lane on the meeting-room map that was simply in the wrong place. A geocoder
 * asked to resolve a typo does not fail — it guesses, confidently.
 *
 * ── WHY IT IS A LOCAL LOOKUP AND NOT A GEOCODE ──────────────────────────────
 *
 * Verified means "a human has already put this place in the catalogue" — either
 * it shipped in the reference data, or somebody confirmed a provider suggestion,
 * or somebody entered it by hand. That is one indexed query. Reaching the
 * network here would make opening a file depend on a third party being up, and
 * "your file could not be opened because a geocoder was slow" is not a sentence
 * this product is going to say.
 *
 * ── WHY ONLY AT CREATE/PROMOTE ──────────────────────────────────────────────
 *
 * `enforceRequired` is true exactly when a file is being OPENED. Later edits are
 * not gated, which is deliberate and matches how `is_required` already behaves
 * here: an operator correcting an ETA on a legacy file must not be blocked
 * because a place typed in 2024 is not in the catalogue. Those files surface in
 * the location-needed queue and carry an upgrade action instead — visible and
 * fixable, rather than an error in the way of unrelated work.
 *
 * The message names the field and says what to do, because the one thing this
 * must not become is a wall the operator cannot get past: every branch of the
 * picker (catalogue, worldwide search, nearby reference point, manual entry)
 * produces a value that satisfies this check.
 */
async function assertPlacesVerified(client, fields, { columns, details }) {
  const checked = placesGiven(fields, { columns, details });
  if (!checked.length) return;

  const unverified = portsOf((await settlePlaces(client, checked, { columns, details })).unverified);

  if (unverified.length) {
    const fieldsMap = {};
    for (const { field } of unverified) {
      // `field.key` is a service_type_field ROW, never a request key — the same
      // property-injection rule the partition loop documents.
      fieldsMap[field.key] = [NOT_IN_CATALOGUE];
    }
    const labels = unverified.map(({ field, value }) => `${field.label_en || field.label_fr || field.key} ("${value}")`);
    throw new AppError(
      "UNVERIFIED_PLACE",
      `${labels.join(", ")} ${unverified.length === 1 ? "must be" : "must each be"} a verified place before this file can be opened.`,
      422,
      fieldsMap,
    );
  }
}

/**
 * The places that must be on the map: ports, never doors.
 *
 * A yard behind a market has no address any map knows, and the truck still goes
 * there. Words typed for a place of collection or delivery are the answer (owner,
 * 31/12/2026): they open the file, and nothing asks for them again.
 */
const portsOf = (entries) => entries.filter(({ field }) => !doorPlace.isDoorField(field));

/** A field as the lists of what is missing name it, in both languages. */
const labelOf = (f) => ({ key: f.key, label_en: f.label_en || f.label_fr || f.key, label_fr: f.label_fr || f.label_en || f.key });

/** The places a write names: every point-role GEO_PLACE field that carries text. */
function placesGiven(fields, { columns, details }) {
  const out = [];
  for (const field of fields) {
    if (field.data_type !== "GEO_PLACE") continue;
    if (!PLACE_ROLES.has(field.facet_role)) continue;
    const value = field.column_name ? columns[field.column_name] : details[field.key];
    // Blank is the business of `is_required`, not of this check: an optional
    // waypoint that was left empty is not an unverified place.
    if (isBlank(value)) continue;
    out.push({ field, value: String(value).trim() });
  }
  return out;
}

/**
 * Look the places up and store the CATALOGUE'S spelling, not the caller's, for
 * every one that is known; the rest come back as `unverified`, untouched.
 *
 * The picker already sends the canonical name, so this only bites the API, the
 * AI and the won-request paths, and there it matters: `pol` is the display value
 * on every document and the grouping key in every report, and "douala" /
 * "DOUALA" / "Douala" would otherwise be three ports in a pivot table. A value
 * proven to name exactly one geo_place row loses nothing by using that row's
 * name, and the text and the reference then agree by construction.
 */
async function settlePlaces(client, given, { columns, details }) {
  const resolved = await geoPlace.resolveVerified(client, given.map((c) => c.value));
  const unverified = [];
  for (const entry of given) {
    const row = resolved.get(entry.value);
    if (!row) {
      unverified.push(entry);
      continue;
    }
    if (row.name === entry.value) continue;
    if (entry.field.column_name) columns[entry.field.column_name] = row.name;
    else details[entry.field.key] = row.name;
  }
  return { unverified };
}

/**
 * Open a file with whatever is known: the path of a WON request, and only that.
 *
 * ── WHY IT REFUSES NOTHING (E2E-42, owner 17/12/2026) ───────────────────────
 *
 * "The file opens at once, whatever they gave." A client types "Rue Joss,
 * Bonanjo, Douala" as the delivery address, signs, and the file used to be
 * refused because a street is not a catalogue place, on a deal already won, with
 * nobody at the screen to correct it. The gates below (`partition`,
 * `assertPlacesVerified`) are a conversation with a person filling a form; a win
 * has nobody to have it with. So here:
 *
 *   · a place that is not in the catalogue KEEPS ITS TEXT, and comes back in
 *     `to_pin` for Operations, who pin it on the file;
 *   · a required field nobody has answered yet comes back in `to_fill`, which is
 *     what the file's completeness figure shows as well;
 *   · a value this service type cannot hold (retired, unknown, out of range)
 *     comes back in `dropped`, by name, and does not stop the rest.
 *
 * `direct` are the dossier columns the caller sets itself (the request's own
 * route and cargo). They win over the form's values, as in `foldDetails`, and
 * they are checked with them: a delivery address is a place whichever way it
 * arrived. One exception, for a PORT: when the request only has loose text for
 * it ("Shanghai") and Sales picked the port on Request Costing, the picked port
 * is the answer, and Operations are not asked to pin it a second time. A door
 * address is the client's own words and always stays as typed.
 *
 * The goods are the other one (OPS-4): the request keeps the client's paragraph,
 * and what Sales then wrote as the commodity or its description is the later word.
 *
 * `ifAsked` holds what the request says for a question only some forms ask (the
 * warehouse), by the form's key: used when this form asks it, silent otherwise.
 *
 * Staff opening a file still go through the gates.
 */
const GOODS = ["commodity", "commodity_desc"];

async function openWithWhatIsKnown(client, { serviceTypeId, values = {}, direct = {}, ifAsked = {} }) {
  const given = { ...values };
  const fieldSet = serviceTypeId ? await repo.activeFieldSet(client, serviceTypeId) : null;
  if (!fieldSet) {
    const dropped = Object.keys(given).filter((k) => !isBlank(given[k])).map((k) => ({ key: k, label_en: k, label_fr: k }));
    return { write: { ...direct }, left: { to_pin: [], to_fill: [], dropped } };
  }

  const fields = await repo.fieldsOf(client, fieldSet.service_type_field_set_id);
  for (const f of fields) {
    if (f.is_active !== false && isBlank(given[f.key]) && !isBlank(ifAsked[f.key])) given[f.key] = ifAsked[f.key];
  }
  const kept = {};
  const dropped = [];
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(given, field.key) || isBlank(given[field.key])) continue;
    if (field.is_active === false) {
      dropped.push(labelOf(field));
      continue;
    }
    try {
      kept[field.key] = coerce(field, given[field.key]);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      dropped.push(labelOf(field));
    }
  }
  const known = new Set(fields.map((f) => f.key));
  for (const k of Object.keys(given)) {
    if (!known.has(k) && !isBlank(given[k])) dropped.push({ key: k, label_en: k, label_fr: k });
  }

  const { columns, details } = partition(fields, kept);
  // What the caller sets itself wins, and only where it says something.
  const write = { ...columns, ...Object.fromEntries(Object.entries(direct).filter(([, v]) => v !== undefined)) };
  for (const c of GOODS) if (!isBlank(columns[c])) write[c] = columns[c];
  const { unverified } = await settlePlaces(client, placesGiven(fields, { columns: write, details }), { columns: write, details });
  // A port linked by its id is known, whatever its text says; the win then
  // rewrites the text from the link (quote_request.win `alignPlaces`).
  const linked = (f) => (f.column_name === "pol" && write.pol_place_id) || (f.column_name === "pod" && write.pod_place_id);
  let toPin = portsOf(unverified).filter(({ field }) => !linked(field));

  const picked = toPin
    .filter(({ field }) => field.column_name === "pol" || field.column_name === "pod")
    .filter(({ field, value }) => !isBlank(columns[field.column_name]) && columns[field.column_name] !== value)
    .map(({ field }) => ({ field, value: columns[field.column_name] }));
  if (picked.length) {
    const { unverified: alsoLoose } = await settlePlaces(client, picked, { columns, details: {} });
    const settled = picked.map((x) => x.field).filter((f) => !alsoLoose.some((x) => x.field === f));
    for (const f of settled) write[f.column_name] = columns[f.column_name];
    toPin = toPin.filter(({ field }) => !settled.includes(field));
  }

  write.details_json = details;
  write.service_type_field_set_id = fieldSet.service_type_field_set_id;
  return {
    write,
    left: {
      to_pin: toPin.map(({ field, value }) => ({ ...labelOf(field), value })),
      to_fill: fields
        .filter((f) => f.is_required && f.is_active !== false && !rules.isSystemFilled(f))
        .filter((f) => isBlank(f.column_name ? write[f.column_name] : details[f.key]))
        .map(labelOf),
      dropped,
    },
  };
}

/**
 * What a file still waits for, in the words of its own form: the places nobody
 * has pinned yet and the required answers nobody has given. The same two lists
 * `openWithWhatIsKnown` gives at the opening, read from the file as it is now.
 */
async function leftOn(client, { file }) {
  const fieldSet = (await repo.fieldSetById(client, file.service_type_field_set_id))
    || (file.service_type_id ? await repo.activeFieldSet(client, file.service_type_id) : null);
  if (!fieldSet) return { to_pin: [], to_fill: [] };
  const fields = (await repo.fieldsOf(client, fieldSet.service_type_field_set_id)).filter((f) => f.is_active !== false);
  const columns = { ...file };
  const details = { ...(file.details_json || {}) };
  const unverified = portsOf((await settlePlaces(client, placesGiven(fields, { columns, details }), { columns, details })).unverified);
  const linked = (f) => (f.column_name === "pol" && file.pol_place_id) || (f.column_name === "pod" && file.pod_place_id);
  return {
    to_pin: unverified.filter(({ field }) => !linked(field)).map(({ field, value }) => ({ ...labelOf(field), value })),
    to_fill: fields
      .filter((f) => f.is_required && !rules.isSystemFilled(f))
      .filter((f) => isBlank(f.column_name ? file[f.column_name] : details[f.key]))
      .map((f) => (f.column_name === "pol" ? { ...labelOf(f), is_origin: true } : labelOf(f))),
  };
}

const noFieldSet = () =>
  new AppError("NO_FIELD_SET", "This service type has no form of its own yet. Add one on its page, in the Details tab.", 422);

/**
 * Resolve the form a dossier should be written against, and apply a bag of
 * values to it.
 *
 * `fieldSetId` pins the version: on UPDATE the file keeps the version it was
 * created under, which is the entire reason versions exist — republishing the
 * sea form must not retroactively invalidate two hundred open files.
 *
 * Returns `{ patch, fieldSet }` where `patch` is ready to merge into the
 * dossier write. A service type with no active form yields an empty patch and a
 * null set: that is a normal state, not an error.
 */
async function applyValues(client, { serviceTypeId, fieldSetId = null, values, existingDetails, enforceRequired = false }) {
  const fieldSet = fieldSetId
    ? await repo.fieldSetById(client, fieldSetId)
    : await repo.activeFieldSet(client, serviceTypeId);

  if (!fieldSet) {
    if (values && Object.keys(values).length) throw noFieldSet();
    return { patch: {}, fieldSet: null };
  }

  const fields = await repo.fieldsOf(client, fieldSet.service_type_field_set_id);
  const { columns, details } = partition(fields, values, { existingDetails, enforceRequired });
  if (enforceRequired) await assertPlacesVerified(client, fields, { columns, details });

  const patch = { ...columns };
  patch.details_json = details;
  patch.service_type_field_set_id = fieldSet.service_type_field_set_id;
  return { patch, fieldSet };
}

/** The answers a file already holds that `asked` asks for too, under the same
 *  key and as the same kind of value. A port of loading is not an airport of
 *  departure: another key is another question, even where one column holds both. */
function answersInCommon(asked, pinned, existing) {
  const held = existing.details_json || {};
  const were = new Map(pinned.map((f) => [f.key, f]));
  const kept = {};
  for (const field of asked) {
    const old = were.get(field.key);
    if (field.is_active === false || rules.isSystemFilled(field) || !old || old.data_type !== field.data_type) continue;
    const value = rules.rawValue(old, existing, held);
    if (isBlank(value)) continue;
    try {
      const answer = value instanceof Date ? rules.asDateString(value) : value;
      kept[field.key] = coerce(field, answer, answer);
    } catch (err) {
      // The new form does not accept that answer (another list, another limit):
      // it is asked again, like any question the old service never put.
      if (!(err instanceof AppError)) throw err;
    }
  }
  return kept;
}

/**
 * What to write on a file so that its form answers the question holding this
 * fact (`role`): the declaration lodged with a transit order, say. Null when
 * the file answers it already, does not ask, or does not accept that answer.
 */
async function answerFor(client, { file, role, value }) {
  const asked = await repo.fieldsOf(client, file.service_type_field_set_id, { activeOnly: true });
  const field = asked.find((f) => f.facet_role === role);
  if (!field || !isBlank(rules.rawValue(field, file, file.details_json))) return null;
  try {
    const { columns, details } = partition(asked, { [field.key]: value }, { existingDetails: file.details_json || {} });
    return { ...columns, details_json: details };
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    return null;
  }
}

/**
 * Move a file to another service type: the new service's own form, with every
 * answer both services ask for kept.
 *
 * `applyValues` pins the form a file was opened with, which is right for an edit
 * and wrong here. The new service's answers were checked against the old
 * service's form, so they came back refused as unknown, or were saved and went
 * on being shown under the old headings.
 *
 * What the new service does not ask for is CLEARED, the columns included: a
 * storage job has no port of loading, and one left on the file kept its line on
 * the map.
 */
async function applyNewService(client, { existing, serviceTypeId, values = {}, enforceRequired = false }) {
  const next = await repo.activeFieldSet(client, serviceTypeId);
  const pinned = await repo.fieldSetById(client, existing.service_type_field_set_id);
  const asked = next ? await repo.fieldsOf(client, next.service_type_field_set_id) : [];
  const before = pinned ? await repo.fieldsOf(client, pinned.service_type_field_set_id) : [];
  if (!next && Object.values(values).some((v) => !isBlank(v))) throw noFieldSet();

  const given = next ? { ...answersInCommon(asked, before, existing), ...values } : {};
  const { columns, details } = partition(asked, given, { enforceRequired });
  if (enforceRequired) await assertPlacesVerified(client, asked, { columns, details });

  const cleared = {};
  for (const f of before) if (f.column_name && !rules.isSystemFilled(f)) cleared[f.column_name] = null;
  return {
    patch: {
      ...cleared,
      ...columns,
      details_json: details,
      service_type_field_set_id: next ? next.service_type_field_set_id : null,
    },
    fieldSet: next,
  };
}

/* ── Read side ─────────────────────────────────────────────────────────────── */

/**
 * Total TEU and box count across a file's equipment — the two numbers a header
 * strip shows and the extra-charge work will compute on. `teu` comes from the
 * registry's `extra`, so a tenant that adds a container type gets it counted
 * without a code change.
 */
function summariseContainers(lines) {
  let boxes = 0;
  let teu = 0;
  for (const l of lines) {
    const qty = Number(l.qty) || 0;
    boxes += qty;
    const t = Number((l.container_type_extra || {}).teu);
    if (Number.isFinite(t)) teu += t * qty;
  }
  return {
    lines: lines.length,
    boxes,
    teu: Math.round(teu * 100) / 100,
    identified: lines.reduce((n, l) => n + (Array.isArray(l.units) ? l.units.length : 0), 0),
  };
}

/**
 * The projection. THIS is what every document, costing, quotation and portal
 * page binds to.
 *
 * `lang` picks the label language; values are language-independent except for
 * SELECT labels and booleans, which are resolved through the field definition.
 *
 * `clientVisibleOnly` is the portal's switch: it drops every field the
 * service-type owner did not mark client-visible, BEFORE facets are composed,
 * so the portal cannot leak an internal contact or a charging basis through the
 * canonical strip.
 *
 * `bothLanguages` adds the French facts beside the English ones, for a reader
 * who may switch language, or a copy that is frozen and printed later: a second
 * wording of the same rows, never a second read. With them goes what the papers
 * print of the file (`onPaper`).
 */
async function forDossier(client, dossierId, { lang = "en", clientVisibleOnly = false, bothLanguages = false } = {}) {
  const dossier = await repo.dossierFor(client, dossierId);
  if (!dossier) throw new AppError("NOT_FOUND", "Operations file not found", 404);

  // The version the file was created under, falling back to whatever is live
  // for its service type (files predating 0660 have no pinned version).
  const fieldSet =
    (await repo.fieldSetById(client, dossier.service_type_field_set_id)) ||
    (await repo.activeFieldSet(client, dossier.service_type_id));

  const form = fieldSet ? await repo.fieldsOf(client, fieldSet.service_type_field_set_id) : [];
  const fields = clientVisibleOnly ? form.filter((f) => f.is_client_visible) : form;

  const details = dossier.details_json || {};
  const resolved = { carriers: await carriersOf(client, form, dossier, details) };
  const facetsIn = (l) => rules.toFacets(fields, dossier, details, { lang: l, resolved });
  const facets = facetsIn(lang);

  // Groups carry the VALUE alongside each definition, so a consumer rendering
  // the full block does not have to reach back into details_json and re-apply
  // the column/json rule this module exists to own.
  const groupsIn = (l) => rules.toGroups(fields.filter((f) => f.is_active !== false), { lang: l }).map((g) => ({
    ...g,
    fields: g.fields.map((f) => ({
      key: f.key,
      label: l === "fr" ? f.label_fr : f.label_en || f.label_fr,
      data_type: f.data_type,
      width: f.width,
      facet_role: f.facet_role,
      is_required: f.is_required && !rules.isSystemFilled(f),
      is_client_visible: f.is_client_visible,
      is_readonly: rules.isSystemFilled(f),
      value: rules.rawValue(f, dossier, details),
      display: rules.displayValue(f, rules.rawValue(f, dossier, details), { lang: l, resolved }),
    })),
  }));
  const groups = groupsIn(lang);

  const containers = dossier.captures_containers ? await repo.containersFor(client, dossierId) : [];
  const printed = bothLanguages
    ? onPaper({
      service: { ...dossier, key: dossier.service_type_key, name_en: dossier.service_name_en, name_fr: dossier.service_name_fr },
      fields: form, row: dossier, details, resolved, boxes: summariseContainers(containers).boxes,
    })
    : null;

  return {
    dossier: {
      dossier_id: dossier.dossier_id,
      ref: dossier.ref,
      title: dossier.title,
      status: dossier.status,
      client_id: dossier.client_id,
      client_name: dossier.client_name,
      service_type_id: dossier.service_type_id,
      service_type_key: dossier.service_type_key,
      service_type_name: lang === "fr"
        ? dossier.service_name_fr
        : dossier.service_name_en || dossier.service_name_fr,
    },
    field_set: fieldSet
      ? {
        service_type_field_set_id: fieldSet.service_type_field_set_id,
        version: fieldSet.version,
        is_active: fieldSet.is_active,
        // True when the file is pinned to a version that is no longer live —
        // the 360 shows it so a stale form is visible rather than mysterious.
        is_stale: dossier.service_type_field_set_id
          ? fieldSet.is_active !== true
          : false,
      }
      : null,
    facets,
    facet_order: rules.shownFacets(facets),
    route_label: rules.routeLabel(facets),
    groups,
    containers: {
      enabled: dossier.captures_containers === true,
      lines: containers,
      summary: summariseContainers(containers),
    },
    completeness: rules.completeness(fields, dossier, details),
    ...(printed ? {
      facets_fr: facetsIn("fr"), groups_fr: groupsIn("fr"), service_type_name_fr: dossier.service_name_fr || null,
      // A service without a form opens nothing to clients: its papers have no
      // block, and keep the header they always had.
      for_client: fieldSet ? printed.for_client : null,
      ...(clientVisibleOnly ? {} : { about: printed.about, facts: printed.facts }),
    } : {}),
  };
}

/** Each carrier of the form by its own id. The file's own name is already read with it. */
async function carriersOf(client, fields, row, details) {
  const known = new Map(row.rate_provider_name ? [[String(row.rate_provider_id), row.rate_provider_name]] : []);
  const others = fields.filter((f) => f.data_type === "RATE_PROVIDER")
    .map((f) => String(rules.rawValue(f, row, details) ?? ""))
    .filter((id) => UUID_RE.test(id) && !known.has(id));
  if (others.length) for (const [id, name] of await repo.carrierNames(client, [...new Set(others)])) known.set(id, name);
  return known;
}

/**
 * What the papers say of the shipment (BIL-14), in both languages and in the
 * order they print it (shipment_details.paper.js):
 *
 *   about       what the block is about, which is its title
 *   facts       everything, for our own costing sheet, with what the file holds
 *               that its form never asks
 *   for_client  what a client is given: the service, and the facts its own form
 *               opens to clients. It is the switch of their portal: a company
 *               that wants a fact off its papers, or on them, turns it there.
 *               `boxes`, its containers, is never a fact of its own: it is the
 *               quantity of a price given for the whole shipment (QUO-1)
 *
 * `row` is the file, or what a request would open one with (`asked`). What that
 * request says which the form never asks is the client's own word, and theirs to
 * read. Pure.
 */
function onPaper({ service, fields, row, details, resolved = {}, asked = false, boxes = 0 }) {
  const said = (of, general) => paper.factsOf(of, row, details, { form: fields, resolved, general });
  const facts = said(fields, true);
  const about = paper.aboutOf(service, fields, facts);
  return {
    about,
    facts,
    for_client: {
      service: { en: service.name_en || service.name_fr || null, fr: service.name_fr || service.name_en || null },
      about,
      boxes,
      facts: paper.onSomePapers(said(fields.filter((f) => f.is_client_visible), asked)),
    },
  };
}

/**
 * The form to render for a file of a given service type — the definitions with
 * no values yet. Called the moment the user picks a service type, which is the
 * behaviour the whole feature was asked for: choose the service, and the fields
 * you must fill appear.
 *
 * `dossierId` is the file being EDITED. It keeps the version it was opened with
 * (`applyValues` checks an edit against that one), so that is the version its
 * form shows. It used to show the published one: once a service's form had been
 * changed, the edit form of every older file asked questions the save then
 * refused as unknown. Another service type is asked its own, published form, and so is a DRAFT.
 */
async function formFor(client, serviceTypeId, { lang = "en", dossierId = null } = {}) {
  const file = dossierId ? await repo.dossierFor(client, dossierId) : null;
  // A DRAFT is not created yet: it is asked the live form (FIL-02).
  const pinned = file && file.status !== "DRAFT" && file.service_type_id === serviceTypeId
    ? await repo.fieldSetById(client, file.service_type_field_set_id)
    : null;
  const fieldSet = pinned || (await repo.activeFieldSet(client, serviceTypeId));
  if (!fieldSet) return { field_set: null, groups: [], containers: null };

  const fields = await repo.fieldsOf(client, fieldSet.service_type_field_set_id, { activeOnly: true });
  const { rows } = await client.query(
    "SELECT captures_containers, carrier_required_at_create FROM service_type WHERE service_type_id = $1",
    [serviceTypeId],
  );
  const st = rows[0] || {};

  return {
    field_set: {
      service_type_field_set_id: fieldSet.service_type_field_set_id,
      version: fieldSet.version,
      name: fieldSet.name,
    },
    groups: rules.toGroups(fields, { lang }).map((g) => ({
      ...g,
      fields: g.fields.map((f) => ({
        key: f.key,
        label: lang === "fr" ? f.label_fr : f.label_en || f.label_fr,
        help: lang === "fr" ? f.help_text_fr : f.help_text_en || f.help_text_fr,
        placeholder: f.placeholder,
        data_type: f.data_type,
        options: rules.offeredOptions(f),
        ref_kind: f.ref_kind,
        validation: f.validation_json,
        default_value: f.default_value,
        is_required: f.is_required && !rules.isSystemFilled(f),
        is_client_visible: f.is_client_visible,
        // The system fills this one in, on every service (OPS-02): the form
        // shows it and the write path passes over whatever is sent for it.
        is_readonly: rules.isSystemFilled(f),
        facet_role: f.facet_role,
        column_name: f.column_name,
        width: f.width,
      })),
    })),
    containers: {
      enabled: st.captures_containers === true,
    },
    // Whether the wizard demands the carrier before a file can open (15060).
    // Only false turns it off: a row from before the column reads as required.
    carrier_required: st.carrier_required_at_create !== false,
  };
}

/**
 * Freeze a file's shipment details onto a document that is locking (0661).
 *
 * WHY. `forDossier` is computed live, which is right for every screen asking
 * "what do we know now" and wrong for a document that has been approved,
 * issued or posted. A costing approved citing MSC ARUSHI must still cite MSC
 * ARUSHI after the carrier rolls the booking — otherwise an approved record
 * silently rewrites itself, which under OHADA it may not.
 *
 * BEST-EFFORT, AND DELIBERATELY SO. Called from inside a lock transition. A
 * document that FAILED TO BE APPROVED because its details could not be
 * snapshotted would be a worse outcome than one whose snapshot is NULL — and
 * NULL is already a supported state (every pre-0661 document has one, and the
 * readers fall back to the live projection). So this never throws, and inside
 * a transaction it undoes no more than itself.
 *
 * WHAT IS KEPT. The papers of the operation (costing, transit order, delivery
 * note) keep everything the file says. Those that bill keep the part a client
 * reads (`onPaper`), as the service's form opened it that day: a later change
 * of the form changes no paper that is out. A paper that may have no file yet
 * gives `source`, which answers `{ dossierId }` or `{ details }`, a projection
 * already read: a quotation's request. It is asked in here, so that it too can
 * fail without stopping the paper.
 *
 * `table` is code-provided, never request-provided: it is validated against the
 * documents that carry the column (0661, 15865), so it can never become an
 * identifier from a payload.
 */
const BILLING = new Set(["quotation", "invoice", "advance", "deposit_invoice"]);

/**
 * The documents that carry the column (0661, and 15865 for the advance), each as
 * a COMPLETE statement rather than a table name to interpolate.
 *
 * Written this way on purpose. A `UPDATE ${table} SET … WHERE ${pk} = $1` is
 * safe here — `table` is code-provided and checked against this map — but it is
 * the same construction `query-helpers` exists to keep out of module code, and
 * it reads as a SQL-injection sink to a human reviewer and a static analyser
 * alike. A lookup of finished statements cannot be got wrong by a later caller,
 * and needs no argument about whether the input is trusted.
 *
 * `AND shipment_details_snapshot IS NULL` makes every one idempotent: a
 * document that has already been frozen is never re-frozen, so a retried
 * transition cannot overwrite what the document said when it first locked.
 */
const SNAPSHOT_SQL = {
  costing:
    "UPDATE costing SET shipment_details_snapshot = $2 WHERE costing_id = $1 AND shipment_details_snapshot IS NULL RETURNING costing_id",
  invoice:
    "UPDATE invoice SET shipment_details_snapshot = $2 WHERE invoice_id = $1 AND shipment_details_snapshot IS NULL RETURNING invoice_id",
  quotation:
    "UPDATE quotation SET shipment_details_snapshot = $2 WHERE quotation_id = $1 AND shipment_details_snapshot IS NULL RETURNING quotation_id",
  transit_order:
    "UPDATE transit_order SET shipment_details_snapshot = $2 WHERE transit_order_id = $1 AND shipment_details_snapshot IS NULL RETURNING transit_order_id",
  delivery_note:
    "UPDATE delivery_note SET shipment_details_snapshot = $2 WHERE delivery_note_id = $1 AND shipment_details_snapshot IS NULL RETURNING delivery_note_id",
  advance:
    "UPDATE advance SET shipment_details_snapshot = $2 WHERE advance_id = $1 AND shipment_details_snapshot IS NULL RETURNING advance_id",
  deposit_invoice:
    "UPDATE deposit_invoice SET shipment_details_snapshot = $2 WHERE deposit_invoice_id = $1 AND shipment_details_snapshot IS NULL RETURNING deposit_invoice_id",
};

async function snapshotOnto(client, { table, id, dossierId = null, source = null }) {
  const sql = Object.prototype.hasOwnProperty.call(SNAPSHOT_SQL, table) ? SNAPSHOT_SQL[table] : null;
  if (!sql) throw new AppError("BAD_SNAPSHOT_TARGET", `${table} does not carry a shipment-details snapshot`, 500);
  if (!id || !(dossierId || source)) return null;
  try {
    return await guarded(client, async () => {
      const from = source ? await source() : { dossierId };
      if (!from.details && !from.dossierId) return null;
      // The French facts ride alongside, so a document printed or read in French
      // from the frozen snapshot does not fall back to English words (a costing's
      // default is English; French stays selectable at print time).
      const projection = from.details || (await forDossier(client, from.dossierId, { bothLanguages: true }));
      const kept = BILLING.has(table) ? { for_client: projection.for_client } : projection;
      if (BILLING.has(table) && !kept.for_client) return null;
      const { rows } = await client.query(sql, [id, JSON.stringify({ ...kept, snapshot_at: new Date().toISOString() })]);
      return rows[0] || null;
    });
  } catch (err) {
    logger.warn({ err, table, id }, "[operations] shipment-details snapshot skipped (document locked regardless)");
    return null;
  }
}

module.exports = { applyValues, answerFor, applyNewService, openWithWhatIsKnown, leftOn, partition, coerce, forDossier, carriersOf, onPaper, formFor, summariseContainers, snapshotOnto, SNAPSHOT_SQL };
