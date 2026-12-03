/**
 * The two data tools every assistant turn is offered, whatever area the
 * question is about: `query_data` and `aggregate_data`. They work on the
 * datasets the turn's reads produced (`datasets.js`), so they cost no database
 * round trip and no permission check of their own: the rows were read, masked
 * and permission-checked when the read ran.
 *
 * STRICT schemas (Claude `strict: true`): the arguments are guaranteed to match,
 * so a malformed filter cannot reach the engine. Strict mode needs every
 * property listed in `required` and `additionalProperties: false`, and has no
 * numeric bounds, so optional fields are "this type or null" and the engine
 * clamps the numbers itself. Gemini receives the same tools with the nulls
 * rewritten to its `nullable` (llm.service `geminiSchema`).
 *
 * They are always the FIRST tools in the list and never change, which keeps
 * the head of the cached prefix stable from one question to the next.
 */
"use strict";

const { query, aggregate, OPS, METRIC_OPS, BUCKETS } = require("./datasets");

const nullable = (schema) => ({ anyOf: [schema, { type: "null" }] });

const FILTERS = nullable({
  type: "array",
  description: "Rows to keep. Every filter must match.",
  items: {
    type: "object",
    properties: {
      column: { type: "string" },
      op: { type: "string", enum: OPS },
      value: { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }, { type: "null" }] },
    },
    required: ["column", "op", "value"],
    additionalProperties: false,
  },
});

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
        columns: nullable({ type: "array", items: { type: "string" }, description: "Column names to return. Null for the useful default set." }),
        filters: FILTERS,
        sort_by: nullable({ type: "string" }),
        descending: nullable({ type: "boolean" }),
        limit: nullable({ type: "integer", description: "At most 50." }),
        offset: nullable({ type: "integer" }),
      },
      required: ["dataset", "columns", "filters", "sort_by", "descending", "limit", "offset"],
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
        group_by: nullable({ type: "array", items: { type: "string" }, description: "Zero, one or two column names." }),
        date_bucket: nullable({ type: "string", enum: BUCKETS, description: "Buckets the FIRST group_by column when it is a date." }),
        metrics: {
          type: "array",
          items: {
            type: "object",
            properties: {
              op: { type: "string", enum: METRIC_OPS },
              column: nullable({ type: "string" }),
            },
            required: ["op", "column"],
            additionalProperties: false,
          },
        },
        filters: FILTERS,
        sort_by: nullable({ type: "string", description: "A group column or a metric name such as count or sum_amount." }),
        descending: nullable({ type: "boolean" }),
        limit: nullable({ type: "integer", description: "Most groups to return; the rest are combined into Other." }),
      },
      required: ["dataset", "group_by", "date_bucket", "metrics", "filters", "sort_by", "descending", "limit"],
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

/** Run one data tool call against the turn's datasets; returns the tool result text. */
function runDataTool(data, call) {
  const name = call.function.name;
  const args = argsOf(call);
  const out = name === "query_data" ? query(data, args) : aggregate(data, args);
  return JSON.stringify(out);
}

module.exports = { DATA_TOOLS, DATA_TOOL_NAMES, runDataTool, QUERY_DATA, AGGREGATE_DATA };
