/**
 * What a paper prints of a file: every filled fact of its service's own form
 * (BIL-14; the owner, 26/12/2026: every fact, whatever the service). Pure.
 *
 * ── WHY NOT THE FACETS ─────────────────────────────────────────────────────
 *
 * The canonical facets (shipment_details.rules.js) answer the same few
 * questions on any service, so a field nobody gave a role to is not among them:
 * the driver, the customs office, the free days of a warehouse. A paper drawn
 * from the facets alone left those out. This is the whole form:
 *
 *   · each fact once, under the name the form gives it, in both languages;
 *   · fields that are one fact stay one: MAWB and HAWB, a vessel and her voyage,
 *     the day expected and the day it came (COMBINE), a weight and its unit, an
 *     amount and its currency;
 *   · two carriers are two facts: a corridor has its shipping line and its haulier;
 *   · a box that was ticked says Yes. One that was not says nothing: the form
 *     cannot tell "no" from "nobody looked yet", and a paper must not either.
 *
 * ── IN WHICH ORDER ─────────────────────────────────────────────────────────
 *
 * Where goods travel, the journey first, in the order every paper reads it: who
 * carries, under which document, on what, from where to where, when, on which
 * terms. The rest follows in the order of the form, and so does a whole form
 * that has no route (storage, customs, a mandate). A fact without a role stands
 * after the one it follows in the form, the driver after the haulier, and never
 * between two places of the route.
 *
 * The order is settled HERE, with the facts, so a copy frozen when a paper is
 * issued keeps both. What is long, and how many stand on a line, is the page's
 * business (services/documents/templates/shipment-block.js).
 *
 * ── ON WHICH PAPERS ────────────────────────────────────────────────────────
 *
 * "Client Sees" says whether a client may read a fact at all. For a few of them
 * it also matters where: SOME_PAPERS, below.
 */
"use strict";

const { serviceScope, incoterms } = require("@praxis/shared");
const { COMBINE, FACET_LABEL, displayValue, isAnEnd, isBlank, isSame, nameOf, rawValue, toFacets } = require("./shipment_details.rules");

/** The places of a journey, from the first to the last. */
const ROUTE = ["COLLECTION", "ORIGIN", "ROUTE_VIA", "DESTINATION", "FINAL_DELIVERY"];
/** The journey, in the order it is read (approved on the papers of 26/12/2026). */
const JOURNEY = [
  "CARRIER", "TRANSPORT_REF", "CONVEYANCE", ...ROUTE,
  "DEPARTURE_DATE", "ARRIVAL_DATE", "DELIVERY_DATE", "INCOTERM",
];
/**
 * Approved in one plain name on every service: "Carrier", "Weight", "Delivered
 * To", never "Gross Weight (KG)". A form with several carriers keeps the name of
 * each: which is the shipping line and which the haulier is what a reader asks.
 */
const PLAIN_NAME = ["CARGO_WEIGHT", "CARGO_VOLUME", "CARGO_PACKAGES", "FINAL_DELIVERY", "DELIVERY_DATE"];
const plainNamesOf = (form) =>
  new Set(form.filter((f) => isActive(f) && f.facet_role === "CARRIER").length > 1 ? PLAIN_NAME : ["CARRIER", ...PLAIN_NAME]);
/** The one figure of our forms whose name leaves its unit out. Airlines bill kilograms (costing.suggest.js). */
const UNIT = { chargeable_weight: "kg" };
const NUMBERS = new Set(["NUMBER", "INTEGER"]);

/**
 * FACTS THAT A CLIENT READS ON SOME PAPERS ONLY, by the key of our own forms.
 * Each says on which; on the others it is left out, whatever the switch says.
 * It is kept with the fact when a paper is issued (`on`), so a paper goes on
 * saying what it said that day. Our own costing sheet has them all.
 *
 * The owner settled them on 27/12/2026, on printed samples of every service. A
 * line taken away puts its facts on every paper again. (Who carries for us is on
 * no paper, settled the same day, by the switch alone: migration 15866.)
 */
const SOME_PAPERS = [
  // Whoever waits for the truck needs to know who drives it. A bill does not.
  { keys: ["driver_name", "driver_phone"], on: ["DELIVERY_NOTE"] },
  // Agreed once, on the offer. Said again on every bill, they could contradict it.
  { keys: ["storage_basis", "free_storage_days", "retainer_basis", "notice_period_days", "renewal_terms"], on: ["QUOTATION"] },
  // For safety: the driver carries the delivery note, and it never says what the
  // load is worth.
  { keys: ["declared_value", "declared_currency"], on: ["QUOTATION", "FINAL_INVOICE", "CREDIT_NOTE", "DEPOSIT_INVOICE", "PROFORMA_ADVANCE", "PAYMENT_RECEIPT"] },
];
const onSomePapers = (facts) => facts.map((fact) => {
  const only = SOME_PAPERS.find((group) => group.keys.includes(fact.key));
  return only ? { ...fact, on: only.on } : fact;
});

