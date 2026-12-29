/** The company's own lists on every form: customs regimes, Incoterms, weight units (FIL-01, 16410, 16412). */
"use strict";

const { customsRegime, standardList } = require("@praxis/shared");
const regimes = require("../../src/modules/operations/_shared/customs-regimes");
const repo = require("../../src/modules/operations/shipment_details/shipment_details.repo");
const rules = require("../../src/modules/operations/shipment_details/shipment_details.rules");
const { splitRegime, transitOrderFrom, kilogrammes } = require("../../src/modules/operations/_shared/dossier-prefill");
const { patchFrom } = require("../../src/modules/sales/quote_request/quote_request.answers");
const canonical = require("../../src/services/signatures/canonical");

const row = (kind, code, name_fr, name_en, extra = {}, is_active = true) => ({ kind, code, name_fr, name_en, extra, is_active });
const LIBRARY = [
  row("CUSTOMS_REGIME", "IM4", "Mise à la consommation", "Home Use", { camcis: "IMP", direction: "IMPORT", when_en: "The goods stay.", when_fr: "La marchandise reste." }),
  row("CUSTOMS_REGIME", "IM9", "Enlèvement direct", "Direct Clearance", { camcis: "END" }),
  row("CUSTOMS_REGIME", "ZE9", "Zone franche", "Free Zone Export", { camcis: "ZFE", direction: "EXPORT" }),
  row("CUSTOMS_REGIME", "EX2", "Exportation temporaire", null, {}, false),
];
const LISTS = [
  ...LIBRARY,
  row("INCOTERM", "FOB", "Franco à bord", "Free On Board", { sea_only: true, when_en: "The buyer pays the sea freight.", when_fr: "L'acheteur paie le fret." }),
  row("INCOTERM", "DAT", "Rendu au terminal", "Delivered at Terminal"),
  row("WEIGHT_UNIT", "KG", "kg", "kg", { kg: 1, symbol: "kg" }),
  row("WEIGHT_UNIT", "QTL", "quintal", "quintal", { kg: 100, symbol: "q" }),
];
const written = [{ value: "IM4", label_fr: "x", label_en: "x" }];
const FIELD = { key: "customs_regime", facet_role: "CUSTOMS_REGIME", data_type: "SELECT", options_json: written };
const TERM = { key: "incoterm", facet_role: "INCOTERM", data_type: "SELECT", options_json: written };
const UNIT = { key: "weight_unit", column_name: "weight_unit", facet_role: null, data_type: "SELECT", options_json: written };
const client = (fields, lists = LISTS) => ({
  query: async (sql, [kinds] = []) => ({ rows: /FROM dictionary_ref/.test(sql) ? lists.filter((r) => !Array.isArray(kinds) || kinds.includes(r.kind)) : fields }),
});

describe("how a regime is written (customsRegime)", () => {
  test("the CAMCIS code first, the old one beside it, and the one there is when there is one", () => {
    expect(customsRegime.label("IM4", "IMP", "Home Use")).toBe("IMP (IM4) Home Use");
    expect(customsRegime.label("IM4", null, "Home Use")).toBe("IM4 Home Use");
    expect(customsRegime.label("ZFI", "ZFI", "Free Zone")).toBe("ZFI Free Zone");
    expect(customsRegime.codes("EX8", "EXD")).toBe("EXD (EX8)");
  });

  test("import or export is what the list says, then what the code says, then nothing", () => {
    expect(customsRegime.direction("ZE9", { direction: "EXPORT" })).toBe("EXPORT");
    expect(customsRegime.direction("IM5", null)).toBe("IMPORT");
    expect(customsRegime.direction("ZE9", {})).toBeNull();
  });
});

