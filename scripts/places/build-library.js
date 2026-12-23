#!/usr/bin/env node
/**
 * Builds the port and airport library (PRT-01) from downloaded open data.
 *
 *   node scripts/places/build-library.js <folder of downloads> [--check] [--out <file>]
 *
 * Offline: it reads files, it never opens a connection. `doc/VERIFIED_PLACES.md`
 * names each source, its licence and the date it was taken. The downloads stay
 * OUTSIDE the repository; only what this writes, the generated migration, is
 * committed.
 *
 *   wpi/ports.csv               World Port Index (Pub 150), US government, public domain
 *   ourairports/airports.csv    OurAirports, public domain
 *   ourairports/countries.csv
 *   wikidata/*.csv              Wikidata query results, CC0: codes, coordinates, names
 *   scripts/places/extra-places.json   what those three miss, researched by hand
 *
 * UN/LOCODE's own table is NOT an input. Its site allows personal use only and
 * says nothing clear about redistribution, so the codes here are the ones the
 * World Port Index and Wikidata publish under terms that allow it. With
 * `--check`, a copy placed at unlocode/code-list.csv is read to REPORT codes
 * that disagree with it; nothing from it reaches the output.
 *
 * WHAT IS KEPT. Seaports with any sign of cargo work (a berth, a crane, a
 * terminal, stevedores), not fishing, ferry or naval harbours. Airports with an
 * IATA code that are large, or have a scheduled service, or are listed by hand
 * as cargo airports, and the open town airports `openTo` describes. No heliport, seaplane base, closed field or airstrip.
 *
 * AN EXISTING ROW KEEPS ITS NAME AND KEY. A file stores a port by its name, so
 * the 0478 and 0675 rows are recognised here and only gain what they lack.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { fold, distance } = require("../../packages/shared/rules/place-search");
const { normalise } = require("../../src/modules/operations/geo_place/geo_place.repo");

const ROOT = path.resolve(__dirname, "..", "..");
const args = process.argv.slice(2);
const DIR = args.find((a) => !a.startsWith("--"));
const CHECK = args.includes("--check");
const OUT = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
if (!DIR) {
  console.error("Usage: node scripts/places/build-library.js <folder of downloads> [--check] [--out <file>]");
  process.exit(2);
}

/* ── reading ────────────────────────────────────────────────────────────── */

