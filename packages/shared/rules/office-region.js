"use strict";
/**
 * Which of a company's offices a client asks for, said as a region of the world
 * and never as a town or a country (owner decision, 27/12/2026).
 *
 * A company with entities in more than one region lets a signed-in client say
 * which one should answer: "CEMAC Office", "European Office", "Asian Office" for
 * an entity in Qatar. An office is not a setting anybody fills in: it follows
 * from the country of each Corporate Entity, so a company that opens one in a
 * new region offers it that day.
 *
 * Every country of data/countries.js has one region, written out below, so a
 * country added there without a region here fails tests/unit/office-region.test.js
 * instead of being a company no client can choose. Where a country could go two
 * ways: the overseas territories follow the map, not the flag; Central America
 * and the Caribbean are North America; Türkiye and the Caucasus are Asia, with
 * the Gulf and the Middle East; Cyprus is in the EU, so Europe.
 */
const { CEMAC, EU } = require("../data/countries");

/** In the order a client reads them. */
const REGIONS = Object.freeze(["CEMAC", "EUROPE", "AFRICA", "ASIA", "NORTH_AMERICA", "SOUTH_AMERICA", "OCEANIA"]);

/** What a request keeps when the client was asked, and left the choice to the team. */
const TEAM = "TEAM";

const NAMES = {
  CEMAC: { en: "CEMAC Office", fr: "Bureau CEMAC" },
  EUROPE: { en: "European Office", fr: "Bureau européen" },
  AFRICA: { en: "African Office", fr: "Bureau africain" },
  ASIA: { en: "Asian Office", fr: "Bureau asiatique" },
  NORTH_AMERICA: { en: "North American Office", fr: "Bureau nord-américain" },
  SOUTH_AMERICA: { en: "South American Office", fr: "Bureau sud-américain" },
  OCEANIA: { en: "Oceania Office", fr: "Bureau océanien" },
};

const codes = (list) => list.trim().split(/\s+/);

const COUNTRIES_IN = {
  CEMAC,
  EUROPE: [...EU, ...codes("AD AL AX BA BY CH FO GB GG GI IM IS JE LI MC MD ME MK NO RS RU SJ SM UA VA")],
  AFRICA: codes(`
    AO BF BI BJ BW CD CI CV DJ DZ EG EH ER ET GH GM GN GW IO KE KM LR LS LY MA MG ML MR MU MW MZ
    NA NE NG RE RW SC SD SH SL SN SO SS ST SZ TF TG TN TZ UG YT ZA ZM ZW`),
  ASIA: codes(`
    AE AF AM AZ BD BH BN BT CN GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY
    NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE`),
  NORTH_AMERICA: codes(`
    AG AI AW BB BL BM BQ BS BZ CA CR CU CW DM DO GD GL GP GT HN HT JM KN KY LC MF MQ MS MX NI PA PM
    PR SV SX TC TT US VC VG VI`),
  SOUTH_AMERICA: codes("AR BO BR BV CL CO EC FK GF GS GY PE PY SR UY VE"),
  OCEANIA: codes(`
    AQ AS AU CC CK CX FJ FM GU HM KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV UM VU WF WS`),
};

const REGION_OF = new Map(REGIONS.flatMap((region) => COUNTRIES_IN[region].map((code) => [code, region])));

/** The region a country is in, or null for a code nobody knows. */
const regionOf = (countryCode) => REGION_OF.get(String(countryCode || "").trim().toUpperCase()) || null;

/** "European Office", « Bureau européen ». "" for what is not a region, TEAM included. */
const nameOf = (region, lang) => (NAMES[region] ? NAMES[region][lang === "fr" ? "fr" : "en"] : "");

/**
 * The offices a client chooses from, given the company's ACTIVE entities in the
 * order they are preferred in. One office per region, answered by the first
 * entity of it. Nothing when they are all in one region: there is no choice, so
 * nobody is asked.
 */
function officesOf(entities) {
  const first = new Map();
  for (const e of entities || []) {
    const region = regionOf(e.country_code);
    if (region && !first.has(region)) first.set(region, e.entity_id);
  }
  if (first.size < 2) return [];
  return REGIONS.filter((region) => first.has(region)).map((region) => ({
    region,
    name_en: nameOf(region, "en"),
    name_fr: nameOf(region, "fr"),
    entity_id: first.get(region),
  }));
}

exports.REGIONS = REGIONS;
exports.TEAM = TEAM;
exports.COUNTRIES_IN = COUNTRIES_IN;
exports.regionOf = regionOf;
exports.nameOf = nameOf;
exports.officesOf = officesOf;
