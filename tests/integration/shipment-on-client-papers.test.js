"use strict";

/**
 * Every paper a client is given for an operations file says which shipment it
 * belongs to (BIL-14; owner, 26/12/2026), against a REAL database.
 *
 *   1. THE FACTS, in the words of the service: a port and a bill of lading by
 *      sea, an airport and air waybills by air, and none that the company keeps
 *      from clients ("Client Sees"). A quotation made before its file reads its
 *      request, under the names the file will have.
 *   2. THEY STAY WHAT WAS GIVEN. A paper keeps them the day it is issued: the
 *      ship, the day it arrives and the form itself may change after that, and
 *      the company may open more of it to clients (15866).
 *   3. A PAPER FROM BEFORE has no block, and says in its header what it did.
 *   4. A receipt says them when its invoices are all for one file.
 *   5. No signature covers them, and a file that cannot be read stops no invoice.
 *   6. MARKS & NUMBERS is one text, which the app writes from the containers.
 *
 * Every service through every paper is every-service-on-client-papers.test.js.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID (an entity
 * with its journals and an OPEN period covering today), as CI's `migrations`
 * job sets them; skipped otherwise, like every suite in this directory.
 */

const fs = require("fs");
const path = require("path");
const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
/** The update that opens our service forms to clients, as a company at work meets it. */
const [OPEN_TO_CLIENTS] = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15866_service_facts_open_to_clients.sql"), "utf8").split(/\r?\n-- VERIFY/);

