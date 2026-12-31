/**
 * The assistant's data engine: what a read returned, kept on the server for the
 * turn, and what the model is shown of it.
 *
 * THE DEFECT THIS REPLACES (tracker B-13, the SmartLS demonstration of
 * 3 Dec 2026). Asked "how many employees does SmartLS have", Praxis AI listed
 * three and said the data was cut off mid-entry. It was. Every read result was
 * `JSON.stringify(rows).slice(0, 6000)`: `list_employees` returns every column
 * of every employee (identity, social security, pay, bank block, personal
 * block), about two kilobytes each, so six thousand characters held three
 * people and stopped inside the fourth. No total was ever sent, and list reads
 * stop at 50 rows anyway, so "how many" could not be answered even before the
 * cut.
 *
 * THE DESIGN (after MyCity App's engine, which the owner rates highly): the
 * model never receives bulk rows and never has to type a figure it read.
 *   · A read's rows become a DATASET, held here for the turn: every page of it
 *     (up to `MAX_ROWS`), after the reader's field masks have been applied.
 *   · The model gets a DIGEST: how many rows, every column with its type, the
 *     column's figures over ALL rows (sum, min, max, average; the most common
 *     values with their counts; the date range), and a small sample. A digest
 *     is valid JSON of bounded size, always: it is built small, never cut.
 *   · Two tools let the model go further without seeing everything:
 *     `query_data` (chosen columns, filters, sort, up to 50 rows at a time) and
 *     `aggregate_data` (count / sum / average / min / max by up to two columns
 *     and by month, quarter or year), computed here over every row.
 *   · Charts and tables (`answer-visuals.js`) are drawn from the same datasets
 *     by the server, so the numbers on screen are the numbers in the data.
 *
 * Nothing here calls a model, and nothing here reads the database: rows come in
 * from the orchestrator's read executor, already masked.
 */
"use strict";

/** The most rows one dataset holds. Above it the digest says the set is partial. */
const MAX_ROWS = 5000;
/** Rows asked for per page when a list read is paged through. */
const PAGE_SIZE = 200;
/** Rows in a digest's sample, and the most `query_data` returns in one call. */
const SAMPLE_ROWS = 15;
const QUERY_MAX_ROWS = 50;
/**
 * As many rows as a page holds, and no count of all of them: there may be more.
 * Only the lengths our services cut a page at, and none so short that a record's
 * own lines often come to exactly that many.
 */
const FULL_PAGES = new Set([50, 100, 200, 250, 500, 1000]);
/** Groups an aggregate returns in full; the rest are folded into one "Other" line. */
const AGG_MAX_GROUPS = 60;
/** A digest's ceiling in characters. Reached by dropping detail, never by cutting text. */
const DIGEST_MAX_CHARS = 12_000;
/** The longest text cell shown in a sample. */
const CELL_MAX = 80;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const NUMERIC_RE = /^-?\d+(\.\d+)?$/;
/**
 * Column names whose numeric-looking text is a quantity, not a code. Postgres
 * returns `numeric` as a string ("250000.00"), so a salary arrives as text; a
 * staff number ("0012") or a phone number must NOT be summed. The name decides.
 */
const QUANTITY_NAME = /(amount|total|salary|salaries|price|cost|qty|quantity|count|rate|balance|gross|net|value|days|hours|weight|volume|percent|pct|margin|fee|tax|vat|paid|due|budget|spent|revenue|income|expense|debit|credit|score|age|km|mileage|litres|liters|capacity|headcount|tonnage|teu|pieces|units)/i;

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);

/** The rows inside a read result, and the total it reported, or null if it is not a list. */
function rowsOf(result) {
  if (Array.isArray(result)) {
    return result.length === 0 || result.every(isPlainObject) ? { rows: result, total: null } : null;
  }
  if (isPlainObject(result)) {
    for (const key of ["rows", "data", "items", "results", "records"]) {
      const v = result[key];
      if (Array.isArray(v) && (v.length === 0 || v.every(isPlainObject))) {
        const total = [result.total, result._total, result.count, result.total_count].find((x) => Number.isFinite(Number(x)) && x !== null && x !== "");
        return { rows: v, total: total !== undefined ? Number(total) : null };
      }
    }
  }
  return null;
}

