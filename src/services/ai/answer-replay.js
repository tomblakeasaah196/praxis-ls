/**
 * An answer's table, read again: for the Excel download of every row.
 *
 * WHY READ AGAIN rather than keep the rows. An answer keeps the first 200 rows
 * of each table inline (what the Table page shows). The download wants all of
 * them (up to `EXPORT_CEILING`), and keeping thousands of rows per answer in
 * `ai_message` would make the conversation store the largest table in the
 * product. So the answer keeps a RECIPE (`answer-visuals.replaySpec`): which
 * read, with which arguments, which aggregate if any, which view. Re-running it
 * also means the file reflects the person's rights NOW: a role that lost the
 * salary grant since the question was asked downloads a file without salaries.
 * That is MyCity's design, which the owner pointed at.
 *
 * The read is authorised exactly as it was during the turn (`actionAuthz`
 * against the catalogue's required permission), paged (`read-runner`), masked,
 * and turned into a dataset; the recorded aggregate and view are applied to it.
 */
"use strict";

const { TurnData, aggregate, select, labelOf, dayOf } = require("./datasets");
const { humanCode } = require("./answer-visuals");
const { runRead, maskedKeysFor, hiddenPropsFor } = require("./read-runner");
const { isForTheModel } = require("./read-facts");
const actionAuthz = require("./action-authz");
const { AppError } = require("../../utils/errors");

/** The most rows one download holds. More than a year of daily records for most lists. */
const EXPORT_CEILING = 25_000;
/** Time allowed to page a long list for a download. */
const EXPORT_BUDGET_MS = 90_000;

/** An answer kept from before its read said what it takes may hold a question it no longer answers: said plainly, not in the model's words. */
function asPerson(err) {
  if (!isForTheModel(err)) return err;
  return new AppError("NOT_FOUND", "This table was read in a way that is no longer used. Ask the question again, then download the new table.", 404);
}

/** Find the first array of records under key `path`, depth-first. */
function findList(value, path, depth = 0) {
  if (!value || typeof value !== "object" || depth > 5) return null;
  if (!Array.isArray(value) && Array.isArray(value[path])) return value[path];
  for (const v of Object.values(value)) {
    const hit = findList(v, path, depth + 1);
    if (hit) return hit;
  }
  return null;
}

const cellOf = (v, type) => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return type === "date" ? dayOf(v) : v.toISOString();
  if (typeof v === "object") return Array.isArray(v) ? `${v.length} items` : null;
  if (type === "number" && typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  return v;
};

/**
 * Re-run one stored table. Returns `{ title, columns, rows, total, truncated,
 * hidden }`. Throws a 404 for a recipe that names nothing readable and a 403
 * when the person no longer holds the read's permission.
 *
 * `onLive` is governance's run-on-live helper (field masks live in the identity
 * schema even in TEST); passed in to keep this file off the governance module.
 */
async function replayTable(client, { user, registry, table, onLive, ceiling = EXPORT_CEILING }) {
  const spec = table && table.replay;
  if (!spec || !spec.action_key) throw new AppError("NOT_FOUND", "This table cannot be downloaded again: it has no record of how it was read.", 404);
  const { rows: defs } = await client.query(
    "SELECT action_key, required_permission, is_write FROM ai_action_catalogue WHERE action_key = $1 AND ai_enabled = true",
    [spec.action_key],
  );
  const def = defs[0];
  const fn = registry && registry[spec.action_key];
  if (!def || def.is_write || !fn) throw new AppError("NOT_FOUND", "The list this table was read from is no longer available.", 404);
  await actionAuthz.assertAllowed(client, user, def);

  const maskedKeys = await maskedKeysFor(client, user, onLive);
  const got = await runRead({ fn, client, user, payload: spec.payload || {}, actionKey: spec.action_key, maskedKeys, maxRows: ceiling, budgetMs: EXPORT_BUDGET_MS })
    .catch((err) => { throw asPerson(err); });
  const data = new TurnData({ hiddenKeys: hiddenPropsFor(maskedKeys) });
  const source = spec.path ? findList(got.data, spec.path) || [] : got.data;
  let ds = data.add({ source: spec.action_key, label: spec.label || labelOf(spec.action_key), payload: spec.payload || {}, rows: Array.isArray(source) ? source : [], complete: got.complete });
  for (const op of spec.ops || []) {
    const out = aggregate(data, { dataset: ds.id, ...op });
    if (out.error) throw new AppError("VALIDATION_ERROR", out.error, 422);
    ds = data.get(out.dataset);
  }
  const view = spec.view || {};
  const picked = select(data, { dataset: ds.id, filters: view.filters || null, sort_by: view.sort_by || null, descending: view.descending === true });
  if (picked.error) throw new AppError("VALIDATION_ERROR", picked.error, 422);
  const hidden = data.hidden;
  const keys = (view.columns && view.columns.length ? view.columns : ds.columns.map((c) => c.key)).filter((k) => ds.columns.some((c) => c.key === k));
  const typeOf = (k) => (ds.columns.find((c) => c.key === k) || {}).type;
  const visible = keys.filter((k) => !hidden.has(k));
  return {
    title: table.title,
    columns: visible.map((k) => ({ key: k, label: labelOf(k), type: typeOf(k) === "id" ? "text" : typeOf(k) || "text" })),
    rows: picked.rows.slice(0, ceiling).map((r) => Object.fromEntries(visible.map((k) => [k, humanCode(k, cellOf(r[k], typeOf(k)))]))),
    total: picked.rows.length,
    truncated: !got.complete || picked.rows.length > ceiling,
    hidden: keys.filter((k) => hidden.has(k)).map((k) => ({ key: k, label: labelOf(k) })),
    // A filter as it was asked, its codes written out like the rows': the file
    // says "Status: In progress", where it used to say "Status: eq IN_PROGRESS".
    source: {
      label: spec.label || labelOf(spec.action_key),
      filters: (view.filters || []).map((f) => ({
        column: f.column,
        label: labelOf(f.column),
        op: f.op,
        value: Array.isArray(f.value) ? f.value.map((v) => humanCode(f.column, v)) : humanCode(f.column, f.value),
      })),
    },
  };
}

module.exports = { replayTable, EXPORT_CEILING };
