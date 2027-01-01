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
 *
 * ── FILED ON THE EMPLOYEE (EMP-04) ─────────────────────────────────────────
 *
 * Once both have signed, the signed PDF is stored as the contract's signed
 * copy, filed in the employee's Documents as their signed employment
 * contract, and emailed to the person. A new hire who signed from a link has
 * no account yet: the email is the only copy they hold until HR provisions
 * one. Best-effort against the signature, like the certificate: the contract
 * is signed either way, and a copy that could not be made is made again from
 * the contract page (Open PDF) or uploaded by hand.
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { firstNameOf } = require("../../../shared/text/greeting");
const { systemMailHtml, systemMailText } = require("../../../services/mail-layout");
const { mailBrand } = require("../../../services/mail-brand");
const { paperSubject } = require("@praxis/shared").paperSubjects;
const { kit } = require("../../../shared/notifications/mail/format");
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
  const signed = await service.setStatus(client, { id, status: "SIGNED", actor });
  const { isolated } = require("../payroll/payslip.seal");
  try {
    await isolated(client, () => fileSigned(client, id, { actor }));
  } catch (err) {
    logger.error({ err, hr_contract_id: id },
      "contract signed, but its signed copy could not be filed on the employee; open the PDF from the contract and upload it");
  }
  return signed;
}

/** The email that carries the signed copy, in the contract's language. */
function signedCopyEmail({ name, company, language, number = null, signedOn = null, brand = null }) {
  const lang = language === "fr" ? "fr" : "en";
  const en = lang === "en";
  const first = firstNameOf(name);
  const look = brand || {};
  const subject = paperSubject({
    paper: en ? "Employment contract" : "Contrat de travail", number, ask: "SIGNED_COPY", language: lang, style: look.subjectStyle,
  });
  const mail = {
    lang,
    heading: en ? "Your signed employment contract" : "Votre contrat de travail signé",
    reference: number || "",
    preheader: en ? "It is attached to this message." : "Il est joint à ce message.",
    lead: en
      ? [`${["Hello", first].filter(Boolean).join(" ")},`, `Your employment contract${company ? ` with ${company}` : ""} is attached, signed by both parties.`]
      : [`${["Bonjour", first].filter(Boolean).join(" ")},`, `Votre contrat de travail${company ? ` avec ${company}` : ""} est joint à ce message, signé par les deux parties.`],
    facts: signedOn ? [{ label: en ? "Signed on" : "Signé le", value: kit(lang).day(signedOn, { year: "always" }) }] : [],
    notes: [en
      ? "Keep it with your papers. It is also filed in your HR documents."
      : "Conservez-le avec vos papiers. Il est aussi classé dans vos documents RH."],
  };
  return { subject, html: systemMailHtml({ ...mail, brand: { ...look, name: company || look.name } }), text: systemMailText(mail) };
}

/**
 * The signed contract, on the record: the contract's signed copy, a document
 * on the employee's file, and an email to the person with the PDF attached.
 * Each happens once: a copy already on file is not filed twice.
 */
async function fileSigned(client, id, { actor = {}, origin = null } = {}) {
  const row = await repo.findById(client, id);
  if (!row || row.status !== "SIGNED" || !row.employee_id) return null;
  const templateSvc = require("../../documents/template/template.service");
  const vault = require("../../vault/document_vault/document_vault.service");
  const out = await templateSvc.generate(client, { docType: DOC_TYPE, recordId: id, actor, origin });
  await client.query(
    "UPDATE hr_contract SET pdf_vault_id = $2 WHERE hr_contract_id = $1 AND pdf_vault_id IS NULL",
    [id, out.doc_id],
  );
  const { rows: filed } = await client.query(
    `INSERT INTO employee_document (employee_id, document_type_id, vault_id, title, scan_status,
                                    verification_status, source, verified_at, content_hash)
     SELECT $1, t.document_type_id, $2, $3, 'SCANNED', 'VERIFIED', 'HR', now(), $4
       FROM party_document_type t
      WHERE t.code = 'EMP_SIGNED_CONTRACT'
        AND NOT EXISTS (SELECT 1 FROM employee_document d
                         WHERE d.employee_id = $1 AND d.is_active
                           AND d.title = $3 AND d.document_type_id = t.document_type_id)
     RETURNING document_id`,
    [row.employee_id, out.doc_id, row.doc_number || out.filename, out.content_hash || null],
  );
  if (!filed.length) return { doc_id: out.doc_id, filed: false, emailed: false };

  const { rows: people } = await client.query(
    `SELECT e.full_name, COALESCE(e.email, e.personal_email) AS email, ce.legal_name, ce.entity_id
       FROM employee e
       LEFT JOIN corporate_entity ce ON ce.entity_id = coalesce($2::uuid, e.entity_id)
      WHERE e.employee_id = $1`,
    [row.employee_id, row.entity_id || null],
  );
  const person = people[0];
  if (!person || !person.email) return { doc_id: out.doc_id, filed: true, emailed: false };
  const { buffer } = await vault.fetchBytes(client, out.doc_id);
  const only = await require("../../../services/documents/paper-language").fixed(client, DOC_TYPE, row.language);
  const language = require("../../../shared/notifications/mail/outside-language").outsideLanguage(only, row.language);
  const mail = signedCopyEmail({
    name: person.full_name, company: person.legal_name || "", language, number: row.doc_number || null, signedOn: row.signed_on || null,
    brand: await mailBrand(client),
  });
  await require("../../../services/email.service").send(client, {
    to: person.email,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    attachments: [{ filename: out.filename, content: buffer, contentType: "application/pdf" }],
    purpose: "DOCUMENTS",
    moduleKey: "MOD-12",
    sendPoint: "hr_contract.signed_copy",
    entityId: person.entity_id || null,
    entityRef: refOf(id),
    documentVaultId: out.doc_id,
    language,
  });
  return { doc_id: out.doc_id, filed: true, emailed: true };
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
  // The emailed link has nothing left to ask for: without this the reminders
  // kept coming and the link still took a second signature (PEO-12).
  await require("./hr_contract.send").voidOpenRequests(client, id, { reason: "Signed in My HR.", actor });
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

module.exports = { signForCompany, signAsPerson, state, completeIfBoth, fileSigned, signedCopyEmail, refOf, DOC_TYPE, COMPANY, PERSON, PERSON_REASONS };
