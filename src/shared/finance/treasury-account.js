/**
 * Where money came in: the ledger account of one of the company's own banks,
 * tills or mobile money accounts.
 *
 * An account named by a caller was taken as it came, so an advance could be
 * recorded as received on a vehicle or on a client's account (E2E-91). A
 * receipt names a treasury account and never had the choice.
 */
"use strict";

const { AppError } = require("../../utils/errors");

const REFUSED = "Choose the bank, cash or mobile money account that received the money, among those of this company.";

/** The account `code` names, checked; none named is `usual`, the company's default one. */
async function receivingAccount(client, { entityId, code = null, usual }) {
  if (!code || code === usual) return usual;
  const { rows } = await client.query(
    "SELECT 1 FROM treasury_account WHERE coa_code = $1 AND entity_id = $2 AND is_active LIMIT 1",
    [code, entityId],
  );
  if (!rows.length) throw new AppError("NOT_A_TREASURY_ACCOUNT", REFUSED, 422, { treasury_coa: [REFUSED] });
  return code;
}

/**
 * The currency one of our accounts is held in, by its record or by its ledger
 * account (the company's own one first). Francs when it is neither.
 */
async function heldIn(client, { id = null, code = null, entityId = null }) {
  const { rows: [a] } = await client.query(
    `SELECT currency FROM treasury_account
      WHERE treasury_account_id = $1::uuid OR ($1::uuid IS NULL AND coa_code = $2)
      ORDER BY (entity_id = $3::uuid) DESC NULLS LAST, is_active DESC, created_at LIMIT 1`,
    [id, code, entityId],
  );
  return String((a && a.currency) || "XAF").trim();
}

/** Among these ledger accounts, the banks, tills and mobile money accounts, each with the currency it is kept in. */
async function currenciesHeld(client, { codes, entityId = null }) {
  if (!codes.length) return new Map();
  const { rows } = await client.query(
    `SELECT DISTINCT ON (coa_code) coa_code, currency FROM treasury_account
      WHERE coa_code = ANY($1::text[])
      ORDER BY coa_code, (entity_id = $2::uuid) DESC NULLS LAST, is_active DESC, created_at`,
    [codes, entityId],
  );
  return new Map(rows.map((a) => [String(a.coa_code).trim(), String(a.currency || "XAF").trim()]));
}

module.exports = { receivingAccount, heldIn, currenciesHeld };
