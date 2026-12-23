"use strict";

/**
 * How a typed port or airport is matched (PRT-02), against the real library.
 *
 * The rows come out of the migration every tenant runs (15741), so a name that
 * stops being found here stops being found on the website. The SQL half of the
 * search only narrows the list for this ranking; it is held by
 * geo-place-search.test.js.
 */

const fs = require("fs");
const path = require("path");
const { placeSearch } = require("@praxis/shared");

const { rank, fold, isExact, codeOf } = placeSearch;
const read = (f) =>
  fs.readFileSync(path.join(__dirname, "../../migrations/tenant", f), "utf8");

const KEYS = [
  "query_key",
  "name",
  "official_name",
  "city",
  "country",
  "kind",
  "unlocode",
  "iata",
  "icao",
  "latitude",
  "longitude",
  "traffic_rank",
  "other_names",
];
const library = [
  ...read("15741_port_airport_library.sql").matchAll(/^\((.*)\)[,;]$/gm),
].map(([, line]) => {
  const values = [...line.matchAll(/'((?:[^']|'')*)'|NULL|-?[\d.]+/g)].map(
    (m) =>
      m[1] !== undefined
        ? m[1].replace(/''/g, "'")
        : m[0] === "NULL"
          ? null
          : Number(m[0]),
  );
  const row = Object.fromEntries(KEYS.map((k, i) => [k, values[i]]));
  return {
    ...row,
    other_names: row.other_names ? row.other_names.split("|") : [],
  };
});
const sea = library.filter((p) => p.kind === "SEAPORT");
const air = library.filter((p) => p.kind === "AIRPORT");
const first = (text, list) => codeOf(rank(text, list)[0]);

describe("the library", () => {
  test("holds the world's ports and airports, once each", () => {
    expect(sea.length).toBeGreaterThan(3500);
    expect(air.length).toBeGreaterThan(3900);
    expect(new Set(library.map((p) => p.query_key)).size).toBe(library.length);
    const codes = sea.filter((p) => p.unlocode).map((p) => p.unlocode);
    expect(new Set(codes).size).toBe(codes.length);
    const iata = air.map((p) => p.iata).filter(Boolean);
    expect(new Set(iata).size).toBe(iata.length);
  });

  test("every row is complete enough to show and to plot", () => {
    for (const p of library) {
      expect(p.name).toBeTruthy();
      expect(p.country).toMatch(/^[A-Z]{2}$/);
      expect(Math.abs(p.latitude)).toBeLessThanOrEqual(90);
      expect(Math.abs(p.longitude)).toBeLessThanOrEqual(180);
      if (p.unlocode) expect(p.unlocode).toMatch(/^[A-Z]{2}[A-Z0-9]{3}$/);
    }
    // One is flown to and has no IATA code yet.
    expect(
      air.filter((p) => !/^[A-Z]{3}$/.test(p.iata)).map((p) => p.city),
    ).toEqual(["Amdjarass"]);
  });
});

describe("the right place comes first", () => {
  test.each([
    ["Charles de Gaulle", "CDG"],
    ["Roissy", "CDG"],
    ["CDG", "CDG"],
    ["paris roissy", "CDG"],
    ["duala", "DLA"],
    ["Nsimalen", "NSI"],
    ["Pekin", "PEK"],
    ["londres heathrow", "LHR"],
    ["Genève", "GVA"],
    ["ndjamena", "NDJ"],
    ["N'Djaména", "NDJ"],
    ["heatrow", "LHR"],
  ])("an airport field: %s → %s", (text, code) =>
    expect(first(text, air)).toBe(code),
  );

  test.each([
    ["Anvers", "BEANR"],
    ["Antwerpen", "BEANR"],
    ["duala", "CMDLA"],
    ["CMDLA", "CMDLA"],
    ["cm dla", "CMDLA"],
    ["Port Autonome de Douala", "CMDLA"],
    ["douala cameroun", "CMDLA"],
    ["roterdam", "NLRTM"],
    ["rotterd", "NLRTM"],
    ["lehavre", "FRLEH"],
    ["portgentil", "GAPOG"],
    ["gentil port", "GAPOG"],
    ["kirbi", "CMKBI"],
    ["saigon", "VNSGN"],
    ["genes", "ITGOA"],
    ["bombay", "INBOM"],
    ["JNPT", "INNSA"],
    ["st petersbourg", "RULED"],
    ["singapoure", "SGSIN"],
    ["port harcort", "NGPHC"],
    ["canton", "CNCAN"],
    ["pointe noire", "CGPNR"],
    ["puerto plata", "DOPOP"],
    ["Lomé", "TGLFW"],
  ])("a seaport field: %s → %s", (text, code) =>
    expect(first(text, sea)).toBe(code),
  );

  test.each([
    ["port tampa bay", "USTPA"],
    ["arrecife de lanzarote", "ESACE"],
    ["whyalla south australia", "AUWYA"],
  ])("a word its names do not hold: %s → %s", (text, code) =>
    expect(first(text, sea)).toBe(code),
  );

  test("a country alone gives its ports, the busiest first", () => {
    expect(rank("cameroun", sea, { limit: 3 }).map((p) => p.unlocode)).toEqual([
      "CMDLA",
      "CMKBI",
      "CMLIM",
    ]);
  });
});

