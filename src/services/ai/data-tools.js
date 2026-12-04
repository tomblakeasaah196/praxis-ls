/**
 * The two data tools every assistant turn is offered, whatever area the
 * question is about: `query_data` and `aggregate_data`. They work on the
 * datasets the turn's reads produced (`datasets.js`), so they cost no database
 * round trip and no permission check of their own: the rows were read, masked
 * and permission-checked when the read ran.
 *
 * STRICT schemas (Claude `strict: true`): the arguments are guaranteed to match,
 * so a malformed filter cannot reach the engine.
 *
 * NO OPTIONAL FIELDS AND NO UNIONS, on purpose. Claude compiles every strict
 * schema of a request into one grammar, and the whole request is refused
 * ("Schema is too complex for compilation", HTTP 400) past 24 optional
 * parameters or 16 union-typed ones ACROSS ALL strict tools together. A 400
 * here would not show as an error: the turn would quietly fall back to Gemini
 * on every question. So every field is required and "nothing" is spelled as an
 * empty value: `[]` for no columns or filters, `""` for no column, `0` for the
 * default limit, `"default"` for the default order, `"none"` for no date
 * bucket, and a filter value is always text ("5", "true", "2026-03-01"), which
 * the engine compares as a number, a date or a word as the column needs.
 *
 * They are always the FIRST tools in the list and never change, which keeps
 * the head of the cached prefix stable from one question to the next.
 */
"use strict";

const { query, aggregate, OPS, METRIC_OPS, BUCKETS } = require("./datasets");

const ORDERS = ["default", "asc", "desc"];

/** One filter: column, operator, and its value as text. Shared by every strict tool that filters. */
const FILTERS = {
  type: "array",
  description: "Rows to keep; every filter must match. [] for none. Values are text: \"5\", \"true\", \"2026-03-01\"; for op \"in\", comma-separated.",
  items: {
    type: "object",
    properties: {
      column: { type: "string" },
      op: { type: "string", enum: OPS },
      value: { type: "string" },
    },
    required: ["column", "op", "value"],
    additionalProperties: false,
  },
};

const ORDER = { type: "string", enum: ORDERS, description: "\"default\" unless the question asks for an order." };

const QUERY_DATA = {
  type: "function",
  function: {
    name: "query_data",
    strict: true,
    description:
      "Look inside a dataset this turn already read (d1, d2, ...): choose columns, filter, sort, and page through up to 50 rows at a time. " +
      "Use it to list specific records, find the top or bottom N, or read a column the summary did not show. It never re-reads the database.",
    parameters: {
      type: "object",
      properties: {
        dataset: { type: "string", description: "Dataset id from a read result, e.g. d1." },
        columns: { type: "array", items: { type: "string" }, description: "Column names to return; [] for the useful default set." },
        filters: FILTERS,
        sort_by: { type: "string", description: "Column to sort by; \"\" for none." },
        order: ORDER,
        limit: { type: "integer", description: "Rows to return, at most 50; 0 for 50." },
        offset: { type: "integer", description: "Rows to skip; 0 to start at the top." },
      },
      required: ["dataset", "columns", "filters", "sort_by", "order", "limit", "offset"],
      additionalProperties: false,
    },
  },
};

const AGGREGATE_DATA = {
  type: "function",
  function: {
    name: "aggregate_data",
    strict: true,
    description:
      "Count, sum, average, min or max a dataset over EVERY row, optionally grouped by one or two columns and by day, week, month, quarter or year of a date column. " +
      "Use it for any 'how many', 'total', 'average', 'by department', 'per month', 'top 5' question. The result is a new dataset (e.g. d1a1) you can chart or table.",
    parameters: {
      type: "object",
      properties: {
        dataset: { type: "string" },
        group_by: { type: "array", items: { type: "string" }, description: "Zero, one or two column names; [] for one total." },
        date_bucket: { type: "string", enum: ["none", ...BUCKETS], description: "Buckets the FIRST group_by column when it is a date; \"none\" otherwise." },
        metrics: {
          type: "array",
          items: {
            type: "object",
            properties: {
              op: { type: "string", enum: METRIC_OPS },
              column: { type: "string", description: "\"\" for a plain count of rows." },
            },
            required: ["op", "column"],
            additionalProperties: false,
          },
        },
        filters: FILTERS,
        sort_by: { type: "string", description: "A group column or a metric name such as count or sum_amount; \"\" for the default (largest first, or oldest first for dates)." },
        order: ORDER,
        limit: { type: "integer", description: "Most groups to return, the rest combined into Other; 0 for the default." },
      },
      required: ["dataset", "group_by", "date_bucket", "metrics", "filters", "sort_by", "order", "limit"],
      additionalProperties: false,
    },
  },
};

const DATA_TOOLS = Object.freeze([QUERY_DATA, AGGREGATE_DATA]);
const DATA_TOOL_NAMES = new Set(DATA_TOOLS.map((t) => t.function.name));

/** Parse a tool call's arguments; a malformed string is an empty object. */
function argsOf(call) {
  const raw = call && call.function ? call.function.arguments : null;
  if (raw && typeof raw === "object") return raw;
  try {
    const v = JSON.parse(raw || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    /* @silent:parse — the engine answers an empty argument set with a plain error the model can act on. */
    return {};
  }
}

/**
 * The strict tools' "nothing" spellings, back into the engine's own: an empty
 * string or list is absent, `"default"` order is no preference, `"none"` is no
 * date bucket. Older call shapes (`descending: true`, nulls) still work.
 */
function normalise(args) {
  const a = { ...args };
  for (const k of ["sort_by", "date_bucket"]) if (a[k] === "" || a[k] === "none") a[k] = null;
  for (const k of ["columns", "group_by", "filters"]) if (Array.isArray(a[k]) && a[k].length === 0) a[k] = null;
  if (a.order === "asc") a.descending = false;
  else if (a.order === "desc") a.descending = true;
  else if (a.order === "default") delete a.descending;
  delete a.order;
  if (Array.isArray(a.metrics)) a.metrics = a.metrics.map((m) => ({ ...m, column: m && m.column ? m.column : null }));
  if (a.limit === 0) a.limit = null;
  return a;
}

/** Run one data tool call against the turn's datasets; returns the tool result text. */
function runDataTool(data, call) {
  const name = call.function.name;
  const args = normalise(argsOf(call));
  const out = name === "query_data" ? query(data, args) : aggregate(data, args);
  return JSON.stringify(out);
}

module.exports = { DATA_TOOLS, DATA_TOOL_NAMES, runDataTool, normalise, FILTERS, ORDER, ORDERS, QUERY_DATA, AGGREGATE_DATA };