describe("the company's lists on a file", () => {
  test("every form offers its regimes, whatever list was written in that version of the form", async () => {
    const [field] = await repo.fieldsOf(client([FIELD]), "set-1");
    expect(rules.offeredOptions(field)).toEqual([
      { value: "IM4", label_fr: "IMP (IM4) Mise à la consommation", label_en: "IMP (IM4) Home Use", hint_fr: "La marchandise reste.", hint_en: "The goods stay.", direction: "IMPORT" },
      { value: "IM9", label_fr: "END (IM9) Enlèvement direct", label_en: "END (IM9) Direct Clearance", direction: "IMPORT" },
      { value: "ZE9", label_fr: "ZFE (ZE9) Zone franche", label_en: "ZFE (ZE9) Free Zone Export", direction: "EXPORT" },
    ]);
  });

  test("its Incoterms and its weight units the same way, one it added with the rest", async () => {
    const [term, unit] = await repo.fieldsOf(client([TERM, UNIT]), "set-1");
    expect(rules.offeredOptions(term)).toEqual([
      { value: "FOB", label_fr: "FOB (Franco à bord)", label_en: "FOB (Free On Board)", hint_fr: "L'acheteur paie le fret.", hint_en: "The buyer pays the sea freight.", sea_only: true },
      { value: "DAT", label_fr: "DAT (Rendu au terminal)", label_en: "DAT (Delivered at Terminal)" },
    ]);
    expect(rules.offeredOptions(unit).map((o) => [o.value, o.symbol, o.kg])).toEqual([["KG", "kg", 1], ["QTL", "q", 100]]);
  });

  test("one put away since is not offered, and keeps its name on the files that have it", async () => {
    const [field] = await repo.fieldsOf(client([FIELD]), "set-1");
    expect(rules.offeredOptions(field).map((o) => o.value)).not.toContain("EX2");
    expect(rules.displayValue(field, "EX2", { lang: "fr" })).toBe("EX2 Exportation temporaire");
  });

  test("other fields are left alone, and nothing is asked of the lists for them", async () => {
    const asked = [];
    const other = { key: "bonded", facet_role: null, data_type: "SELECT", options_json: [{ value: "YES" }] };
    const rows = await repo.fieldsOf({ query: async (sql) => { asked.push(sql); return { rows: [other] }; } }, "set-1");
    expect(rows).toEqual([other]);
    expect(asked).toHaveLength(1);
  });

  test("a company with no list yet keeps the form's own", async () => {
    expect(await repo.fieldsOf(client([FIELD, TERM, UNIT], []), "set-1")).toEqual([FIELD, TERM, UNIT]);
  });
});

describe("a weight in a unit the company added", () => {
  test("is written with that unit's symbol", async () => {
    const [unit] = await repo.fieldsOf(client([UNIT]), "set-1");
    const weight = { key: "gross_weight", column_name: "gross_weight", facet_role: "CARGO_WEIGHT", data_type: "NUMBER", label_en: "Weight", label_fr: "Poids", seq: 1 };
    expect(rules.toFacets([weight, unit], { gross_weight: "12", weight_unit: "QTL" }, {}).CARGO_WEIGHT.value).toBe("12 q");
    expect(rules.unitWords([], "TON")).toBe("t");
  });

  test("is converted by what one weighs, and by nothing when nobody said", () => {
    expect(kilogrammes("12", "QTL", "100")).toBe(1200);
    expect(kilogrammes("12", "QTL")).toBeNull();
    expect(kilogrammes("12", "TON")).toBe(12000);
  });

  test("reaches the request in kilograms, and a figure in an unknown unit is not taken for them", () => {
    const patch = (answers) => patchFrom({ estimated_weight: null }, answers).estimated_weight;
    expect(patch({ gross_weight: 12, weight_unit: "QTL", weight_unit_kg: 100 })).toBe(1200);
    expect(patch({ gross_weight: 12 })).toBe(12);
    expect(patch({ gross_weight: 12, weight_unit: "QTL" })).toBeUndefined();
  });
});

describe("what a list refuses (standardList)", () => {
  const said = (v) => (standardList.create.safeParse({ name_fr: "Nom", ...v }).error?.issues || []).map((i) => i.message);

  test.each([
    [{ kind: "CUSTOMS_REGIME", code: "IM5", extra: { camcis: "A-1" } }, "A CAMCIS code has 2 to 10 letters and digits."],
    [{ kind: "CUSTOMS_REGIME", code: "IM5", extra: { direction: "SIDEWAYS" } }, "A customs regime is an import, an export, or neither."],
    [{ kind: "CONTAINER_TYPE", code: "X", extra: { size: "50" } }, "A container type needs a TEU greater than 0."],
    [{ kind: "INCOTERM", code: "TBD" }, "An Incoterm code has 3 letters, like FOB."],
    [{ kind: "INCOTERM", code: "FOB2" }, "An Incoterm code has 3 letters, like FOB."],
    [{ kind: "WEIGHT_UNIT", code: "QTL", extra: { symbol: "q" } }, "Say what one weighs in kilograms, more than 0."],
    [{ kind: "WEIGHT_UNIT", code: "QTL", extra: { kg: 100 } }, "Say how the unit is written after a figure, in 12 characters at most."],
  ])("%j", (value, message) => expect(said(value)).toEqual([message]));

  test("and takes what is whole", () => {
    expect(said({ kind: "CUSTOMS_REGIME", code: "IM5" })).toEqual([]);
    expect(said({ kind: "INCOTERM", code: "DAT" })).toEqual([]);
    expect(said({ kind: "WEIGHT_UNIT", code: "QTL", extra: { kg: 100, symbol: "q" } })).toEqual([]);
  });
});

