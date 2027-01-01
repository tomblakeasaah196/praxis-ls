"use strict";

/**
 * Somebody who can sign, and what a paper they signed must show, for the suites
 * on SIG-08 (approver-signs, approver-signs-books).
 *
 *   const boss = lastApprover(() => c, bench);
 *   beforeAll(async () => { ({ c } = await bench.open()); await boss.hired(); });
 *   approve({ actor: boss.person, ...(await boss.confirms()) })   // proof and marks
 *   await boss.assertCode("CASH_COUNT_SHEET", id);
 */

const crypto = require("crypto");

/** A paper that prints a code prints this somewhere. */
const hasCode = (page) => /\b[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b/.test(page.replace(/<style[^]*?<\/style>/g, ""));

module.exports = (connection, bench) => {
  const PASSWORD = `pw-${crypto.randomBytes(3).toString("hex")}`;
  const name = `Boss ${bench.tag}`;
  const job = "General Manager";
  const person = {};
  const at = (p) => require(`../../../src/modules/${p}`);

  /** Somebody who can sign in, with this name and, for the boss, a job. */
  async function colleague(who, { employeeId = null, fullName = `${who} ${bench.tag}` } = {}) {
    const hash = await require("argon2").hash(PASSWORD);
    return bench.one(
      "INSERT INTO app_user (email, full_name, password_hash, status, employee_id) VALUES ($1, $2, $3, 'ACTIVE', $4) RETURNING user_id",
      [`${who}.${bench.tag}@example.test`, fullName, hash, employeeId],
    );
  }
  async function hired() {
    const { employee_id: employeeId } = await bench.one("INSERT INTO employee (full_name, job_title, entity_id) VALUES ($1, $2, $3) RETURNING employee_id", [name, job, bench.ENTITY]);
    Object.assign(person, await colleague("boss", { employeeId, fullName: name }));
    return person;
  }

  /** What the browser sends when they confirm it is them, as the route reads it. */
  const confirms = (password = PASSWORD, who = person) => at("vault/document_signature/signing-proof.service").withMarks({
    body: password ? { proof: { password } } : {}, user: { user_id: who.user_id }, identityDb: (fn) => fn(connection()),
  });

  /**
   * The same with their fingerprint, given on the paper as it is now: what the
   * identity side hands over once the device has answered (verifyPasskey).
   */
  async function fingerprint(docType, recordId, who = person) {
    const entityRef = `${docType.toLowerCase()}:${recordId}`;
    const hash = await at("vault/document_signature/signing-proof.service").currentHash(connection(), { docType, entityRef });
    return {
      ...(await confirms(null, who)),
      proof: { passkey: { method: "PASSKEY", user_id: String(who.user_id), credential_id: `key-${bench.tag}`, entity_ref: entityRef, content_hash: hash } },
    };
  }

  /** A refusal ends the transaction it happens in: this puts the case back where it was. */
  async function refused(attempt, expected) {
    await connection().query("SAVEPOINT refused");
    await expect(attempt()).rejects.toMatchObject(expected);
    await connection().query("ROLLBACK TO SAVEPOINT refused");
  }

  /**
   * Each decision is a request of its own, so of its own moment. A suite in one
   * transaction gives them all the same one, and nothing says which came last.
   */
  const passed = (entityRef) => connection().query(
    "UPDATE approval_task SET created_at = created_at - interval '1 minute', acted_at = acted_at - interval '1 minute' WHERE entity_ref = $1 AND status <> 'PENDING'",
    [entityRef],
  );

  const signed = (entityRef) => at("vault/document_signature/document_signature.service").listByRef(connection(), entityRef);

  /** The page as it is printed: what its signed file was drawn from, once it is signed. */
  async function printed(docType, recordId) {
    const drawing = require("../../../src/services/pdf.service").renderHtml;
    const { html } = await bench.templates.documentSheet(connection(), { docType, recordId, origin: "https://example.test", language: "en", env: "live" });
    return html || drawing.mock.calls.at(-1)[0];
  }

  /** Signed by the boss alone, and the code at the foot is the one the check page answers to. */
  async function assertCode(docType, recordId, { assurance = "AES_PASSWORD" } = {}) {
    const [seal, ...others] = await signed(`${docType.toLowerCase()}:${recordId}`);
    expect(others).toEqual([]);
    expect(seal).toMatchObject({ status: "VALID", party: "INTERNAL", assurance_level: assurance, signer_name: name, signer_role: job });
    const page = await printed(docType, recordId);
    // By name, never the whole page in a failure's message.
    const missing = [seal.verify_code, name, job].filter((t) => !page.toLowerCase().includes(t.toLowerCase()));
    expect(missing).toEqual([]);
    const seen = await at("vault/document_verification/document_verification.service").resolve(connection(), { code: seal.verify_code, lang: "en" });
    expect(seen).toMatchObject({ status: "VALID", signature: { verify_code: seal.verify_code, doc_type: docType } });
    return { seal, page, said: Object.fromEntries(seen.as_signed.fields.map((f) => [f.key, f.value])) };
  }

  return { PASSWORD, person, colleague, hired, confirms, fingerprint, refused, passed, signed, printed, assertCode, hasCode };
};
