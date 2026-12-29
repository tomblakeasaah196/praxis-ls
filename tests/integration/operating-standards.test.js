"use strict";

/**
 * Operating Standards against the real schema (owner, 29/12/2026): the lists we
 * ship are there, every service's form offers them, and one a company adds is
 * used wherever ours were: on the file, in kilograms, and in what is quoted.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const at = (p) => require(`../../src/modules/${p}`);

d("operating standards (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one } = bench;
  const actor = { user_id: null };
  let c;
  let dictionary;
  let details;

  beforeAll(async () => {
    ({ c } = await bench.open());
    dictionary = at("master/financial_dictionary/financial_dictionary.service");
    details = at("operations/shipment_details/shipment_details.repo");
  }, 60000);
  afterAll(bench.close);

  const codes = async (kind) => (await dictionary.listStandards(c, { kind })).map((r) => r.code);
  const add = (data) => dictionary.createRef(c, { data, actor });
  /** The choices of one question, on every form in use that asks it. */
  async function offered(where) {
    const { rows: sets } = await c.query(
      `SELECT DISTINCT s.service_type_field_set_id AS id FROM service_type_field_set s
         JOIN service_type_field f USING (service_type_field_set_id)
        WHERE s.is_active AND f.is_active AND f.data_type = 'SELECT' AND ${where}`,
    );
    const out = [];
    for (const { id } of sets) {
      for (const f of await details.fieldsOf(c, id)) {
        if (where.includes(`'${f.facet_role}'`) || where.includes(`'${f.column_name}'`)) out.push(f.options_json.filter((o) => !o.retired).map((o) => o.value));
      }
    }
    return out;
  }

  test("ships the 14 regimes, the 11 Incoterms and the 3 weight units, and says when to use each regime", async () => {
    expect(await codes("CUSTOMS_REGIME")).toEqual(expect.arrayContaining(["IM4", "IM5", "IM6", "IM7", "IM8", "IM9", "EX1", "EX2", "EX3", "EX8", "LO1", "LO4", "ZE9", "ZI9"]));
    expect(await codes("INCOTERM")).toEqual(expect.arrayContaining(["EXW", "FCA", "FAS", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"]));
    expect(await codes("WEIGHT_UNIT")).toEqual(expect.arrayContaining(["KG", "TON", "LB"]));
    for (const r of await dictionary.listStandards(c, { kind: "CUSTOMS_REGIME" })) {
      if (r.is_system) expect([r.code, !!r.extra.camcis, !!r.extra.direction, !!r.extra.when_en, !!r.extra.when_fr]).toEqual([r.code, true, true, true, true]);
    }
  });

  test("a value added once is offered by every form that asks, and one put away by none", isolated(async () => {
    await add({ kind: "INCOTERM", code: "DAT", name_fr: "Rendu au terminal", name_en: "Delivered at Terminal" });
    await add({ kind: "WEIGHT_UNIT", code: "QTL", name_fr: "quintal", extra: { kg: 100, symbol: "q" } });
    const { ref_id: fob } = await one("SELECT ref_id FROM dictionary_ref WHERE kind = 'INCOTERM' AND code = 'FOB'");
    await dictionary.updateRef(c, { id: fob, patch: { is_active: false }, actor });

    const terms = await offered("f.facet_role = 'INCOTERM'");
    expect(terms.length).toBeGreaterThan(3);
    for (const list of terms) {
      expect(list).toContain("DAT");
      expect(list).not.toContain("FOB");
    }
    const units = await offered("f.column_name = 'weight_unit'");
    expect(units.length).toBeGreaterThan(3);
    for (const list of units) expect(list).toEqual(expect.arrayContaining(["KG", "TON", "LB", "QTL"]));
    const regimes = await offered("f.facet_role = 'CUSTOMS_REGIME'");
    expect(regimes.length).toBeGreaterThan(3);
    for (const list of regimes) expect(list).toEqual(expect.arrayContaining(["IM4", "EX1", "ZE9"]));

    // Put away, it is not quoted by any service either.
    const services = await at("sales/quote_request/quote_request.repo").quoteServices(c);
    expect(services.some((s) => (s.incoterms || []).includes("CIF"))).toBe(true);
    expect(services.some((s) => (s.incoterms || []).includes("FOB"))).toBe(false);
  }));

  test("a file weighed in a unit the company added is read in kilograms everywhere", isolated(async () => {
    const { REGISTRY } = at("site/site_content/site_content.metrics");
    const tonnes = () => REGISTRY.get("dossiers.tonnage_total").resolve(c);
    const before = await tonnes();
    await add({ kind: "WEIGHT_UNIT", code: "QTL", name_fr: "quintal", extra: { kg: 100, symbol: "q" } });
    const { dossierId } = await bench.newFile("SEA_FREIGHT_IMPORT", { gross_weight: 120, weight_unit: "QTL", commodity: "Rice", status: "COMPLETED" });

    const { dossier: note } = await at("operations/delivery_note/delivery_note.repo").dossierForPrefill(c, dossierId);
    expect([note.weight_unit, Number(note.weight_unit_kg)]).toEqual(["QTL", 100]);
    expect(at("operations/_shared/dossier-prefill").kilogrammes(note.gross_weight, note.weight_unit, note.weight_unit_kg)).toBe(12000);
    expect(await tonnes()).toBe(before + 12);
  }));
});