function parseCsv(text) {
  let t = text;
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  const rows = [];
  let row = [];
  let f = "";
  let quoted = false;
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (quoted) {
      if (c !== '"') f += c;
      else if (t[i + 1] === '"') { f += '"'; i += 1; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(f); f = ""; } else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; } else if (c !== "\r") f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift();
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((k, i) => [k, r[i] || ""])));
}
const read = (f) => parseCsv(fs.readFileSync(path.join(DIR, f), "utf8"));
const qid = (uri) => uri.split("/").pop();
const point = (wkt) => {
  const m = /Point\(([-\d.eE]+) ([-\d.eE]+)\)/.exec(wkt || "");
  return m ? { lat: Number(m[2]), lon: Number(m[1]) } : null;
};
const km = (a, b) => {
  const r = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(x)));
};
const num = (v) => Math.round(Number(v) * 1e4) / 1e4;
const group = (list, key) => {
  const m = new Map();
  for (const x of list) {
    const k = key(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
};

/* ── countries: the World Port Index writes them in words ───────────────── */

const COUNTRY = new Map(read("ourairports/countries.csv").map((c) => [c.name, c.code]));
Object.entries({
  "The Bahamas": "BS", "Saint Vincent and the Grenadines (Windward Islands)": "VC", Curacao: "CW", "Falkland Islands (Islas Malvinas)": "FK",
  "South Georgia and South Sandwich Islands": "GS", Svalbard: "SJ", "Western Sahara": "EH", "The Gambia": "GM", "Cabo Verde": "CV", "Cote D'Ivoire": "CI",
  "Sao Tome and Principe": "ST", "Congo (Brazzaville)": "CG", "Congo (Kinshasa)": "CD", "Saint Helena, Ascension, and Tristan da Cunha": "SH", Reunion: "RE",
  Burma: "MM", "Federated States of Micronesia": "FM", "Midway Islands": "UM", "Johnson Atoll": "UM", "Wake Island": "UM",
}).forEach(([k, v]) => COUNTRY.set(k, v));
const inEnglish = new Intl.DisplayNames(["en"], { type: "region" });

/* ── names ──────────────────────────────────────────────────────────────── */

const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{Zs}\p{M}´`]+$/u;
/** A name worth finding a place by: Latin letters, not a code, not a sentence. */
function usable(name) {
  const s = String(name || "").trim();
  return s.length >= 3 && s.length <= 60 && LATIN.test(s) && !/[\d,;:]|naval|shipyard|satama|a[ée]rodrome de france|\b(canton|cant[óo]n|kanton|district|distrito|distretto|stadtbezirk|stadtteil) |\(aoc\)/i.test(s) && /\p{L}{2}/u.test(s) && s.split(/\s+/).length <= 7;
}
/** "NAME, OF, WORDS" → as people write it; mixed case is left alone. */
const tidy = (s) => String(s || "").replace(/\s+/g, " ").replace(/\s*[/]\s*/g, " / ").trim();

/** The other names, once each, without the ones the place already goes by. */
function otherNames(place, candidates, max = 14) {
  const seen = new Set([place.name, place.official_name, place.city, place.iata, place.icao, place.unlocode].filter(Boolean).map(fold));
  const out = [];
  for (const raw of candidates) {
    const s = tidy(raw);
    if (!usable(s)) continue;
    const k = fold(s);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length === max) break;
  }
  return out;
}

/* ── Wikidata, by item and by code ──────────────────────────────────────── */

const links = new Map();
for (const f of ["sl_iata", "sl_locode", "sl_port"]) for (const r of read(`wikidata/${f}.csv`)) links.set(qid(r.i), Number(r.n));
const linksOf = (id) => links.get(id) || 0;

const coordOf = new Map();
for (const r of read("wikidata/locode_coord.csv")) if (!coordOf.has(qid(r.i))) coordOf.set(qid(r.i), point(r.coord));
const itemsOfCode = new Map();
for (const r of read("wikidata/locode_plain.csv")) {
  const c = r.code.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}[A-Z0-9]{3}$/.test(c)) continue;
  if (!itemsOfCode.has(c)) itemsOfCode.set(c, []);
  itemsOfCode.get(c).push(qid(r.i));
}
/** Labels first, English and French ahead of the rest, then the "also known as" lists. */
const LANGS = ["en", "fr", "mul", "nl", "de", "es", "it", "pt", "tr", "pl", "sv", "da", "nb", "fi", "ro", "hr", "ca"];
const namesOfItem = new Map();
for (const f of fs.readdirSync(path.join(DIR, "wikidata")).filter((x) => /^batch_\d+\.csv$/.test(x)).sort()) {
  for (const r of read(`wikidata/${f}`)) {
    const id = qid(r.i);
    if (!namesOfItem.has(id)) namesOfItem.set(id, { labels: [], also: [] });
    const at = LANGS.indexOf(r.g);
    if (r.k === "L") namesOfItem.get(id).labels.push([at < 0 ? 99 : at, r.l]);
    else namesOfItem.get(id).also.push(r.l);
  }
}
const englishOf = (id) => (namesOfItem.get(id) || { labels: [] }).labels.filter((x) => x[0] === LANGS.indexOf("en") || x[0] === LANGS.indexOf("mul")).map((x) => x[1]);
/** The languages people here type in, and the country's own ("Göteborg" for Sweden, not "Dakarin satama"). */
const TYPED = 8;
const OWN = { PL: "pl", SE: "sv", DK: "da", NO: "nb", FI: "fi", RO: "ro", MD: "ro", HR: "hr", BA: "hr", AD: "ca" };
const labelsOf = (id, country) => (namesOfItem.get(id) || { labels: [] }).labels.filter((x) => x[0] <= TYPED || LANGS[x[0]] === OWN[country]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
const alsoOf = (id) => (namesOfItem.get(id) || { also: [] }).also;

/** The items a code names near this point. A code far from its place is somebody's typo. */
const itemsAt = (code, at, within = 60) =>
  (itemsOfCode.get(code) || []).filter((id) => {
    const c = coordOf.get(id);
    return c && km(c, at) <= within;
  });

const portItems = read("wikidata/ports.csv")
  .map((r) => ({ id: qid(r.i), en: r.len, fr: r.lfr, alts: r.alts ? r.alts.split("|") : [], country: r.iso, at: point(r.coord), code: r.locode.replace(/\s/g, "").toUpperCase() }))
  .filter((r) => r.at && r.country && (r.en || r.fr));
const portsByCell = group(portItems, (p) => `${Math.floor(p.at.lat)},${Math.floor(p.at.lon)}`);
function portItemsNear(at, within) {
  const out = [];
  for (let a = -1; a <= 1; a += 1) for (let b = -1; b <= 1; b += 1) {
    for (const p of portsByCell.get(`${Math.floor(at.lat) + a},${Math.floor(at.lon) + b}`) || []) if (km(p.at, at) <= within) out.push(p);
  }
  return out;
}

/** The words that tell one place from another. */
const PLAIN = new Set("port porto puerto harbour harbor terminal oil marine new old airport international the of de du la le el al and saint san santa sea deep".split(" "));
const telling = (s) => fold(s).split(" ").filter((w) => w.length > 2 && !PLAIN.has(w));
const share = (a, b) => {
  const x = new Set(a.flatMap(telling));
  return b.flatMap(telling).some((w) => x.has(w));
};

/** One port under two spellings: "Hai Phong" and "Haiphong", "Al Fujayrah" and "Fujairah". */
const bare = (s) => fold(s).split(" ").filter((w) => !["al", "el", "port", "of", "gang", "ko", "harbour", "harbor", "xingang"].includes(w)).join("");
function alike(a, b) {
  const side = (s) => (fold(s).match(/\b(east|west|north|south|new|old)\b/g) || []).join();
  if (side(a) !== side(b)) return false;
  const x = bare(a);
  const y = bare(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const n = Math.min(x.length, y.length);
  return n >= 6 && x[0] === y[0] && distance(x, y, n >= 8 ? 2 : 1) <= (n >= 8 ? 2 : 1);
}

/* ── the rows already in every workspace (0478 and 0675) ────────────────── */

function existingRows() {
  const out = new Map();
  const str = "'((?:[^']|'')*)'";
  const un = (s) => s.replace(/''/g, "'");
  const add = (r) => { if (!out.has(r.key)) out.set(r.key, r); else if (!out.get(r.key).unlocode) out.get(r.key).unlocode = r.unlocode; };
  const early = fs.readFileSync(path.join(ROOT, "migrations/tenant/0478_geo_place.sql"), "utf8");
  for (const m of early.matchAll(new RegExp(`\\(${str},\\s*${str},\\s*'([A-Z]{2})',\\s*'([A-Z_]+)',\\s*(-?[\\d.]+),\\s*(-?[\\d.]+),\\s*'SEED'\\)`, "g"))) {
    add({ key: un(m[1]), name: un(m[2]), country: m[3], kind: m[4], unlocode: null, lat: Number(m[5]), lon: Number(m[6]) });
  }
  const later = fs.readFileSync(path.join(ROOT, "migrations/tenant/0675_geo_place_catalogue.sql"), "utf8");
  for (const m of later.matchAll(new RegExp(`\\(${str},\\s*${str},\\s*'([A-Z]{2})',\\s*'([A-Z_]+)',\\s*(?:'([A-Z0-9]{5})'|NULL),\\s*(-?[\\d.]+),\\s*(-?[\\d.]+)\\)`, "g"))) {
    add({ key: un(m[1]), name: un(m[2]), country: m[3], kind: m[4], unlocode: m[5] || null, lat: Number(m[6]), lon: Number(m[7]) });
  }
  for (const m of later.matchAll(new RegExp(`\\(${str},\\s*${str},\\s*${str},\\s*'([A-Z]{2})',\\s*'([A-Z]{3})',\\s*(?:'([A-Z0-9]{5})'|NULL),\\s*(-?[\\d.]+),\\s*(-?[\\d.]+)\\)`, "g"))) {
    const r = { key: un(m[1]), name: un(m[2]), city: un(m[3]), country: m[4], kind: "AIRPORT", iata: m[5], unlocode: null, lat: Number(m[7]), lon: Number(m[8]) };
    if (out.has(r.key)) Object.assign(out.get(r.key), { city: r.city, iata: r.iata });
    else out.set(r.key, r);
  }
  return [...out.values()];
}
const extras = JSON.parse(fs.readFileSync(path.join(__dirname, "extra-places.json"), "utf8"));
const existing = existingRows();
for (const [key, code] of Object.entries(extras.code_corrections.existing)) existing.find((e) => e.key === key).unlocode = code;
const NOT_THEIRS = new Set(extras.code_corrections.not_theirs.split(" "));
/** The order of the world's busiest ports, by hand: the index rates Ningbo below Ayr. Ordering only. */
const BUSY = new Map(Object.entries(extras.busiest).filter(([k]) => /^\d+$/.test(k)).flatMap(([rank, codes]) => codes.split(" ").map((c) => [c, Number(rank)])));

/* ── airports ───────────────────────────────────────────────────────────── */

const wdAir = group(read("wikidata/iata.csv"), (r) => r.iata);
const served = new Map();
for (const f of ["serves_en", "serves_fr", "serves_loc"]) {
  for (const r of read(`wikidata/${f}.csv`)) {
    if (!served.has(qid(r.a))) served.set(qid(r.a), []);
    served.get(qid(r.a)).push(r.l);
  }
}
const cargoAirports = new Set(extras.cargo_airports.iata.split(" ").filter(Boolean));
const notAirports = new Set(extras.cargo_airports.not.split(" "));
/**
 * Where the "scheduled service" flag says no for towns that charters and
 * freighters do fly to, any open public airport of some size counts. In CEMAC
 * the size does not matter either: those are the shipments this library is for.
 */
const CEMAC = ["CM", "GA", "CG", "TD", "CF", "GQ"];
const openTo = (a) =>
  /^[A-Z]{4}$/.test(a.icao_code) && !notAirports.has(a.iata_code) && !/air force|air ?base|airfield|airstrip|military|naval|lodge|mine\b|private/i.test(a.name) &&
  (CEMAC.includes(a.iso_country) || (a.type === "medium_airport" && (["AF", "AS", "SA"].includes(a.continent) || a.iso_country === "TR" || (a.continent === "NA" && !["US", "CA"].includes(a.iso_country))) && a.iso_country !== "ZA"));

function airports() {
  const had = new Map(existing.filter((e) => e.kind === "AIRPORT").map((e) => [e.iata, e]));
  const out = [];
  for (const a of read("ourairports/airports.csv")) {
    const iata = a.iata_code;
    if (!/^[A-Z]{3}$/.test(iata) || !/_airport$/.test(a.type)) continue;
    const scheduled = a.scheduled_service === "yes";
    if (!(scheduled || a.type === "large_airport" || cargoAirports.has(iata) || openTo(a))) continue;
    const at = { lat: Number(a.latitude_deg), lon: Number(a.longitude_deg) };
    const country = a.iso_country;
    // "Paris (Roissy-en-France, Val-d'Oise)": the town, and what is written after it.
    const city = tidy(a.municipality.replace(/\(.*?\)/g, "").split(/[,/]/)[0]) || null;
    const outskirts = (a.municipality.match(/\((.*?)\)/) || ["", ""])[1].split(/[,/]/);
    const icao = /^[A-Z]{4}$/.test(a.icao_code) ? a.icao_code : null;
    // Two items can carry one IATA code (a field and the one it replaced): the ICAO code settles it.
    const items = (wdAir.get(iata) || []).filter((w) => !w.icao || !icao || w.icao === icao);
    const ids = items.map((w) => qid(w.i));
    const official = tidy(a.name.replace(/\s*\(.*?\)\s*/g, " ")).replace(/ airport$/, " Airport");
    const towns = [...new Set(ids.flatMap((i) => served.get(i) || []))];
    const inName = (t) => telling(t).length > 0 && telling(t).every((w) => fold(official).split(" ").includes(w));
    const was = had.get(iata);
    const code = [country + iata].find((c) => itemsAt(c, at, 80).length) || null;
    const place = {
      kind: "AIRPORT", key: was ? was.key : null, was: Boolean(was), country,
      name: was ? was.name : city && ![city, ...towns].some(inName) ? `${city} ${official}` : official,
      official_name: official, city: (was && was.city) || towns.find(inName) || city || null, iata, icao, unlocode: code, lat: num(at.lat), lon: num(at.lon),
    };
    place.other_names = otherNames(place, [
      ...(extras.airport_names[iata] || []), ...items.flatMap((w) => [w.len, w.lfr]), city, ...towns, ...outskirts, ...a.keywords.split(","), ...items.flatMap((w) => (w.alts ? w.alts.split("|") : [])),
    ]);
    const size = { large_airport: 45, medium_airport: 22, small_airport: 6 }[a.type];
    place.traffic_rank = Math.max(1, Math.min(100, Math.round(size + Math.min(50, Math.max(0, ...ids.map(linksOf)) * 0.6) - (scheduled ? 0 : 12) + (cargoAirports.has(iata) ? 8 : 0))));
    if (BUSY.has(iata)) place.traffic_rank = BUSY.get(iata);
    if (extras.code_corrections.airports[iata]) place.unlocode = extras.code_corrections.airports[iata];
    out.push(place);
  }
  for (const x of extras.airports) out.push({ kind: "AIRPORT", key: null, was: false, official_name: null, iata: null, icao: null, unlocode: null, ...x });
  return out;
}

/* ── seaports ───────────────────────────────────────────────────────────── */

const yes = (p, ...keys) => keys.some((k) => p[k] === "Yes");
const CARGO = ["facilities_container", "facilities_breakbulk", "facilities_solid_bulk", "facilities_liquid_bulk", "facilities_ro_ro", "facilities_oil_terminal",
  "facilities_lng_terminal", "facilities_wharves", "services_longshoremen", "cranes_container", "cranes_fixed", "cranes_mobile"];
const takesCargo = (p) => yes(p, ...CARGO) || p.harbor_use === "Cargo" || ["Small", "Medium", "Large"].includes(p.harbor_size) || /terminal|deep sea/i.test(p.port_name);
const notCargo = (p) => ["Fishing", "Ferry", "Military"].includes(p.harbor_use) && !yes(p, "facilities_container", "facilities_breakbulk", "facilities_solid_bulk", "facilities_liquid_bulk");

const portRank = (p, ids) => {
  const size = { Large: 48, Medium: 34, Small: 16, "Very Small": 5 }[p.harbor_size] || 12;
  const work = (yes(p, "facilities_container") ? 14 : 0) + (yes(p, "facilities_breakbulk", "facilities_ro_ro") ? 4 : 0) + (yes(p, "facilities_solid_bulk", "facilities_liquid_bulk") ? 2 : 0);
  return Math.max(1, Math.min(100, Math.round(size + work + Math.min(12, Math.max(0, ...ids.map(linksOf)) / 15))));
};

/**
 * The index still writes "Shan T Ou", "Calcutta" and "Rada De Arica". The name in
 * use is the one its code carries, when that is the same name in another spelling,
 * another name of the same item, or what is left once "Bay of" is taken away.
 */
const AROUND = /^(bah[ií]a|rada|rade|puerto|porto|port|mersa|baie|gulf|golfo)( (de|di|du|d'|of|do|da))( (la|le|el))? | (ko|kang|hang|wan|havn|harbou?rs?|seaport|port|bay)$/gi;
const NOT_A_TOWN = /airport|city cent|international|prefecture|municipality|district|county|docks|complex|naval|terminal|island|province|krai/i;
function nameInUse(name, cities) {
  if (/terminal|oil|marine|offshore/i.test(name)) return name;
  const busiest = cities.slice().sort((a, b) => linksOf(b) - linksOf(a));
  const all = new Set(busiest.flatMap((i) => [...labelsOf(i), ...alsoOf(i)]).map(fold));
  const short = tidy(name.replace(AROUND, " "));
  for (const i of busiest) {
    if (englishOf(i).some((n) => fold(n) === fold(name))) return name;
    const today = tidy((englishOf(i).find((n) => usable(n) && !NOT_A_TOWN.test(n)) || "").replace(/^(sea ?)?port (of|de|du) (?=\p{L}{4})|,.*$| \(.*$/giu, "").replace(/ (sea ?port|port|harbour|harbor)$/i, ""));
    if (!usable(today) || fold(today) === fold(name)) continue;
    if (alike(today, name) || fold(today) === fold(short) || all.has(fold(name))) return today;
  }
  return all.has(fold(short)) ? short : name;
}

function seaports() {
  const out = [];
  const byCountry = new Map();
  const put = (p) => {
    out.push(p);
    if (!byCountry.has(p.country)) byCountry.set(p.country, []);
    byCountry.get(p.country).push(p);
  };
  for (const e of existing.filter((x) => x.kind === "SEAPORT")) {
    put({ kind: "SEAPORT", key: e.key, was: true, name: e.name, official_name: null, city: null, iata: null, icao: null, country: e.country, unlocode: e.unlocode, lat: e.lat, lon: e.lon, traffic_rank: 0,
      raw: e.unlocode ? itemsAt(e.unlocode, e).flatMap((i) => labelsOf(i, e.country)) : [] });
  }
  /** The row that already stands for this port: same name, or same code and near. */
  const find = (country, nameList, code, at, alone = false) => {
    const keys = new Set(nameList.map(fold).filter(Boolean));
    const near = (byCountry.get(country) || []).map((p) => ({ p, d: km(p, at) })).filter((x) => x.d < 60).sort((a, b) => a.d - b.d);
    return (
      near.find((x) => [x.p.name, x.p.official_name].some((n) => n && keys.has(fold(n)))) ||
      near.find((x) => code && x.p.unlocode === code && x.d < 40 && share([x.p.name, ...x.p.raw], nameList)) ||
      near.find((x) => code && alone && x.p.unlocode === code && x.d < 40) ||
      near.find((x) => x.d < 25 && x.p.raw.some((n) => keys.has(fold(n)))) ||
      near.find((x) => nameList.some((n) => bare(n) && bare(n) === bare(x.p.name))) ||
      near.find((x) => x.d < 25 && (!code || !x.p.unlocode || code === x.p.unlocode || x.d < 8) && nameList.some((n) => alike(n, x.p.name))) ||
      null
    );
  };

  const renames = new Map(Object.entries(extras.renames.names).map(([k, v]) => [k.toLowerCase(), v]));
  const dropped = new Set(extras.renames.drop.map((k) => k.toLowerCase()));
  const label = (p) => `${COUNTRY.get(p.country)}|${tidy(p.port_name)}`.toLowerCase();
  const wpi = read("wpi/ports.csv").filter((p) => takesCargo(p) && !notCargo(p) && !dropped.has(label(p)));
  // The larger port first, so a terminal beside it never takes its row.
  const order = { Large: 0, Medium: 1, Small: 2, "": 3, "Very Small": 4 };
  wpi.sort((a, b) => order[a.harbor_size] - order[b.harbor_size] || Number(a.wpi_number) - Number(b.wpi_number));
  const codeUse = group(wpi, (p) => p.unlocode.replace(/\s/g, "").toUpperCase());
  for (const p of wpi) {
    const country = COUNTRY.get(p.country);
    if (!country) throw new Error("No country code for " + p.country);
    const at = { lat: Number(p.latitude), lon: Number(p.longitude) };
    const alt = p.alternate_name.split(";").map(tidy).filter(Boolean);
    const renamed = renames.get(label(p));
    renames.delete(label(p));
    if (renamed && fold(renamed) !== fold(p.port_name)) alt.unshift(tidy(p.port_name));
    const name = renamed || tidy(p.port_name);
    let code = p.unlocode.replace(/\s/g, "").toUpperCase();
    if (NOT_THEIRS.has(code)) code = null;
    if (!code || !/^[A-Z]{2}[A-Z0-9]{3}$/.test(code) || (code.slice(0, 2) !== country && !["GP", "UM", "EH"].includes(country))) code = null;
    // One code on several ports belongs to the one it is named after.
    const items = code ? itemsAt(code, at) : [];
    if (code && codeUse.get(code) && codeUse.get(code).length > 1 && items.length && !share([name, ...alt], items.flatMap((i) => labelsOf(i, country)))) code = null;
    const named = portItemsNear(at, 25).filter((w) => share([name, ...alt], [w.en, w.fr, ...w.alts]) || (code && w.code === code));
    const cities = code ? items : [];
    const raw = [
      ...alt, ...named.flatMap((w) => [w.en, w.fr]), ...cities.flatMap((i) => labelsOf(i, country)), ...named.flatMap((w) => w.alts), ...cities.flatMap(alsoOf),
    ];
    const rank = portRank(p, [...named.map((w) => w.id), ...cities]);
    const hit = find(country, [name, ...alt], code, at, Boolean(code) && codeUse.get(code).length === 1);
    if (hit) {
      const was = hit.p;
      if (was.was && !was.taken) {
        was.taken = true;
        if (fold(name) !== fold(was.name)) was.official_name = name;
        if (code && !was.unlocode) was.unlocode = code;
      }
      was.raw.push(name, ...raw);
      was.traffic_rank = Math.max(was.traffic_rank, rank);
      continue;
    }
    const shown = renamed || nameInUse(name, cities);
    put({ kind: "SEAPORT", key: null, was: false, name: shown, official_name: null, city: null, iata: null, icao: null, country, unlocode: code, lat: num(at.lat), lon: num(at.lon), traffic_rank: rank, raw: [name, ...raw] });
  }

  if (renames.size) throw new Error("No such port in the index to rename: " + [...renames.keys()].join("; "));

  // Ports Wikidata knows with a UN/LOCODE of their own that the index does not hold.
  for (const w of portItems.filter((x) => /^[A-Z]{2}[A-Z0-9]{3}$/.test(x.code) && x.code.slice(0, 2) === x.country)) {
    const plain = tidy((w.en || w.fr).replace(/^(sea )?port of |^port (de |du |d')/i, ""));
    if (!usable(plain) || dropped.has(`${w.country}|${plain}`.toLowerCase()) || /marina|fishing|ferry|naval|lighthouse|yacht/i.test(w.en)) continue;
    const hit = find(w.country, [plain, w.en, w.fr, ...w.alts], w.code, w.at) || (byCountry.get(w.country) || []).map((p) => ({ p, d: km(p, w.at) })).find((x) => (x.p.unlocode === w.code && x.d < 60) || (x.d < 150 && [x.p.name, ...x.p.raw].some((n) => fold(n) === fold(plain))));
    if (hit) { hit.p.raw.push(w.en, w.fr, ...w.alts); continue; }
    const ids = [w.id, ...itemsAt(w.code, w.at)];
    put({ kind: "SEAPORT", key: null, was: false, name: plain, official_name: w.en && fold(w.en) !== fold(plain) ? w.en : null, city: null, iata: null, icao: null, country: w.country, unlocode: w.code,
      lat: num(w.at.lat), lon: num(w.at.lon), traffic_rank: Math.min(45, Math.round(8 + Math.max(...ids.map(linksOf)) / 6)), raw: [w.fr, ...ids.flatMap((i) => labelsOf(i, w.country)), ...w.alts, ...ids.flatMap(alsoOf)] });
  }

  for (const x of extras.seaports) {
    const own = portItems.find((w) => w.code === x.unlocode);
    const at = x.lat !== undefined ? { lat: x.lat, lon: x.lon } : (own && own.at) || (itemsOfCode.get(x.unlocode) || []).map((i) => coordOf.get(i)).find(Boolean);
    if (!at) throw new Error(`No coordinates for ${x.name} (${x.unlocode}): add lat and lon to extra-places.json`);
    const same = find(x.country, [x.name, ...(x.other_names || [])], x.unlocode, at);
    // Neighbours with codes of their own are two ports, however alike their other names.
    const hit = same && !x.own && (!x.unlocode || !same.p.unlocode || same.p.unlocode === x.unlocode || fold(same.p.name) === fold(x.name) || (x.other_names || []).includes(same.p.unlocode)) ? same : null;
    const items = x.unlocode ? itemsAt(x.unlocode, at) : [];
    const raw = [...(x.other_names || []), ...items.flatMap((i) => labelsOf(i, x.country)), ...items.flatMap(alsoOf)];
    if (hit) {
      hit.p.raw.unshift(...(fold(x.name) === fold(hit.p.name) ? [] : [x.name]), ...(x.other_names || []));
      if (x.unlocode) hit.p.unlocode = x.unlocode;
      if (x.official_name) hit.p.official_name = x.official_name;
      if (x.city) hit.p.city = x.city;
      if (x.traffic_rank) hit.p.traffic_rank = x.traffic_rank;
      continue;
    }
    put({ kind: "SEAPORT", key: null, was: false, name: x.name, official_name: x.official_name || null, city: x.city || null, iata: null, icao: null, country: x.country, unlocode: x.unlocode || null,
      lat: num(at.lat), lon: num(at.lon), traffic_rank: x.traffic_rank || 30, raw });
  }
  for (const [name, code] of Object.entries(extras.code_corrections.seaports)) {
    const [country, port] = name.split("|");
    const hits = out.filter((p) => p.country === country && fold(p.name) === fold(port));
    if (!hits.length) throw new Error("No seaport for the correction " + name);
    hits.forEach((p) => { p.unlocode = code || null; });
  }

  const unnamed = new Map(Object.entries(extras.renames.not_named));
  for (const p of out) {
    const items = p.unlocode ? itemsAt(p.unlocode, p) : [];
    // An existing row the index did not name still answers to its code's names.
    if (p.was) {
      const near = portItemsNear(p, 25).filter((w) => share([p.name], [w.en, w.fr, ...w.alts]) || w.code === p.unlocode);
      p.raw.push(...items.flatMap((i) => labelsOf(i, p.country)), ...near.flatMap((w) => [w.en, w.fr, ...w.alts]), ...items.flatMap(alsoOf));
      p.traffic_rank = Math.max(p.traffic_rank, Math.min(60, Math.round(24 + Math.max(0, ...items.map(linksOf), ...near.map((w) => linksOf(w.id))) / 7)));
    }
    if (!p.city) {
      const town = items.slice().sort((a, b) => linksOf(b) - linksOf(a)).filter((i) => share([p.name, ...p.raw.slice(0, 4)], labelsOf(i, p.country)));
      p.city = town.flatMap((i) => labelsOf(i, p.country).slice(0, 2)).find((n) => usable(n) && (fold(n) === fold(p.name) || !(NOT_A_TOWN.test(n) || /\b(sea)?port\b|harbou?r/i.test(n)))) || null;
    }
    if (p.city && !usable(p.city)) p.city = null;
    const theirs = new Set((unnamed.get(`${p.country}|${p.name}`) || []).map(fold));
    unnamed.delete(`${p.country}|${p.name}`);
    p.other_names = otherNames(p, p.raw.filter((n) => !theirs.has(fold(n))));
    const busy = BUSY.get(p.unlocode);
    if (busy && (p.was || !out.some((o) => o !== p && o.unlocode === p.unlocode && (o.was || o.traffic_rank > p.traffic_rank)))) p.traffic_rank = busy;
  }
  if (unnamed.size) throw new Error("No such port to take a name from: " + [...unnamed.keys()].join("; "));
  return out;
}

/* ── one name, one key ──────────────────────────────────────────────────── */

/**
 * A file stores a port by its NAME, and the name's key is unique in the table.
 * So two ports called Georgetown must not both be "Georgetown": the busier one
 * keeps the plain name, the other says its country, then its code.
 */
function giveKeys(list) {
  const taken = new Set(existing.map((e) => e.key));
  for (const p of list.filter((x) => !x.key).sort((a, b) => b.traffic_rank - a.traffic_rank || (a.name < b.name ? -1 : 1))) {
    const code = p.kind === "AIRPORT" ? p.iata : p.unlocode;
    const tries = [p.name, `${p.name}, ${inEnglish.of(p.country)}`, code && `${p.name} (${code})`, `${p.name}, ${inEnglish.of(p.country)} (${p.lat}, ${p.lon})`].filter(Boolean);
    const name = tries.find((n) => normalise(n) && !taken.has(normalise(n)));
    if (!name) throw new Error("No free name for " + p.name);
    p.name = name;
    p.key = normalise(name);
    taken.add(p.key);
  }
  return list;
}

/* ── writing ────────────────────────────────────────────────────────────── */

const q = (s) => (s === null || s === undefined || s === "" ? "NULL" : `'${String(s).replace(/'/g, "''")}'`);
/** Other names travel as one string with a bar between them: short, and readable in review. */
const tuple = (p) =>
  `(${[q(p.key), q(p.name), q(p.official_name && fold(p.official_name) !== fold(p.name) ? p.official_name : null), q(p.city), q(p.country), q(p.kind), q(p.unlocode), q(p.iata), q(p.icao), p.lat, p.lon, p.traffic_rank, q(p.other_names.join("|"))].join(",")})`;

