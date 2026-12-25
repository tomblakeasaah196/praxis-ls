/**
 * How many decimals a currency has: none for the franc, two for the euro and
 * the dollar (owner, 24/12/2026, E2E-83). The company's own currency table says
 * so; the ISO reference answers for a code the table does not hold.
 *
 * What an amount is rounded with, on the way into a document or the ledger:
 * `rounding.round(amount, await decimalsOf(client, currency))`.
 */
"use strict";

const { currencies, rounding } = require("@praxis/shared");

const codeOf = (code) => String(code || "XAF").trim().toUpperCase();
const pick = (own, code) => (Number.isInteger(own) ? own : currencies.decimalsFor(code));

/** The decimals of one currency. No code is the franc, the ledger's own. */
async function decimalsOf(client, code) {
  const ccy = codeOf(code);
  const res = await client.query("SELECT decimals FROM currency WHERE code = $1", [ccy]);
  return pick(res?.rows?.[0]?.decimals, ccy);
}

/** The decimals of any currency, read once: for a list that mixes them. */
async function decimalsTable(client) {
  const res = await client.query("SELECT code, decimals FROM currency");
  const own = new Map((res?.rows || []).map((r) => [codeOf(r.code), r.decimals]));
  return (code) => pick(own.get(codeOf(code)), codeOf(code));
}

/**
 * The decimals of what settles an amount already on record, or several: their
 * currency's, or two when one of them has cents. A document from before whole
 * francs is paid, returned or credited to the cent, so its account still closes
 * at zero.
 */
async function decimalsSettling(client, code, owed) {
  const decimals = await decimalsOf(client, code);
  const fits = [owed].flat().every((v) => rounding.round(v, decimals) === rounding.round(v, 2));
  return fits ? decimals : 2;
}

module.exports = { decimalsOf, decimalsTable, decimalsSettling };