const inFormOrder = (a, b) => (Number(a.group_seq) || 0) - (Number(b.group_seq) || 0) || (Number(a.seq) || 0) - (Number(b.seq) || 0);
const isActive = (f) => f.is_active !== false;

/**
 * The columns a file holds whatever its form asks, under general names: a
 * customs file opened from a request that said where the goods come from.
 */
const GENERAL = [
  ["rate_provider_id", "CARRIER", "RATE_PROVIDER"],
  ["bl_mawb", "TRANSPORT_REF", "TEXT", { en: "B/L · AWB", fr: "Connaissement / LTA" }],
  ["vessel_flight", "CONVEYANCE", "TEXT"],
  ["place_receipt", "COLLECTION", "GEO_PLACE"],
  ["pol", "ORIGIN", "GEO_PLACE"],
  ["pod", "DESTINATION", "GEO_PLACE"],
  ["place_delivery", "FINAL_DELIVERY", "GEO_PLACE"],
  ["eta", "ARRIVAL_DATE", "DATE", { en: "ETA", fr: "ETA" }],
  ["promised_delivery_date", "DELIVERY_DATE", "DATE"],
  ["incoterm", "INCOTERM", "SELECT"],
  ["commodity", "CARGO_DESC", "TEXT"],
  ["commodity_desc", null, "TEXTAREA", { en: "Detailed Description", fr: "Description détaillée" }],
  ["gross_weight", "CARGO_WEIGHT", "NUMBER"],
  ["volume_cbm", "CARGO_VOLUME", "NUMBER"],
  ["package_count", "CARGO_PACKAGES", "INTEGER"],
  ["marks_numbers", "CARGO_MARKS", "TEXT"],
];

/**
 * Those of them that no field of the whole form reads, as fields. A role the
 * form answers itself is answered: what an inland file calls its place of
 * collection is where it starts, so its port of loading is not said again.
 */
function generalFields(form, file, details) {
  const read = new Set(form.map((f) => f.column_name).filter(Boolean));
  const answered = new Set(form.filter((f) => isActive(f) && f.facet_role && !isBlank(rawValue(f, file, details))).map((f) => f.facet_role));
  return GENERAL
    .filter(([column, role]) => !read.has(column) && !(role && answered.has(role)) && !isBlank(file[column]))
    .map(([column, role, type, name = FACET_LABEL[role]], i) => ({
      key: column, column_name: column, facet_role: role, data_type: type, label_en: name.en, label_fr: name.fr,
      // An Incoterm is stored as its code and read by its name, as on a form.
      options_json: role === "INCOTERM" && incoterms.isCode(file[column]) ? [{ value: file[column] }] : null,
      group_code: "", group_seq: Number.MAX_SAFE_INTEGER, seq: i, is_active: true,
    }));
}

/**
 * The file with its two ends where its form keeps them. An inland form reads its
 * start in the place of collection; a file opened from a request holds it as the
 * place of departure, which that form never shows, and the paper then said
 * neither. Only an end nobody has answered, and only from a column no field reads.
 */
function withItsEnds(form, file) {
  const read = new Set(form.map((f) => f.column_name).filter(Boolean));
  const out = { ...file };
  for (const [role, column] of [["ORIGIN", "pol"], ["DESTINATION", "pod"]]) {
    const field = form.find((f) => isActive(f) && f.facet_role === role && f.column_name);
    if (field && !read.has(column) && isBlank(out[field.column_name])) out[field.column_name] = out[column];
  }
  return out;
}

/** A field that is the unit of the figure before it, and is said with it. */
const isUnit = (f, before) =>
  f.column_name === "weight_unit"
  || (f.data_type === "CURRENCY" && !!before && before.group_code === f.group_code && before.data_type === "NUMBER");

/**
 * The facts, in the order they are printed:
 * `[{ key, role, label: {en, fr}, value: {en, fr}, number?, long? }]`.
 *
 * `fields`     the fields that may be read: a client's paper is given the open ones
 * `form`       the whole form, to know what it asks at all
 * `general`    also what the file holds that the form never asks: our own sheet,
 *              and a request, whose client said it themselves
 */
