/**
 * What a KPI line may say (MOD-13 / 15460). Pure: no SQL, no client.
 *
 * A KPI is a NUMBER or WORDS (owner, 16 Dec 2026: "KPI can also be text right?
 * but with a weight"). Both kinds carry a weight and are rated on the same
 * scale, so the overall score still rolls up; a KPI in words is simply rated by
 * hand by the reviewer, never by the evidence scorer.
 *
 * A numeric target carries a unit, so "1" reads "1 hour" and "80" reads "80 %".
 */
"use strict";

const KINDS = ["numeric", "text"];

/** The units a target may be in. Money is the company's own currency. */
const UNITS = ["percent", "minutes", "hours", "days", "count", "XAF", "EUR"];

/** Where an evidence score may come from. `null` is "the reviewer rates it". */
const SOURCES = [
  "attendance_punctuality",
  "attendance_absence",
  "rule_breaches",
  "training_completion",
  "kpi_attainment",
  "crm_prospects_gained",
  "crm_prospects_converted",
];

/**
 * "  Opérations   officer " and "Operations Officer" are one role. The text
 * every template, the library and a person's job title are compared by.
 */
function roleKey(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** The weights of a set of lines, and whether they make 100. */
function weightTotal(lines = []) {
  return round2(lines.reduce((n, l) => n + (Number(l.weight) || 0), 0));
}

/**
 * Make whole-number weights that add up to exactly 100, keeping their
 * proportions (largest remainder). A model's weights arrive as 25, 25, 25, 30
 * often enough to be worth fixing rather than refusing; HR sees the result and
 * can change it before saving.
 */
function balanceWeights(weights) {
  const raw = weights.map((w) => (Number.isFinite(Number(w)) && Number(w) > 0 ? Number(w) : 0));
  const sum = raw.reduce((a, b) => a + b, 0);
  const base = sum > 0 ? raw : raw.map(() => 1);
  const total = base.reduce((a, b) => a + b, 0);
  const exact = base.map((w) => (w / total) * 100);
  const floors = exact.map((x) => Math.floor(x));
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] += 1;
    left -= 1;
  }
  return floors;
}

const text = (v, max) => {
  const t = v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

/**
 * One line, made consistent with its kind. A line in words has no figure, unit
 * or evidence source; a numeric line has no words target. Used on every write,
 * so a client that sends both gets one or the other, never a mixture.
 */
function cleanLine(l = {}) {
  const kind = KINDS.includes(l.kind) ? l.kind : "numeric";
  const value = l.target_value === null || l.target_value === undefined || l.target_value === "" ? null : Number(l.target_value);
  const weight = l.weight === null || l.weight === undefined || l.weight === "" ? null : Number(l.weight);
  const base = {
    metric: text(l.metric, 160) || "",
    kind,
    weight: Number.isFinite(weight) ? weight : null,
    scale_max: Number(l.scale_max) > 0 ? Number(l.scale_max) : 5,
  };
  if (kind === "text") {
    return { ...base, target_value: null, target_unit: null, target_text: text(l.target_text, 500), auto_source: null };
  }
  return {
    ...base,
    target_value: Number.isFinite(value) ? value : null,
    target_unit: UNITS.includes(l.target_unit) ? l.target_unit : null,
    target_text: null,
    auto_source: SOURCES.includes(l.auto_source) ? l.auto_source : null,
  };
}

/**
 * KPI lines from anywhere outside the company (the role library, a model's
 * reply), made safe to show and save: known kinds, units and sources only,
 * three to eight lines, whole weights that add up to 100. Null when nothing
 * usable is left.
 */
function shapeProposal(lines) {
  if (!Array.isArray(lines)) return null;
  const kept = lines
    .map((l) => cleanLine(l || {}))
    .filter((l) => l.metric.length >= 3)
    // A money target means one company's currency: the library is shared.
    .map((l) => (l.target_unit === "XAF" || l.target_unit === "EUR" ? { ...l, target_unit: null } : l))
    .slice(0, 8);
  if (kept.length < 3) return null;
  const weights = balanceWeights(kept.map((l) => l.weight));
  return kept.map((l, i) => ({ ...l, weight: weights[i] }));
}

module.exports = { KINDS, UNITS, SOURCES, roleKey, weightTotal, balanceWeights, cleanLine, shapeProposal };
