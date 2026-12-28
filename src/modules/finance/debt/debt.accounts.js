/**
 * The accounts a loan is booked on (BIL-11).
 *
 * Each lender and each borrower has an account of its own, one per kind of
 * credit, opened the first time it is needed: a bank's term loan under 162, its
 * short credits under 561, a director's under 4621. Its balance is then exactly
 * what is owed to that person, and closes at zero with the loan.
 *
 * The headings come from ('finance','accounts'), never from here, and an
 * account that is missing, closed or cannot take an entry is refused with words
 * that say which one and where to fix it.
 */
"use strict";

const { loan: rules } = require("@praxis/shared");
const { accountFor } = require("../../../shared/config/finance-accounts");
const repo = require("./debt.repo");
const partyAccounting = require("../../master/party-accounting.service");
const { AppError } = require("../../../utils/errors");

const WHERE = "Master Data › Chart of Accounts";

async function chartRow(client, code) {
  const { rows } = await client.query("SELECT code, is_active, is_postable, class FROM chart_of_accounts WHERE code = $1", [code]);
  return rows[0] || null;
}

function assertThere(row, code) {
  if (!row) throw new AppError("ACCOUNT_MISSING", `Account ${code} is not in the chart of accounts. Add it in ${WHERE} first.`, 422, { account: code });
  if (row.is_active === false) throw new AppError("ACCOUNT_CLOSED", `Account ${code} is closed. Open it again in ${WHERE} first.`, 422, { account: code });
  return row;
}

/** An account an entry may use, by its code. */
async function usable(client, code) {
  const row = assertThere(await chartRow(client, code), code);
  if (!row.is_postable) throw new AppError("ACCOUNT_IS_A_HEADING", `Account ${code} only adds up the accounts under it, so it takes no entry. Choose one of those.`, 422, { account: code });
  return row.code;
}

/** The account of a role, checked: interest, bank charges, interest received. */
const usableRole = async (client, role) => usable(client, await accountFor(client, role));

/** The account this lender or borrower already has for a role, or null. */
async function existing(client, partyId, role) {
  const { rows } = await client.query("SELECT coa_code FROM debt_party_account WHERE debt_party_id = $1 AND role = $2", [partyId, role]);
  return rows[0] ? rows[0].coa_code : null;
}

/**
 * The other party's own account for a loan, opened if it has none yet. Inside
 * the caller's transaction, with the party's row held so two loans approved at
 * once do not open two.
 */
async function partyAccount(client, { partyId, direction, facility }) {
  const { rows: [party] } = await client.query("SELECT * FROM debt_party WHERE debt_party_id = $1 FOR NO KEY UPDATE", [partyId]);
  if (!party) throw new AppError("PARTY_NOT_FOUND", "This lender or borrower no longer exists. Choose another.", 404);
  const role = rules.headingRole({ direction, facility, party_kind: party.kind });
  const own = await existing(client, partyId, role);
  if (own) return usable(client, own);

  const heading = await accountFor(client, role);
  assertThere(await chartRow(client, heading), heading);
  const code = await partyAccounting.openAccountUnder(client, { heading, labelFr: party.name, labelEn: party.name });
  await client.query("INSERT INTO debt_party_account (debt_party_id, role, coa_code) VALUES ($1, $2, $3)", [partyId, role, code]);
  return code;
}

/** Our account the money comes into, or leaves: this company's, open, and in the books. */
async function ourAccount(client, { id, entityId, field = "treasury_account_id" }) {
  const a = await repo.treasuryAccount(client, id);
  if (!a || a.is_active === false || a.entity_id !== entityId) {
    const said = "Choose the bank, cash or mobile money account that received the money, among those of this company.";
    throw new AppError("VALIDATION_ERROR", said, 422, { [field]: [said] });
  }
  if (!a.coa_code) {
    const said = `${a.label} has no ledger account. Set one in Master Data first.`;
    throw new AppError("NO_LEDGER_ACCOUNT", said, 422, { [field]: [said] });
  }
  return a;
}

module.exports = { usable, usableRole, partyAccount, ourAccount };