/** "employment_type" → "Employment type": what the model may say to a person. */
/**
 * A column key as a person reads it in a table header: Title Case, because a
 * column header is chrome (CLAUDE.md, the sixth rule), with the abbreviations
 * this product's columns carry kept in capitals. "total_ttc" printed as
 * "Total ttc" and "vat_total" as "Vat total" on every AI answer table until
 * the Help Center audit of 09/12/2026.
 */
const ABBREVIATIONS = new Set([
  "ht", "ttc", "vat", "tva", "id", "niu", "rccm", "fx", "po", "pr", "grn", "kpi", "eta", "etd", "ata", "atd",
  "bl", "awb", "hs", "imo", "iban", "swift", "bic", "url", "sku", "uom", "xaf", "eur", "usd", "ohada", "sla", "pdf", "otp",
]);
const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "per", "the", "to", "vs"]);

function labelOf(key) {
  const words = String(key).replace(/_/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return String(key);
  return words
    .map((w, i) => {
      const lower = w.toLowerCase();
      if (ABBREVIATIONS.has(lower)) return lower.toUpperCase();
      if (i > 0 && i < words.length - 1 && SMALL_WORDS.has(lower)) return lower;
      return w[0].toUpperCase() + w.slice(1);
    })
    .join(" ");
}

function toNumber(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && NUMERIC_RE.test(v.trim())) return Number(v);
  return null;
}

/** The ISO day (YYYY-MM-DD) of a date-ish value, or null. */
function dayOf(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "string" && (DATE_RE.test(v) || DATETIME_RE.test(v))) return v.slice(0, 10);
  return null;
}

/**
 * Infer one column's type from its values.
 *   id        a uuid: the record's handle, never shown to a person
 *   number    a quantity (summable)
 *   date / datetime
 *   boolean
 *   json      an object or a list: kept for the record view, not summarised
 *   text      everything else, codes and phone numbers included
 */
function inferType(key, values) {
  const present = values.filter((v) => v !== null && v !== undefined && v !== "");
  if (!present.length) return "text";
  if (present.every((v) => typeof v === "boolean")) return "boolean";
  if (present.some((v) => isPlainObject(v) || Array.isArray(v))) return "json";
  if (present.every((v) => typeof v === "string" && UUID_RE.test(v))) return "id";
  if (present.every((v) => v instanceof Date || (typeof v === "string" && DATETIME_RE.test(v)))) {
    const timed = present.some((v) => (v instanceof Date ? v.getUTCHours() + v.getUTCMinutes() + v.getUTCSeconds() > 0 : /[T ]\d{2}:\d{2}/.test(v) && !/[T ]00:00(:00)?/.test(v)));
    return timed ? "datetime" : "date";
  }
  if (present.every((v) => typeof v === "string" && DATE_RE.test(v))) return "date";
  if (present.every((v) => typeof v === "number")) return "number";
  const numericText = present.every((v) => toNumber(v) !== null);
  if (numericText) {
    const leadingZero = present.some((v) => typeof v === "string" && /^-?0\d/.test(v.trim()));
    if (!leadingZero && (QUANTITY_NAME.test(key) || present.some((v) => typeof v === "string" && v.includes(".")))) return "number";
  }
  return "text";
}

/** Columns of a row set: name, label, type, and how many rows carry a value. */
function columnsOf(rows) {
  const keys = [];
  const seen = new Set();
  for (const r of rows.slice(0, 200)) {
    for (const k of Object.keys(r)) {
      if (!seen.has(k) && !k.startsWith("_")) {
        seen.add(k);
        keys.push(k);
      }
    }
  }
  return keys.map((key) => {
    const values = rows.map((r) => r[key]);
    const type = inferType(key, values.slice(0, 500));
    const filled = values.filter((v) => v !== null && v !== undefined && v !== "").length;
    return { key, label: labelOf(key), type, filled };
  });
}

const round = (n, dp = 2) => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

