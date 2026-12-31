/**
 * Interactive action forms — field metadata for the copilot (AI_ARCHITECTURE §7).
 *
 * When the assistant proposes a create/post action, the copilot renders a typed
 * FORM instead of asking the user to type raw values: enum fields become
 * dropdowns from the schema, and reference fields (client_id, entity_id, …)
 * become dropdowns populated live from the matching list-read.
 *
 * The field → list-read mapping is CONVENTION-first (client_id → list_clients)
 * with an OVERRIDES map for the irregular ones (grn_id → list_goods_received),
 * and is only used when the resolved read is actually available (ai_enabled) for
 * the caller — so a field never advertises a picker the runtime can't serve.
 */
"use strict";

const { INCOTERMS } = require("@praxis/shared/data/incoterms");
const { dayFirst } = require("../../shared/date/day-first");
const { openToForms } = require("../../middleware/pick-list");

/**
 * Where a PERSON is picked from, best first.
 *
 * `list_users` is Security's user list (MOD-67), which only an administrator
 * holds, so for everyone else the picker fell back to a box asking for a raw
 * user id: the Assigned To of a task and every guest of an event (10/12/2026).
 * `find_assignees` is My Workspace's own lookup of active people, open to
 * anyone who can make a task, and returns `user_id` + `full_name` only.
 */
const PEOPLE = ["list_users", "find_assignees"];

// Irregular field → list-read mappings the pluralisation convention can't
// derive. A list is tried in order, and the first read the caller holds wins.
const OVERRIDES = {
  owner_ops_id: PEOPLE,
  owner_sales_id: PEOPLE,
  owner_id: PEOPLE,
  requested_by: PEOPLE,
  assigned_to: PEOPLE,
  user_id: PEOPLE,
  grn_id: "list_goods_received",
  pr_id: "list_purchase_requests",
  po_id: "list_purchase_orders",
  dossier_id: "list_dossiers",
  costing_id: "list_costings",
  service_type_id: "list_service_types",
  entity_id: "list_entities",
  connection_id: "list_mail_connections",
  item_id: "list_inventory",
  account_id: "list_accounts",
  treasury_account_id: "list_treasury_accounts",
  jurisdiction_id: "list_tax_jurisdictions",
  employee_id: "list_employees",
  // The vacancy's own on a card that says which vacancy, else every candidate.
  applicant_id: ["list_applicants", "list_candidates"],
};

const IRREGULAR_PLURAL = { entity: "entities" };

function pluralize(word) {
  if (IRREGULAR_PLURAL[word]) return IRREGULAR_PLURAL[word];
  if (/y$/.test(word)) return word.replace(/y$/, "ies"); // currency→currencies, opportunity→opportunities
  if (/(s|x|ch|sh)$/.test(word)) return `${word}es`;
  return `${word}s`;
}

/** A field that plausibly references another record. */
function isRefField(key) {
  return key.endsWith("_id") || key.endsWith("_by") || key in OVERRIDES;
}

/**
 * The lists a card may choose from, for one person: read key → the facts that
 * list cannot do without. `mine` is what the person may run (tool-access.js);
 * the few lists of `all` that every form may choose from are theirs too
 * (middleware/pick-list.js), as on the screens.
 */
const choicesFrom = (mine, all = mine) =>
  new Map([...mine, ...all.filter((t) => openToForms(t.action_key))]
    .filter((t) => !t.is_write)
    .map((t) => [t.action_key, (t.payload_schema && t.payload_schema.required) || []]));

/** What a list has to be told before it answers: a vacancy's applicants, the vacancy. A plain Set of keys does not say. */
const neededBy = (reads, list) => (reads && typeof reads.get === "function" && reads.get(list)) || [];

/**
 * The list-read that supplies options for a reference field, or null.
 * `availableReads` holds the read action_keys that are ai_enabled for the
 * caller (`choicesFrom`, or a Set of them) — the resolved read must be in it,
 * else we return null (no picker). `card` is the form's own fields: a list that
 * is of one record is offered only where the card says which.
 */
function resolveRef(key, availableReads, card = {}) {
  const inSet = (k) => k && availableReads && availableReads.has(k) && neededBy(availableReads, k).every((need) => need !== key && need in card);
  if (OVERRIDES[key]) {
    const hit = [].concat(OVERRIDES[key]).find(inSet);
    if (hit) return hit;
  }
  const base = key.replace(/_id$/, "");
  const candidates = [`list_${pluralize(base)}`, `list_${base}s`, `list_${base}`];
  return candidates.find(inSet) || null;
}