/**
 * PRT-06. Ports and airports as other people's lists print them. The rule for
 * letting a visitor pick only from the library is 98% overall and every one in
 * Cameroon and CEMAC, so that is the line this holds.
 */
describe("as other people write them", () => {
  const { rows } = require("../fixtures/ports-as-others-write-them.json");
  const missed = rows.filter(
    ([, kind, typed, code]) =>
      !rank(typed, kind === "S" ? sea : air, { limit: 5 }).some(
        (p) => codeOf(p) === code || p.name === code,
      ),
  );

  test("98% are in the first five", () => {
    expect(rows.length).toBeGreaterThan(500);
    expect(
      missed
        .slice(0, 20)
        .concat(missed.length > rows.length * 0.02 ? ["too many"] : []),
    ).not.toContain("too many");
  });

  test("all of Cameroon and CEMAC", () => {
    expect(
      missed.filter(([country]) =>
        ["CM", "GA", "CG", "TD", "CF", "GQ"].includes(country),
      ),
    ).toEqual([]);
  });
});

describe("the ladder", () => {
  const p = (name, over = {}) => ({
    geo_place_id: name,
    name,
    kind: "SEAPORT",
    country: "CM",
    traffic_rank: 0,
    other_names: [],
    ...over,
  });
  const names = (text, list) => rank(text, list).map((x) => x.name);

  test("exact code, exact name, starts with, other name inside, close spelling", () => {
    const list = [
      p("Abclo"),
      p("Port of Xabc", { other_names: ["Xabc abd"] }),
      p("Abcde"),
      p("Abc"),
      p("Elsewhere", { unlocode: "CMABC", iata: "ABC" }),
    ];
    expect(names("abc", list).slice(0, 3)).toEqual([
      "Elsewhere",
      "Abc",
      "Abcde",
    ]);
  });

  test("busier first inside a step, and never above a better step", () => {
    expect(
      names("santa", [
        p("Santa Rosa", { traffic_rank: 5 }),
        p("Santa Marta", { traffic_rank: 60 }),
      ]),
    ).toEqual(["Santa Marta", "Santa Rosa"]);
    expect(
      names("tema", [
        p("Temara", { traffic_rank: 100 }),
        p("Tema", { traffic_rank: 1 }),
      ])[0],
    ).toBe("Tema");
  });

  test("a namesake says its country and still answers to its own name", () => {
    expect(isExact("tripoli", p("Tripoli, Lebanon"))).toBe(true);
    expect(isExact("boma", p("Boma (CDBOA)"))).toBe(true);
  });

  test("a guess is left out once the place itself is found", () => {
    expect(names("douala", [p("Douala"), p("Doula")])).toEqual(["Douala"]);
    expect(names("dovala", [p("Douala"), p("Kribi")])).toEqual(["Douala"]);
  });

  test("most of the words, only when nothing answers them all, and never on a word half the map shares", () => {
    const list = [p("Tampa"), p("Tampa Bay"), p("Grand Bay")];
    expect(names("tampa bay", list)).toEqual(["Tampa Bay"]);
    expect(names("tampa harbor cove", list)).toEqual(["Tampa", "Tampa Bay"]);
    expect(names("grand bahama", [p("Grand Lahou")])).toEqual([]);
  });

  test("three letters are a start, never a slip", () =>
    expect(names("oha", [p("Doha")])).toEqual([]));

  test("nothing typed, or nothing but marks, finds nothing", () => {
    expect(rank("", sea)).toEqual([]);
    expect(rank(" - % ", sea)).toEqual([]);
  });
});

describe("one folding, in the browser and in the database", () => {
  test("accents, case, apostrophes and the letters that have no accent to take off", () => {
    expect(fold("  N’Djaména / Île-d'Yeu ")).toBe("ndjamena ile dyeu");
    expect(fold("Łódź Ærø Straße İzmir Đà Nẵng")).toBe(
      "lodz aero strasse izmir da nang",
    );
  });

  test("the trigger of 15740 maps the same letters", () => {
    const sql = read("15740_geo_place_library_columns.sql");
    const [, from, to] = /'(øł[^\n]*)', '([a-z]+)'\),/.exec(sql);
    const letters = [...from.replace(/''/g, "'")];
    letters.forEach((c, i) => expect([c, to[i] || ""]).toEqual([c, fold(c)]));
    for (const m of sql.matchAll(/'(.)', '([a-z]{2})'\)/g))
      expect(fold(m[1])).toBe(m[2]);
  });
});
