"use strict";
/**
 * What a paper says of a file, whatever its service (BIL-14; the owner,
 * 26/12/2026): every filled fact of the service's own form, once each, in the
 * order it is read. On the forms the app itself gives its services.
 *
 *   1. EVERY FACT of every form, with a role or not, once, in both languages.
 *   2. THE ORDER approved on the sea and air papers, and the route in one piece
 *      on all of them.
 *   3. WHAT IS ONE FACT IS SAID AS ONE: a weight and its unit, a vessel and her
 *      voyage. What is two is said as two: a shipping line and a haulier.
 *   4. ONLY WHAT CLIENTS MAY READ on theirs; everything on our own sheet.
 *   5. A FEW OF THEM ON SOME PAPERS ONLY: who drives, what was agreed once, and
 *      what the load is worth, which no driver carries.
 *   6. THE TITLE by how the service moves and what its enquiry asks, never by
 *      its name.
 *
 * How they stand on a page is tests/unit/shipment-on-client-papers.test.js.
 */
const { factsOf, aboutOf, onSomePapers, SOME_PAPERS, ROUTE } = require("../../src/modules/operations/shipment_details/shipment_details.paper");
const { onPaper } = require("../../src/modules/operations/shipment_details/shipment_details.service");
const { shipmentFacts } = require("../../src/services/documents/templates/shipment-block");
const { serviceForms } = require("../helpers/service-forms");

const FORMS = serviceForms();
const SERVICES = Object.keys(FORMS);
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A form with every box filled, each with a value of its own: `{ file, details, resolved, typed }`. */
function filled(fields, over = {}) {
  const file = {};
  const details = {};
  const carriers = new Map();
  const typed = {};
  fields.forEach((f, i) => {
    const values = { NUMBER: 1500 + i, INTEGER: 40 + i, DATE: `2027-01-${String(1 + (i % 28)).padStart(2, "0")}`, BOOLEAN: true, CURRENCY: "EUR" };
    let value = f.key in over ? over[f.key] : values[f.data_type] || (f.options_json.length ? f.options_json[0].value : `<${f.key}>`);
    if (value === null) return;
    if (f.data_type === "RATE_PROVIDER") {
      carriers.set(id(i), `<${f.key}>`);
      value = id(i);
    } else if (typeof value === "string" && value.startsWith("<")) typed[f.key] = value;
    if (f.column_name) file[f.column_name] = value;
    else details[f.key] = value;
  });
  return { file, details, resolved: { carriers }, typed };
}
const said = (fields, over, more = {}) => {
  const { file, details, resolved } = filled(fields, over);
  return factsOf(fields, file, details, { resolved, ...more });
};
const names = (facts, lang = "en") => facts.map((f) => f.label[lang]);
const named = (facts, label) => facts.filter((f) => f.label.en === label).map((f) => f.value.en);

