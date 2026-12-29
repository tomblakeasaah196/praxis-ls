/**
 * What an answer SHOWS, besides its words: headline figures, charts, tables,
 * buttons that open a screen, and the next questions worth asking.
 *
 * THE OWNER'S BRIEF (3 Dec 2026): "charts as MyCity does on the first page and
 * then tables on the second ... it must build all three or four without
 * stopping." So an answer about data has an Overview page (up to four figures
 * and up to four charts) and a Table page (every row, sortable, downloadable).
 *
 * THE RULE THAT MAKES THEM TRUSTWORTHY: the model never types a number into a
 * chart or a table. It names a DATASET (one of the turn's reads, or an
 * aggregate of one: `datasets.js`) and which columns to show; this file draws
 * the figures, the points and the rows from that dataset. A chart cannot
 * disagree with the data it claims to show, and a table of 1,200 rows costs no
 * output tokens at all.
 *
 * The tools here are PRESENTATION tools. They change nothing and read nothing
 * new; a round in which the model writes its answer and calls only these is
 * the turn's last round (no extra model call to "say it again").
 *
 *   show_figures        up to 4 headline numbers, each one metric over a dataset
 *   show_chart          up to 4 charts: bar, horizontal bar, stacked bar, line,
 *                       area, donut
 *   show_table          up to 3 tables, each a view of a dataset
 *   show_links          up to 3 Open buttons, for screens this person may open
 *   suggest_follow_ups  2 or 3 next questions, only on the first two answers of
 *                       a conversation (owner: "so we dont keep people here the
 *                       whole day")
 *
 * And one lookup tool, `find_screen`, for "where do I ...?" questions: the same
 * screen list as Ctrl+K search (`client/src/app/screen-registry.json`), in
 * English and French, filtered to the screens this person's role can open.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { fold, conceptOf, SYNONYMS } = require("@praxis/shared/schemas/search");
const { aggregate, select, labelOf, dayOf } = require("./datasets");
const { logger } = require("../../config/logger");

const LIMITS = Object.freeze({ figures: 4, charts: 4, tables: 3, links: 3, followUps: 3 });
/** Rows a table carries inline. More are read again, with the person's rights, for the Excel file. */
const TABLE_INLINE_ROWS = 200;
/** Points a bar chart draws before the rest are folded into "Other". */
const BAR_POINTS = 24;
const LINE_POINTS = 120;
const CHART_KINDS = ["bar", "horizontal_bar", "stacked_bar", "line", "area", "donut"];
const PRESENTATION = new Set(["show_figures", "show_chart", "show_table", "show_links", "suggest_follow_ups"]);
const LOOKUP = new Set(["find_screen"]);

// Same rule as the data tools (data-tools.js): no optional and no union-typed
// fields in any strict schema, because Claude refuses the WHOLE request past 24
// optional or 16 union parameters across all strict tools. "Nothing" is an
// empty value: [] , "" , "default".
const { FILTERS, ORDER, normalise } = require("./data-tools");
const fn = (name, description, properties) => ({
  type: "function",
  function: {
    name,
    strict: true,
    description,
    parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
  },
});

const SHOW_FIGURES = fn(
  "show_figures",
  "Show up to 4 headline figures at the top of the answer's Overview page (e.g. Employees 137, Monthly payroll 41 250 000 XAF). " +
    "Each figure is ONE metric computed by the server over a dataset: never type the number yourself. Call it in the same reply as your written answer.",
  {
    figures: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string", description: "Two or three words, in the language of the question." },
          dataset: { type: "string" },
          op: { type: "string", enum: ["count", "count_distinct", "sum", "avg", "min", "max"] },
          column: { type: "string", description: "\"\" for a plain count of rows." },
          filters: FILTERS,
          unit: { type: "string", description: "A currency code (XAF, EUR, USD), %, or a short word; \"\" for a plain count." },
        },
        required: ["label", "dataset", "op", "column", "filters", "unit"],
        additionalProperties: false,
      },
    },
  },
);

