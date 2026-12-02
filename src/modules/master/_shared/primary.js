/**
 * Leave exactly one row flying the `is_primary` flag.
 *
 * "Primary" is read with `.find(x => x.is_primary)` in half a dozen places:
 * the letterhead's address block, its identifier list, the contact a document
 * is addressed to, and the 360's own `ORDER BY is_primary DESC`. Nothing in the
 * schema stops a second row being ticked (no partial unique index, no trigger:
 * see 0511 / 0515), and with two the `find` returns whichever the list's ORDER
 * BY happened to put first. Ticking a new primary therefore demotes the old one
 * in the SAME transaction as the write that ticked it.
 *
 * Two writers need this, which is why it is a module of its own: the nested
 * CRUD in `nested.js` (a direct write, and every write in TEST), and the
 * maker-checker apply path in `change-request.service.js` (a bank change in
 * LIVE is written there when the second authorizer approves it, not by
 * nested.js). Before this was shared, a bank made primary through an approved
 * change request left the previous primary ticked beside it.
 *
 * `scope` names the columns the flag is scoped BY: `["country_code"]` for a
 * registration ("Primary for this country"), `[]` for a contact, an address or
 * a bank account, where there is one primary per parent. `IS NOT DISTINCT
 * FROM` rather than `=` because those columns are nullable, and two rows with
 * no country are still two rows in the same scope.
 *
 * The caller decides whether the write ASSERTED primacy; this only checks the
 * row it is handed is now primary. An edit to a primary row's phone number is
 * not a statement about any other row.
 */
"use strict";
const { ident } = require("../../../shared/db/query-helpers");

/**
 * @param {import('pg').PoolClient} c  the transaction the write ran in
 * @param {{table: string, pk: string, parentCol: string, scope?: string[], touch?: boolean}} spec
 * @param {object} row  the row just written (RETURNING *)
 */
async function demoteOtherPrimaries(c, { table, pk, parentCol, scope = [], touch = false }, row) {
  if (!row || row.is_primary !== true) return;
  const params = [row[parentCol], row[pk]];
  const scoped = scope.map((col) => {
    params.push(row[col] ?? null);
    return `${ident(col)} IS NOT DISTINCT FROM $${params.length}`;
  });
  await c.query(
    `UPDATE ${table} SET is_primary = false${touch ? `, ${ident("updated_at")} = now()` : ""}
      WHERE ${ident(parentCol)} = $1 AND ${ident(pk)} <> $2 AND is_primary
            ${scoped.length ? `AND ${scoped.join(" AND ")}` : ""}`,
    params,
  );
}

module.exports = { demoteOtherPrimaries };
