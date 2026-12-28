"use strict";
/**
 * The shipment on the six papers a client is given for an operations file, as
 * they print (BIL-14; owner, 26/12/2026). What the records give them, and what
 * they keep once issued, is tests/integration/shipment-on-client-papers.test.js.
 *
 *   1. ONE BLOCK, the costing's, in the words of the service and of the reader.
 *   2. EACH FACT ONCE: what the block says has left the header, the file number
 *      stays there.
 *   3. NO SHIPMENT, NO BLOCK, and the header says what it always did.
 *   4. A delivery note leaves out what it says better itself.
 *   5. THE TITLE is the service's: a shipment, storage, customs clearance, a mandate.
 *   6. Five facts across only where that saves a row, a long text under them
 *      across the page, and names without the abbreviation a form adds to them.
 *   7. EACH PAPER SAYS WHICH ONE IT IS, so a fact that belongs on some of them
 *      only is on those.
 *   8. A COSTING FROZEN BEFORE the facts were kept as a list prints what it did.
 */
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const { shipmentFacts } = require("../../src/services/documents/templates/shipment-block");
const { sampleIn } = require("../../src/services/documents/templates/sample-language");
const paper = require("../helpers/printed-paper");

const PAPERS = ["QUOTATION", "FINAL_INVOICE", "CREDIT_NOTE", "DEPOSIT_INVOICE", "PROFORMA_ADVANCE", "PAYMENT_RECEIPT", "DELIVERY_NOTE"];
const LANGUAGES = ["en", "fr"];
const company = { legal_name: "Example Transit", address: "Douala" };
const page = (type, language = "en", over = {}) => registry.get(type)
  .build({ ...sampleIn(registry.get(type).sampleData, language), ...over }, kit.mergeCfg({}, { language }), company, null);
