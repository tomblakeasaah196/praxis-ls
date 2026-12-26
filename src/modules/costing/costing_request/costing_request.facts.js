/**
 * What Sales chose in the Request Costing form, as Operations read it (CST-05).
 *
 * The form's values are saved on the request (`quote_request.file_details`),
 * keyed as the service type's form keys them. The queue used to show the
 * request's OWN route, weight and cargo instead, which are what the client
 * first sent: Sales would correct the weight in the form and Operations priced
 * the old one. So the form's values are shown, under the form's own labels,
 * and `covers` names each fact of the request they replace, which the screen
 * then leaves out. An empty box replaces nothing: the request's own value is
 * what the form offered for it (service `fileForm`). Each fact says which one
 * it replaces (`fact`), so a screen can write the route as one line.
 */
"use strict";

const { WEIGHT_UNIT } = require("../../operations/shipment_details/shipment_details.rules");

/** The request fact a field replaces, by the file column it writes, else by its role. */
const FACT_OF_COLUMN = {
  pol: "origin", pod: "destination", place_receipt: "collection", place_delivery: "delivery",
  gross_weight: "weight", volume_cbm: "volume", package_count: "packages", commodity: "cargo", commodity_desc: "cargo", incoterm: "incoterm",
};
const FACT_OF_ROLE = {
  ORIGIN: "origin", DESTINATION: "destination", CARGO_DESC: "cargo", CARGO_WEIGHT: "weight",
  CARGO_VOLUME: "volume", CARGO_PACKAGES: "packages", INCOTERM: "incoterm",
};

const isBlank = (v) =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && !v.length);

/**
 * @param fields    the form's fields, in the order it shows them
 * @param values    `file_details`
 * @param carriers  Map of rate_provider_id to name
 * @param display   shipment_details.rules displayValue
 * @param readable  how a choice reads (service `readableOption`)
 */
function factsOf(fields, values, { lang = "en", carriers = new Map(), display, readable = (o) => o }) {
  const given = values || {};
  const unitField = fields.find((f) => f.column_name === "weight_unit" && !isBlank(given[f.key]));
  const facts = [];
  const covers = new Set();
  let unitShown = false;
  for (const f of fields) {
    if (f === unitField || isBlank(given[f.key])) continue;
    const options = Array.isArray(f.options_json) ? f.options_json.map((o) => readable(o, lang)) : f.options_json;
    const raw = given[f.key];
    let value = display({ ...f, options_json: options }, raw, { lang, resolved: { rate_provider_name: carriers.get(String(raw)) } });
    if (value === null) continue;
    const fact = FACT_OF_COLUMN[f.column_name] || FACT_OF_ROLE[String(f.facet_role || "").toUpperCase()] || null;
    // "12,500" and "kg" are one fact, as every document prints them.
    if (unitField && f.column_name === "gross_weight") { value = `${value} ${WEIGHT_UNIT[given[unitField.key]] || given[unitField.key]}`; unitShown = true; }
    if (fact) covers.add(fact);
    facts.push({ key: f.key, fact, label: (lang === "fr" ? f.label_fr : f.label_en) || f.label_fr || f.label_en || f.key, value, data_type: f.data_type });
  }
  // A unit with no weight beside it still says what Sales chose.
  if (unitField && !unitShown) {
    facts.push({
      key: unitField.key, fact: null, label: (lang === "fr" ? unitField.label_fr : unitField.label_en) || unitField.label_fr || unitField.key,
      value: String(given[unitField.key]), data_type: unitField.data_type,
    });
  }
  return { facts, covers: [...covers] };
}

module.exports = { factsOf };
