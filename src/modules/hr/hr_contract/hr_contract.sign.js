/**
 * Signing a contract (14830): the payslip's model, for a document with two
 * parties who both have to sign it.
 *
 *   AGREED          the Company, by whoever holds `approve` on contracts, in
 *                   their own name, with My Signature and the company seal
 *                   (stamp_defaults.EMPLOYMENT_CONTRACT requires it). Prints in
 *                   the "For the Company" box.
 *   READ_APPROVED   the person the contract is with, on their own contract, in
 *                   My HR (or from the link in the email that announced it),
 *                   with their drawn signature confirmed by passkey or code.
 *                   Prints in their box, under the acceptance statement, the
 *                   electronic form of "Lu et approuvé" written by hand.
 *
 * Someone without an account signs through a signature request (the
 * counterparty resolver names the employee for EMPLOYMENT_CONTRACT), which
 * seals as EXTERNAL; the template reads that as the person's box too. And the
 * paper route stays: print, sign by hand, upload the scan, mark Signed.
 *
 * ── WHEN BOTH HAVE SIGNED ──────────────────────────────────────────────────
 *
 * The contract moves to SIGNED by itself, through the service's own
 * transition, so everything signing does (the date, a renewal ending what it
 * renews, an amendment moving the amended terms) happens whichever party signed
 * last and however.
 *
 * ── ONLY AN ISSUED CONTRACT ────────────────────────────────────────────────
 *
 * Issue freezes the values (the engine), so what is signed is exactly what
 * was issued and the signature's content hash cannot go stale from an address
 * corrected on the employee file the next day.
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const repo = require("./hr_contract.repo");

const DOC_TYPE = "EMPLOYMENT_CONTRACT";
const COMPANY = "AGREED";
const PERSON = "READ_APPROVED";
/** Reasons that put a seal in the person's box rather than the Company's. */
const PERSON_REASONS = new Set([PERSON, "ACKNOWLEDGED", "ACCEPTED"]);
const refOf = (id) => `employment_contract:${id}`;

/** Who has signed, live signatures only. */
async function state(client, id) {
  const { rows } = await client.query(
    `SELECT signature_id, sign_reason, party, signer_user_id, signer_name, signed_at
       FROM document_signature
      WHERE entity_ref = $1 AND revoked_at IS NULL
      ORDER BY signed_at`,
    [refOf(id)],
  );
  const person = rows.find((r) => PERSON_REASONS.has(r.sign_reason) || r.party === "EXTERNAL") || null;
  const company = rows.find((r) => r !== person && !PERSON_REASONS.has(r.sign_reason) && r.party !== "EXTERNAL") || null;
  return { company, person };
}

/** Move an ISSUED contract to SIGNED once both boxes are filled. */
async function completeIfBoth(client, id, actor) {
  const row = await repo.findById(client, id);
  if (!row || row.status !== "ISSUED") return row;
  const s = await state(client, id);
  if (!s.company || !s.person) return row;
  const service = require("./hr_contract.service");
  return service.setStatus(client, { id, status: "SIGNED", actor });
}

function assertIssued(row) {
  if (row.status === "DRAFT") {
    throw new AppError("CONTRACT_NOT_ISSUED", "Issue the contract before it is signed: issuing fixes the text both parties sign.", 422);
  }
  if (row.status !== "ISSUED") {
    throw new AppError("CONTRACT_NOT_OPEN", `A ${row.status.toLowerCase()} contract is not open for signature.`, 422, { status: row.status });
  }
}

async function sign(client, { id, reason, actor, marks, proof, markImageB64 = null, receipt, ip, userAgent }) {
  const signingProof = require("../../vault/document_signature/signing-proof.service");
  const signatures = require("../../vault/document_signature/document_signature.service");
  const templateSvc = require("../../documents/template/template.service");
  const rec = await templateSvc.loadRecord(client, DOC_TYPE, id);
  const doc = rec ? rec.data : null;
  const entityRef = refOf(id);
  const settled = await signingProof.settle(client, { actor, docType: DOC_TYPE, entityRef, doc, proof });
  const drawn = Boolean(markImageB64);
  return signatures.signInternal(client, {
    entityRef,
    docType: DOC_TYPE,
    signReason: reason,
    actor,
    doc,
    settled,
    marks,
    ...(drawn ? { presetCode: "DRAWN", markImageB64 } : { applyMySignature: true }),
    addCompanySeal: !receipt,
    receipt,
    supersedeStep: !receipt,
    ip,
    userAgent,
  });
}

/** The Company signs, in the signatory's own name, with the company seal. */
async function signForCompany(client, { id, actor = {}, marks = null, proof = null, ip = null, userAgent = null }) {
  const row = await repo.findById(client, id);
  if (!row) return null;
  assertIssued(row);
  const signature = await sign(client, { id, reason: COMPANY, actor, marks, proof, receipt: false, ip, userAgent });
  const contract = await completeIfBoth(client, id, actor);
  return { signature: present(signature), contract };
}

/** The person signs their own contract. Ownership is the only gate: no MOD grant. */
async function signAsPerson(client, { id, actor = {}, marks = null, proof = null, markImageB64 = null, ip = null, userAgent = null }) {
  if (!actor.employee_id) throw new AppError("NO_EMPLOYEE", "No employee record on this account", 422);
  const row = await repo.ownedBy(client, id, actor.employee_id);
  if (!row) throw new AppError("NOT_FOUND", "No such contract for you", 404);
  assertIssued(row);
  const s = await state(client, id);
  if (s.person) throw new AppError("ALREADY_SIGNED", "This contract already carries your signature.", 409);
  const signature = await sign(client, { id, reason: PERSON, actor, marks, proof, markImageB64, receipt: true, ip, userAgent });
  const contract = await completeIfBoth(client, id, actor);
  return { signature: present(signature), contract };
}

/** A signature row for the page: who, when, in what capacity. Never the images or the payload. */
function present(r) {
  if (!r) return null;
  return {
    signature_id: r.signature_id,
    signer_name: r.signer_name,
    sign_reason: r.sign_reason,
    party: r.party,
    assurance_level: r.assurance_level,
    signed_at: r.signed_at,
    verify_code: r.verify_code,
  };
}

module.exports = { signForCompany, signAsPerson, state, completeIfBoth, refOf, DOC_TYPE, COMPANY, PERSON, PERSON_REASONS };