function factsOf(fields, file, details, { form = fields, resolved = {}, general = false } = {}) {
  const held = details || {};
  const row = withItsEnds(form, file || {});
  const asked = fields.filter(isActive).slice().sort(inFormOrder);
  const all = general ? asked.concat(generalFields(form, row, held)) : asked;
  const facets = { en: toFacets(all, row, held, { lang: "en", resolved }), fr: toFacets(all, row, held, { lang: "fr", resolved }) };
  const plain = plainNamesOf(form);

  const said = [];
  const met = new Set();
  let group = null;
  let after = null; // the last role met in this group of the form
  all.forEach((f, i) => {
    if (f.group_code !== group) [group, after] = [f.group_code, null];
    const fact = isUnit(f, all[i - 1]) ? null : factOf(f, all[i + 1], { row, held, facets, resolved, plain });
    if (fact) said.push({ ...fact, after });
    // A second carrier follows what stands before it; it does not start a new place.
    if (f.facet_role && (COMBINE[f.facet_role] || !met.has(f.facet_role))) after = f.facet_role;
    met.add(f.facet_role);
  });
  return inOrder(said.filter((f) => !repeats(f, said)), asked.length ? asked : all).map(({ after: _after, ...fact }) => fact);
}

/** One field as a fact, or null: nothing in it, or already said by the field it completes. */
function factOf(f, next, { row, held, facets, resolved, plain }) {
  const raw = rawValue(f, row, held);
  if (isBlank(raw) || (f.data_type === "BOOLEAN" && String(raw) !== "true")) return null;
  // A carrier nobody could name is an id, and an id is not for a client's paper.
  if (f.data_type === "RATE_PROVIDER" && displayValue(f, raw, { resolved }) === String(raw)) return null;

  const kind = { ...(NUMBERS.has(f.data_type) ? { number: true } : {}), ...(f.data_type === "TEXTAREA" ? { long: true } : {}) };
  const own = (role) => {
    const unit = next && isUnit(next, f) && next.data_type === "CURRENCY" ? rawValue(next, row, held) : UNIT[f.key];
    const words = (lang) => [displayValue(f, raw, { lang, resolved }), isBlank(unit) ? null : unit].filter(Boolean).join(" ");
    const value = { en: words("en"), fr: words("fr") };
    return value.en ? { key: f.key, role, label: { en: f.label_en || f.label_fr, fr: f.label_fr || f.label_en }, value, ...kind } : null;
  };

  const role = f.facet_role || null;
  if (!role) return own(null);
  // Each stop on the way has its own name, and is its own fact.
  if (role === "ROUTE_VIA") return own(role);
  const { parts } = facets.en[role];
  const at = parts.findIndex((p) => p.key === f.key);
  const { how } = COMBINE[role] || {};
  if (at > 0) return how ? null : own(null);
  const last = how === "LAST" ? parts.length - 1 : 0;
  const name = (lang) =>
    (plain.has(role) ? FACET_LABEL[role][lang] : how === "JOIN" ? nameOf(facets[lang], role) : facets[lang][role].parts[last].label);
  return { key: f.key, role, label: { en: name("en") || name("fr"), fr: name("fr") || name("en") }, value: { en: facets.en[role].value, fr: facets.fr[role].value }, ...kind };
}

/** A stop that is one of the two ends, and a description that is the goods' own name, are said once. */
function repeats(fact, said) {
  const valueOf = (role) => (role === fact.role ? fact : said.find((f) => f.role === role) || { value: {} }).value.en;
  return isAnEnd(fact.role, valueOf) || (!!fact.long && fact.role !== "CARGO_DESC" && isSame(valueOf("CARGO_DESC"), fact.value.en));
}

/** The journey first where the form has one, each fact without a role behind the one it follows. */
function inOrder(said, form) {
  if (!form.some((f) => ROUTE.includes(f.facet_role))) return said;
  const lastStop = ROUTE[ROUTE.length - 1];
  const standsAfter = (f) => (ROUTE.includes(f.after) ? lastStop : f.after);
  const journey = JOURNEY.flatMap((role) => [
    ...said.filter((f) => f.role === role),
    ...said.filter((f) => !f.role && standsAfter(f) === role),
  ]);
  return journey.concat(said.filter((f) => !journey.includes(f)));
}

/**
 * What the block is about, which is its title: by how the service moves and what
 * its enquiry asks (service_type.transport_mode, enquiry_shape), never by its
 * name, so a service a company adds next year is titled like the others.
 * `fields` is its form, `facts` what the paper says of it.
 */
function aboutOf(service, fields = [], facts = []) {
  const mode = serviceScope.modeOf(service || {});
  const shape = String((service && service.enquiry_shape) || "ROUTE").toUpperCase();
  if (serviceScope.TRANSPORT_MODES.includes(mode)) return "SHIPMENT";
  if (mode === "CUSTOMS" || mode === "STORAGE") return mode;
  if (shape === "STORAGE") return "STORAGE";
  // Neither: an oversized cargo has a route, a mandate has none.
  const travels = fields.some((f) => isActive(f) && ROUTE.includes(f.facet_role)) || facts.some((f) => ROUTE.includes(f.role));
  return shape === "ROUTE" && travels ? "SHIPMENT" : "SERVICE";
}

module.exports = { factsOf, aboutOf, onSomePapers, SOME_PAPERS, ROUTE, JOURNEY };
