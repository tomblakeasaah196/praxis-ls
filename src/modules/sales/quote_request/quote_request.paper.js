/**
 * A quote request read as the operations file it will open, for the papers made
 * before that file exists: the quotation, and the costing priced for it (BIL-14;
 * the owner, 26/12/2026: storage, inland transport and customs are quoted too,
 * and their papers say as much as a ship's).
 *
 * ── BY THE RULES OF THE FILE ───────────────────────────────────────────────
 *
 * What Sales answered on the service's own form, and what the client said
 * themselves, go through `openWithWhatIsKnown`, which is what opens the file the
 * day the request is won. So a quotation and the invoice that follows it name the
 * same facts, in the same words and the same order (shipment_details.paper.js).
 *
 * ── AND WHAT ONLY A REQUEST KNOWS ──────────────────────────────────────────
 *
 *   · how big its packages are, said with their number;
 *   · where goods are to be stored and for how long, which are columns of the
 *     request and not of a file;
 *   · what the client wrote, on a service that carries no goods: that is its scope.
 *
 * The client gave these facts, so they read them on their paper even where the
 * service's form has no box for them. A box the company closed to clients stays
 * closed, whoever filled it in.
 */
"use strict";

const { logger } = require("../../../config/logger");
const { guarded } = require("../../../shared/db/savepoint");
const { quantityText } = require("../../../shared/text/figures");
const { marks, quotePorts } = require("@praxis/shared");
const packageSizes = require("@praxis/shared/rules/packages");
const { FACET_LABEL, isBlank, rawValue } = require("../../operations/shipment_details/shipment_details.rules");

/** How long goods are to be stored, in the words the website asks it in. "Not sure yet" is not a duration. */
const DURATION = [
  { value: "LESS_THAN_7_DAYS", label_en: "Under a week", label_fr: "Moins d'une semaine" },
  { value: "DAYS_7_TO_14", label_en: "One to two weeks", label_fr: "Une à deux semaines" },
  { value: "DAYS_15_TO_30", label_en: "Two weeks to a month", label_fr: "De deux semaines à un mois" },
  { value: "OVER_30_DAYS", label_en: "More than a month", label_fr: "Plus d'un mois" },
];

const answered = (values) => Object.values(values || {}).some((v) => !isBlank(v));
const fieldOf = (form, role) => form.find((f) => f.facet_role === role && f.is_active !== false) || null;

/** The file being read: its columns, and the answers no column holds. */
const holds = (field, { row, held }) => !isBlank(rawValue(field, row, held));
const put = (field, value, { row, held }) => {
  if (field.column_name) row[field.column_name] = value;
  else held[field.key] = value;
};

/**
 * The two ends of the journey, where the service's form asks for them. On a sea
 * or air request they are its two ports, and the columns say so. On any other
 * the client names where the goods start and where they end, which a corridor's
 * form asks as its final destination: read by column, N'Djamena printed as the
 * port of entry. A town and an address in it are one place.
 */
function atTheirEnds(form, { row }) {
  for (const [role, column] of [["ORIGIN", "pol"], ["DESTINATION", "pod"]]) {
    const field = fieldOf(form, role);
    if (!field || !field.column_name || field.column_name === column || isBlank(row[column])) continue;
    const [town, address] = [String(row[column]).trim(), String(row[field.column_name] ?? "").trim()];
    row[field.column_name] = !address || address.toLowerCase().includes(town.toLowerCase()) ? address || town : `${town}, ${address}`;
    row[column] = null;
  }
}

/**
 * What the client wrote. Its first line names the goods (`routeOf`), so a text of
 * one line is not said again as their description. On a service without goods it is
 * what they ask for, unless Sales wrote the scope themselves.
 */
function inTheirWords(form, file) {
  const { row } = file;
  if (isBlank(row.commodity_desc)) return;
  const asked = fieldOf(form, "CARGO_DESC") ? null : fieldOf(form, "SCOPE_SUMMARY");
  if (asked) {
    if (!holds(asked, file)) put(asked, row.commodity_desc, file);
    row.commodity = null;
    row.commodity_desc = null;
  } else if (String(row.commodity_desc).trim() === row.commodity) row.commodity_desc = null;
}

