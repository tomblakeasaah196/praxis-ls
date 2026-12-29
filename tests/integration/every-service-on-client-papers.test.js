"use strict";

/**
 * EVERY service a company sells, through EVERY paper it gives for it (BIL-14; the
 * owner, 26/12/2026: "But what happens to other service types? can we bill them?
 * quote them? Are they going to have shipment details?"), against a REAL database.
 *
 * The fifteen services the app comes with, and four of a company's own that had
 * no form, one by road, one by sea, one for customs and one of no kind, which
 * 15867 gives a short one. For each: a file whose form is filled in, quoted,
 * billed, credited, paid in advance, paid, delivered and costed; and a quotation
 * made of a request, before any file. On each page, in English and in French:
 *
 *   1. every fact that is filled and open to clients is said, once;
 *   2. none that is closed to them is said at all;
 *   3. who drives is on the delivery note alone, what was agreed once on the
 *      quotation alone, and what the load is worth on no delivery note;
 *   4. our own costing sheet has everything;
 *   5. the block is headed by what the service is;
 *   6. it is one page.
 *
 * The rules are written again here, not read from the code they check.
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID, as CI's `migrations` job sets them; skipped
 * otherwise, like every suite in this directory.
 */

const fs = require("fs");
const path = require("path");
const { clientPapers } = require("./helpers/client-papers");
const { serviceForms } = require("../helpers/service-forms");
const { text } = require("../helpers/printed-paper");
const { onFields } = require("../../src/modules/operations/_shared/standard-fields");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const [SHORT_FORMS] = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15867_short_form_for_every_service.sql"), "utf8").split(/\r?\n-- VERIFY/);

const [SHIPMENT, STORAGE, CUSTOMS, DETAILS] = [["Shipment", "Expédition"], ["Storage", "Entreposage"], ["Customs Clearance", "Dédouanement"], ["Service Details", "Détails de la prestation"]];
/** Every service, and what the block of its papers is headed. */
const SERVICES = {
  SEA_FREIGHT_IMPORT: SHIPMENT, SEA_FREIGHT_EXPORT: SHIPMENT, END_TO_END_SEA_FREIGHT: SHIPMENT,
  AIR_FREIGHT_IMPORT: SHIPMENT, AIR_FREIGHT_EXPORT: SHIPMENT, END_TO_END_AIR_FREIGHT: SHIPMENT,
  RAIL_TRANSPORTATION: SHIPMENT, RAIL_HINTERLAND_TRANSIT: SHIPMENT, END_TO_END_RAIL_FREIGHT: SHIPMENT,
  INLAND_TRANSPORTATION: SHIPMENT, HINTERLAND_TRANSIT: SHIPMENT, PROJECT_CARGO: SHIPMENT,
  WAREHOUSING: STORAGE, CUSTOMS_BROKERAGE: CUSTOMS, BUSINESS_REPRESENTATION: DETAILS,
  OUR_ROAD_SERVICE: SHIPMENT, OUR_GROUPAGE: SHIPMENT, OUR_CLEARANCE: CUSTOMS, OUR_SOURCING: DETAILS,
};
/** Those of a company's own, by how they travel: no form until 15867. */
const OWN = { OUR_ROAD_SERVICE: "ROAD", OUR_GROUPAGE: "SEA", OUR_CLEARANCE: "CUSTOMS", OUR_SOURCING: "OTHER" };

const HAULIERS = ["transporter", "pickup_transporter", "delivery_transporter"];
const BILLS = ["FINAL_INVOICE", "CREDIT_NOTE", "PROFORMA_ADVANCE", "PAYMENT_RECEIPT"];
/** Where a fact is said, when that is not on every paper a client is given. */
const ONLY_ON = {
  driver_name: ["DELIVERY_NOTE"], driver_phone: ["DELIVERY_NOTE"],
  storage_basis: ["QUOTATION"], free_storage_days: ["QUOTATION"], retainer_basis: ["QUOTATION"], notice_period_days: ["QUOTATION"], renewal_terms: ["QUOTATION"],
  declared_value: ["QUOTATION", ...BILLS],
};
/** What a delivery note says itself: its goods, and the place it is addressed to. */
const NOTE_HAS_ITS_OWN = ["CARGO_DESC", "CARGO_WEIGHT", "CARGO_VOLUME", "CARGO_PACKAGES", "CARGO_MARKS", "FINAL_DELIVERY"];