/** The figures for one column over every row. */
function statsOf(col, rows) {
  const values = rows.map((r) => r[col.key]).filter((v) => v !== null && v !== undefined && v !== "");
  if (!values.length) return {};
  if (col.type === "number") {
    const nums = values.map(toNumber).filter((x) => x !== null);
    if (!nums.length) return {};
    const sum = nums.reduce((a, b) => a + b, 0);
    return { sum: round(sum), min: Math.min(...nums), max: Math.max(...nums), avg: round(sum / nums.length) };
  }
  if (col.type === "date" || col.type === "datetime") {
    const days = values.map(dayOf).filter(Boolean).sort();
    return days.length ? { from: days[0], to: days[days.length - 1] } : {};
  }
  if (col.type === "text" || col.type === "boolean") {
    const counts = new Map();
    for (const v of values) {
      const s = String(v);
      counts.set(s, (counts.get(s) || 0) + 1);
    }
    const distinct = counts.size;
    // A column where nearly every row differs (names, references) has no
    // "most common value" worth sending; its distinct count says enough.
    if (distinct > 40 && distinct > values.length * 0.5) return { distinct };
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([value, count]) => [value.slice(0, 60), count]);
    return { distinct, top };
  }
  return {};
}

/** One cell as the model sees it in a sample: short, and never an object. */
function cellOut(v, type) {
  if (v === null || v === undefined) return null;
  if (type === "json") return Array.isArray(v) ? `[${v.length} items]` : "{…}";
  if (v instanceof Date) return type === "date" ? dayOf(v) : v.toISOString().slice(0, 16).replace("T", " ");
  if (typeof v === "string" && v.length > CELL_MAX) return `${v.slice(0, CELL_MAX)}…`;
  return v;
}

/** Which columns a sample shows: the first id (so follow-up reads can name the record), then the rest that say something. */
function sampleColumns(columns, hidden) {
  const out = [];
  const firstId = columns.find((c) => c.type === "id");
  if (firstId) out.push(firstId);
  for (const c of columns) {
    if (c === firstId || c.type === "json" || c.type === "id" || hidden.has(c.key) || c.filled === 0) continue;
    out.push(c);
  }
  return out;
}

/**
 * The turn's datasets. One per read (and one per aggregate), addressed by a
 * short id the model quotes back: "d1", "d2", "d1a1".
 */
class TurnData {
  constructor({ hiddenKeys = [] } = {}) {
    this.sets = new Map();
    this.seq = 0;
    // Response property names the reader's role may not see (field masks),
    // so a column nulled by a mask is reported as hidden, not as empty.
    this.hidden = new Set(hiddenKeys);
  }

  /** Register rows; returns the dataset. `covers`: what its figures cover, in words, when the read says so (figures-cover.js). */
  add({ source, label, payload = {}, rows, total = null, complete = true, parent = null, op = null, path = null, covers = null }) {
    const id = parent ? `${parent}a${(this.sets.get(parent).children += 1)}` : `d${(this.seq += 1)}`;
    const columns = columnsOf(rows);
    // `path`: for a list found INSIDE one record (a dossier's cost lines), the
    // key it sat under, so the list can be found again when it is re-read.
    const ds = { id, source, label: label || source, payload, rows, total, complete, columns, children: 0, parent, op, path, covers };
    this.sets.set(id, ds);
    return ds;
  }

  get(id) {
    return this.sets.get(String(id || "").trim()) || null;
  }

  list() {
    return [...this.sets.values()];
  }