const SHOW_CHART = fn(
  "show_chart",
  "Draw a chart on the answer's Overview page from a dataset (usually an aggregate_data result). Call it once per chart, up to 4, " +
    "in the same reply as your written answer. Choose the kind by the question: a comparison of categories is a bar (horizontal_bar when " +
    "labels are long or there are more than 8), parts of a whole is a donut (6 slices or fewer), a trend over time is a line or area, " +
    "a category split by a second one is a stacked_bar. The server draws the points from the data.",
  {
    title: { type: "string", description: "What the chart shows, in the language of the question, no full stop." },
    dataset: { type: "string" },
    kind: { type: "string", enum: CHART_KINDS },
    x: { type: "string", description: "The category or time column." },
    series: {
      type: "array",
      description: "One to four numeric columns to plot.",
      items: {
        type: "object",
        properties: { column: { type: "string" }, label: { type: "string" } },
        required: ["column", "label"],
        additionalProperties: false,
      },
    },
    unit: { type: "string", description: "A currency code, %, or a short word; \"\" for none." },
  },
);

const SHOW_TABLE = fn(
  "show_table",
  "Put a table on the answer's Table page: a view of a dataset with chosen columns, filters and order. Every matching row is shown " +
    "(the person can sort it and download it to Excel), so never copy rows into your written answer. Up to 3 tables. Call it in the same reply as your written answer.",
  {
    title: { type: "string" },
    dataset: { type: "string" },
    columns: { type: "array", items: { type: "string" }, description: "Columns in the order to show; [] for a sensible default." },
    filters: FILTERS,
    sort_by: { type: "string", description: "\"\" for the dataset's own order." },
    order: ORDER,
  },
);

const SHOW_LINKS = fn(
  "show_links",
  "Add up to 3 Open buttons under the answer, each opening a screen. Use routes returned by find_screen only.",
  {
    links: {
      type: "array",
      items: {
        type: "object",
        properties: { route: { type: "string" }, label: { type: "string", description: "Button text, e.g. Open Fuel Log." } },
        required: ["route", "label"],
        additionalProperties: false,
      },
    },
  },
);

const SUGGEST_FOLLOW_UPS = fn(
  "suggest_follow_ups",
  "Offer 2 or 3 short next questions the person can click, written as they would ask them, in the language of their question " +
    "(e.g. Break this down by department). Call it in the same reply as your written answer.",
  { questions: { type: "array", items: { type: "string" } } },
);

const FIND_SCREEN = fn(
  "find_screen",
  "Find the screens of this application that match what the person wants to do or see (e.g. record a fuel log, approve leave, " +
    "the trial balance). Returns screens this person's role can open, with their route, area and purpose. Use it for every " +
    "'where do I', 'how do I', 'take me to' question, then answer in two or three steps and call show_links.",
  { query: { type: "string" } },
);

/** The visual tools, in a fixed order (they head the cached prefix after the data tools). */
function visualTools({ followUps = true } = {}) {
  return [SHOW_FIGURES, SHOW_CHART, SHOW_TABLE, FIND_SCREEN, SHOW_LINKS, ...(followUps ? [SUGGEST_FOLLOW_UPS] : [])];
}

// ── The screen list, for navigation ───────────────────────────────────────────

const REGISTRY_PATH = path.resolve(__dirname, "../../../client/src/app/screen-registry.json");
let screens = null;
function screenList() {
  if (screens) return screens;
  screens = [];
  try {
    const reg = JSON.parse(fs.readFileSync(REGISTRY_PATH, "utf8"));
    const add = (s, kind) => {
      if (!s || !s.route || s.public || /^\/(login|logout|reset|invite|portal)/.test(s.route) || s.route.includes(":")) return;
      screens.push({
        kind,
        title: s.title || labelOf(s.id || s.route),
        title_fr: s.title_fr || null,
        route: s.route,
        area: s.area || null,
        module_key: s.module_key || null,
        purpose: s.purpose || "",
        hay: fold([s.title, s.title_fr, ...(s.synonyms || []), s.purpose, s.area, s.route].filter(Boolean).join(" ")),
      });
    };
    for (const s of reg.screens || []) add(s, "screen");
    for (const h of reg.hubs || []) add(h, "hub");
    // A view with an address of its own: one list of Operating Standards. "Where do
    // I edit the customs regimes?" opens that list, not the page's first one.
    for (const t of (reg.tabs || []).filter((x) => x.route)) {
      const host = (reg.screens || []).find((s) => s.route === t.route) || {};
      add({ ...t, title: `${host.title}: ${t.title}`, title_fr: `${host.title_fr} : ${t.title_fr}`, route: `${t.route}?tab=${t.value}`, area: host.area, module_key: host.module_key }, "view");
    }
  } catch (err) {
    logger.warn({ err }, "[ai] screen registry unreadable: navigation answers will find no screens");
  }
  return screens;
}

