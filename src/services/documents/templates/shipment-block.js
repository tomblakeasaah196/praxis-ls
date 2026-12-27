/**
 * THE SHIPMENT A PAPER BELONGS TO, or the storage, the customs clearance, the
 * mandate: the service, and every fact its file holds about it.
 *
 * ── ONE BLOCK FOR EVERY PAPER ──────────────────────────────────────────────
 *
 * The costing had it first. The owner asked for it on every paper a client is
 * given for an operations file: the quotation, the invoice, the credit note,
 * the receipts and the delivery note (26/12/2026, BIL-14: "It keeps uniformity
 * actually. and shows the client the details of the shipment that the document
 * belongs to"). They all draw it here, so no two of them can differ.
 *
 * ── WHATEVER THE SERVICE ───────────────────────────────────────────────────
 *
 * The facts and their names are those of the service's own form: an air file has
 * an origin airport and an air waybill, a warehouse its free days, a mandate its
 * notice period. Which ones, once each and in which order is settled with the
 * file (operations/shipment_details/shipment_details.paper.js), and so is what
 * the block is about, which is its title. Here is only how they stand on a page.
 *
 * ── WHAT `data` HOLDS ──────────────────────────────────────────────────────
 *
 * `data.shipment` is what `onPaper` settled: for our own costing sheet all of
 * it, for a client's paper the part they read, frozen when the paper was issued
 * (`shipment` of operations/_shared/file-facts.js). No signature covers it:
 * `shipment` is a name canonical.js never reads.
 *
 * ── WHAT EACH PAPER LEAVES OUT ─────────────────────────────────────────────
 *
 * Every client's paper says which one it is (`paper`): a fact that holds `on` is
 * for the papers named there and no other, and a page that does not say which it
 * is prints none of those. `without` leaves out what a paper says better
 * elsewhere: a delivery note has its own goods and address.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const { lines } = require("./text-width");
const incoterms = require("@praxis/shared/data/incoterms");
const { nameOf } = require("../../../modules/operations/shipment_details/shipment_details.rules");

const { L, M, has, plain } = s;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}(?:T.*)?$/;
const day = (v) => (ISO_DAY.test(String(v)) ? k.dateFmt(String(v).slice(0, 10)) : String(v));
/** An English quantity has commas where the amounts of a paper have spaces. */
const grouped = (v, lang) => (lang === "en" ? String(v).replace(/(\d),(?=\d{3}(?!\d))/g, "$1\u00a0") : v);

/** What the block is about, by `about` of the file it reads. */
const TITLE = {
  SHIPMENT: L("Expédition", "Shipment"),
  STORAGE: L("Entreposage", "Storage"),
  CUSTOMS: L("Dédouanement", "Customs Clearance"),
  SERVICE: L("Détails de la prestation", "Service Details"),
};

/**
 * The abbreviation a form adds to a name: "Port of Discharge (POD)". The name
 * says it all, and on two lines it would push its value below the others.
 */
const ABBREVIATION = /\s*\([A-Z]{2,}(?:\/\w+)*\)$/;
const short = (label) => (typeof label === "string" ? label.replace(ABBREVIATION, "") : label);

/** What is said of the goods themselves, for a paper that lists them: by role, or by field where it has none. */
const GOODS = ["CARGO_DESC", "commodity_desc", "CARGO_WEIGHT", "chargeable_weight", "CARGO_VOLUME", "CARGO_PACKAGES", "CARGO_MARKS"];
/** Where they are handed over, for a paper addressed to that very place. */
const HANDOVER = ["FINAL_DELIVERY"];

/** The facts, `[[label, value], …]`, in the order they are read. */
function shipmentFacts(data, lang, { paper = null, without = [] } = {}) {
  const sh = data.shipment || {};
  if (!Array.isArray(sh.facts)) return frozenBefore(data, lang);
  const service = [data.service, sh.service].map((said) => (said ? plain(said, lang) : "")).find(has);
  // Several lines typed in one box read on as one text.
  const shown = (f) => {
    const said = String(plain(f.value, lang)).split(/\s*\n\s*/).filter(Boolean).join(" · ");
    return f.number ? grouped(said, lang) : day(said);
  };
  return [
    [L("Prestation", "Service"), service],
    ...sh.facts
      .filter((f) => (!f.on || f.on.includes(paper)) && !without.includes(f.role) && !without.includes(f.key))
      .map((f) => [short(plain(f.label, lang)), shown(f)]),
  ].filter((c) => has(c[1]));
}

const PX = 25.4 / 96;
/** How many lines a value takes in a cell of the block, `of` of them on a row. */
const linesIn = (value, of, width, bold = true) =>
  lines(value, { mm: (width - 2 * PX) / of - 2 * M.fact.padX - PX, pt: M.fact.val, bold });

/** As much of a text as two lines across the page hold, cut between words. */
function inTwoLines(value, width) {
  const words = String(value).split(" ");
  const upTo = (n) => (n < words.length ? `${words.slice(0, n).join(" ").replace(/[\s,;:.·]+$/, "")}…` : value);
  let [fits, over] = [1, words.length + 1];
  while (over - fits > 1) {
    const n = Math.floor((fits + over) / 2);
    if (linesIn(upTo(n), 1, width, false) <= 2) fits = n;
    else over = n;
  }
  return upTo(fits);
}

/**
 * A number with a hyphen in it goes to the next line whole: "057-12345675 /" and
 * "EXA-88213", where a browser would part it after the hyphen. The narrowest
 * cell of the block holds fourteen figures; a longer number may break.
 */
const NUMBER = /[\w.]+(?:-[\w.]+)+/g;
const inOnePiece = ([label, value, opt = {}]) => {
  const said = k.esc(value).replace(NUMBER, (n) => (/\d/.test(n) && n.length <= 14 ? `<span style="white-space:nowrap">${n}</span>` : n));
  return [label, said, { ...opt, html: true }];
};

