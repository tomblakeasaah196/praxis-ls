/**
 * The shared KPI role library (MOD-13 / platform 0146).
 *
 * Owner, 17 Dec 2026: one KPI template per ROLE, and a role is drafted by AI
 * once for every company, not once per company. So a role's KPIs come from, in
 * order:
 *
 *   1. the roles Praxis ships (packages/shared/rules/kpi-roles.js), free and instant;
 *   2. platform.kpi_role_library, a role some company's round already drafted;
 *   3. Praxis AI, from the ROLE NAME ALONE, stored in (2) for everyone after.
 *
 * WHY THE ROLE NAME ALONE. What lands in (2) is read by every tenant. The model
 * is told nothing about the company that asked: not its name, its people, its
 * figures or what it does. A proposal built from "Driver" is the same for
 * everybody, which is exactly what makes it shareable, and why a company's own
 * edits stay in its own kpi_template and never come back here.
 *
 * Never throws for want of a model: `draft` returns null and the caller falls
 * back to the company default, so a round is never refused because an AI
 * vendor is down.
 */
"use strict";

const platformDb = require("../../../services/platform/db");
const llm = require("../../../services/ai/llm.service");
const { logger } = require("../../../config/logger");
const { kpiRoles } = require("@praxis/shared");
const kpi = require("./appraisal.kpi");

/** The roles Praxis ships, shared with the client, which says their KPIs in the reader's language. */
const { ROLES } = kpiRoles;

/** Every name a shipped role answers to, folded, to its role. */
const SHIPPED = new Map();
for (const r of ROLES) {
  for (const name of [r.name, ...(r.also || [])]) SHIPPED.set(kpi.roleKey(name), r);
}

/* ── Finding a role ──────────────────────────────────────────────────────── */

/**
 * A role's KPI lines from the shipped roles or the shared library, or null.
 * `{ lines, origin: "library", role_name }`.
 */
async function lookup(roleName, db = platformDb) {
  const key = kpi.roleKey(roleName);
  if (!key) return null;
  const shipped = SHIPPED.get(key);
  if (shipped) return { role_name: shipped.name, lines: kpi.shapeProposal(shipped.lines), origin: "library" };
  try {
    const { rows } = await db.query("SELECT role_name, lines FROM platform.kpi_role_library WHERE role_key = $1", [key]);
    const lines = rows[0] ? kpi.shapeProposal(rows[0].lines) : null;
    if (lines) return { role_name: rows[0].role_name, lines, origin: "library" };
  } catch (err) {
    // The library is a saving, not a dependency: without it the role is drafted.
    logger.warn({ err }, "[appraisal] role library could not be read; drafting instead");
  }
  return null;
}

/* ── Drafting a role nobody has yet ──────────────────────────────────────── */

const SOURCE_MEANING = {
  attendance_punctuality: "share of days worked that the person arrived on time, from attendance",
  attendance_absence: "days present against days expected, from attendance",
  rule_breaches: "breaches of the company rules over the period",
  training_completion: "training sessions attended against those the person was booked on",
  crm_prospects_gained: "new prospects (leads) the person owns that came in during the period; for sales roles only",
  crm_prospects_converted: "prospects the person owns that became paying clients during the period; for sales roles only",
};

function draftMessages(roleName) {
  return [
    {
      role: "system",
      content: [
        "You propose the KPIs a company uses to review one role in a performance appraisal.",
        "You are given the role name only. Propose four to six KPIs that a line manager in a logistics and services company would recognise for that role.",
        "",
        "Each KPI is either numeric (a figure against a target) or text (one sentence saying what good looks like, rated by hand by the reviewer).",
        "Weights are whole numbers that add up to exactly 100.",
        "A numeric KPI has target_value and target_unit, one of: percent, minutes, hours, days, count. Never use money.",
        "A numeric KPI may say where its score comes from in auto_source, only one of:",
        ...Object.entries(SOURCE_MEANING).map(([k, v]) => `  ${k}: ${v}`),
        "Leave auto_source null when the reviewer types the figure.",
        "Write KPI names in Title Case, under 60 characters. Plain words, no dashes. Never mention a person, a company or a country.",
        "",
        'Reply with ONLY a JSON object: {"lines": [{"metric": string, "kind": "numeric" | "text", "target_value": number | null, "target_unit": string | null, "target_text": string | null, "auto_source": string | null, "weight": number}]}',
      ].join("\n"),
    },
    { role: "user", content: `Role: ${String(roleName).trim().slice(0, 120)}` },
  ];
}

function parseLoose(textIn) {
  const raw = String(textIn || "").replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Ask Praxis AI for a role's KPIs, from the role name alone. Null when no
 * usable answer came back (no vendor, a timeout, a reply that is not JSON).
 * `client` is the tenant connection the AI budget is counted against.
 */
async function askModel(client, roleName) {
  try {
    const { text, provider } = await llm.chat({
      client,
      messages: draftMessages(roleName),
      temperature: 0.3,
      responseFormat: { type: "json_object" },
    });
    const out = parseLoose(text);
    const lines = kpi.shapeProposal(out && out.lines);
    if (lines) return { lines, provider: provider || "ai" };
    logger.warn({ provider }, "[appraisal] role draft was not usable; the company default covers it");
  } catch (err) {
    logger.warn({ err }, "[appraisal] role draft failed; the company default covers it");
  }
  return null;
}

/** Keep a drafted role for every company. The first to arrive wins. */
async function store(roleName, lines, provider, db = platformDb) {
  try {
    await db.query(
      `INSERT INTO platform.kpi_role_library (role_key, role_name, lines, origin, ai_provider)
       VALUES ($1,$2,$3,'ai',$4) ON CONFLICT (role_key) DO NOTHING`,
      [kpi.roleKey(roleName), String(roleName).trim().slice(0, 120), JSON.stringify(lines), provider || null],
    );
  } catch (err) {
    // The draft is still returned to the caller; only the saving for next time is lost.
    logger.warn({ err }, "[appraisal] drafted role could not be kept in the shared library");
  }
}

/**
 * A role's KPIs: the library if it knows the role, else a fresh AI draft that
 * is then kept in the library. `{ role_name, lines, origin: "library" | "ai",
 * ai_provider }`, or null when neither has an answer.
 */
async function proposalFor(client, roleName, { db = platformDb, ask = askModel } = {}) {
  const found = await lookup(roleName, db);
  if (found) return { ...found, ai_provider: null };
  const drafted = await ask(client, roleName);
  if (!drafted) return null;
  await store(roleName, drafted.lines, drafted.provider, db);
  return { role_name: String(roleName).trim(), lines: drafted.lines, origin: "ai", ai_provider: drafted.provider };
}

module.exports = { ROLES, lookup, proposalFor, draftMessages, parseLoose, askModel, store };
