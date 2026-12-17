/**
 * The shared KPI role library (MOD-13 / platform 0146).
 *
 * Owner, 17 Dec 2026: one KPI template per ROLE, and a role is drafted by AI
 * once for every company, not once per company. So a role's KPIs come from, in
 * order:
 *
 *   1. the roles Praxis ships (ROLES below), free and instant;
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
const kpi = require("./appraisal.kpi");

/* ── The roles Praxis ships ──────────────────────────────────────────────── */

const P = (weight) => ({ metric: "Punctuality", kind: "numeric", target_value: 95, target_unit: "percent", auto_source: "attendance_punctuality", weight });
const A = (weight) => ({ metric: "Attendance", kind: "numeric", target_value: 98, target_unit: "percent", auto_source: "attendance_absence", weight });
const C = (weight) => ({ metric: "Conduct", kind: "numeric", target_value: 0, target_unit: "count", auto_source: "rule_breaches", weight });
const N = (metric, value, unit, weight, source = null) => ({ metric, kind: "numeric", target_value: value, target_unit: unit, auto_source: source, weight });
const T = (metric, words, weight) => ({ metric, kind: "text", target_text: words, weight });

/**
 * Common roles in a logistics and services company. `also` are other names
 * the same role goes by. Weights add up to 100 on each (a test pins it).
 */