const labels = (html) => paper.boxes(html).map((b) => b.label);
const times = (html, words) => paper.text(html).split(words).length - 1;
/** How many facts stand on a line of the block. */
const columnsOf = (html) => Number((html.slice(html.indexOf("Shipment")).match(/grid-template-columns:repeat\((\d+)/) || [])[1]);

const both = (said) => (Array.isArray(said) ? { en: said[0], fr: said[1] } : { en: said, fr: said });
/** One fact as the loaders give it: a text for both languages, or [English, French]. */
const fact = (key, role, label, value, more = {}) => ({ key, role, label: both(label), value: both(value), ...more });
const holds = (facts, about = "SHIPMENT", service = "Sea Freight Import") => ({ service: both(service), about, facts });
/** What they give an air file. */
const AIR = holds([
  fact("airline", "CARRIER", ["Carrier", "Transporteur"], "Exemple Air"),
  fact("mawb", "TRANSPORT_REF", ["Master Air Waybill (MAWB)", "LTA mère (MAWB)"], "057-11112222"),
  fact("origin_airport", "ORIGIN", ["Origin Airport", "Aéroport de départ"], "Paris CDG"),
  fact("dest_airport", "DESTINATION", ["Destination Airport", "Aéroport d'arrivée"], "Douala"),
], "SHIPMENT", ["Air Freight Import", "Fret aérien import"]);

describe("the shipment on a client's paper", () => {
  test.each(PAPERS.flatMap((type) => LANGUAGES.map((language) => [type, language])))("%s, %s: says which shipment it belongs to, each fact once", (type, language) => {
    const html = page(type, language);
    const said = language === "fr"
      ? { Prestation: "Fret maritime import", "Connaissement": "EXLU1234567", "Port de chargement": "Shanghai, Chine", "Port de déchargement": "Douala, Cameroun", Incoterm: "CIF (Coût, assurance et fret)" }
      : { Service: "Sea Freight Import", "Bill of Lading": "EXLU1234567", "Port of Loading": "Shanghai, China", "Port of Discharge": "Douala, Cameroon", Incoterm: "CIF (Cost, Insurance and Freight)" };
    for (const [label, value] of Object.entries(said)) {
      expect([label, paper.box(html, label), labels(html).filter((l) => l === label).length]).toEqual([label, value, 1]);
    }
    expect(times(html, "EXLU1234567")).toBe(1);
  });

  test.each(PAPERS.filter((type) => type !== "QUOTATION"))("%s: the file number stays in its header", (type) => {
    const html = page(type);
    expect(paper.box(html, "File")).toBe(registry.get(type).sampleData.file_ref || registry.get(type).sampleData.dossier_ref);
    expect(labels(html).indexOf("File")).toBeLessThan(labels(html).indexOf("Service"));
  });

  test.each(PAPERS)("%s: an air file has airports and an air waybill, never a port", (type) => {
    const [en, fr] = LANGUAGES.map((language) => page(type, language, { shipment: AIR }));
    expect([paper.box(en, "Origin Airport"), paper.box(en, "Master Air Waybill")]).toEqual(["Paris CDG", "057-11112222"]);
    expect([paper.box(fr, "Aéroport de départ"), paper.box(fr, "LTA mère")]).toEqual(["Paris CDG", "057-11112222"]);
    expect(labels(en).concat(labels(fr)).filter((l) => /^Port |Bill of Lading|Connaissement/.test(l))).toEqual([]);
  });

  test("without one there is no block, and the header says what it always did", () => {
    const before = { shipment: null, subject: { en: "Sea Freight Import, Shanghai to Douala", fr: "Fret maritime import, Shanghai à Douala" }, transport_ref: "EXLU1234567", transport_ref_label: { en: "Bill of Lading", fr: "Connaissement" } };
    for (const type of ["FINAL_INVOICE", "PROFORMA_ADVANCE"]) {
      const html = page(type, "en", before);
      expect([type, paper.box(html, "Service"), paper.box(html, "Subject"), paper.box(html, "Bill of Lading")]).toEqual([type, undefined, before.subject.en, "EXLU1234567"]);
      // With the block, neither is said a second time above it.
      const now = page(type, "en", { ...before, shipment: AIR });
      expect([type, paper.box(now, "Subject"), times(now, "EXLU1234567")]).toEqual([type, undefined, 0]);
    }
    const note = page("CREDIT_NOTE", "en", before);
    expect([paper.box(note, "Service"), paper.box(note, "Bill of Lading")]).toEqual([undefined, "EXLU1234567"]);
    const receipt = page("PAYMENT_RECEIPT", "en", { shipment: null });
    expect([paper.box(receipt, "Service"), paper.box(receipt, "File")]).toEqual([undefined, undefined]);
  });

  test("a quotation keeps the subject somebody typed, and makes none beside the block", () => {
    expect(paper.box(page("QUOTATION", "en", { title: "Door to door, two boxes" }), "Subject")).toBe("Door to door, two boxes");
    // Its own, made of the service and the route, is in the one language a quotation has.
    const made = { title: null, subject: "Sea Freight Import, Shanghai to Douala" };
    expect(paper.box(page("QUOTATION", "en", made), "Subject")).toBeUndefined();
    expect(paper.box(page("QUOTATION", "en", { ...made, shipment: null }), "Subject")).toBe(made.subject);
  });

  test("a delivery note leaves out the whole file's quantities, and the goods it lists itself", () => {
    const html = page("DELIVERY_NOTE");
    expect(shipmentFacts(registry.get("DELIVERY_NOTE").sampleData, "en").map(([label]) => label)).toEqual(expect.arrayContaining(["Weight", "Commodity"]));
    expect(labels(html)).not.toEqual(expect.arrayContaining(["Weight"]));
    expect(labels(html)).not.toEqual(expect.arrayContaining(["Commodity"]));
    // One that lists no goods still says what they are.
    expect(paper.box(page("DELIVERY_NOTE", "en", { lines: [] }), "Commodity")).toBe("Cement bags, 50 kg");
  });

  test.each(PAPERS)("%s: has the facts that are for it, and none that is for another", (type) => {
    const shipment = holds([
      fact("plate", null, "Truck Plate", "LT 000 AA"),
      ...PAPERS.map((of) => fact(of, null, `Only on ${of}`, "Here", { on: [of] })),
      fact("none", null, "On no paper", "Nowhere", { on: [] }),
    ]);
    expect(labels(page(type, "en", { shipment })).filter((l) => /^(Truck|Only|On no)/.test(l))).toEqual(["Truck Plate", `Only on ${type}`]);
    // A page that would not say which it is shows none of them.
    expect(shipmentFacts({ shipment }, "en").map(([label]) => label).filter((l) => /^(Only|On no)/.test(String(l)))).toEqual([]);
  });

  test.each([
    ["SHIPMENT", "Shipment", "Expédition"], ["STORAGE", "Storage", "Entreposage"], ["CUSTOMS", "Customs Clearance", "Dédouanement"], ["SERVICE", "Service Details", "Détails de la prestation"],
  ])("the block of %s is headed %s, %s", (about, en, fr) => {
    const said = (language) => paper.text(page("FINAL_INVOICE", language, { shipment: holds([fact("x", null, "Free Days", "7")], about) }));
    expect([said("en"), said("fr")]).toEqual([expect.stringContaining(en), expect.stringContaining(fr)]);
  });

  test("a name stands without the abbreviation its form adds, and keeps what is a word", () => {
    const said = (label, lang = "en") => shipmentFacts({ shipment: { facts: [fact("x", "X", label, "1")] } }, lang)[0][0];
    for (const [form, name] of [["Port of Discharge (POD)", "Port of Discharge"], ["Transport Document (BL/AWB)", "Transport Document"], ["Rail Consignment Note (CIM/Waybill)", "Rail Consignment Note"], ["MAWB / HAWB", "MAWB / HAWB"], ["ATA (Actual Arrival)", "ATA (Actual Arrival)"]]) {
      expect(said(form)).toBe(name);
    }
    expect([said("Connaissement (BL)", "fr"), said("ATA (arrivée réelle)", "fr")]).toEqual(["Connaissement", "ATA (arrivée réelle)"]);
  });

  test("a client's numbers: one a line where the name is narrow, and never parted from what they are", () => {
    const party = { name: "Exemple Trading SARL", lines: ["NIU P0123456789A", "RCCM RC/DLA/2020/B/1234"] };
    expect(page("QUOTATION", "en", { party, title: null })).toContain("NIU P0123456789A<br>RCCM RC/DLA/2020/B/1234");
    expect(page("QUOTATION", "en", { party, title: "Machine parts for the Bonabéri plant" })).toContain("NIU\u00a0P0123456789A · RCCM\u00a0RC/DLA/2020/B/1234");
  });

  test.each([[3, 4], [5, 5], [8, 4], [9, 5], [12, 4], [13, 5], [15, 5], [16, 4]])("%i facts stand %i across", (n, across) => {
    const facts = Array.from({ length: n - 1 }, (_, i) => fact(`f${i}`, null, `Fact ${i}`, "x"));
    expect(columnsOf(page("FINAL_INVOICE", "en", { shipment: holds(facts) }))).toBe(across);
  });

  test("a number with a hyphen in it is never parted there, and what a person typed prints as typed", () => {
    const html = page("FINAL_INVOICE", "en", { shipment: holds([
      fact("mawb", "TRANSPORT_REF", "MAWB / HAWB", "057-12345675 / EXA-88213"),
      fact("wagon_nos", null, "Wagon / Rake No(s)", "8351-01-22-4478-9912"),
      fact("origin_airport", "ORIGIN", "Origin Airport", "Paris Charles-de-Gaulle"),
      fact("storage_area", null, "Area / Bay", "Hall <B> & C"),
    ]) });
    const whole = [...html.matchAll(/<span style="white-space:nowrap">([^<]*)<\/span>/g)].map((m) => m[1]);
    expect(whole).toEqual(["057-12345675", "EXA-88213"]);
    expect(html).toContain("Hall &lt;B&gt; &amp; C");
    expect([paper.box(html, "MAWB / HAWB"), paper.box(html, "Wagon / Rake No(s)"), paper.box(html, "Origin Airport")])
      .toEqual(["057-12345675 / EXA-88213", "8351-01-22-4478-9912", "Paris Charles-de-Gaulle"]);
  });

  test("a text too long for its cell stands under the others, across the page, on two lines at most", () => {
    const LONG = "Represent the principal before customs, the port and the shipping lines, find and follow local suppliers. ".repeat(6).trim();
    const facts = [fact("scope", "SCOPE_SUMMARY", "Scope of Mandate", LONG), fact("contact", null, "Principal Contact", "Marie Exemple"), fact("phone", null, "Phone", "+237 600 000 001")];
    const html = page("FINAL_INVOICE", "en", { shipment: holds(facts, "SERVICE", "Business Representation") });
    const order = labels(html);
    expect(order.indexOf("Scope of Mandate")).toBeGreaterThan(order.indexOf("Phone"));
    const cut = paper.box(html, "Scope of Mandate");
    // It stops at a word and says that it goes on; the file has the whole of it.
    expect(cut).toMatch(/\w…$/);
    expect(LONG.startsWith(cut.slice(0, -1))).toBe(true);
    expect(cut.length).toBeGreaterThan(200);
    // One that fits is left whole, in its place.
    const short = page("FINAL_INVOICE", "en", { shipment: holds([fact("scope", "SCOPE_SUMMARY", "Scope of Mandate", "Follow local suppliers"), ...facts.slice(1)], "SERVICE") });
    expect([paper.box(short, "Scope of Mandate"), labels(short).indexOf("Scope of Mandate") < labels(short).indexOf("Phone")]).toEqual(["Follow local suppliers", true]);
  });

  test("days are day-first, an English quantity has no comma, and several lines typed in one box read on", () => {
    const said = (lang) => shipmentFacts({ shipment: holds([
      fact("eta", "ARRIVAL_DATE", "ETA", "2027-01-14"),
      fact("gross_weight", "CARGO_WEIGHT", "Weight", ["1,024,500 kg", "1 024 500 kg"], { number: true }),
      fact("desc", null, "Detailed Description", "Cases, 14\nBags, 1,200\n"),
    ]) }, lang).map(([, value]) => value);
    expect(said("en")).toEqual(["Sea Freight Import", "14/01/2027", "1\u00a0024\u00a0500 kg", "Cases, 14 · Bags, 1,200"]);
    expect(said("fr")).toEqual(["Sea Freight Import", "14/01/2027", "1 024 500 kg", "Cases, 14 · Bags, 1,200"]);
  });
});

describe("a costing approved before its facts were kept as a list", () => {
  const facet = (label, value, key = "x") => ({ label, value, parts: [{ key, label, value }] });
  const FROZEN = {
    facets: { ORIGIN: facet("Origin Airport", "Paris CDG"), DESTINATION: facet("Destination Airport", "Douala"), CARGO_WEIGHT: facet("Weight", "1,250 kg"), ARRIVAL_DATE: facet("ETA", "2026-10-02") },
    facets_fr: { ORIGIN: facet("Aéroport de départ", "Paris CDG"), DESTINATION: facet("Aéroport d'arrivée", "Douala"), CARGO_WEIGHT: facet("Poids", "1 250 kg"), ARRIVAL_DATE: facet("ETA", "2026-10-02") },
    facet_order: ["ORIGIN", "DESTINATION", "ARRIVAL_DATE", "CARGO_WEIGHT"],
    groups: [{ fields: [{ key: "place_delivery", display: "Bonapriso" }] }],
  };
  const data = { service: { en: "Air Freight Import", fr: "Fret aérien import" }, carrier: "Exemple Air", bl_mawb: "057-1", incoterm: "CIF", shipment: FROZEN };

  test("prints the facts it froze, in the order it had", () => {
    expect(shipmentFacts(data, "en").map(([label, value]) => [typeof label === "string" ? label : label.en, value])).toEqual([
      ["Service", "Air Freight Import"], ["Carrier", "Exemple Air"], ["B/L · AWB", "057-1"], ["Origin Airport", "Paris CDG"], ["Destination Airport", "Douala"],
      ["Delivered To", "Bonapriso"], ["ETA", "02/10/2026"], ["Incoterm", "CIF (Cost, Insurance and Freight)"], ["Weight", "1\u00a0250 kg"],
    ]);
    expect(shipmentFacts(data, "fr").map(([, value]) => value)).toContain("1 250 kg");
  });
});