d("the shipment on a client's paper (real Postgres)", () => {
  const bench = clientPapers();
  const { actor, tag, today, canonical, templates, isolated, client, newFile, quote, send, draftInvoice, invoiced, credited, advanced, receive, page, said } = bench;
  let c;
  let svc;

  const SEA = {
    pol: "Marseille", pod: "Douala", bl_mawb: "EXLU7654321", vessel_flight: "Exemple Star", eta: "2044-08-14", incoterm: "CIF",
    commodity: "Machine parts", gross_weight: 24500, weight_unit: "KG", place_delivery: "Bonabéri", details_json: { voyage_no: "128W" },
  };
  const AIR = {
    pol: "Paris CDG", pod: "Douala", bl_mawb: "057-11112222", vessel_flight: "EX 123", eta: "2044-08-02", details_json: { hawb: "EX-88" },
  };
  /** What a sea paper says, in the order it is read. */
  const SEA_EN = {
    Service: "Sea Freight Import", Carrier: "Exemple Line", "Bill of Lading": "EXLU7654321", "Vessel / Voyage No": "Exemple Star / 128W",
    "Port of Loading": "Marseille", "Port of Discharge": "Douala", "Delivered To": "Bonabéri", ETA: "14/08/2044",
    Incoterm: "CIF (Cost, Insurance and Freight)", Commodity: "Machine parts", Weight: "24 500 kg",
  };

  const omit = (facts, ...names) => Object.fromEntries(Object.entries(facts).filter(([name]) => !names.includes(name)));

  /** The ship is changed, it comes later, and the company closes two facts of its form to clients. */
  async function moveOn(dossierId) {
    await c.query("UPDATE dossier SET vessel_flight = 'Autre Navire', eta = '2044-09-30' WHERE dossier_id = $1", [dossierId]);
    await c.query("UPDATE service_type_field SET is_client_visible = false WHERE key IN ('voyage_no', 'shipping_line')");
  }

  beforeAll(async () => { ({ c, svc } = await bench.open()); }, 60000);
  afterAll(bench.close);

  describe("an invoice", () => {
    test("says them in the words of a sea file, in both languages, and leaves its header the file alone", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", SEA);
      const draft = await page("FINAL_INVOICE", await draftInvoice(file));
      expect(draft.said).toEqual(SEA_EN);
      expect(Object.keys(draft.said)).toEqual(Object.keys(SEA_EN));
      expect([draft.box("File"), draft.box("Subject"), draft.box("Service")]).toEqual([file.ref, undefined, "Sea Freight Import"]);
      const fr = await said("FINAL_INVOICE", await draftInvoice(file), "fr");
      expect(fr).toMatchObject({ Prestation: "Fret Maritime Import", Transporteur: "Exemple Line", "Connaissement": "EXLU7654321", "Navire / N° de voyage": "Exemple Star / 128W", "Port de déchargement": "Douala", Livraison: "Bonabéri", Incoterm: "CIF (Coût, assurance et fret)", Poids: "24 500 kg" });
    }));

    test("what the company keeps from clients is not on it, nor anywhere in what it is drawn from", isolated(async () => {
      await c.query("UPDATE service_type_field SET is_client_visible = false WHERE key = 'voyage_no'");
      const { said: facts, data } = await page("FINAL_INVOICE", await draftInvoice(await newFile("SEA_FREIGHT_IMPORT", SEA)));
      expect(facts).toMatchObject({ Vessel: "Exemple Star" });
      expect(JSON.stringify(data)).not.toContain("128W");
    }));

    test("says them in the words of an air file", isolated(async () => {
      const id = await draftInvoice(await newFile("AIR_FREIGHT_IMPORT", AIR));
      expect(await said("FINAL_INVOICE", id)).toEqual({
        Service: "Air Freight Import", Carrier: "Exemple Line", "MAWB / HAWB": "057-11112222 / EX-88", "Flight No": "EX 123",
        "Origin Airport": "Paris CDG", "Destination Airport": "Douala", ETA: "02/08/2044",
      });
      expect(await said("FINAL_INVOICE", id, "fr")).toMatchObject({ Transporteur: "Exemple Line", "Aéroport de départ": "Paris CDG", "Aéroport d'arrivée": "Douala" });
    }));

    test("keeps them once posted, whatever becomes of the ship and of the form; a draft follows", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", SEA);
      const posted = await invoiced(file);
      const draft = await draftInvoice(file);
      const before = await page("FINAL_INVOICE", posted);
      await moveOn(file.dossierId);
      const after = await page("FINAL_INVOICE", posted);
      expect(after.said).toEqual(SEA_EN);
      expect(after.signed).toEqual(before.signed);
      expect(after.data.shipment).toEqual(before.data.shipment);
      expect(await said("FINAL_INVOICE", draft)).toEqual({ ...omit(SEA_EN, "Carrier", "Vessel / Voyage No"), Vessel: "Autre Navire", ETA: "30/09/2044" });
    }));

    test("one posted before has no block, and says in its header what it always did", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", SEA);
      const id = await invoiced(file);
      await c.query("UPDATE invoice SET shipment_details_snapshot = NULL WHERE invoice_id = $1", [id]);
      const old = await page("FINAL_INVOICE", id);
      expect(old.said).toEqual({});
      expect([old.box("File"), old.box("Subject"), old.box("Bill of Lading"), old.box("Service")])
        .toEqual([file.ref, "Sea Freight Import, Marseille to Douala", "EXLU7654321", undefined]);
    }));

    test("with no file, or a file whose service has no form, there is no block", isolated(async () => {
      const id = await draftInvoice({ clientId: await client(), dossierId: null });
      expect(await said("FINAL_INVOICE", id)).toEqual({});
      await c.query("INSERT INTO service_type (key, name_en, name_fr) VALUES ($1, 'Survey', 'Expertise')", [`SURVEY_${tag}`]);
      const file = await newFile(`SURVEY_${tag}`, { pol: "Kribi", bl_mawb: "EX-1" });
      const plain = await page("FINAL_INVOICE", await invoiced(file));
      expect(plain.said).toEqual({});
      expect([plain.box("File"), plain.box("Transport Document")]).toEqual([file.ref, "EX-1"]);
    }));

    test("a file that cannot be read stops no invoice", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", SEA);
      const reading = jest.spyOn(require("../../src/modules/operations/shipment_details/shipment_details.repo"), "fieldsOf")
        .mockImplementation((db) => db.query("SELECT nothing FROM nowhere"));
      try {
        const id = await draftInvoice(file);
        const { posted } = await svc.invoices.submit(c, { invoiceId: id, entryDate: today, actor });
        expect(posted.invoice).toMatchObject({ status: "POSTED_LOCKED", shipment_details_snapshot: null });
      } finally { reading.mockRestore(); }
    }));
  });

  test("a credit note keeps its file as it stands on its own day", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", SEA);
    const invoice = await invoiced(file);
    await c.query("UPDATE dossier SET eta = '2044-08-20' WHERE dossier_id = $1", [file.dossierId]);
    const note = await credited(invoice);
    await moveOn(file.dossierId);
    expect(await said("CREDIT_NOTE", note)).toEqual({ ...SEA_EN, ETA: "20/08/2044" });
    expect((await page("CREDIT_NOTE", note)).box("File")).toBe(file.ref);
  }));

  test("an advance keeps them the day it is recorded; one with no file has none", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", SEA);
    const advance = await advanced(file);
    await moveOn(file.dossierId);
    const receipt = await page("PROFORMA_ADVANCE", advance);
    expect(receipt.said).toEqual(SEA_EN);
    expect([receipt.box("File"), receipt.box("Subject")]).toEqual([file.ref, undefined]);
    // Recorded before: what it always said.
    await c.query("UPDATE advance SET shipment_details_snapshot = NULL WHERE advance_id = $1", [advance]);
    const old = await page("PROFORMA_ADVANCE", advance);
    expect([old.said, old.box("Subject"), old.box("Bill of Lading")]).toEqual([{}, "Sea Freight Import, Marseille to Douala", "EXLU7654321"]);
  }));

  describe("a payment receipt", () => {
    test("says them when every invoice it pays is for one file, as the first of them does", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", SEA);
      await invoiced(file);
      await moveOn(file.dossierId);
      await invoiced(file);
      const receipt = await page("PAYMENT_RECEIPT", await receive(file.clientId, 238500));
      expect(receipt.data.allocations).toHaveLength(2);
      expect(receipt.said).toEqual(SEA_EN);
      expect(receipt.box("File")).toBe(file.ref);
    }));

    test("says none when it pays for two files, for none, or nothing yet", isolated(async () => {
      const sea = await newFile("SEA_FREIGHT_IMPORT", SEA);
      const air = await newFile("AIR_FREIGHT_IMPORT", AIR, sea.clientId);
      await invoiced(sea);
      await invoiced(air);
      const both = await page("PAYMENT_RECEIPT", await receive(sea.clientId, 238500));
      expect([both.data.allocations.length, both.said, both.box("File")]).toEqual([2, {}, undefined]);
      const none = await page("PAYMENT_RECEIPT", await receive(await client(), 1000));
      expect([none.said, none.box("File")]).toEqual([{}, undefined]);
    }));
  });

  describe("a quotation", () => {
    const asked = () => bench.asked("SEA_FREIGHT_IMPORT", { origin_location: "Ningbo", destination_location: "Douala", incoterm: "FOB", cargo_description: "Tiles", estimated_weight: 18500 });

    test("before its file exists it says what the client asked for, and keeps it once sent; a revision reads again", isolated(async () => {
      const request = await asked();
      const id = await quote(request);
      const draft = await page("QUOTATION", id);
      expect(draft.said).toEqual({
        Service: "Sea Freight Import", "Port of Loading": "Ningbo", "Port of Discharge": "Douala", Incoterm: "FOB (Free On Board)", Commodity: "Tiles", Weight: "18 500 kg",
      });
      expect(draft.box("Subject")).toBeUndefined();

      await send(id);
      const sent = await page("QUOTATION", id);
      await c.query("UPDATE quote_request SET destination_location = 'Kribi' WHERE quote_request_id = $1", [request.quote_request_id]);
      const now = await page("QUOTATION", id);
      expect(now.said).toEqual(draft.said);
      expect(now.signed).toEqual(sent.signed);
      const next = await svc.sending.revise(c, { id, actor });
      expect(await said("QUOTATION", next.quotation_id)).toEqual({ ...draft.said, "Port of Discharge": "Kribi" });
    }));

    test("on a file it says the file's, keeps a title somebody typed, and sending it again changes nothing", isolated(async () => {
      const file = await newFile("SEA_FREIGHT_IMPORT", SEA);
      const id = await quote({ client_id: file.clientId, dossier_id: file.dossierId, title: "Door to door, two boxes" });
      expect(await said("QUOTATION", id)).toEqual(SEA_EN);
      await send(id);
      await moveOn(file.dossierId);
      await send(id);
      const sent = await page("QUOTATION", id);
      expect(sent.said).toEqual(SEA_EN);
      expect(sent.box("Subject")).toBe("Door to door, two boxes");
    }));

    test("one sent before has no block, and names its subject", isolated(async () => {
      const id = await quote(await asked());
      await send(id);
      await c.query("UPDATE quotation SET shipment_details_snapshot = NULL WHERE quotation_id = $1", [id]);
      const old = await page("QUOTATION", id);
      expect([old.said, old.box("Subject")]).toEqual([{}, "Sea Freight Import, Ningbo to Douala"]);
    }));
  });

  const noted = async (file, more = {}) => (await svc.notes.create(c, { dossierId: file.dossierId, address: "Gate 4, Bonabéri", lines: [{ label: "Crates", qty: 2 }], actor, ...more })).delivery_note_id;
  async function issue(id) {
    await c.query("UPDATE delivery_note SET approval_state = 'APPROVED' WHERE delivery_note_id = $1", [id]);
    await svc.notes.issue(c, { id, actor });
    return id;
  }

  test("a delivery note says the voyage, never the whole file's weight or the address twice, and keeps it once issued", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", SEA);
    const id = await noted(file);
    const voyage = omit(SEA_EN, "Delivered To", "Commodity", "Weight");
    const onNote = async () => {
      const { box, data } = await page("DELIVERY_NOTE", id);
      expect([box("Weight"), box("Delivered To"), box("Commodity"), box("File")]).toEqual([undefined, undefined, undefined, file.ref]);
      expect(data.transport_ref).toBe("EXLU7654321");
      return Object.fromEntries(Object.keys(voyage).map((label) => [label, box(label)]));
    };
    expect(await onNote()).toEqual(voyage);
    await issue(id);
    await moveOn(file.dossierId);
    expect(await onNote()).toEqual(voyage);
    // One issued before it kept them has no block, and names its transport document as it always did.
    await c.query("UPDATE delivery_note SET shipment_details_snapshot = shipment_details_snapshot - 'for_client' - 'facts' - 'about' WHERE delivery_note_id = $1", [id]);
    const old = await page("DELIVERY_NOTE", id);
    expect([old.box("Service"), old.box("Port of Loading"), old.box("Bill of Lading"), old.box("File")]).toEqual([undefined, undefined, "EXLU7654321", file.ref]);
  }));

  test("a paper already given stays the same to the letter when the company opens more to clients, and so does what was signed", isolated(async () => {
    // As the forms were until that day.
    await c.query("UPDATE service_type_field SET is_client_visible = false WHERE key IN ('voyage_no', 'commodity_desc', 'marks_numbers')");
    const file = await newFile("SEA_FREIGHT_IMPORT", { ...SEA, commodity_desc: "Cases on skids", marks_numbers: "01*40'HC" });
    const quotation = await quote({ client_id: file.clientId, dossier_id: file.dossierId });
    await send(quotation);
    const invoice = await invoiced(file);
    const given = {
      QUOTATION: quotation, FINAL_INVOICE: invoice, CREDIT_NOTE: await credited(invoice), PROFORMA_ADVANCE: await advanced(file),
      PAYMENT_RECEIPT: await receive(file.clientId, 50000), DELIVERY_NOTE: await issue(await noted(file)),
    };
    const draft = await draftInvoice(file);
    const read = async () => {
      const out = {};
      for (const [type, id] of Object.entries(given)) {
        for (const language of ["en", "fr"]) {
          const { html, signed } = await page(type, id, language);
          expect([type, /Exemple Star/.test(html), /128W|on skids|01\*40/.test(html)]).toEqual([type, true, false]);
          out[`${type} ${language}`] = html;
          out[`${type} signed`] = JSON.stringify(signed);
        }
      }
      return out;
    };
    const before = await read();
    await c.query(OPEN_TO_CLIENTS);
    // The switch did turn: a paper not given yet says more.
    expect(await said("FINAL_INVOICE", draft)).toMatchObject({ "Vessel / Voyage No": "Exemple Star / 128W", "Detailed Description": "Cases on skids", "Marks & Numbers": "01*40'HC" });
    const after = await read();
    expect(Object.keys(before).filter((name) => after[name] !== before[name])).toEqual([]);
  }));

  test("the containers are said once, under Marks & Numbers, and nobody can type anything beside them", isolated(async () => {
    const { rows } = await c.query("SELECT code, ref_id FROM dictionary_ref WHERE kind = 'CONTAINER_TYPE' AND code IN ('RF20', 'FT40HC')");
    const type = Object.fromEntries(rows.map((r) => [r.code, r.ref_id]));
    const file = await newFile("SEA_FREIGHT_IMPORT", { ...SEA, package_count: 120, marks_numbers: "TYPED LONG AGO" });
    await require("../../src/modules/operations/dossier_container/dossier_container.service").replace(c, {
      dossierId: file.dossierId, actor, lines: [{ container_type_ref_id: type.RF20, qty: 1, units: [{ container_no: "CSQU3054383" }] }, { container_type_ref_id: type.FT40HC, qty: 2 }],
    });
    await require("../../src/modules/operations/operations_file/operations_file.service").update(c, { id: file.dossierId, patch: { package_count: 121, marks_numbers: "TYPED TODAY" }, actor });
    const { html, said: facts } = await page("FINAL_INVOICE", await invoiced(file));
    expect(facts).toMatchObject({ "Marks & Numbers": "01*20'RF, 02*40'HC", Packages: "121" });
    expect([html.split("Marks &amp; Numbers").length - 1, html.split("02*40").length - 1, /TYPED|CSQU3054383/.test(html)]).toEqual([1, 1, false]);
  }));

  test("no signature covers them, and no list carries them", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", SEA);
    const invoice = await invoiced(file);
    const quotation = await quote({ client_id: file.clientId, dossier_id: file.dossierId });
    await send(quotation);
    for (const [type, id] of [["FINAL_INVOICE", invoice], ["QUOTATION", quotation], ["PROFORMA_ADVANCE", await advanced(file)]]) {
      const { data } = await templates.loadRecord(c, type, id);
      expect(data.shipment).toBeTruthy();
      expect([type, canonical.canonical(type, data)]).toEqual([type, canonical.canonical(type, { ...data, shipment: null })]);
    }
    const lists = [
      (await svc.invoices.listPaged(c, { client_id: file.clientId })).rows, await svc.quotations.list(c, { client_id: file.clientId }), [await svc.quotations.get(c, quotation)],
      (await require("../../src/modules/finance/proforma/proforma.repo").listAdvances(c, { client_id: file.clientId })).rows,
    ];
    for (const rows of lists) {
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.some((r) => "shipment_details_snapshot" in r)).toBe(false);
    }
  }));
});
