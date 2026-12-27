"use strict";
/**
 * The offices a client of the portal chooses from, by region (owner decision,
 * 27/12/2026). Every country has exactly one region, so a company opened
 * anywhere is an office somebody can choose.
 */
const { officeRegion, countries } = require("@praxis/shared");

const entity = (entity_id, country_code) => ({ entity_id, country_code });

test("every country has a region, and only one", () => {
  expect(countries.COUNTRIES.filter((c) => !officeRegion.regionOf(c.code)).map((c) => c.name)).toEqual([]);
  const placed = officeRegion.REGIONS.flatMap((r) => officeRegion.COUNTRIES_IN[r]);
  expect(placed.filter((code, i) => placed.indexOf(code) !== i)).toEqual([]);
  expect(placed.filter((code) => !countries.byCode(code))).toEqual([]);
});

test.each([
  ["CM", "CEMAC"], ["ga", "CEMAC"], ["NG", "AFRICA"], ["CD", "AFRICA"], ["EG", "AFRICA"],
  ["FR", "EUROPE"], ["GB", "EUROPE"], ["CY", "EUROPE"], ["QA", "ASIA"], ["AE", "ASIA"], ["CN", "ASIA"], ["TR", "ASIA"],
  ["US", "NORTH_AMERICA"], ["PA", "NORTH_AMERICA"], ["BR", "SOUTH_AMERICA"], ["GF", "SOUTH_AMERICA"], ["AU", "OCEANIA"],
])("%s is in %s", (code, region) => {
  expect(officeRegion.regionOf(code)).toBe(region);
});

test("a country nobody knows has no region", () => {
  for (const code of ["ZZ", "", null, undefined]) expect(officeRegion.regionOf(code)).toBeNull();
});

test("each region is named in English and in French, and never as a country", () => {
  expect(officeRegion.REGIONS.map((r) => [officeRegion.nameOf(r, "en"), officeRegion.nameOf(r, "fr")])).toEqual([
    ["CEMAC Office", "Bureau CEMAC"],
    ["European Office", "Bureau européen"],
    ["African Office", "Bureau africain"],
    ["Asian Office", "Bureau asiatique"],
    ["North American Office", "Bureau nord-américain"],
    ["South American Office", "Bureau sud-américain"],
    ["Oceania Office", "Bureau océanien"],
  ]);
  expect(officeRegion.nameOf(officeRegion.TEAM, "en")).toBe("");
  expect(officeRegion.nameOf(null, "fr")).toBe("");
});

test("one office per region, answered by the first company of it", () => {
  const offered = officeRegion.officesOf([entity("a", "FR"), entity("b", "CM"), entity("c", "DE"), entity("d", "GA")]);
  expect(offered.map((o) => [o.region, o.entity_id])).toEqual([["CEMAC", "b"], ["EUROPE", "a"]]);
});

test("no choice when the companies are in one region, or there is one company", () => {
  expect(officeRegion.officesOf([entity("a", "CM"), entity("b", "GA")])).toEqual([]);
  expect(officeRegion.officesOf([entity("a", "FR")])).toEqual([]);
  expect(officeRegion.officesOf([entity("a", "FR"), entity("b", "ZZ")])).toEqual([]);
  expect(officeRegion.officesOf([])).toEqual([]);
});