  /**
   * Take a read's (masked) result and return what the model is shown, as text.
   *
   *   · A list → a dataset, shown as its digest.
   *   · One record → the record itself, made compact: long text shortened, and
   *     any list inside it longer than a few rows registered as its own dataset
   *     (a dossier's cost lines, an invoice's lines), shown as a reference the
   *     model can query, aggregate or chart.
   *   · Anything else → as it is, made compact.
   *
   * Always valid JSON under `DIGEST_MAX_CHARS`.
   */
  ingest({ source, label, payload = {}, data, complete = true, total = null }) {
    const r = rowsOf(data);
    if (r) {
      const covers = isPlainObject(data) && typeof data.covers === "string" ? data.covers : null;
      const ds = this.add({ source, label, payload, rows: r.rows, total: total !== null ? total : r.total, complete, covers });
      return { text: this.digest(ds), dataset: ds };
    }
    const compact = (value, depth, path, strMax, nestAt) => {
      if (value === null || value === undefined) return value;
      if (value instanceof Date) return dayOf(value);
      if (typeof value === "string") return value.length > strMax ? `${value.slice(0, strMax)}…` : value;
      if (Array.isArray(value)) {
        if (value.length > nestAt && value.every(isPlainObject)) {
          const ds = this.add({ source, label: `${label || source}: ${labelOf(path || "rows")}`, payload, rows: value, complete: !FULL_PAGES.has(value.length), path: path || null });
          return { dataset: ds.id, rows: value.length, note: "A list; use query_data or aggregate_data on this dataset." };
        }
        return value.slice(0, 50).map((v) => compact(v, depth + 1, path, strMax, nestAt));
      }
      if (isPlainObject(value)) {
        if (depth > 4) return "{…}";
        return Object.fromEntries(
          Object.entries(value)
            .filter(([k]) => !k.startsWith("_"))
            .map(([k, v]) => [k, this.hidden.has(k) ? "(hidden for this user)" : compact(v, depth + 1, k, strMax, nestAt)]),
        );
      }
      return value;
    };
    let text = JSON.stringify(compact(data, 0, "", 600, 8));
    if (text === undefined) text = "null";
    if (text.length > DIGEST_MAX_CHARS) text = JSON.stringify(compact(data, 0, "", 160, 3));
    if (text.length > DIGEST_MAX_CHARS) {
      // Still too large: a record with hundreds of scalar fields. Keep the
      // fields in order until the budget, and say how many were left out.
      const flat = compact(data, 0, "", 120, 3);
      if (isPlainObject(flat)) {
        const kept = {};
        let size = 2;
        let left = 0;
        for (const [k, v] of Object.entries(flat)) {
          const piece = JSON.stringify({ [k]: v }).length;
          if (size + piece < DIGEST_MAX_CHARS - 200) { kept[k] = v; size += piece; } else left += 1;
        }
        if (left) kept._note = `${left} more fields are not shown; ask for them by name with a narrower read.`;
        text = JSON.stringify(kept);
      } else {
        text = JSON.stringify({ note: "The result is too large to show; narrow the read with a filter." });
      }
    }
    return { text, dataset: null };
  }

  /** Columns of `ds` hidden from this reader. */
  hiddenColumns(ds) {
    return ds.columns.filter((c) => this.hidden.has(c.key)).map((c) => c.label);
  }

  /**
   * The model's view of a dataset: bounded, valid JSON, never a cut string.
   * Detail is shed in a fixed order until it fits: sample rows, then the
   * least useful sample columns, then the most-common-value lists.
   */
  digest(ds) {
    const hidden = new Set(ds.columns.filter((c) => this.hidden.has(c.key)).map((c) => c.key));
    const cols = ds.columns.map((c) => ({
      name: c.key,
      type: c.type,
      ...(hidden.has(c.key) ? { hidden: true } : { filled: c.filled, ...statsOf(c, ds.rows) }),
    }));
    let sampleCols = sampleColumns(ds.columns, hidden);
    let sampleN = Math.min(SAMPLE_ROWS, ds.rows.length);
    const build = () => ({
      dataset: ds.id,
      source: ds.label,
      ...(ds.covers ? { covers: ds.covers } : {}),
      rows: ds.rows.length,
      ...(ds.total !== null && ds.total !== undefined ? { total: ds.total } : {}),
      complete: ds.complete,
      ...(ds.complete ? {} : { note: `Only the first ${ds.rows.length} rows were read; figures cover those rows.` }),
      columns: cols,
      ...(hidden.size ? { hidden_for_this_user: [...hidden].map(labelOf) } : {}),
      sample: ds.rows.slice(0, sampleN).map((r) => Object.fromEntries(sampleCols.map((c) => [c.key, cellOut(r[c.key], c.type)]))),
    });
    let out = JSON.stringify(build());
    while (out.length > DIGEST_MAX_CHARS && sampleN > 3) {
      sampleN = Math.max(3, Math.floor(sampleN / 2));
      out = JSON.stringify(build());
    }
    while (out.length > DIGEST_MAX_CHARS && sampleCols.length > 4) {
      sampleCols = sampleCols.slice(0, Math.max(4, Math.floor(sampleCols.length * 0.7)));
      out = JSON.stringify(build());
    }
    if (out.length > DIGEST_MAX_CHARS) {
      for (const c of cols) delete c.top;
      out = JSON.stringify(build());
    }
    return out;
  }
}

