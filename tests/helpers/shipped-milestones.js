"use strict";

/**
 * The milestone chains the product ships with, read from the seed itself (9091):
 * every stage of the 15 services, the day its template gives each, and how long
 * each service usually takes.
 *
 * Deliberately a narrow regex over the fixed columns of its VALUES rows rather
 * than a SQL parser: the labels contain commas, apostrophes and accents, and a
 * naive split on "," would mangle them.
 */
const fs = require("node:fs");
const path = require("node:path");

const SEED = path.join(__dirname, "../../migrations/seeds/9091_seed_milestone_templates.sql");

const text = (v) => (v === "NULL" ? null : v.slice(1, -1));

/** The days of each part of an open-ended service: { WAREHOUSING: { INBOUND: 3, … } }. */
function partDays(sql) {
  const out = {};
  for (const m of sql.matchAll(/\('([A-Z_]+)','([A-Z]+)',(\d+)\)/g)) (out[m[1]] ||= {})[m[2]] = Number(m[3]);
  return out;
}

function shippedStages() {
  const re =
    /^\s*\('([A-Z_]+)',\s*(\d+),'([A-Z0-9_]+)','((?:[^']|'')*)','((?:[^']|'')*)',(\d+),(\d+),'([A-Z]+)',(true|false),(true|false),(true|false),(NULL|'[A-Z_]+'),'([A-Z]+)',(NULL|'[A-Z]+')/gm;
  const sql = fs.readFileSync(SEED, "utf8");
  const parts = partDays(sql);
  const usual = shippedDurations();
  const stages = [...sql.matchAll(re)].map((m) => ({
    svc: m[1],
    seq: Number(m[2]),
    code: m[3],
    labelEn: m[4],
    labelFr: m[5],
    weight: Number(m[6]),
    minHours: Number(m[7]),
    owner: m[8],
    anchor: m[9] === "true",
    lock: m[10] === "true",
    visible: m[11] === "true",
    evidence: text(m[12]),
    segment: m[13],
    cadence: text(m[14]),
  }));
  // The seed's own formula: a stage's day is its share of the part's days, so far.
  const soFar = {};
  for (const s of stages) {
    const part = `${s.svc} ${s.segment}`;
    soFar[part] = (soFar[part] || 0) + s.weight;
    const days = s.segment === "MAIN" ? usual[s.svc].days : (parts[s.svc] || {})[s.segment] || 0;
    s.offsetDays = s.weight ? Math.ceil((soFar[part] * days) / 100) : 0;
  }
  return stages;
}

/** { SEA_FREIGHT_IMPORT: { days: 25, basis: "WORKING_DAYS" }, … } */
function shippedDurations() {
  const re = /^\s*\('([A-Z_]+)',\s*(\d+), '(WORKING_DAYS|CALENDAR_DAYS|MONTHS)',\s*(?:true|false)\)/gm;
  return Object.fromEntries(
    [...fs.readFileSync(SEED, "utf8").matchAll(re)].map((m) => [m[1], { days: Number(m[2]), basis: m[3] }]),
  );
}

module.exports = { SEED, shippedStages, shippedDurations };
