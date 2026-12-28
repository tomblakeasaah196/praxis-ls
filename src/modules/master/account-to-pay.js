/**
 * The account a client pays one of our companies into, read from the database:
 * the rule itself is `accountToPay` in entity-letterhead.service.js, which has
 * no SQL. The client portal asks it for every invoice still open, and an
 * invoice keeps the answer the day it is issued.
 */
"use strict";

const letterhead = require("./entity-letterhead.service");

/** A company and its treasury accounts, open or closed. */
async function entityForPayment(client, entityId) {
  const { rows: [entity = null] } = await client.query("SELECT * FROM corporate_entity WHERE entity_id = $1", [entityId]);
  const { rows: accounts } = await client.query("SELECT * FROM treasury_account WHERE entity_id = $1", [entityId]);
  return { entity, accounts };
}

/**
 * What a paper keeps of it when it is issued (invoice.pay_to_account, 15972):
 * `{ account }`, null inside when the company has none to pay into. The object
 * is there either way, so a paper with no account is not mistaken for one
 * issued before papers kept it.
 */
async function keptOnPaper(client, { entityId, currency }) {
  const { entity, accounts } = await entityForPayment(client, entityId);
  return { account: letterhead.accountToPay(entity, accounts, currency) };
}

module.exports = { entityForPayment, keptOnPaper };