// ── Filtering, sorting, aggregating: the tools' engine ─────────────────────

const OPS = ["eq", "ne", "contains", "starts_with", "gt", "gte", "lt", "lte", "in", "empty", "not_empty"];

/** Compare two cells for sorting: numbers as numbers, dates as days, text by locale. */
function compare(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined || a === "") return 1;
  if (b === null || b === undefined || b === "") return -1;
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na !== null && nb !== null) return na - nb;
  const da = dayOf(a);
  const db = dayOf(b);
  if (da && db) return da < db ? -1 : da > db ? 1 : 0;
  return String(a).localeCompare(String(b), "en", { sensitivity: "base", numeric: true });
}

function matches(row, f) {
  const v = row[f.column];
  const want = f.value;
  const text = (x) => String(x === null || x === undefined ? "" : x).toLowerCase();
  switch (f.op) {
    case "empty": return v === null || v === undefined || v === "";
    case "not_empty": return !(v === null || v === undefined || v === "");
    case "eq": return compare(v, want) === 0 || text(v) === text(want);
    case "ne": return !(compare(v, want) === 0 || text(v) === text(want));
    case "contains": return text(v).includes(text(want));
    case "starts_with": return text(v).startsWith(text(want));
    case "gt": return v !== null && v !== undefined && v !== "" && compare(v, want) > 0;
    case "gte": return v !== null && v !== undefined && v !== "" && compare(v, want) >= 0;
    case "lt": return v !== null && v !== undefined && v !== "" && compare(v, want) < 0;
    case "lte": return v !== null && v !== undefined && v !== "" && compare(v, want) <= 0;
    case "in": {
      const list = Array.isArray(want) ? want : String(want === null || want === undefined ? "" : want).split(",");
      return list.some((w) => compare(v, w) === 0 || text(v) === text(w).trim());
    }
    default: return true;
  }
}

/** Validate a column name against a dataset; returns an error sentence or null. */
function unknownColumn(ds, name) {
  if (name === null || name === undefined || name === "") return null;
  return ds.columns.some((c) => c.key === name) ? null : `There is no column "${name}" in ${ds.id}. Columns: ${ds.columns.map((c) => c.key).join(", ")}.`;
}

function applyFilters(ds, filters) {
  const list = (filters || []).filter((f) => f && f.column);
  for (const f of list) {
    const bad = unknownColumn(ds, f.column);
    if (bad) return { error: bad };
    if (!OPS.includes(f.op)) return { error: `Unknown filter "${f.op}". Use one of: ${OPS.join(", ")}.` };
    if (ds.columns.find((c) => c.key === f.column && this && this.hidden && this.hidden.has(c.key))) return { error: "That column is hidden for this user." };
  }
  return { rows: list.length ? ds.rows.filter((r) => list.every((f) => matches(r, f))) : ds.rows };
}

function sortRows(rows, sortBy, descending) {
  if (!sortBy) return rows;
  const dir = descending ? -1 : 1;
  return [...rows].sort((a, b) => dir * compare(a[sortBy], b[sortBy]));
}

/**
 * `query_data`: chosen columns of the rows that match, sorted, a page at a time.
 * Returns a plain object the orchestrator serialises for the model.
 */
