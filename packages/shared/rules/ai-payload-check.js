"use strict";
/**
 * What a Praxis AI action card may submit: ONE definition, run by the server and
 * by the card.
 *
 * Moved here from `src/services/ai/orchestrator.service.js` (10/12/2026) so the
 * card checks a field when the person leaves it with exactly the rules the
 * server will apply on Confirm. Two copies would drift, and a card that says
 * "Ready" about a value the server then refuses is worse than no check at all.
 *
 * It requires nothing, and must not: the client bundles it by deep path.
 *
 * ── LENIENT, WITH TYPE CHECKING ────────────────────────────────────────────
 *
 * THE FIELD CONFUSION FIX. An earlier version rejected unknown keys: if the
 * model sent `client_name` instead of `client_id`, the action was refused even
 * though the assistant had all the right details. Now only REQUIRED fields are
 * enforced, unknown fields pass through and the executor ignores them.
 *
 * TYPE CHECKING is COERCIVE: a string "123" where a number is expected is
 * accepted (the model often stringifies), as is "true"/"false" for a boolean.
 * The module's own Zod schema is the final gate at execution time. Only CLEARLY
 * wrong types are refused: an object where a string is expected, and so on.
 *
 * ── FORMATS (review 16 Sep 2026 #17) ───────────────────────────────────────
 *
 * The catalogue schema carries `format`/`pattern`/bounds since the registrar
 * stopped flattening them. Checking them at PROPOSE time is the whole value of
 * having carried them: `create_lead` with a person's name in `owner_user_id`
 * used to reach the module's Zod validator at execute time and fail there,
 * after the confirm. A format is only judged when the schema declares one, and
 * a wrong-looking value is never silently corrected.
 *
 * ── TWO SHAPES OF THE SAME ANSWER ──────────────────────────────────────────
 *
 * `validatePayload` returns sentences ("'owner_user_id' must be a uuid"). They
 * are stored on the action run and read by the model, so they name the key.
 *
 * `payloadProblems` returns `{ field, message, note }`: the same sentence plus
 * a short note to print UNDER the field on the card, where the label already
 * names it and "uuid" means nothing to the person reading.
 *
 * The raw value is never echoed in either: it can be a client's email or tax
 * id, and these strings are stored and shown.
 */

const FORMAT_RE = {
  // The shape every validator here accepts (`z.string().guid()`), version and
  // variant left open: the product plants ids like 11111111-1111-1111-1111-111111111111
  // (the first tax jurisdiction), and a stricter rule refused them on a card
  // that had offered them in its own list.
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  // Date-only and date-time are checked shape-first then for real calendar
  // validity, so "2026-02-31" is refused rather than handed to Postgres.
  date: /^\d{4}-\d{2}-\d{2}$/,
  "date-time": /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i,
  uri: /^[a-z][a-z0-9+.-]*:\/\/[^\s]+$/i,
  ipv4: /^(\d{1,3}\.){3}\d{1,3}$/,
  time: /^\d{2}:\d{2}(:\d{2})?$/,
};

/** The note under a field whose format is wrong. A uuid is a record to pick. */
const FORMAT_NOTE = {
  uuid: "Pick one from the list",
  email: "Enter an email address",
  uri: "Enter a web address",
  date: "Enter a date",
  "date-time": "Enter a date and time",
  ipv4: "Enter an IP address",
  time: "Enter a time",
};

const p = (field, message, note) => ({ field, message, note });

/** Whether YYYY-MM-DD at the start of `value` is a real day (2026-02-31 is not). */
function isRealDay(value) {
  // `Date.parse` ROLLS OVER an out-of-range day ("2026-02-31" is 3 March), and a
  // silent 3-day shift on a due date is worse than the refusal, so the parsed
  // date is compared back against the digits that were written.
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return !Number.isNaN(parsed.getTime()) && parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d;
}

/** What is wrong with a string `value`, or null. */
function formatProblem(key, prop, value) {
  if (typeof value !== "string" || value === "") return null;
  const fmt = prop.format;
  if (fmt && FORMAT_RE[fmt]) {
    if (!FORMAT_RE[fmt].test(value)) return p(key, `'${key}' must be a ${fmt === "uri" ? "URL" : fmt}`, FORMAT_NOTE[fmt]);
    if ((fmt === "date" || fmt === "date-time") && !isRealDay(value)) return p(key, `'${key}' is not a real date`, "Not a real date");
  }
  if (prop.pattern) {
    let re = null;
    // A malformed pattern in the catalogue must not throw inside validation:
    // an unusable rule is skipped, never turned into a false rejection.
    try { re = new RegExp(prop.pattern); } catch { re = null; }
    if (re && !re.test(value)) return p(key, `'${key}' is not in the expected format`, "Not in the expected format");
    // A pattern that spells a date (tasks' `due_at`) is a date all the same.
    if (re && /^\^\\d\{4\}-\\d\{2\}-\\d\{2\}/.test(prop.pattern) && !isRealDay(value)) {
      return p(key, `'${key}' is not a real date`, "Not a real date");
    }
  }
  if (typeof prop.minLength === "number" && value.length < prop.minLength) {
    const n = `${prop.minLength} character${prop.minLength === 1 ? "" : "s"}`;
    return p(key, `'${key}' must be at least ${n}`, `At least ${n}`);
  }
  if (typeof prop.maxLength === "number" && value.length > prop.maxLength) {
    return p(key, `'${key}' must be at most ${prop.maxLength} characters`, `At most ${prop.maxLength} characters`);
  }
  return null;
}

