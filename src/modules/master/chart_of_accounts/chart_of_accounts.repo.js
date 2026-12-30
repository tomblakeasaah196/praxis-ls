/** Chart of Accounts repository (MOD-06). All chart_of_accounts SQL lives here. */
"use strict";
const { insertOne, getById, page, updateOne, listComplete } = require("../../../shared/db/query-helpers");
const { ruleAccountSql, headingAccountSql } = require("./rule-accounts.sql");
const { sortable } = require("../../../shared/records/changed-at");

const insert = (client, data) => insertOne(client, "chart_of_accounts", data);
const get = (client, code) => getById(client, "chart_of_accounts", "code", code);

async function update(client, code, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return get(client, code);
  return updateOne(client, "chart_of_accounts", "code", code, fields, "*", null);
}

async function children(client, code) {
  const { rows } = await client.query("SELECT code FROM chart_of_accounts WHERE parent_code = $1", [code]);
  return rows;
}

/** Is the account referenced anywhere (journal_line, posting_rule, or has children)? */
async function referencedBy(client, code) {
  const jl = await client.query("SELECT 1 FROM journal_line WHERE account_code = $1 LIMIT 1", [code]);
  if (jl.rows.length) return "journal_line";
  const pr = await client.query("SELECT 1 FROM posting_rule WHERE debit_account = $1 OR credit_account = $1 LIMIT 1", [code]);
  if (pr.rows.length) return "posting_rule";
  const ch = await client.query("SELECT 1 FROM chart_of_accounts WHERE parent_code = $1 LIMIT 1", [code]);
  if (ch.rows.length) return "child_accounts";
  return null;
}

async function remove(client, code) { await client.query("DELETE FROM chart_of_accounts WHERE code = $1", [code]); }

const ORDER = sortable("account", "chart_of_accounts", { code: "code" });

/**
 * The chart, filtered. With no `limit` or `offset` asked for it is the WHOLE
 * chart: every screen that reads it (the Chart of Accounts page, the
 * dictionary's posting pickers and their parent lookup) treats the answer as
 * complete, and the default page of 50 cut a seeded chart of 170-odd accounts
 * off at class 4, so class 6 and 7 never showed and a new account found no
 * parent. A caller that wants a page asks for one.
 */
async function list(client, q = {}) {
  const paged = q.limit !== undefined || q.offset !== undefined;
  const { limit, offset } = page(q);
  const params = paged ? [limit, offset] : []; const wh = [];
  if (q.class) { params.push(Number(q.class)); wh.push("class = $" + params.length); }
  if (q.parent_code) { params.push(q.parent_code); wh.push("parent_code = $" + params.length); }
  if (q.postable !== undefined) { params.push(q.postable === "true" || q.postable === true); wh.push("is_postable = $" + params.length); }
  // Both names: somebody reading in English types the English one.
  if (q.q) { params.push("%" + q.q + "%"); const n = "$" + params.length; wh.push(`(code ILIKE ${n} OR label_fr ILIKE ${n} OR label_en ILIKE ${n})`); }
  // The accounts a posting rule or a tax code may name, for their pickers. In
  // the query, not on the screen: a picker asks for twenty rows, and twenty
  // suppliers' own accounts under 4011 left nothing to choose (E2E-65).
  if (q.purpose === "rule") {
    params.push(q.control_accounts || []);
    wh.push(ruleAccountSql("chart_of_accounts", "$" + params.length) + " AND is_active IS DISTINCT FROM false");
  }
  // The headings a lender's own account may open under, for the loan accounts.
  if (q.purpose === "heading") wh.push(headingAccountSql("chart_of_accounts") + " AND is_active IS DISTINCT FROM false");
  if (q.starts) { params.push(String(q.starts).split(",").filter((s) => /^[0-9]{1,8}$/.test(s)).map((s) => s + "%")); wh.push("code LIKE ANY($" + params.length + "::text[])"); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const sql = `SELECT *, ${ORDER.changed} FROM chart_of_accounts ${where} ORDER BY ${ORDER.by(q, "code")}`;
  if (!paged) {
    const { rows } = await listComplete(client, sql, params, { label: "The chart of accounts" });
    return rows;
  }
  const { rows } = await client.query(sql + " LIMIT $1 OFFSET $2", params);
  return rows;
}

module.exports = { insert, get, update, children, referencedBy, remove, list };