/**
 * The facts on a grid of `cols`. A text its cell would break over more than two
 * lines (a mandate, the detailed description of a cargo) stands under the
 * others, across the page, and says on two lines what it is about: the file has
 * the whole of it.
 */
function onAGrid(facts, cols, width) {
  const tooLong = ([, value]) => linesIn(value, cols, width) > 2;
  return [
    ...facts.filter((f) => !tooLong(f)),
    ...facts.filter(tooLong).map(([label, value]) => [label, inTwoLines(value, width), { span: cols, plain: true }]),
  ].map(inOnePiece);
}

/**
 * The block itself, or null. A client's paper has none when it belongs to no
 * file and no request, when it covers several files, and when it was issued
 * before it kept these facts: its header then says what it always did.
 */
function shipmentBlock(data, cfg, options = {}) {
  const lang = cfg.language === "fr" ? "fr" : "en";
  const facts = shipmentFacts(data, lang, options);
  if (!facts.length) return null;
  const width = s.pageWidthMm(cfg);
  const label = TITLE[(data.shipment || {}).about] || TITLE.SHIPMENT;
  // Five across where that takes less of the page (a sea file carries fifteen
  // facts); four, where a name has more room, when it does not.
  const [four, five] = [4, 5].map((cols) => s.facts(onAGrid(facts, cols, width), { label, cols }));
  return five.mm(1, width, lang) < four.mm(1, width, lang) ? five : four;
}

/* ── A costing frozen before the facts were kept as a list (0661) ──────────── */

/**
 * Where the goods are delivered, when the file says so: on one service it is a
 * second place under Destination, on another a field of its own. `display` is
 * the place in words; the stored value can be an id.
 */
function deliveryPlace(sh) {
  const fields = (sh.groups || []).flatMap((g) => g.fields || []);
  const parts = Object.values(sh.facets || {}).flatMap((f) => f.parts || []);
  const field = fields.find((f) => f.key === "place_delivery");
  const part = parts.find((p) => p.key === "place_delivery");
  return (field && field.display) || (part && part.value) || null;
}

/**
 * Its facts by role, with the file's own columns beside them (carrier, B/L,
 * ports, ETA, incoterm): the column wins, the facet fills the gaps. An approved
 * sheet prints what it printed.
 */
function frozenBefore(data, lang) {
  const sh = data.shipment || {};
  const facets = (lang === "fr" && sh.facets_fr) || sh.facets || {};
  const order = sh.facet_order || Object.keys(facets);
  const facet = (role) => (facets[role] && has(facets[role].value) ? facets[role] : null);
  const valueOf = (role) => (facet(role) ? facet(role).value : null);
  const partsOf = (role) => (facet(role) && facet(role).parts) || [];
  // A fact by the name the form of the service gives it: "Origin Airport" on an
  // air file, "Port of Loading" on a sea one. A value the form does not hold as
  // it stands keeps the general name, unless it is several of them joined.
  const named = (role, column, fallback) => {
    const value = column || valueOf(role);
    const one = partsOf(role).find((p) => p.value === value);
    return [role, (one ? one.label : !column && nameOf(facets, role)) || fallback, value];
  };
  const origin = named("ORIGIN", data.pol, L("Origine", "Origin"));
  const destination = named("DESTINATION", data.pod, L("Destination", "Destination"));
  const delivery = deliveryPlace(sh);
  const collection = valueOf("COLLECTION");
  const asNamed = (role) => [role, facet(role) ? facet(role).label : null, valueOf(role)];
  // Once the goods are in, the day they arrived stands for the day they were
  // expected (COMBINE in shipment_details.rules.js), and says so.
  const [arrival] = partsOf("ARRIVAL_DATE").slice(-1);

  // [role, label, value], in the order of the journey: the file's column first, the facet as fallback.
  const known = [
    ["SERVICE", L("Prestation", "Service"), data.service ? plain(data.service, lang) : null],
    ["CARRIER", L("Transporteur", "Carrier"), data.carrier || valueOf("CARRIER")],
    named("TRANSPORT_REF", data.bl_mawb, L("Connaissement / LTA", "B/L · AWB")),
    named("CONVEYANCE", null, (facet("CONVEYANCE") && facet("CONVEYANCE").label) || L("Moyen de transport", "Conveyance")),
    ["COLLECTION", (facet("COLLECTION") || {}).label, collection === origin[2] ? null : collection],
    origin,
    asNamed("ROUTE_VIA"),
    destination,
    ["PLACE_DELIVERY", L("Livraison", "Delivered To"), delivery === origin[2] || delivery === destination[2] ? null : delivery],
    asNamed("DEPARTURE_DATE"),
    ["ARRIVAL_DATE", (!data.eta && arrival && arrival.label) || L("ETA", "ETA"), data.eta || valueOf("ARRIVAL_DATE")],
    ["INCOTERM", L("Incoterm", "Incoterm"), (has(data.incoterm) && incoterms.label(data.incoterm, lang)) || valueOf("INCOTERM")],
  ];
  const taken = new Set([...known.map((c) => c[0]), "FINAL_DELIVERY"]);
  const quantities = ["CARGO_WEIGHT", "CARGO_VOLUME", "CARGO_PACKAGES"];
  const others = order
    .filter((role) => !taken.has(role) && facet(role))
    .map((role) => [role, facets[role].label || role, quantities.includes(role) ? grouped(valueOf(role), lang) : valueOf(role)]);

  return known.concat(others).filter((c) => has(c[2])).map(([, label, v]) => [short(label), day(v)]);
}

module.exports = { shipmentBlock, shipmentFacts, GOODS, HANDOVER };