/** What is wrong with a numeric `value`, or null. */
function numberProblem(key, prop, value) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null; // not a number at all: the type check owns that
  if (prop.type === "integer" && !Number.isInteger(n)) return p(key, `'${key}' must be a whole number`, "Must be a whole number");
  if (typeof prop.minimum === "number" && n < prop.minimum) return p(key, `'${key}' must be at least ${prop.minimum}`, `At least ${prop.minimum}`);
  if (typeof prop.maximum === "number" && n > prop.maximum) return p(key, `'${key}' must be at most ${prop.maximum}`, `At most ${prop.maximum}`);
  if (typeof prop.exclusiveMinimum === "number" && n <= prop.exclusiveMinimum) return p(key, `'${key}' must be greater than ${prop.exclusiveMinimum}`, `More than ${prop.exclusiveMinimum}`);
  if (typeof prop.exclusiveMaximum === "number" && n >= prop.exclusiveMaximum) return p(key, `'${key}' must be less than ${prop.exclusiveMaximum}`, `Less than ${prop.exclusiveMaximum}`);
  return null;
}

const blank = (v) => v === undefined || v === null || v === "";

/**
 * Every problem with ONE field's value, or null. The card runs this when the
 * person leaves the field; `payloadProblems` runs it on every field.
 */
function fieldProblem(key, prop, value, required) {
  if (blank(value)) return required ? p(key, `missing '${key}'`, "Required") : null;
  if (!prop || !prop.type) return null; // unknown field or no type declared
  const actual = typeof value;
  if (prop.type === "string" && actual === "object" && !Array.isArray(value)) return p(key, `'${key}' must be a string, got object`, "Must be text");
  if (prop.type === "number" && actual === "object") {
    // Allow stringified numbers ("123" is 123), refuse objects and arrays.
    if (isNaN(Number(value))) return p(key, `'${key}' must be a number`, "Must be a number");
  } else if (prop.type === "boolean" && actual === "object") {
    return p(key, `'${key}' must be a boolean`, "Choose yes or no");
  } else if (prop.type === "array" && !Array.isArray(value)) {
    return p(key, `'${key}' must be an array`, "Must be a list");
  }
  // Enum membership, for strings only (the model may stringify an enum value).
  // An enum member is not additionally a format or pattern candidate.
  if (Array.isArray(prop.enum) && prop.enum.length && actual === "string") {
    return prop.enum.includes(value) ? null : p(key, `'${key}' must be one of: ${prop.enum.join(", ")}`, "Pick one of the options");
  }
  if (prop.type === "string") return formatProblem(key, prop, value);
  if (prop.type === "number" || prop.type === "integer") return numberProblem(key, prop, value);
  if (prop.type === "array" && Array.isArray(value)) {
    if (typeof prop.minItems === "number" && value.length < prop.minItems) {
      const n = `${prop.minItems} item${prop.minItems === 1 ? "" : "s"}`;
      return p(key, `'${key}' needs at least ${n}`, `Add at least ${n}`);
    }
    if (typeof prop.maxItems === "number" && value.length > prop.maxItems) {
      return p(key, `'${key}' allows at most ${prop.maxItems} items`, `At most ${prop.maxItems}`);
    }
  }
  return null;
}

/** Every problem with a payload, as `{ field, message, note }`, required fields first. */
function payloadProblems(schema, payload) {
  const out = [];
  const props = (schema && schema.properties) || {};
  const body = payload && typeof payload === "object" ? payload : {};
  const required = new Set((schema && schema.required) || []);
  for (const key of required) {
    if (blank(body[key])) out.push(p(key, `missing '${key}'`, "Required"));
  }
  for (const [key, value] of Object.entries(body)) {
    if (blank(value)) continue;
    const problem = fieldProblem(key, props[key], value, false);
    if (problem) out.push(problem);
  }
  return out;
}

/** The same problems as sentences naming the key: what the run stores and the model reads. */
function validatePayload(schema, payload) {
  return payloadProblems(schema, payload).map((x) => x.message);
}

/**
 * Turn stored sentences back into `{ field: note }` for the card. The run keeps
 * only the sentences (`ai_action_run.validation_error`), and a card restored
 * from history has nothing else, so the key is read back out of the quotes.
 */
function notesFromMessages(messages) {
  const out = {};
  for (const m of messages || []) {
    const match = /'([^']+)'/.exec(String(m));
    if (!match || out[match[1]]) continue;
    const key = match[1];
    const s = String(m);
    let note = "Check this value";
    if (s.startsWith("missing ")) note = "Required";
    else if (/must be a uuid$/.test(s)) note = FORMAT_NOTE.uuid;
    else if (/must be one of/.test(s)) note = "Pick one of the options";
    else if (/is not a real date$/.test(s)) note = "Not a real date";
    else if (/is not in the expected format$/.test(s)) note = "Not in the expected format";
    else {
      const tail = /' (must|needs|allows) (.+)$/.exec(s);
      if (tail) {
        // "must be at least 3" → "At least 3"; "must be a number" → "Must be a number".
        const rest = tail[2].replace(/^be (?=at |more |less )/, "");
        const text = tail[1] === "must" ? (rest === tail[2] ? `must ${rest}` : rest) : `${tail[1]} ${rest}`;
        note = text.replace(/^./, (c) => c.toUpperCase());
      }
    }
    out[key] = note;
  }
  return out;
}

exports.FORMAT_RE = FORMAT_RE;
exports.fieldProblem = fieldProblem;
exports.payloadProblems = payloadProblems;
exports.validatePayload = validatePayload;
exports.notesFromMessages = notesFromMessages;
