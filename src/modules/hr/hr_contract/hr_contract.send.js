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
 *   ADDRESS ON FILE   The address printed on the contract first (PEO-39), then
 *                     the work and the personal one on the employee's file.
 *                     HR sees them before sending and picks (PEO-27): a new
 *                     hire often cannot open the work mailbox yet. Nobody
 *                     types an address here, and a hire with none is told to
 *                     add one on their file.
 *   THE CONTRACT ITSELF  The PDF is made and filed when the link is sent
 *                     (PEO-01), so "Read the full document" opens it. The
 *                     request used to go out with no document at all.
 *   SWITCHED OFF      With external signing off the link leads nowhere, so it
 *                     is not sent (PEO-13).
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const repo = require("./hr_contract.repo");
const signing = require("./hr_contract.sign");

/** How long the link lives: long enough for a hire to read it with family, short enough to be current. */
const LINK_DAYS = 7;
const OPEN = ["DRAFT", "SENT", "PARTIALLY_SIGNED", "AMENDED"];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The addresses the contract can go to, each once, the one to suggest first.
 * `where` says what each is, so two addresses can be told apart.
 */
function addressChoices(a) {
  const out = [];
  if (!a) return out;
  for (const [where, value] of [["CONTRACT", a.on_contract], ["WORK", a.work], ["PERSONAL", a.personal]]) {
    const email = String(value || "").trim();
    if (!EMAIL.test(email)) continue;
    const same = out.find((x) => x.email.toLowerCase() === email.toLowerCase());
    if (same) same.where.push(where);
    else out.push({ email, where: [where] });
  }
  return out;
}

/** What the window needs before anything is sent: is it possible here, to which addresses, from where, and under which subject. */
async function sendOptions(client, id, { ctx = { mail: null, actor: {} }, offers = "NONE" } = {}) {
  const row = await repo.findById(client, id);
  if (!row) return null;
  const addresses = addressChoices(await repo.addressesFor(client, id));
  const entityRef = signing.refOf(id);
  const language = await require("../../vault/signature_request/signature_request.language")
    .languageFor(client, { docType: signing.DOC_TYPE, entityRef, party: { language: row.language || null } });
  return {
    external_signing: await repo.externalSigningOn(client),
    addresses,
    subject: await require("../../vault/signature_request/signature_request.mail").signingSubject(client, { docType: signing.DOC_TYPE, entityRef, language }),
    ...(await require("../../mail/mail/email-window").opening(client, {
      ctx, offers, sendPoint: "signature.request", entityId: await repo.entityIdFor(client, { contractId: id }),
      file: `employee:${row.employee_id}`, addresses: addresses.map((a) => a.email),
    })),
  };
}

/** Close every open request on this contract, so its emailed link and its reminders stop. */
async function voidOpenRequests(client, id, { reason, actor = {} }) {
  const requests = require("../../vault/signature_request/signature_request.service");
  let closed = 0;
  for (const r of (await requests.list(client, { entityRef: signing.refOf(id) })) || []) {
    if (!OPEN.includes(r.status)) continue;
    await requests.voidRequest(client, { id: r.request_id, reason, actor });
    closed += 1;
  }
  return closed;
}

async function sendToSign(client, {
  id, actor = {}, email = null, message = null, sendEmail = null, language = "fr", origin = null, env = "live",
}) {
  const row = await repo.findById(client, id);
  if (!row) return null;
  if (!(await repo.externalSigningOn(client))) {
    throw new AppError(
      "EXTERNAL_SIGNING_OFF",
      "Signing from an emailed link is switched off for your company, so the link would not open. The person can sign in My HR, or on paper.",
      409,
    );
  }
  if (row.status !== "ISSUED") {
    throw new AppError("CONTRACT_NOT_OPEN", "Only an issued contract can be sent to sign.", 422, { status: row.status });
  }
  const state = await signing.state(client, id);
  if (state.person) throw new AppError("ALREADY_SIGNED", "The person has already signed this contract.", 409);
  if (!state.company) {
    throw new AppError("COMPANY_SIGNS_FIRST", "Sign for the company first, then send it to the person.", 409);
  }

  const entityRef = signing.refOf(id);
  const person = await repo.addressesFor(client, id);
  const choices = addressChoices(person);
  if (!choices.length) {
    throw new AppError("NO_EMAIL_ON_FILE", "Add an email address on the employee's file, then send it.", 422);
  }
  const wanted = String(email || "").trim().toLowerCase();
  const to = wanted ? choices.find((x) => x.email.toLowerCase() === wanted) : choices[0];
  if (!to) {
    throw new AppError("EMAIL_NOT_ON_FILE", "That address is not on the contract or on the employee's file. Add it to their file, then send it.", 422);
  }

  // The document they are asked to sign: made now, from the frozen contract
  // and with the company's signature on it, and filed in the Library.
  const templateSvc = require("../../documents/template/template.service");
  const pdf = await templateSvc.generate(client, { docType: signing.DOC_TYPE, recordId: id, actor, origin, env });

  const requests = require("../../vault/signature_request/signature_request.service");
  await voidOpenRequests(client, id, { reason: "Sent again from the contract.", actor });

  const created = await requests.create(client, {
    entityRef,
    docType: signing.DOC_TYPE,
    parties: [{
      party_kind: "COUNTERPARTY",
      source: "ON_FILE",
      // Whose record holds the address: the contract's own, or the staff file's.
      source_ref: to.where.some((w) => w !== "CONTRACT") ? `employee:${row.employee_id}` : entityRef,
      full_name: person.full_name,
      email: to.email,
      language: row.language || null,
    }],
    message,
    expiresInDays: LINK_DAYS,
    actor,
    language,
  });
  const requestRepo = require("../../vault/signature_request/signature_request.repo");
  await requestRepo.updateRequest(client, created.request_id, { document_vault_id: pdf.doc_id });
  const sent = await requests.dispatch(client, { id: created.request_id, actor, language, sendEmail });
  return {
    request_id: created.request_id,
    sent_to: sent.party.email,
    full_name: sent.party.full_name,
    expires_at: created.expires_at,
  };
}

module.exports = { sendToSign, sendOptions, voidOpenRequests, addressChoices, LINK_DAYS };