function query(data, { dataset, columns, filters, sort_by: sortBy, descending, limit, offset }) {
  const ds = data.get(dataset);
  if (!ds) return { error: `No dataset "${dataset}" in this turn. Datasets: ${data.list().map((d) => d.id).join(", ") || "none yet"}.` };
  const filtered = applyFilters.call(data, ds, filters);
  if (filtered.error) return { error: filtered.error };
  const bad = unknownColumn(ds, sortBy);
  if (bad) return { error: bad };
  const cols = (Array.isArray(columns) && columns.length ? columns : sampleColumns(ds.columns, data.hidden).map((c) => c.key));
  for (const c of cols) {
    const err = unknownColumn(ds, c);
    if (err) return { error: err };
  }
  const visible = cols.filter((c) => !data.hidden.has(c));
  const sorted = sortRows(filtered.rows, sortBy, descending);
  const start = Math.max(0, Number(offset) || 0);
  const n = Math.min(QUERY_MAX_ROWS, Math.max(1, Number(limit) || QUERY_MAX_ROWS));
  const typeOf = (k) => (ds.columns.find((c) => c.key === k) || {}).type;
  const page = sorted.slice(start, start + n).map((r) => Object.fromEntries(visible.map((k) => [k, cellOut(r[k], typeOf(k))])));
  return {
    dataset: ds.id,
    matched: filtered.rows.length,
    of: ds.rows.length,
    offset: start,
    returned: page.length,
    ...(start + page.length < filtered.rows.length ? { more: `${filtered.rows.length - start - page.length} more rows: call again with offset ${start + page.length}.` } : {}),
    ...(visible.length < cols.length ? { hidden_for_this_user: cols.filter((c) => data.hidden.has(c)).map(labelOf) } : {}),
    rows: page,
  };
}

/**
 * Every row of a dataset that matches, in order, as raw values (no shortening):
 * what a table on the answer's Table page is built from.
 */
function select(data, { dataset, filters, sort_by: sortBy, descending }) {
  const ds = data.get(dataset);
  if (!ds) return { error: `No dataset "${dataset}" in this turn.` };
  const filtered = applyFilters.call(data, ds, filters);
  if (filtered.error) return { error: filtered.error };
  const bad = unknownColumn(ds, sortBy);
  if (bad) return { error: bad };
  return { rows: sortRows(filtered.rows, sortBy, descending), dataset: ds };
}

const BUCKETS = ["day", "week", "month", "quarter", "year"];

/** The bucket a date falls in, as a sortable label: 2026-03, 2026-Q1, 2026. */
function bucketOf(day, bucket) {
  if (!day) return null;
  const [y, m, d] = day.split("-").map(Number);
  switch (bucket) {
    case "year": return String(y);
    case "quarter": return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
    case "month": return `${y}-${String(m).padStart(2, "0")}`;
    case "week": {
      const t = Date.UTC(y, m - 1, d);
      const monday = new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 86400000);
      return monday.toISOString().slice(0, 10);
    }
    default: return day;
  }
}

const METRIC_OPS = ["count", "count_distinct", "sum", "avg", "min", "max"];

/** A metric's column name in the result: `count`, `sum_base_salary`, … */
const metricKey = (m) => (m.op === "count" && !m.column ? "count" : `${m.op}_${m.column}`);

/**
 * `aggregate_data`: group the rows that match and compute metrics over every
 * one of them. The result is itself a dataset (`d1a1`), so it can be charted,
 * tabled or queried further.
 */
