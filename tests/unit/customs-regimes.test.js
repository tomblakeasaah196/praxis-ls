/** FIL-01: one list of customs regimes for every service, carried to the transit order with its own name. */
"use strict";

const regimes = require("../../src/modules/operations/_shared/customs-regimes");
const repo = require("../../src/modules/operations/shipment_details/shipment_details.repo");
const rules = require("../../src/modules/operations/shipment_details/shipment_details.rules");
const { splitRegime } = require("../../src/modules/operations/_shared/dossier-prefill");

const LIBRARY = [
  { code: "IM4", name_fr: "Mise à la consommation", name_en: "Home Use", is_active: true },
  { code: "IM9", name_fr: "Autres régimes d'importation", name_en: "Other Import Procedures", is_active: true },
  { code: "EX2", name_fr: "Exportation temporaire", name_en: null, is_active: false },
];
const FIELD = { key: "customs_regime", facet_role: "CUSTOMS_REGIME", data_type: "SELECT", options_json: [{ value: "IM4", label_fr: "x", label_en: "x" }] };
const client = (fields, library = LIBRARY) => ({
  query: async (sql) => ({ rows: /FROM dictionary_ref/.test(sql) ? library : fields }),
});

describe("the company's list on a file", () => {
  test("every form offers it, whatever list was written in that version of the form", async () => {
    const [field] = await repo.fieldsOf(client([FIELD]), "set-1");
    expect(rules.offeredOptions(field)).toEqual([
      { value: "IM4", label_fr: "IM4 (Mise à la consommation)", label_en: "IM4 (Home Use)" },
      { value: "IM9", label_fr: "IM9 (Autres régimes d'importation)", label_en: "IM9 (Other Import Procedures)" },
    ]);
  });

  test("one put away since is not offered, and keeps its name on the files that have it", async () => {
    const [field] = await repo.fieldsOf(client([FIELD]), "set-1");
    expect(rules.offeredOptions(field).map((o) => o.value)).not.toContain("EX2");
    expect(rules.displayValue(field, "EX2", { lang: "fr" })).toBe("EX2 (Exportation temporaire)");
  });

  test("other fields are left alone, and nothing is asked of the library for them", async () => {
    const asked = [];
    const other = { key: "bonded", facet_role: null, data_type: "SELECT", options_json: [{ value: "YES" }] };
    const rows = await repo.fieldsOf({ query: async (sql) => { asked.push(sql); return { rows: [other] }; } }, "set-1");
    expect(rows).toEqual([other]);
    expect(asked).toHaveLength(1);
  });

  test("a company with no list yet keeps the form's own", async () => {
    expect(await repo.fieldsOf(client([FIELD], []), "set-1")).toEqual([FIELD]);
  });
});

describe("carried to the transit order", () => {
  test("a regime added to the list is a regime of the order, not something typed by hand", () => {
    expect(splitRegime("im9", regimes.codes(LIBRARY))).toEqual({ customs_regime: "IM9" });
    expect(splitRegime("S130", regimes.codes(LIBRARY))).toEqual({ customs_regime_other: "S130" });
  });

  test("it prints with its own name; one put away prints only where it was asked for", () => {
    expect(regimes.forPrint(LIBRARY, "IM9")).toEqual([
      { code: "IM4", label: { fr: "Mise à la consommation", en: "Home Use" }, on: false },
      { code: "IM9", label: { fr: "Autres régimes d'importation", en: "Other Import Procedures" }, on: true },
    ]);
    expect(regimes.forPrint(LIBRARY, "EX2").find((r) => r.on)).toEqual({ code: "EX2", label: { fr: "Exportation temporaire", en: "Exportation temporaire" }, on: true });
    expect(regimes.forPrint([], "IM4")).toEqual([{ code: "IM4", label: null, on: true }]);
  });

  test("a code the company does not have is refused with the list", () => {
    expect(() => regimes.assertOffered(LIBRARY, "IM5")).toThrow("Choose a customs regime from the list: IM4, IM9.");
    expect(() => regimes.assertOffered(LIBRARY, "IM9")).not.toThrow();
    expect(() => regimes.assertOffered(LIBRARY, null)).not.toThrow();
  });
});