d("every service on every paper (real Postgres)", () => {
  const bench = clientPapers();
  const { ENTITY, actor, isolated, one, newFile, quote, send, invoiced, credited, advanced, receive, asked, page } = bench;
  let c;
  let svc;

  // With the company's own lists as its choices, as every screen and paper reads it.
  const formOf = async (key) => onFields(c, (await c.query(
    `SELECT f.* FROM service_type_field f JOIN service_type_field_set v USING (service_type_field_set_id) JOIN service_type s USING (service_type_id)
      WHERE s.key = $1 AND v.is_active AND f.is_active ORDER BY f.group_seq, f.seq, f.key`, [key])).rows);

  /**
   * The form filled in, each box with something no other box holds: `file` its
   * columns, `held` the answers no column has, `answers` all of them by box, and
   * `said` what a paper prints of each, in both languages.
   */
  async function filled(form) {
    const [file, held, answers, said] = [{}, {}, {}, {}];
    const n = (i) => String(i + 11);
    for (const [i, f] of form.entries()) {
      if (f.key === "ata") continue; // the day it came in stands for the day it was expected: that one is said
      let [value, en, fr] = [];
      const figure = (v, unit) => [v, `${new Intl.NumberFormat("fr-FR").format(v)}${unit}`, `${new Intl.NumberFormat("fr-FR").format(v)}${unit}`];
      if (f.key === "weight_unit") [value] = ["KG"];
      else if (f.key === "declared_currency") [value] = ["EUR"];
      else if (f.key === "marks_numbers") [value, en, fr] = ["01*20'RF, 02*40'HC", "01*20'RF, 02*40'HC", "01*20'RF, 02*40'HC"];
      else if (f.key === "declared_value") [value, en, fr] = figure(48000 + i, " EUR");
      else if (f.key === "gross_weight") [value, en, fr] = figure(24000 + i, " kg");
      else if (f.key === "chargeable_weight") [value, en, fr] = figure(26000 + i, " kg");
      else if (["NUMBER", "INTEGER"].includes(f.data_type)) [value, en, fr] = figure(1100 + i, ""); // within what a box of days accepts
      else if (f.data_type === "DATE") {
        const [day, month] = [String(1 + (i % 28)).padStart(2, "0"), String(1 + (i % 12)).padStart(2, "0")];
        [value, en, fr] = [`2044-${month}-${day}`, `${day}/${month}/2044`, `${day}/${month}/2044`];
      } else if (f.data_type === "BOOLEAN") [value, en, fr] = [true, `${f.label_en} Yes`, `${f.label_fr} Oui`]; // read with its name: "Yes" may stand twice
      else if ((f.options_json || []).length) {
        const choice = f.options_json[0];
        // With its name too: "Bonded" is also in the name of its box.
        [value, en, fr] = [choice.value, `${f.label_en} ${choice.label_en}`, `${f.label_fr} ${choice.label_fr}`];
      } else if (f.data_type === "RATE_PROVIDER") {
        const name = `Carrier ${n(i)}`;
        const { id } = await one("INSERT INTO rate_provider (kind, code, name) VALUES ('SHIPPING_LINE', $1, $2) RETURNING rate_provider_id AS id", [name, name]);
        [value, en, fr] = [id, name, name];
      } else [value, en, fr] = [`Exemple ${n(i)}`, `Exemple ${n(i)}`, `Exemple ${n(i)}`];

      answers[f.key] = value;
      if (f.column_name) file[f.column_name] = value;
      else held[f.key] = value;
      if (en) said[f.key] = { en, fr };
    }
    return { file, held, answers, said };
  }

  const times = (page_, words) => page_.split(words).length - 1;
  /** On this paper, how often each filled box should be said. */
  const expected = (form, said, type) => Object.fromEntries(form.filter((f) => said[f.key]).map((f) => {
    if (type === "COSTING") return [f.key, 1];
    if (!f.is_client_visible || HAULIERS.includes(f.key)) return [f.key, 0];
    if (ONLY_ON[f.key]) return [f.key, ONLY_ON[f.key].includes(type) ? 1 : 0];
    const itsOwn = type === "DELIVERY_NOTE" && (NOTE_HAS_ITS_OWN.includes(f.facet_role) || ["commodity_desc", "chargeable_weight"].includes(f.key));
    return [f.key, itsOwn ? 0 : 1];
  }));

  /** One paper in both languages: what it says of every box, its heading, and that it is one page. */
  async function reads(type, id, form, said, heading) {
    for (const [at, language] of [[0, "en"], [1, "fr"]]) {
      const { html } = await page(type, id, language);
      const words = text(html);
      const found = Object.fromEntries(form.filter((f) => said[f.key]).map((f) => [f.key, times(words, said[f.key][language].replace(/[\s\u00a0\u202f]+/g, " "))]));
      expect([type, language, found]).toEqual([type, language, expected(form, said, type)]);
      expect([type, language, words.includes(heading[at])]).toEqual([type, language, true]);
      expect([type, language, html.split('class="sheet"').length - 1]).toEqual([type, language, 1]);
    }
  }

  beforeAll(async () => {
    ({ c, svc } = await bench.open());
    for (const [key, mode] of Object.entries(OWN)) {
      await c.query("INSERT INTO service_type (key, name_en, name_fr, transport_mode) VALUES ($1, $2, $3, $4)", [key, `Own Service ${mode}`, `Prestation maison ${mode}`, mode]);
    }
    await c.query(SHORT_FORMS);
  }, 60000);
  afterAll(bench.close);

  test("these are all the services the app comes with, and each has a form", async () => {
    // The app's own list, not the database's: other suites leave services of theirs in it.
    expect([...Object.keys(serviceForms()), ...Object.keys(OWN)].sort()).toEqual(Object.keys(SERVICES).sort());
    const { rows } = await c.query(
      `SELECT s.key, count(f.key)::int AS boxes FROM service_type s
         LEFT JOIN service_type_field_set v ON v.service_type_id = s.service_type_id AND v.is_active
         LEFT JOIN service_type_field f ON f.service_type_field_set_id = v.service_type_field_set_id AND f.is_active
        WHERE s.is_active AND s.key = ANY($1) GROUP BY s.key`, [Object.keys(SERVICES)]);
    expect(rows.map((r) => r.key).sort()).toEqual(Object.keys(SERVICES).sort());
    expect(rows.filter((r) => r.boxes < 4)).toEqual([]);
  });

  test.each(Object.entries(SERVICES))("%s: quoted, billed, credited, paid, delivered and costed", (key, heading) => isolated(async () => {
    const form = await formOf(key);
    const { file: facts, held, said } = await filled(form);
    const file = await newFile(key, { rate_provider_id: null, ...facts, details_json: held });
    const read = (type, id) => reads(type, id, form, said, heading);

    const quotation = await quote({ client_id: file.clientId, dossier_id: file.dossierId });
    await send(quotation);
    await read("QUOTATION", quotation);

    const invoice = await invoiced(file);
    await read("FINAL_INVOICE", invoice);
    await read("CREDIT_NOTE", await credited(invoice));
    await read("PROFORMA_ADVANCE", await advanced(file));
    await read("PAYMENT_RECEIPT", await receive(file.clientId, 50000));

    const note = await svc.notes.create(c, { dossierId: file.dossierId, address: "Gate 4", lines: [{ label: "Crates", qty: 2 }], actor });
    await c.query("UPDATE delivery_note SET approval_state = 'APPROVED' WHERE delivery_note_id = $1", [note.delivery_note_id]);
    await svc.notes.issue(c, { id: note.delivery_note_id, actor });
    await read("DELIVERY_NOTE", note.delivery_note_id);

    const costing = await svc.costings.createDraft(c, { data: { dossier_id: file.dossierId, lines: [{ label: "Handling", qty: 1, unit_cost: 60000, is_disbursement: false }] }, actor });
    await read("COSTING", costing.costing_id);
  })(), 60000);

  test.each(Object.entries(SERVICES))("%s: a quotation of what a client asked for, before there is a file", (key, heading) => isolated(async () => {
    const form = await formOf(key);
    const { answers, said } = await filled(form);
    // Marks are worked out from its containers and its packages, on a request as on a file: nobody answers them.
    for (const words of [answers, said]) delete words.marks_numbers;
    const id = await quote(await asked(key, { file_details: answers }));
    await reads("QUOTATION", id, form, said, heading);
    await send(id);
    await reads("QUOTATION", id, form, said, heading);
  })(), 60000);

  test("the company named here is the one it is drawn for", async () => {
    expect(await one("SELECT entity_id FROM corporate_entity WHERE entity_id = $1", [ENTITY])).toEqual({ entity_id: ENTITY });
  });
});