function aggregate(data, { dataset, group_by: groupBy, date_bucket: dateBucket, metrics, filters, sort_by: sortBy, descending, limit }) {
  const ds = data.get(dataset);
  if (!ds) return { error: `No dataset "${dataset}" in this turn. Datasets: ${data.list().map((d) => d.id).join(", ") || "none yet"}.` };
  const groups = (Array.isArray(groupBy) ? groupBy : groupBy ? [groupBy] : []).filter(Boolean).slice(0, 2);
  for (const g of groups) {
    const err = unknownColumn(ds, g);
    if (err) return { error: err };
    if (data.hidden.has(g)) return { error: `"${labelOf(g)}" is hidden for this user.` };
  }
  if (dateBucket && !BUCKETS.includes(dateBucket)) return { error: `date_bucket must be one of: ${BUCKETS.join(", ")}.` };
  const ms = (Array.isArray(metrics) && metrics.length ? metrics : [{ op: "count", column: null }]).slice(0, 6);
  for (const m of ms) {
    if (!METRIC_OPS.includes(m.op)) return { error: `Unknown metric "${m.op}". Use one of: ${METRIC_OPS.join(", ")}.` };
    if (m.op !== "count" && !m.column) return { error: `The ${m.op} metric needs a column.` };
    const err = unknownColumn(ds, m.column);
    if (err) return { error: err };
    if (m.column && data.hidden.has(m.column)) return { error: `"${labelOf(m.column)}" is hidden for this user, so it cannot be summed or averaged.` };
  }
  const filtered = applyFilters.call(data, ds, filters);
  if (filtered.error) return { error: filtered.error };

  const typeOf = (k) => (ds.columns.find((c) => c.key === k) || {}).type;
  const keyOf = (r) =>
    groups.map((g, i) => {
      const v = r[g];
      if (i === 0 && dateBucket && (typeOf(g) === "date" || typeOf(g) === "datetime")) return bucketOf(dayOf(v), dateBucket) || "(none)";
      if (v === null || v === undefined || v === "") return "(none)";
      if (v instanceof Date) return dayOf(v);
      return typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);
    });

  const buckets = new Map();
  for (const r of filtered.rows) {
    const k = keyOf(r);
    const id = JSON.stringify(k);
    if (!buckets.has(id)) buckets.set(id, { k, rows: [] });
    buckets.get(id).rows.push(r);
  }
  const compute = (rows) =>
    Object.fromEntries(ms.map((m) => {
      const key = metricKey(m);
      if (m.op === "count") return [key, m.column ? rows.filter((r) => r[m.column] !== null && r[m.column] !== undefined && r[m.column] !== "").length : rows.length];
      const vals = rows.map((r) => r[m.column]).filter((v) => v !== null && v !== undefined && v !== "");
      if (m.op === "count_distinct") return [key, new Set(vals.map(String)).size];
      const nums = vals.map(toNumber).filter((x) => x !== null);
      if (!nums.length) return [key, null];
      if (m.op === "sum") return [key, round(nums.reduce((a, b) => a + b, 0))];
      if (m.op === "avg") return [key, round(nums.reduce((a, b) => a + b, 0) / nums.length)];
      if (m.op === "min") return [key, Math.min(...nums)];
      return [key, Math.max(...nums)];
    }));

  let out = [...buckets.values()].map(({ k, rows }) => ({
    ...Object.fromEntries(groups.map((g, i) => [g, k[i]])),
    ...compute(rows),
  }));
  const firstMetric = metricKey(ms[0]);
  // Default order: time buckets oldest first, everything else largest first.
  // An order the model asked for wins either way.
  const byTime = Boolean(dateBucket && groups.length && !sortBy);
  const by = sortBy || (byTime ? groups[0] : firstMetric);
  const desc = descending === undefined || descending === null ? !byTime : descending === true;
  out = sortRows(out, by, desc);
  // Time buckets read oldest to newest unless asked otherwise.
  const cap = Math.min(AGG_MAX_GROUPS, Math.max(1, Number(limit) || AGG_MAX_GROUPS));
  let folded = 0;
  if (out.length > cap && groups.length) {
    const rest = out.slice(cap - 1);
    folded = rest.length;
    const restRows = rest.flatMap((x) => buckets.get(JSON.stringify(groups.map((g) => x[g]))).rows);
    out = [...out.slice(0, cap - 1), { ...Object.fromEntries(groups.map((g) => [g, "Other"])), ...compute(restRows) }];
  }
  const child = data.add({
    source: ds.source,
    label: `${ds.label}, ${groups.length ? `by ${groups.map(labelOf).join(" and ")}` : "totals"}`,
    payload: ds.payload,
    rows: out,
    complete: ds.complete,
    parent: ds.id,
    op: { group_by: groups, date_bucket: dateBucket || null, metrics: ms, filters: filters || [] },
  });
  return {
    dataset: child.id,
    from: ds.id,
    groups: out.length,
    ...(folded ? { note: `${folded} smaller groups are combined into "Other".` } : {}),
    ...(ds.complete ? {} : { note_partial: `Computed over the first ${ds.rows.length} rows only.` }),
    rows: out,
  };
}

module.exports = {
  TurnData,
  rowsOf,
  select,
  dayOf,
  columnsOf,
  inferType,
  statsOf,
  query,
  aggregate,
  labelOf,
  MAX_ROWS,
  PAGE_SIZE,
  QUERY_MAX_ROWS,
  FULL_PAGES,
  DIGEST_MAX_CHARS,
  OPS,
  METRIC_OPS,
  BUCKETS,
};
