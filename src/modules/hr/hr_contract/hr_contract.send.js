/**
 * A contract sent to the person by email, to sign from a link (EMP-04).
 *
 * A new hire has no account on the day the contract is issued, so My HR is
 * not where they can sign it. The signing chain already handles a person
 * without an account (the public page, a code to their email, the signature
 * sealed as EXTERNAL); what was missing was a way for HR to start it from the
 * contract without holding Signature Requests rights, and a default that suits
 * a hire: one link, seven days, to the address on their employee file.
 *
 *   ONE LIVE LINK     Sending again voids the open request, so the earlier
 *                     email's link stops working. Two live links to one
 *                     contract is two ways to sign it, and the reader of the
 *                     older email has no way to know it was replaced.
 *   COMPANY FIRST     The company signs before the link goes out, so what the
 *                     person signs already carries the employer's signature
 *                     and the contract is complete the moment they sign.
 *   ADDRESS ON FILE   The employee's work email, else their personal email,
 *                     as the signature chain's own lookup gives it. A hire
 *                     with neither is told to add one on their file; nobody
 *                     types an address here.
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const repo = require("./hr_contract.repo");
const signing = require("./hr_contract.sign");

/** How long the link lives: long enough for a hire to read it with family, short enough to be current. */
const LINK_DAYS = 7;
const OPEN = ["DRAFT", "SENT", "PARTIALLY_SIGNED", "AMENDED"];

async function sendToSign(client, { id, actor = {}, message = null, sendEmail = null, language = "fr" }) {
  const row = await repo.findById(client, id);
  if (!row) return null;
  if (row.status !== "ISSUED") {
    throw new AppError("CONTRACT_NOT_OPEN", "Only an issued contract can be sent to sign.", 422, { status: row.status });
  }
  const state = await signing.state(client, id);
  if (state.person) throw new AppError("ALREADY_SIGNED", "The person has already signed this contract.", 409);
  if (!state.company) {
    throw new AppError("COMPANY_SIGNS_FIRST", "Sign for the company first, then send it to the person.", 409);
  }

  const entityRef = signing.refOf(id);
  const candidates = require("../../vault/signature_request/signature_request.candidates");
  const who = await candidates.counterpartyFor(client, { docType: signing.DOC_TYPE, entityRef });
  const person = who && (who.signatories || [])[0];
  if (!person || !person.email) {
    throw new AppError("NO_EMAIL_ON_FILE", "Add an email address on the employee's file, then send it.", 422);
  }

  const requests = require("../../vault/signature_request/signature_request.service");
  for (const r of await requests.list(client, { entityRef })) {
    if (OPEN.includes(r.status)) {
      await requests.voidRequest(client, { id: r.request_id, reason: "Sent again from the contract.", actor });
    }
  }

  const created = await requests.create(client, {
    entityRef,
    docType: signing.DOC_TYPE,
    parties: [{
      party_kind: "COUNTERPARTY",
      source: "ON_FILE",
      source_ref: person.source_ref || `employee:${row.employee_id}`,
      full_name: person.full_name,
      email: person.email,
      language: person.language || row.language || null,
    }],
    message,
    expiresInDays: LINK_DAYS,
    actor,
    language,
  });
  const sent = await requests.dispatch(client, { id: created.request_id, actor, language, sendEmail });
  return {
    request_id: created.request_id,
    sent_to: sent.party.email,
    full_name: sent.party.full_name,
    expires_at: created.expires_at,
  };
}

module.exports = { sendToSign, LINK_DAYS };