describe("every fact of the service's own form", () => {
  test("the fifteen services the app comes with", () => {
    expect(SERVICES).toHaveLength(15);
  });

  test.each(SERVICES)("%s: each once, in both languages, and never an id", (service) => {
    const fields = FORMS[service];
    const { file, details, resolved, typed } = filled(fields);
    const facts = factsOf(fields, file, details, { resolved });
    const page = facts.map((f) => f.value.en).join("\n");
    for (const [key, value] of Object.entries(typed)) expect([key, page.split(value).length - 1]).toEqual([key, 1]);
    // A list says its words, a carrier its name, and a figure keeps the name of its box.
    for (const f of fields.filter((x) => x.options_json.length && x.key !== "weight_unit")) expect(page).toContain(f.options_json[0].label_en);
    for (const [carrier, name] of resolved.carriers) expect([page.includes(carrier), page.split(name).length - 1]).toEqual([false, 1]);
    for (const f of facts) {
      expect([f.key, typeof f.label.en, typeof f.label.fr, typeof f.value.en, typeof f.value.fr]).toEqual([f.key, "string", "string", "string", "string"]);
      expect(`${f.label.en}${f.label.fr}${f.value.en}${f.value.fr}`).not.toMatch(/undefined|null|\[object|NaN/);
    }
    expect(new Set(facts.map((f) => f.key)).size).toBe(facts.length);
  });

  test.each(SERVICES)("%s: no fact stands between two places of its route", (service) => {
    const at = said(FORMS[service]).map((f, i) => (ROUTE.includes(f.role) ? i : null)).filter((i) => i !== null);
    expect(at).toEqual(at.map((_, i) => at[0] + i));
  });

  test.each(SERVICES)("%s: an empty form says nothing", (service) => {
    expect(factsOf(FORMS[service], {}, {})).toEqual([]);
    expect(factsOf(FORMS[service], { gross_weight: "", commodity: "  " }, null)).toEqual([]);
  });
});

describe("the order", () => {
  test("a sea file and an air file, as the owner approved them", () => {
    expect(names(said(FORMS.SEA_FREIGHT_IMPORT))).toEqual([
      "Carrier", "Bill of Lading", "Vessel / Voyage No", "Port of Loading (POL)", "Port of Discharge (POD)", "Delivered To",
      "ATA (Actual Arrival)", "Estimated Delivery", "Incoterm",
      "Commodity", "Detailed Description", "Weight", "Volume", "Packages", "Marks & Numbers", "Customs Regime", "Declaration No",
    ]);
    expect(names(said(FORMS.AIR_FREIGHT_IMPORT, { ata: null }), "fr")).toEqual([
      "Transporteur", "MAWB / HAWB", "N° de vol", "Aéroport de départ", "Aéroport d'arrivée", "Livraison",
      "ETA", "Livraison estimée", "Incoterm",
      "Marchandise", "Description détaillée", "Poids", "Poids taxable", "Volume", "Colis", "Marques & numéros", "Régime douanier", "N° de déclaration",
    ]);
  });

  test("a journey by road: the driver behind the carrier, the trailer behind the truck", () => {
    expect(names(said(FORMS.INLAND_TRANSPORTATION, { ata: null })).slice(0, 10)).toEqual([
      "Carrier", "Driver", "Driver Phone", "Waybill No", "Truck Plate", "Trailer Plate", "Place of Collection", "Place of Delivery", "Collection Date", "Planned Delivery",
    ]);
  });

  test("a corridor: the border after the port, what follows a stop after the whole route", () => {
    expect(names(said(FORMS.HINTERLAND_TRANSIT, { ata: null })).slice(0, 13)).toEqual([
      "Shipping Line", "Bill of Lading", "Vessel", "Port of Loading (POL)", "Port of Entry", "Border Post", "Final Destination",
      "Truck Plate", "Haulier", "Escort Required", "ETA at Port of Entry", "Estimated Delivery", "Incoterm",
    ]);
  });

  test("storage, customs and a mandate have no journey: the order of their form", () => {
    for (const service of ["WAREHOUSING", "CUSTOMS_BROKERAGE", "BUSINESS_REPRESENTATION"]) {
      const keys = FORMS[service].map((f) => f.key).filter((key) => !["weight_unit", "declared_currency"].includes(key));
      expect(said(FORMS[service]).map((f) => f.key)).toEqual(keys);
    }
  });

  test("a company that puts its own field in a form finds it where it put it", () => {
    const own = { ...FORMS.SEA_FREIGHT_IMPORT[3], key: "seal", label_en: "Seal", label_fr: "Plomb", facet_role: null, column_name: null, seq: 41, is_system: false };
    const form = [...FORMS.SEA_FREIGHT_IMPORT, own];
    expect(names(said(form)).slice(2, 5)).toEqual(["Vessel / Voyage No", "Seal", "Port of Loading (POL)"]);
  });
});

describe("one fact, or two", () => {
  const sea = FORMS.SEA_FREIGHT_IMPORT;

  test("a figure is said with its unit, an amount with its currency", () => {
    const customs = said(FORMS.CUSTOMS_BROKERAGE, { declared_value: 48250000, declared_currency: "XAF", gross_weight: 12, weight_unit: "TON" });
    expect([named(customs, "Declared Value"), named(customs, "Weight")]).toEqual([["48,250,000 XAF"], ["12 t"]]);
    expect(customs.find((f) => f.key === "declared_value")).toMatchObject({ value: { fr: expect.stringMatching(/^48\s250\s000 XAF$/) }, number: true });
    expect(names(customs)).not.toEqual(expect.arrayContaining(["Unit"]));
    expect(named(said(FORMS.CUSTOMS_BROKERAGE, { declared_currency: null, declared_value: 900 }), "Declared Value")).toEqual(["900"]);
    // The one weight whose name says no unit: airlines bill kilograms.
    expect(named(said(FORMS.AIR_FREIGHT_IMPORT, { chargeable_weight: 1020 }), "Chargeable Weight")).toEqual(["1,020 kg"]);
  });

  test("the day the ship came in stands for the day she was expected", () => {
    const day = { eta: "2027-01-14", ata: "2027-01-16" };
    expect([named(said(sea, day), "ATA (Actual Arrival)"), named(said(sea, day), "ETA")]).toEqual([["2027-01-16"], []]);
    expect(named(said(sea, { ...day, ata: null }), "ETA")).toEqual(["2027-01-14"]);
  });

  test("two references of one kind are one fact, and one of them alone has its own name", () => {
    const air = FORMS.AIR_FREIGHT_IMPORT;
    expect(named(said(air, { mawb: "057-1", hawb: "EX-9" }), "MAWB / HAWB")).toEqual(["057-1 / EX-9"]);
    expect(named(said(air, { mawb: null, hawb: "EX-9" }), "House Air Waybill (HAWB)")).toEqual(["EX-9"]);
    expect(named(said(sea, { voyage_no: null, vessel_name: "Exemple Star" }), "Vessel")).toEqual(["Exemple Star"]);
  });

  test("one carrier is the Carrier; a shipping line and a haulier each have their name, and one nobody can name is left out", () => {
    for (const service of SERVICES.filter((s) => FORMS[s].filter((f) => f.facet_role === "CARRIER").length === 1)) {
      expect([service, said(FORMS[service]).find((f) => f.role === "CARRIER").label]).toEqual([service, { en: "Carrier", fr: "Transporteur" }]);
    }
    const fields = FORMS.HINTERLAND_TRANSIT;
    const { file, details, resolved } = filled(fields);
    const facts = factsOf(fields, file, details, { resolved });
    expect([named(facts, "Shipping Line"), named(facts, "Haulier")]).toEqual([["<shipping_line>"], ["<transporter>"]]);
    const [line] = resolved.carriers.keys();
    const unknown = factsOf(fields, file, details, { resolved: { carriers: new Map([...resolved.carriers].filter(([key]) => key !== line)) } });
    expect([named(unknown, "Shipping Line"), named(unknown, "Haulier")]).toEqual([[], ["<transporter>"]]);
  });

  test("a box says Yes once ticked, and nothing until then", () => {
    const store = (handling_included) => said(FORMS.WAREHOUSING, { handling_included }).find((f) => f.key === "handling_included");
    expect(store(true)).toMatchObject({ value: { en: "Yes", fr: "Oui" } });
    expect(store("true")).toMatchObject({ value: { en: "Yes", fr: "Oui" } });
    expect([store(false), store("false"), store(null)]).toEqual([undefined, undefined, undefined]);
  });

  test("a place or a description that only repeats another is said once", () => {
    const facts = said(sea, { pod: "Douala", place_delivery: " douala ", commodity: "Rice", commodity_desc: "rice" });
    expect(names(facts)).not.toEqual(expect.arrayContaining(["Delivered To"]));
    expect(names(facts)).not.toEqual(expect.arrayContaining(["Detailed Description"]));
    const door = said(FORMS.END_TO_END_SEA_FREIGHT, { place_receipt: "Shanghai", pol: "Shanghai" });
    expect(door.filter((f) => f.value.en === "Shanghai").map((f) => f.role)).toEqual(["ORIGIN"]);
  });

  test("a field the company took out of the form is not read", () => {
    const form = sea.map((f) => (f.key === "voyage_no" ? { ...f, is_active: false } : f));
    expect(named(said(form, { vessel_name: "Exemple Star", voyage_no: "128W" }), "Vessel")).toEqual(["Exemple Star"]);
  });
});

describe("what the client reads, and what we do", () => {
  const paper = (service, over, open = () => true) => {
    const fields = FORMS[service].map((f) => ({ ...f, is_client_visible: open(f) }));
    const { file, details, resolved } = filled(fields, over);
    return onPaper({ service: { name_en: "Inland", name_fr: "Terrestre", transport_mode: "ROAD" }, fields, row: file, details, resolved });
  };

  test("a fact the company closed to clients is on our sheet alone", () => {
    const said_ = paper("INLAND_TRANSPORTATION", {}, (f) => !["driver_name", "driver_phone"].includes(f.key));
    expect(names(said_.facts)).toEqual(expect.arrayContaining(["Driver", "Driver Phone", "Carrier"]));
    expect(names(said_.for_client.facts).slice(0, 2)).toEqual(["Carrier", "Waybill No"]);
    expect(JSON.stringify(said_.for_client)).not.toContain("driver");
    expect(said_.for_client).toMatchObject({ service: { en: "Inland", fr: "Terrestre" }, about: "SHIPMENT" });
  });

  test("a name does not hang on what is closed: with the shipping line kept to ourselves, the haulier is still the haulier", () => {
    const { for_client: theirs } = paper("HINTERLAND_TRANSIT", {}, (f) => f.key !== "shipping_line");
    expect([named(theirs.facts, "Haulier"), named(theirs.facts, "Carrier")]).toEqual([["<transporter>"], []]);
  });

  test("closing half of a fact leaves the other half", () => {
    const said_ = paper("SEA_FREIGHT_IMPORT", {}, (f) => f.key !== "voyage_no");
    expect([named(said_.facts, "Vessel / Voyage No"), named(said_.for_client.facts, "Vessel")]).toEqual([["<vessel_name> / <voyage_no>"], ["<vessel_name>"]]);
  });

  test("what the file holds that its form never asks is ours to read, unless the client said it", () => {
    const fields = FORMS.CUSTOMS_BROKERAGE;
    const file = { commodity: "Glassware", pol: "Marseille, France", pod: "Douala, Cameroon", volume_cbm: 12 };
    const read = (asked) => onPaper({ service: { transport_mode: "CUSTOMS" }, fields, row: file, details: {}, asked });
    expect(read(false).facts.map((f) => [f.label.en, f.value.en])).toEqual([
      ["Commodity", "Glassware"], ["Origin", "Marseille, France"], ["Destination", "Douala, Cameroon"], ["Volume", "12 m³"],
    ]);
    expect(names(read(false).for_client.facts)).toEqual(["Commodity"]);
    expect(names(read(true).for_client.facts)).toEqual(["Commodity", "Origin", "Destination", "Volume"]);
  });

  test("a road file opened from a request says where its goods start and end", () => {
    const fields = FORMS.INLAND_TRANSPORTATION;
    const facts = (file) => factsOf(fields, file, {}, { general: true }).map((f) => [f.label.en, f.value.en]);
    expect(facts({ pol: "Douala", pod: "Bafoussam" })).toEqual([["Place of Collection", "Douala"], ["Place of Delivery", "Bafoussam"]]);
    // What the form itself was told stays.
    expect(facts({ pol: "Douala", pod: "Bafoussam", place_receipt: "Quay 14" })).toEqual([["Place of Collection", "Quay 14"], ["Place of Delivery", "Bafoussam"]]);
  });

  test("a service with no form still says what its file holds, on our sheet", () => {
    const row = { bl_mawb: "EXLU1", pol: "Marseille", eta: "2027-01-14", incoterm: "CIF", gross_weight: 2, weight_unit: "TON" };
    const said_ = onPaper({ service: { transport_mode: "SEA" }, fields: [], row, details: {} });
    expect(said_.facts.map((f) => [f.label.en, f.value.en])).toEqual([
      ["B/L · AWB", "EXLU1"], ["Origin", "Marseille"], ["ETA", "2027-01-14"], ["Incoterm", "CIF (Cost, Insurance and Freight)"], ["Weight", "2 t"],
    ]);
    expect(said_.for_client.facts).toEqual([]);
  });
});

describe("on which papers", () => {
  const PAPERS = ["QUOTATION", "FINAL_INVOICE", "CREDIT_NOTE", "DEPOSIT_INVOICE", "PROFORMA_ADVANCE", "PAYMENT_RECEIPT", "DELIVERY_NOTE"];
  /** The names each paper prints of a service whose every box is filled, as its company starts: `{ QUOTATION: [...], ... }`. */
  const onEach = (service) => {
    const fields = FORMS[service];
    const { file, details, resolved } = filled(fields);
    const { for_client: shipment, facts } = onPaper({ service: { transport_mode: "OTHER" }, fields, row: file, details, resolved });
    const page = (data, options) => shipmentFacts({ shipment: data }, "en", options).map(([label]) => label).filter((label) => typeof label === "string");
    return { ...Object.fromEntries(PAPERS.map((paper) => [paper, page(shipment, { paper })])), ours: page({ facts }, {}) };
  };
  const papersOf = (service, label) => PAPERS.filter((paper) => onEach(service)[paper].includes(label));

  test("who drives is on the delivery note, the truck on every paper", () => {
    expect([papersOf("INLAND_TRANSPORTATION", "Driver"), papersOf("INLAND_TRANSPORTATION", "Driver Phone")]).toEqual([["DELIVERY_NOTE"], ["DELIVERY_NOTE"]]);
    expect([papersOf("INLAND_TRANSPORTATION", "Truck Plate"), papersOf("INLAND_TRANSPORTATION", "Trailer Plate")]).toEqual([PAPERS, PAPERS]);
  });

  test("what was agreed once is on the offer, and on no bill", () => {
    for (const [service, label] of [
      ["WAREHOUSING", "Charging Basis"], ["WAREHOUSING", "Free Days"],
      ["BUSINESS_REPRESENTATION", "Remuneration Basis"], ["BUSINESS_REPRESENTATION", "Notice Period (Days)"], ["BUSINESS_REPRESENTATION", "Renewal Terms"],
    ]) expect([service, label, papersOf(service, label)]).toEqual([service, label, ["QUOTATION"]]);
    // The dates of a mandate and the area of a store are facts, not terms.
    expect([papersOf("BUSINESS_REPRESENTATION", "Mandate End"), papersOf("WAREHOUSING", "Area / Bay")]).toEqual([PAPERS, PAPERS]);
  });

  test.each(SERVICES)("%s: the paper its driver carries never says what the load is worth", (service) => {
    const { DELIVERY_NOTE: note, FINAL_INVOICE: invoice } = onEach(service);
    expect(note.filter((label) => /value|currency/i.test(label))).toEqual([]);
    expect(invoice.includes("Declared Value")).toBe(FORMS[service].some((f) => f.key === "declared_value"));
    // Nor its currency, typed without a figure.
    expect(onSomePapers([{ key: "declared_currency" }])[0].on).not.toContain("DELIVERY_NOTE");
  });

  test.each(SERVICES)("%s: who carries for us is on none of them, whatever else is, and all of it is on our own sheet", (service) => {
    const { ours, ...theirs } = onEach(service);
    const hauliers = FORMS[service].filter((f) => ["transporter", "pickup_transporter", "delivery_transporter"].includes(f.key));
    expect(JSON.stringify(theirs)).not.toMatch(/haulier/i);
    expect(ours).toHaveLength(said(FORMS[service]).length);
    // Everything a client may read is on one of their papers.
    expect(new Set(Object.values(theirs).flat()).size).toBe(ours.length - hauliers.length);
  });

  test("the rule names boxes our forms really have, and papers there really are", () => {
    const keys = new Set(Object.values(FORMS).flat().map((f) => f.key));
    for (const { keys: named_, on } of SOME_PAPERS) {
      expect(named_.filter((key) => !keys.has(key))).toEqual([]);
      expect(on.filter((paper) => !PAPERS.includes(paper))).toEqual([]);
    }
  });

  test("it is settled the day the paper is issued: a fact keeps its papers with it", () => {
    const [driver, plate] = onSomePapers([{ key: "driver_name", label: { en: "Driver" } }, { key: "truck_plate", label: { en: "Truck Plate" } }]);
    expect(driver).toEqual({ key: "driver_name", label: { en: "Driver" }, on: ["DELIVERY_NOTE"] });
    expect(plate).toEqual({ key: "truck_plate", label: { en: "Truck Plate" } });
  });
});

describe("the title", () => {
  test.each([
    ["SEA", "ROUTE", "SHIPMENT"], ["AIR", "ROUTE", "SHIPMENT"], ["ROAD", "ROUTE", "SHIPMENT"], ["RAIL", "ROUTE", "SHIPMENT"],
    ["STORAGE", "STORAGE", "STORAGE"], ["CUSTOMS", "ROUTE", "CUSTOMS"], ["OTHER", "STORAGE", "STORAGE"], ["OTHER", "NONE", "SERVICE"],
  ])("by %s and %s: %s", (transport_mode, enquiry_shape, about) => {
    expect(aboutOf({ transport_mode, enquiry_shape })).toBe(about);
  });

  test("a cargo that no mode names is a shipment when its form has a route, or its file one", () => {
    const service = { transport_mode: "OTHER", enquiry_shape: "ROUTE" };
    expect(aboutOf(service, FORMS.PROJECT_CARGO)).toBe("SHIPMENT");
    expect(aboutOf(service, [], [{ role: "DESTINATION" }])).toBe("SHIPMENT");
    expect(aboutOf(service, FORMS.BUSINESS_REPRESENTATION)).toBe("SERVICE");
    // The name of a service decides nothing.
    expect(aboutOf({ ...service, name_en: "Sea Freight Import" }, FORMS.BUSINESS_REPRESENTATION)).toBe("SERVICE");
    expect(aboutOf(null)).toBe("SERVICE");
  });
});