const ROLES = [
  {
    name: "Accountant",
    also: ["Accounting Officer", "Accounts Assistant", "Bookkeeper", "Accounts Officer"],
    lines: [
      N("Books closed after month end", 5, "days", 25),
      N("Accounts reconciled", 100, "percent", 20),
      T("Accuracy of entries", "Entries are right first time, with their supporting documents filed.", 25),
      T("Tax and statutory filings", "Every return is filed and paid by its deadline.", 20),
      P(10),
    ],
  },
  {
    name: "Finance Manager",
    also: ["Head of Finance", "Finance Director", "Chief Financial Officer", "Financial Controller"],
    lines: [
      N("Monthly accounts delivered", 10, "days", 20),
      N("Client payments collected on time", 85, "percent", 20),
      N("Cash forecast accuracy", 90, "percent", 20),
      T("Budget control", "Spending stays within the approved budget, and every variance is explained.", 20),
      T("Team leadership", "The finance team is organised, trained and meets its deadlines.", 20),
    ],
  },
  {
    name: "Operations Officer",
    also: ["Operations Assistant", "Operations Coordinator", "Logistics Officer", "Logistics Coordinator"],
    lines: [
      N("Shipments delivered on time", 95, "percent", 30),
      N("Documents complete and correct", 98, "percent", 20),
      T("Client updates", "Clients hear about every delay before they have to ask.", 20),
      P(15),
      C(15),
    ],
  },
  {
    name: "Operations Manager",
    also: ["Head of Operations", "Logistics Manager", "Operations Director"],
    lines: [
      N("Shipments delivered on time", 95, "percent", 25),
      N("Complaints resolved within a week", 90, "percent", 20),
      N("Cost per shipment within budget", 100, "percent", 20),
      T("Process improvement", "Recurring problems are found, fixed and written into the procedure.", 20),
      T("Team leadership", "The operations team knows its priorities and is trained for them.", 15),
    ],
  },
  {
    name: "Managing Director",
    also: ["General Manager", "Chief Executive Officer", "CEO", "Country Manager", "Director"],
    lines: [
      N("Revenue against budget", 100, "percent", 30),
      N("Profit margin", 15, "percent", 20),
      T("Strategy delivered", "The year's plan is delivered, and the owners are kept informed.", 20),
      T("Key clients kept", "Key clients are retained and their complaints are resolved quickly.", 15),
      T("Leadership", "Managers have clear objectives and are developed.", 15),
    ],
  },
  {
    name: "Sales Executive",
    also: ["Sales Representative", "Sales Officer", "Business Development Officer", "Business Development Manager", "Account Manager", "Sales Manager"],
    lines: [
      N("Prospects gained", 20, "count", 30, "crm_prospects_gained"),
      N("Prospects turned into clients", 5, "count", 30, "crm_prospects_converted"),
      T("Pipeline follow up", "Every open prospect has a next step with a date.", 20),
      T("Client relationships", "Existing clients are visited and kept informed.", 10),
      P(10),
    ],
  },
  {
    name: "Customer Service Officer",
    also: ["Customer Care Officer", "Customer Service Representative", "Client Service Officer", "Customer Care Agent"],
    lines: [
      N("Enquiries answered the same day", 95, "percent", 25),
      N("First response time", 1, "hours", 20),
      N("Complaints resolved", 90, "percent", 25),
      T("Courtesy and clarity", "Clients are answered politely, clearly and with the facts.", 15),
      P(15),
    ],
  },
  {
    name: "Driver",
    also: ["Delivery Driver", "Truck Driver", "Chauffeur", "Dispatch Rider"],
    lines: [
      N("Deliveries on time", 95, "percent", 30),
      N("Accidents and incidents", 0, "count", 20),
      T("Vehicle checks", "The daily vehicle check is done and logged before each trip.", 20),
      P(15),
      C(15),
    ],
  },
  {
    name: "Warehouse Operative",
    also: ["Storekeeper", "Store Keeper", "Warehouse Assistant", "Warehouse Clerk", "Warehouse Supervisor"],
    lines: [
      N("Stock count accuracy", 99, "percent", 30),
      N("Orders picked without error", 98, "percent", 25),
      T("Safety and tidiness", "The work area is safe, clean and organised.", 15),
      P(15),
      C(15),
    ],
  },
  {
    name: "Customs Declarant",
    also: ["Customs Agent", "Clearing Agent", "Customs Officer", "Transit Agent", "Freight Forwarder"],
    lines: [
      N("Declarations cleared without query", 95, "percent", 30),
      N("Average clearance time", 2, "days", 25),
      N("Penalties and fines", 0, "count", 20),
      T("Compliance", "Declarations follow the current customs rules, with every document complete.", 15),
      P(10),
    ],
  },
  {
    name: "HR Officer",
    also: ["Human Resources Officer", "HR Assistant", "HR Manager", "Human Resources Manager"],
    lines: [
      N("Payroll inputs on time", 100, "percent", 25),
      N("Days to fill a vacancy", 30, "days", 20),
      N("Staff records complete", 100, "percent", 20),
      T("Employee relations", "Staff questions are answered quickly and fairly.", 20),
      P(15),
    ],
  },
  {
    name: "IT Support",
    also: ["IT Support Officer", "IT Officer", "IT Technician", "Systems Administrator", "IT Support Technician"],
    lines: [
      N("Tickets resolved in the agreed time", 90, "percent", 30),
      N("First response time", 1, "hours", 20),
      N("System uptime", 99, "percent", 20),
      T("Backups and security", "Backups run and are tested; accounts and devices are kept secure.", 20),
      P(10),
    ],
  },
  {
    name: "Administrative Assistant",
    also: ["Office Assistant", "Administrative Officer", "Secretary", "Receptionist", "Office Manager"],
    lines: [
      N("Tasks completed on time", 95, "percent", 30),
      T("Filing and records", "Documents are filed the same day and can be found by anyone who needs them.", 20),
      T("Visitors and calls", "Visitors and callers are welcomed and passed on promptly.", 20),
      P(15),
      A(15),
    ],
  },
  {
    name: "Procurement Officer",
    also: ["Purchasing Officer", "Buyer", "Procurement Manager"],
    lines: [
      N("Purchase orders issued on time", 95, "percent", 25),
      N("Savings against quotes", 5, "percent", 20),
      N("Purchase files complete", 100, "percent", 20),
      T("Supplier performance", "Suppliers are reviewed and problems are raised with them in writing.", 20),
      P(15),
    ],
  },
];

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