/** "service_type_id" → "Service Type"; "bl_mawb" → "Bl Mawb". */
function humanize(key) {
  return key
    .replace(/_id$/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/**
 * How an enum value reads in the card: "IN_PROGRESS" as "In Progress", as the
 * screens say it, never the stored code (the card showed Priority "HIGH"; Praxis
 * AI audit A29). A value that is not a code is shown as it is.
 */
function optionLabel(v) {
  const s = String(v);
  // A lower-case code ("meeting", "pickup", "this") is a code all the same: the
  // calendar's Type list read "meeting" on the card and "Meeting" on the screen.
  if (!/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(s) && !/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(s)) return s;
  // Title Case, as a status reads on the screens ("In Progress", "To Do").
  return s.toLowerCase().split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

/**
 * A string pattern that is a date: "date" when it stops at the day, "datetime"
 * when it goes on to a time (even an optional one), null when it is not a date.
 */
function datePattern(pattern) {
  if (typeof pattern !== "string") return null;
  const B = String.fromCharCode(92);
  const day = "^" + B + "d{4}-" + B + "d{2}-" + B + "d{2}";
  if (!pattern.startsWith(day)) return null;
  const rest = pattern.slice(day.length);
  if (rest === "$") return "date";
  return /:/.test(rest) ? "datetime" : null;
}

/**
 * Per-field UI hints for one action's payload schema. Widget is `select` for
 * enums (options carried inline) and for reference fields (options fetched from
 * `ref` via /ai/options, told the card's own `of` fields when the list is of one
 * record), `number` for numeric fields, else `text`.
 */
/**
 * Fields the card never draws. `force` books past a clash warning: it is offered
 * as the "Book it anyway" button once the server has named the clash, never as
 * a Yes/No nobody can read before there is anything to override.
 */
const HIDDEN = new Set(["force"]);

function buildFieldMeta(schema, availableReads) {
  const meta = {};
  if (!schema || !schema.properties) return meta;
  const required = new Set(schema.required || []);
  for (const [key, prop] of Object.entries(schema.properties)) {
    if (HIDDEN.has(key)) continue;
    const base = { label: humanize(key), required: required.has(key) };
    // A repeat rule is an iCal RRULE nobody should be asked to type. The card
    // offers the screen's own choices (Daily, Weekly…) and reads a rule the
    // model wrote back as a sentence.
    if (key === "recurrence_rule") {
      meta[key] = { ...base, label: "Repeats", widget: "recurrence" };
      continue;
    }
    // Array of objects (line items, narratives) → repeatable rows, each row a
    // mini-form built from the item's own fields. Scalar arrays and free-form
    // objects have no sensible single-input widget, so they stay hidden (whatever
    // the model pre-filled is carried through on submit).
    if (prop && prop.type === "array") {
      if (prop.items && prop.items.properties) {
        meta[key] = { ...base, widget: "array", item_fields: buildFieldMeta(prop.items, availableReads) };
      }
      continue;
    }
    if (prop && prop.type === "object") continue;
    if (Array.isArray(prop.enum) && prop.enum.length) {
      meta[key] = { ...base, widget: "select", options: prop.enum.map((v) => ({ value: v, label: optionLabel(v) })) };
    } else if (prop.type === "boolean") {
      meta[key] = { ...base, widget: "boolean" };
    } else if (prop.type === "number" || prop.type === "integer") {
      // Bounds ride along so the input can enforce them before submit rather
      // than letting the server be the first thing that says no.
      meta[key] = {
        ...base,
        widget: "number",
        ...(typeof prop.minimum === "number" ? { min: prop.minimum } : {}),
        ...(typeof prop.maximum === "number" ? { max: prop.maximum } : {}),
        ...(prop.type === "integer" ? { step: 1 } : {}),
      };
    } else if (key === "incoterm") {
      // The eleven Incoterms 2020: a fixed list, so a dropdown, never a box a
      // person types "fob" into (10/12/2026, free-text audit).
      meta[key] = { ...base, widget: "select", options: INCOTERMS.map((t) => ({ value: t.code, label: `${t.code} (${t.name_en})` })) };
    } else if (key === "currency" || key.endsWith("_currency")) {
      // A currency is a code from the tenant's own active list. 27 AI writes
      // asked for one as free text (10/12/2026, free-text audit).
      const ref = availableReads && availableReads.has("list_currencies") ? "list_currencies" : null;
      meta[key] = ref ? { ...base, widget: "select", ref } : { ...base, widget: "text", maxLength: 3 };
    } else if (isRefField(key)) {
      const ref = resolveRef(key, availableReads, schema.properties);
      const of = neededBy(availableReads, ref);
      meta[key] = ref ? { ...base, widget: "select", ref, ...(of.length ? { of } : {}) } : { ...base, widget: "text" };
    } else if (prop.format === "date" || prop.format === "date-time" || datePattern(prop.pattern)) {
      // A real date input, now that the schema says so. Previously every date
      // was a free-text box the user could type anything into — and the model's
      // pre-fill was the only thing keeping the format plausible. A validator
      // that spells its date as a regex (tasks' `due_at`) says so too: the
      // card showed "2026-12-11T10:00" in a plain box (Praxis AI audit A29).
      meta[key] = { ...base, widget: prop.format === "date" || datePattern(prop.pattern) === "date" ? "date" : "datetime" };
    } else {
      meta[key] = {
        ...base,
        widget: "text",
        // `format` reaches the client so an email/url field can use the right
        // input type and the browser's own validation; `maxLength` caps the box.
        ...(prop.format ? { format: prop.format } : {}),
        ...(typeof prop.maxLength === "number" ? { maxLength: prop.maxLength } : {}),
      };
    }
  }
  return meta;
}

/**
 * How a record is named in a card's list, the first there is of each line.
 *
 * A client, a person or a company is its name, then its number. A paper is its
 * number, what it is called and whose it is: a file used to be named by its
 * client alone, so nine files of one client read the same and a search by number
 * found nothing (the field searches what it shows). A record with neither, such
 * as a payroll run, had only its id to show; it is whose it is, and which one
 * (31/12/2026).
 */
const NAMES = ["name", "full_name", "legal_name"];
const NUMBERS = ["doc_number", "ref", "reference", "public_ref", "number", "plate", "code"];
const TITLES = ["company_name", "display_name", "title", "label", "subject", "item_name", "role_title"];
const WHOSE = ["client_name", "supplier_name", "employee_name", "registration", "provider_name", "vacancy_title"];
const WHICH = ["period_code", "work_date", "starts_on", "kind", "type", "effective_from"];
const FAILING_THAT = ["entity_name", "email", "doc_type"];

function nameOf(row, lang) {
  const first = (keys) => {
    const key = keys.find((k) => row[k] !== undefined && row[k] !== null && row[k] !== "" && (typeof row[k] !== "object" || row[k] instanceof Date));
    return key ? row[key] : null;
  };
  // "INSURANCE" is a code and reads as a word; "DHL" is a name and is left alone.
  const inWords = (v) => (v === null ? null : v instanceof Date || /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? dayFirst(v) : optionLabel(v));
  const theirs = (k) => [`${k}_${lang === "fr" ? "fr" : "en"}`, `${k}_en`, `${k}_fr`];

  const name = first([...theirs("name"), ...NAMES]);
  let parts = [name, first(["ref"]), first(["vacancy_title"])];
  if (name === null) {
    parts = [first(NUMBERS), first([...theirs("label"), ...theirs("title"), ...TITLES])];
    const whose = first(WHOSE);
    if (parts.some((p) => p !== null)) parts.push(whose);
    else parts = [whose, inWords(first(WHICH)), whose === null ? inWords(first(FAILING_THAT)) : null];
  }
  return [...new Set(parts.filter((p) => p !== null).map(String))].join(", ");
}

/**
 * Map raw read rows to {value, label} option pairs. Value = the row's own id
 * (`id`, or its first *_id column); label = `nameOf`, falling back to the value
 * so an option is never blank.
 */
function rowsToOptions(data, limit = 100, { lang = "en" } = {}) {
  const rows = Array.isArray(data) ? data : Array.isArray(data && data.rows) ? data.rows : Array.isArray(data && data.items) ? data.items : [];
  return rows.slice(0, limit).map((row) => {
    if (row === null || typeof row !== "object") return { value: row, label: String(row) };
    // A plain `id` first: a deposit invoice's row begins with its client's
    // `client_id`, and choosing one sent the client in its place. A table keyed
    // by a CODE rather than an id (currency: 'XAF', an account: 4111) begins with
    // it, and is valued by it, which is what the field stores.
    const keys = Object.keys(row);
    const idKey = row.id !== undefined ? "id" : keys[0] === "code" ? "code" : keys.find((k) => k.endsWith("_id")) || (row.code !== undefined ? "code" : null);
    const value = idKey ? row[idKey] : row.value !== undefined ? row.value : JSON.stringify(row);
    if (idKey === "code") {
      const name = nameOf({ ...row, code: null }, lang);
      return { value, label: name ? `${row.code} (${name})` : String(row.code) };
    }
    return { value, label: nameOf(row, lang) || String(value) };
  });
}

module.exports = { HIDDEN, PEOPLE, choicesFrom, buildFieldMeta, datePattern, optionLabel, resolveRef, rowsToOptions, isRefField };
