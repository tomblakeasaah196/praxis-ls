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

module.exports = { receivingAccount };