describe("carried to the transit order", () => {
  test("a regime added to the list is a regime of the order, not something typed by hand", () => {
    expect(splitRegime("im9", regimes.codes(LIBRARY))).toEqual({ customs_regime: "IM9" });
    expect(splitRegime("S130", regimes.codes(LIBRARY))).toEqual({ customs_regime_other: "S130" });
  });

  test("the way the goods go is what the list says of the regime", () => {
    const from = (customs_regime) => transitOrderFrom({ customs_regime }, {}, LIBRARY).body.service_direction;
    expect(from("IM4")).toBe("IMPORT");
    // Its code says nothing: only the list knows.
    expect(from("ZE9")).toBe("EXPORT");
  });

  test("only the one asked for prints, with its own name, one put away included", () => {
    expect(regimes.forPrint(LIBRARY, "IM4")).toEqual({ regime_code: "IM4", regime_words: { camcis: "IMP", fr: "Mise à la consommation", en: "Home Use" } });
    expect(regimes.forPrint(LIBRARY, "EX2")).toEqual({ regime_code: "EX2", regime_words: { camcis: null, fr: "Exportation temporaire", en: "Exportation temporaire" } });
    expect(regimes.forPrint([], "IM4")).toEqual({ regime_code: "IM4", regime_words: null });
    expect(regimes.forPrint(LIBRARY, null)).toEqual({ regime_code: null, regime_words: null });
  });

  test("a code the company does not have is refused with the list", () => {
    expect(() => regimes.assertOffered(LIBRARY, "IM5")).toThrow("Choose a customs regime from the list: IM4, IM9, ZE9.");
    expect(() => regimes.assertOffered(LIBRARY, "IM9")).not.toThrow();
    expect(() => regimes.assertOffered(LIBRARY, null)).not.toThrow();
  });
});

describe("a signature on an order, before and after 16410", () => {
  const sample = require("../../src/services/documents/templates/transit-order-document").sampleData;
  const base = Object.fromEntries(Object.entries(sample).filter(([k]) => !k.startsWith("regime")));
  const paper = (regime) => ({ ...base, party_ref: "card-1", ...regime });
  /** The list as 16410 writes it on an order that was already signed. */
  const LIST = [{ code: "IM4", label: { fr: "Mise à la consommation", en: "Home Use" } }, { code: "EX2", label: { fr: "Exportation temporaire", en: "Temporary Export" } }];
  const printedThen = { regimes: LIST.map((r) => ({ ...r, on: r.code === "IM4" })) };
  const stands = (signed, now) => {
    const { payload, hash, version } = canonical.build("TRANSIT_ORDER", signed);
    return canonical.stands({ doc_type: "TRANSIT_ORDER", content_payload: payload, content_hash: hash, payload_version: version }, now);
  };

  test("one signed with the whole list still reads as the document that was signed, whatever the list says now", () => {
    expect(stands(paper(printedThen), paper(regimes.forPrint(LIBRARY, "IM4", LIST)))).toBe(true);
  });

  test("and one whose regime was changed after does not", () => {
    expect(stands(paper(printedThen), paper(regimes.forPrint(LIBRARY, "EX2", LIST)))).toBe(false);
  });

  test("one signed since attests to its regime, and not to how the list names it", () => {
    const signed = paper(regimes.forPrint(LIBRARY, "IM4"));
    const reworded = [row("CUSTOMS_REGIME", "IM4", "Consommation", "Consumption", { camcis: "IMX" })];
    expect(stands(signed, paper(regimes.forPrint(reworded, "IM4")))).toBe(true);
    expect(stands(signed, paper(regimes.forPrint(LIBRARY, "IM9")))).toBe(false);
  });
});