function check(list) {
  const file = path.join(DIR, "unlocode/code-list.csv");
  if (!CHECK || !fs.existsSync(file)) return;
  const un = new Map(read("unlocode/code-list.csv").map((r) => [r.Country + r.Location, r]));
  const wrong = list.filter((p) => p.unlocode && !un.has(p.unlocode));
  console.warn(`codes unknown to UN/LOCODE: ${wrong.length}`, wrong.map((p) => `${p.unlocode} ${p.name}`).join("; "));
  const where = (r) => {
    const m = /^(\d\d)(\d\d)([NS]) (\d{3})(\d\d)([EW])$/.exec(r.Coordinates || "");
    return m ? { lat: (Number(m[1]) + m[2] / 60) * (m[3] === "S" ? -1 : 1), lon: (Number(m[4]) + m[5] / 60) * (m[6] === "W" ? -1 : 1) } : null;
  };
  for (const p of list.filter((x) => x.unlocode && un.has(x.unlocode))) {
    const r = un.get(p.unlocode);
    const at = where(r);
    const far = at ? km(at, p) : 0;
    const like = [p.name, p.city, p.official_name, ...p.other_names].filter(Boolean).some((n) => share([n], [r.Name, r.NameWoDiacritics]) || alike(n, r.NameWoDiacritics) || fold(n).slice(0, 4) === fold(r.NameWoDiacritics).slice(0, 4));
    if (!like || far > 120) console.warn(`  look at ${p.unlocode} ${p.name}: UN/LOCODE has ${r.NameWoDiacritics}${like ? "" : ", another name"}${far > 120 ? `, ${Math.round(far)} km away` : ""}`);
  }
}