/** Test seam. */
function resetScreens() {
  screens = null;
}

/** The query's words plus every synonym of any word that names a concept (devis → quotation, ...). */
function queryTerms(query) {
  const words = fold(query).split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const out = new Set(words);
  for (const w of words) {
    const concept = conceptOf(w);
    if (!concept) continue;
    const g = SYNONYMS.find((x) => x.key === concept);
    for (const syn of (g && g.words) || []) for (const part of fold(syn).split(/\s+/)) if (part.length > 2) out.add(part);
  }
  return [...out];
}

/**
 * Screens matching `query` that this person may open. `canOpen(moduleKey)`
 * decides; MOD-00A and unmoduled screens are open to everyone signed in.
 */
async function findScreens(query, canOpen) {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const scored = screenList()
    .map((s) => {
      let score = 0;
      for (const t of terms) {
        if (fold(s.title).includes(t) || fold(s.title_fr || "").includes(t)) score += 3;
        else if (s.hay.includes(t)) score += 1;
      }
      return { s, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);
  const out = [];
  for (const { s } of scored) {
    if (out.length >= 6) break;
    if (!s.module_key || s.module_key === "MOD-00A" || (await canOpen(s.module_key))) {
      out.push({ title: s.title, title_fr: s.title_fr, route: s.route, area: s.area, purpose: s.purpose });
    }
  }
  return out;
}

// ── Drawing from datasets ────────────────────────────────────────────────────

const num = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  return null;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** An x value as a person reads it: 2026-03 → Mar 2026, 2026-Q1 → Q1 2026, 2026-03-05 → 05/03/2026. */
/**
 * A status as a person reads it. An answer's chart and table printed the stored
 * code ("APPROVED_LOCKED", "DRAFT") where every screen says "Approved" and
 * "Draft" (Help Center audit, 09/12/2026). Only a column that holds a code is
 * touched, by its name, so a client called "CIMENCAM" keeps its capitals; and
 * only the words shown, never the value a filter or the Excel replay matches on.
 * "_LOCKED" is how a record is stored once it can no longer change, not a word
 * anyone uses for it.
 */
const CODE_COLUMN = /(^|_)(status|state|stage|type|kind|method|priority|mode|category)$/;
const isCodeColumn = (column) => CODE_COLUMN.test(String(column));
function humanCode(column, v) {
  if (typeof v !== "string" || !isCodeColumn(column)) return v;
  if (!/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(v)) return v;
  const words = v.replace(/_LOCKED$/, "").toLowerCase().replace(/_/g, " ");
  return words[0].toUpperCase() + words.slice(1);
}

function humanX(v) {
  if (v === null || v === undefined || v === "") return "(none)";
  if (v instanceof Date) v = v.toISOString().slice(0, 10);
  const s = String(v);
  let m = s.match(/^(\d{4})-(\d{2})$/);
  if (m) return `${MONTHS[Number(m[2]) - 1] || m[2]} ${m[1]}`;
  m = s.match(/^(\d{4})-Q([1-4])$/);
  if (m) return `Q${m[2]} ${m[1]}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  if (s === "true") return "Yes";
  if (s === "false") return "No";
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
}

/**
 * Collects what the turn shows. One per turn; the orchestrator hands it every
 * presentation call and reads `toJSON()` once the answer is final.
 */
class AnswerVisuals {
  constructor({ data, followUpsAllowed = true }) {
    this.data = data;
    this.followUpsAllowed = followUpsAllowed;
    this.figures = [];
    this.charts = [];
    this.tables = [];
    this.links = [];
    this.followUps = [];
  }

  /** Run one presentation or lookup call. Returns the tool result text. */
  async run(call, { canOpen }) {
    const name = call.function.name;
    let args = {};
    try {
      args = JSON.parse(call.function.arguments || "{}") || {};
    } catch {
      /* @silent:parse — strict tools arrive as valid JSON; anything else is answered as missing arguments below. */
      args = {};
    }
    args = normalise(args);
    if (Array.isArray(args.figures)) {
      args.figures = args.figures.map((f) => normalise({ ...f, ...(f && f.unit === "" ? { unit: null } : {}) }));
    }
    if (args.unit === "") args.unit = null;
    try {
      switch (name) {
        case "show_figures": return this.addFigures(args);
        case "show_chart": return this.addChart(args);
        case "show_table": return this.addTable(args);
        case "show_links": return this.addLinks(args, canOpen);
        case "suggest_follow_ups": return this.addFollowUps(args);
        case "find_screen": {
          const found = await findScreens(String(args.query || ""), canOpen);
          return JSON.stringify(found.length ? { screens: found } : { screens: [], note: "No screen this person can open matches. Say so plainly." });
        }
        default: return JSON.stringify({ error: `Unknown tool ${name}.` });
      }
    } catch (err) {
      return JSON.stringify({ error: err.message });
    }
  }

  dataset(id) {
    const ds = this.data.get(id);
    if (!ds) throw new Error(`No dataset "${id}" in this turn. Datasets: ${this.data.list().map((d) => d.id).join(", ") || "none yet"}.`);
    return ds;
  }

  column(ds, key) {
    const col = ds.columns.find((c) => c.key === key);
    if (!col) throw new Error(`There is no column "${key}" in ${ds.id}. Columns: ${ds.columns.map((c) => c.key).join(", ")}.`);
    if (this.data.hidden.has(key)) throw new Error(`"${labelOf(key)}" is hidden for this user and cannot be shown.`);
    return col;
  }

  addFigures({ figures }) {
    const list = Array.isArray(figures) ? figures : [];
    const done = [];
    for (const f of list) {
      if (this.figures.length >= LIMITS.figures) break;
      const ds = this.dataset(f.dataset);
      if (f.column) this.column(ds, f.column);
      const out = aggregate(this.data, {
        dataset: ds.id, group_by: null, date_bucket: null,
        metrics: [{ op: f.op, column: f.column || null }], filters: f.filters || null,
      });
      if (out.error) throw new Error(out.error);
      const value = out.rows[0] ? Object.values(out.rows[0])[0] : null;
      this.figures.push({ label: String(f.label || "").slice(0, 40), value, unit: f.unit || null, partial: !ds.complete });
      done.push(`${f.label}: ${value}`);
    }
    return JSON.stringify({ shown: done, note: "These figures are on the Overview page; you may quote them." });
  }

  addChart({ title, dataset, kind, x, series, unit }) {
    if (this.charts.length >= LIMITS.charts) throw new Error(`An answer has at most ${LIMITS.charts} charts.`);
    if (!CHART_KINDS.includes(kind)) throw new Error(`kind must be one of ${CHART_KINDS.join(", ")}.`);
    const ds = this.dataset(dataset);
    this.column(ds, x);
    const ser = (Array.isArray(series) ? series : []).slice(0, kind === "donut" ? 1 : 4);
    if (!ser.length) throw new Error("A chart needs at least one series column.");
    for (const s of ser) {
      const col = this.column(ds, s.column);
      if (col.type !== "number") throw new Error(`"${s.column}" is not a number column, so it cannot be plotted. Aggregate first.`);
    }
    const keys = ser.map((s, i) => ({ key: `s${i}`, column: s.column, label: String(s.label || labelOf(s.column)).slice(0, 40) }));
    let points = ds.rows.map((r) => ({
      x: humanX(humanCode(x, r[x])),
      ...Object.fromEntries(keys.map((k) => [k.key, num(r[k.column])])),
    }));
    const time = kind === "line" || kind === "area";
    const cap = time ? LINE_POINTS : kind === "donut" ? 6 : BAR_POINTS;
    let folded = 0;
    if (points.length > cap) {
      if (time) {
        points = points.slice(-cap);
      } else {
        const total = (p) => keys.reduce((a, k) => a + (p[k.key] || 0), 0);
        const sorted = [...points].sort((a, b) => total(b) - total(a));
        const rest = sorted.slice(cap - 1);
        folded = rest.length;
        points = [...sorted.slice(0, cap - 1), { x: "Other", ...Object.fromEntries(keys.map((k) => [k.key, rest.reduce((a, p) => a + (p[k.key] || 0), 0)])) }];
      }
    }
    const chart = {
      id: `c${this.charts.length + 1}`,
      kind,
      title: String(title || "").slice(0, 80),
      x_label: labelOf(x),
      series: keys.map(({ key, label }) => ({ key, label })),
      points,
      unit: unit || null,
      ...(folded ? { note: `${folded} smaller items are combined into Other.` } : {}),
      ...(ds.complete ? {} : { partial: true }),
    };
    this.charts.push(chart);
    return JSON.stringify({ shown: chart.title, points: points.length, ...(folded ? { note: chart.note } : {}) });
  }

  addTable({ title, dataset, columns, filters, sort_by: sortBy, descending }) {
    if (this.tables.length >= LIMITS.tables) throw new Error(`An answer has at most ${LIMITS.tables} tables.`);
    const ds = this.dataset(dataset);
    const cols = (Array.isArray(columns) && columns.length
      ? columns
      : ds.columns.filter((c) => c.type !== "json" && c.type !== "id" && c.filled > 0 && !this.data.hidden.has(c.key)).map((c) => c.key).slice(0, 8));
    for (const c of cols) this.column(ds, c);
    if (sortBy) this.column(ds, sortBy);
    const got = select(this.data, { dataset: ds.id, filters, sort_by: sortBy, descending });
    if (got.error) throw new Error(got.error);
    const typeOf = (k) => (ds.columns.find((c) => c.key === k) || {}).type;
    const matched = got.rows.map((r) => Object.fromEntries(cols.map((c) => [c, humanCode(c, rawCell(r[c], typeOf(c)))])));
    const n = this.tables.length + 1;
    this.tables.push({
      n,
      title: String(title || ds.label).slice(0, 80),
      columns: cols.map((k) => ({ key: k, label: labelOf(k), type: typeOf(k) === "id" ? "text" : typeOf(k) })),
      rows: matched.slice(0, TABLE_INLINE_ROWS),
      total: matched.length,
      complete: ds.complete,
      replay: replaySpec(this.data, ds, { columns: cols, filters: filters || null, sort_by: sortBy || null, descending: descending === true }),
    });
    // The totals go back to the model with the table (AI-06). Told only "do not
    // repeat the rows", it added them up itself and set the sum against one
    // row's figure: "13 of the 14 milestones are overdue" printed above a table
    // that said 11, 1 and 1 overdue on three files, 14 belonging to one of them.
    // The server sums every matching row; the model cites, it never adds.
    const totals = ds.complete ? columnTotals(matched, cols, typeOf) : null;
    return JSON.stringify({
      shown: title,
      rows: matched.length,
      ...(totals ? { totals } : {}),
      note: (matched.length > TABLE_INLINE_ROWS
        ? `The Table page shows the first ${TABLE_INLINE_ROWS} rows; the Excel download has all ${matched.length}.`
        : "The Table page shows every row; do not repeat them in your answer.") + " " + (totals
        ? "`rows` and `totals` are computed by the server over every matching row: a count or total you write must be one of these. Never add rows up yourself, and never set one row's value against a total of several."
        : "Not every row was read, so there are no totals: do not total or count these rows in your answer."),
    });
  }

  async addLinks({ links }, canOpen) {
    const list = (Array.isArray(links) ? links : []).slice(0, LIMITS.links);
    const known = screenList();
    const added = [];
    for (const l of list) {
      if (this.links.length >= LIMITS.links) break;
      const s = known.find((x) => x.route === l.route);
      if (!s) continue;
      if (s.module_key && s.module_key !== "MOD-00A" && !(await canOpen(s.module_key))) continue;
      if (this.links.some((x) => x.route === s.route)) continue;
      this.links.push({ route: s.route, label: String(l.label || `Open ${s.title}`).slice(0, 40), title: s.title });
      added.push(s.route);
    }
    return JSON.stringify(added.length ? { shown: added } : { shown: [], note: "None of those routes is a screen this person can open; use find_screen." });
  }

  addFollowUps({ questions }) {
    if (!this.followUpsAllowed) return JSON.stringify({ shown: [], note: "No suggestions on this answer." });
    const list = (Array.isArray(questions) ? questions : []).map((q) => String(q || "").trim()).filter(Boolean);
    for (const q of list) {
      if (this.followUps.length >= LIMITS.followUps) break;
      if (!this.followUps.includes(q)) this.followUps.push(q.slice(0, 120));
    }
    return JSON.stringify({ shown: this.followUps });
  }

  isEmpty() {
    return !this.figures.length && !this.charts.length && !this.tables.length && !this.links.length && !this.followUps.length;
  }

  /** The payload the client draws and `ai_message.visuals` keeps. */
  toJSON() {
    if (this.isEmpty()) return null;
    return {
      version: 1,
      ...(this.figures.length ? { figures: this.figures } : {}),
      ...(this.charts.length ? { charts: this.charts } : {}),
      ...(this.tables.length ? { tables: this.tables } : {}),
      ...(this.links.length ? { links: this.links } : {}),
      ...(this.followUps.length ? { follow_ups: this.followUps } : {}),
    };
  }
}

/**
 * Columns whose numbers are not quantities: adding them up means nothing (a
 * year, a rate, a reference). One rule for the model's totals and the report's
 * Total row, so the two can never disagree.
 */
const NOT_SUMMED = /(^|_)(id|year|month|rate|pct|percent|percentage|ratio|score|age|days?|number|no|ref|reference|code|lat|lng|latitude|longitude)$/;

/** The sum of each quantity column over every row, keyed by the column's label, with the row count. */
function columnTotals(rows, cols, typeOf) {
  const sums = {};
  for (const c of cols) {
    if (typeOf(c) !== "number" || NOT_SUMMED.test(c)) continue;
    let sum = 0;
    let seen = false;
    for (const r of rows) {
      const n = num(r[c]);
      if (n !== null) { sum += n; seen = true; }
    }
    if (seen) sums[labelOf(c)] = Math.round(sum * 1e6) / 1e6;
  }
  return { count: rows.length, ...(Object.keys(sums).length ? { sums } : {}) };
}

/** A table cell as stored: numbers as numbers, days as ISO, objects summarised, never a display string. */
function rawCell(v, type) {
  if (v === null || v === undefined) return null;
  if (type === "number") {
    const n = num(v);
    return n === null ? v : n;
  }
  if (v instanceof Date) return type === "date" ? dayOf(v) : v.toISOString();
  if (typeof v === "object") return Array.isArray(v) ? `${v.length} items` : null;
  return v;
}

/**
 * How to rebuild a table later (the Excel download of every row), with the
 * rights the person holds THEN: the read that produced the root dataset and its
 * arguments, the aggregate that derived it if any, and the view.
 */
function replaySpec(data, ds, view) {
  let root = ds;
  const ops = [];
  while (root.parent) {
    ops.unshift(root.op);
    root = data.get(root.parent);
  }
  return { action_key: root.source, payload: root.payload || {}, label: root.label, path: root.path || null, ops, view };
}

/** True when a round's calls are ALL presentation calls (the answer can end on this round). */
const onlyPresentation = (calls) => (calls || []).length > 0 && calls.every((c) => c && c.function && PRESENTATION.has(c.function.name));

module.exports = {
  AnswerVisuals,
  visualTools,
  findScreens,
  resetScreens,
  humanX,
  humanCode,
  isCodeColumn,
  onlyPresentation,
  PRESENTATION,
  LOOKUP,
  LIMITS,
  TABLE_INLINE_ROWS,
  NOT_SUMMED,
  columnTotals,
};