/** Where the goods are to be stored, and for how long: the form's own box for the place, and a line after it. */
function storageOf(form, request, file) {
  const extra = [];
  const place = fieldOf(form, "CUSTODY_LOCATION");
  const beside = place || { group_code: "", group_seq: 0, seq: 0 };
  const line = (key, more) => ({ key, group_code: beside.group_code, group_seq: beside.group_seq, seq: Number(beside.seq) + 0.5, facet_role: null, column_name: null, is_client_visible: true, ...more });
  if (!isBlank(request.warehouse_location)) {
    if (!place) {
      const { en, fr } = FACET_LABEL.CUSTODY_LOCATION;
      extra.push(line("warehouse_location", { seq: 0, facet_role: "CUSTODY_LOCATION", data_type: "GEO_PLACE", label_en: en, label_fr: fr }));
      file.held.warehouse_location = request.warehouse_location;
    } else if (!holds(place, file)) put(place, request.warehouse_location, file);
  }
  if (DURATION.some((d) => d.value === request.warehouse_duration)) {
    extra.push(line("warehouse_duration", { data_type: "SELECT", options_json: DURATION, label_en: "Duration", label_fr: "Durée" }));
    file.held.warehouse_duration = request.warehouse_duration;
  }
  return extra;
}

/** The containers asked for, where the service moves any. */
const containersOf = (request) => (request.captures_containers === false ? [] : (request.containers || []).filter((c) => c.ref_id));

/** The marks its file will carry (file-marks.js): its containers, else its packages. */
function marksOf(request, packages) {
  const boxes = containersOf(request);
  return marks.marksForFile({
    lines: boxes.map((c) => ({ container_type_ref_id: c.ref_id, qty: c.qty })),
    typesById: new Map(boxes.map((c) => [c.ref_id, { code: c.code, extra: c.extra || {} }])),
    packages,
  }) || null;
}

/** Its packages with their size: "4 of 120 × 80 × 100 cm". */
function withSizes(facts, count, sizes) {
  const said = (lang) => packageSizes.describe(count, sizes, lang, (n) => quantityText(n, lang));
  const value = { en: said("en"), fr: said("fr") };
  return value.en ? facts.map((f) => (f.role === "CARGO_PACKAGES" ? { ...f, value } : f)) : facts;
}

async function read(client, request) {
  const details = require("../../operations/shipment_details/shipment_details.service");
  const { fieldsOf } = require("../../operations/shipment_details/shipment_details.repo");
  const { routeOf } = require("./quote_request.win");
  const { summariseContainers } = details;

  const { write } = await details.openWithWhatIsKnown(client, {
    serviceTypeId: request.service_type_id || null,
    values: request.file_details || {},
    // A linked place is read by its own name, as on the file (E2E-36).
    direct: routeOf({
      ...request,
      origin_location: request.origin_place || request.origin_location,
      destination_location: request.destination_place || request.destination_location,
    }),
  });
  const { details_json: held = {}, service_type_field_set_id: set = null, ...row } = write;
  const form = set ? await fieldsOf(client, set) : [];
  const file = { row, held };

  // Sales answer the form's own questions, so what they answered stands where it is.
  if (!quotePorts.kindOf(request) && !answered(request.file_details)) atTheirEnds(form, file);
  inTheirWords(form, file);
  row.marks_numbers = marksOf(request, row.package_count);
  const fields = [...form, ...storageOf(form, request, file)];

  const routing = request.quote_routing && typeof request.quote_routing === "object" ? request.quote_routing : {};
  const said = details.onPaper({
    service: {
      name_en: request.service_en || request.service_category, name_fr: request.service_fr || request.service_category,
      transport_mode: request.service_mode || routing.card, enquiry_shape: request.service_shape, key: request.service_key,
    },
    fields, row, details: held, asked: true, boxes: summariseContainers(containersOf(request)).boxes,
    resolved: { carriers: await details.carriersOf(client, form, row, held) },
  });
  const sized = (facts) => withSizes(facts, row.package_count, request.package_sizes);
  return { ...said, facts: sized(said.facts), for_client: { ...said.for_client, facts: sized(said.for_client.facts) } };
}

/**
 * What the papers say of the shipment a request asks for, as `onPaper` says it of
 * a file, or null. `request` is what `quote_request.facts.load` reads. It never
 * stops a paper: one that cannot be read is logged, and the paper keeps its header.
 */
async function shipment(client, request) {
  if (!request) return null;
  try {
    return await guarded(client, () => read(client, request));
  } catch (err) {
    logger.warn({ err, quote_request_id: request.quote_request_id }, "[quote-request] paper printed without the shipment asked for");
    return null;
  }
}

module.exports = { shipment, DURATION };