const all = giveKeys([...seaports(), ...airports()]);
all.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "SEAPORT" ? -1 : 1) || (a.country < b.country ? -1 : a.country > b.country ? 1 : 0) || (a.key < b.key ? -1 : 1));
const sea = all.filter((p) => p.kind === "SEAPORT");
const air = all.filter((p) => p.kind === "AIRPORT");
console.warn(`seaports ${sea.length} (${sea.filter((p) => p.unlocode).length} with UN/LOCODE), airports ${air.length} (${air.filter((p) => p.unlocode).length}), countries ${new Set(all.map((p) => p.country)).size}`);
console.warn(`existing rows recognised: ${all.filter((p) => p.was).length} of ${existing.filter((e) => ["SEAPORT", "AIRPORT"].includes(e.kind)).length}`);
check(all);

if (OUT && OUT.endsWith(".json")) fs.writeFileSync(OUT, JSON.stringify(all.map((p) => ({ ...p, raw: undefined, taken: undefined }))));
else if (OUT) {
  const template = fs.readFileSync(path.join(__dirname, "library-migration.sql.tpl"), "utf8");
  const chunks = [];
  for (let i = 0; i < all.length; i += 500) {
    chunks.push(`INSERT INTO port_library_load (query_key, name, official_name, city, country, kind, unlocode, iata, icao, latitude, longitude, traffic_rank, other_names) VALUES\n${all.slice(i, i + 500).map(tuple).join(",\n")};`);
  }
  const counts = { SEAPORTS: sea.length, AIRPORTS: air.length, COUNTRIES: new Set(all.map((p) => p.country)).size };
  fs.writeFileSync(OUT, template.replace(/\{\{(\w+)\}\}/g, (_, k) => (k === "ROWS" ? chunks.join("\n\n") : String(counts[k]))));
}
if (OUT) console.warn(`wrote ${OUT} (${Math.round(fs.statSync(OUT).size / 1024)} kB)`);
