/**
 * What a refusal of the ledger means, in words a person can act on.
 *
 * The books protect themselves with triggers (assert_line_valid,
 * assert_no_compensation, assert_one_exit), and what a person read was "That
 * action was blocked by a business rule": a payment asked for on an account
 * that is not in the chart said nothing else on the day it was paid (E2E-120).
 * A form that lets somebody name an account checks it first, line by line; this
 * is the last line of defence, for the entries the app writes by itself from a
 * setting, a tax code or a charge's posting rule.
 *
 * `tests/unit/ledger-messages.test.js` reads the migrations and fails when one
 * of those triggers refuses something that has no sentence here. The entry's id
 * and the KB paragraph stay out; an account number is the reader's own.
 */
"use strict";

/** What stands in the first pair of brackets of `pattern`, or null. */
const found = (pattern, text) => (pattern.exec(text) || [])[1] || null;

/**
 * @param {{ message?: string }} err  a P0001, as Postgres raised it
 * @returns {{ message: string }|null} null when it is not one of the ledger's
 */
function explain(err = {}) {
  const text = String((err && err.message) || "");
  const unknown = found(/^unknown account (\S+)$/, text);
  if (unknown) return { message: `Account ${unknown} is not in your chart of accounts, so nothing can be recorded on it.` };
  const heading = found(/^account (\S+) is not postable/, text);
  if (heading) return { message: `Account ${heading} is a heading, so nothing can be recorded on it. Choose an account under it.` };
  const ours = found(/^disbursement line may not post to class 6\/7 \(account (\S+),/, text);
  if (ours) return { message: `A disbursement cannot be recorded on account ${ours}, which holds our own costs and income.` };
  if (/^no VAT\/tax may attach to a disbursement line/.test(text)) return { message: "A disbursement is recorded without VAT or any other tax of its own." };
  const byFile = found(/^account (\S+) requires a dossier_id/, text);
  if (byFile) return { message: `Account ${byFile} is followed file by file, and this entry names no operations file.` };
  const both = found(/^account (\S+) is both debited and credited/, text);
  if (both) return { message: `Account ${both} is both debited and credited in this entry. Record the difference only.` };
  if (/^ONE_EXIT: /.test(text)) return { message: "Money leaves a bank or cash account only through an approved payment request. Raise one for this payment." };
  return null;
}

module.exports = { explain };
