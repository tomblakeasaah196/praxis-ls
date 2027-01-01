"use strict";

/**
 * SIG-01: somebody signs, or asks for a signature, at the very moment a
 * colleague corrects the paper. Two connections of a real Postgres, because on
 * one of them nobody ever waits for anybody.
 *
 * Signing read the paper, prepared the signature, then wrote it. A correction
 * saved in between left the signature on the new draft: it could not be edited,
 * being signed, nor corrected, being a draft.
 *
 * What it makes is COMMITTED, or the second connection could not see it. Runs
 * only with DATABASE_URL pointing at a provisioned tenant; self-skips otherwise.
 */

const crypto = require("crypto");

process.env.SIGNATURE_TOKEN_PEPPER = process.env.SIGNATURE_TOKEN_PEPPER || "test-pepper-".repeat(4);

const d = process.env.DATABASE_URL ? describe : describe.skip;

const notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
const signed = require("../../src/modules/vault/document_signature/signed_paper.service");
const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
const requests = require("../../src/modules/vault/signature_request/signature_request.service");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const TYPE = "DELIVERY_NOTE";

d("a paper signed and corrected at the same moment (SIG-01)", () => {
  let pool;
  let a; // whoever corrects
  let b; // whoever signs
  let watch;
  let user;
  let dossier;

  const one = async (sql, params) => (await watch.query(sql, params)).rows[0];
  const refOf = (id) => `delivery_note:${id}`;
  const codeOf = (p) => p.then(() => null, (e) => e.code || e.message);
  const inForce = async (id) => (await one("SELECT count(*)::int AS n FROM document_signature WHERE entity_ref = $1 AND revoked_at IS NULL", [refOf(id)])).n;

  /** Until this connection waits for a lock another one holds. */
  async function waits(conn) {
    for (let i = 0; i < 100; i += 1) {
      const { rows } = await watch.query("SELECT 1 FROM pg_locks WHERE pid = $1 AND locktype = 'advisory' AND NOT granted", [conn.processID]);
      if (rows.length) return true;
      await new Promise((done) => { setTimeout(done, 50); });
    }
    return false;
  }

  async function issued() {
    const { delivery_note_id: id } = await notes.create(a, {
      dossierId: dossier, consignee: "Baobab Trading", address: "Gate 4", lines: [{ label: "Crates", qty: 2 }], actor: user,
    });
    await a.query("UPDATE delivery_note SET approval_state = 'APPROVED' WHERE delivery_note_id = $1", [id]);
    await notes.issue(a, { id, actor: user });
    return id;
  }
  const sign = (id) => signatures.signInternal(b, {
    entityRef: refOf(id), docType: TYPE, presetCode: "STAMP", actor: user, settled: { assurance: "AES_PASSKEY" },
  });
  const ask = (id) => requests.create(b, {
    entityRef: refOf(id), docType: TYPE, actor: user,
    signatory: { full_name: "Their Signatory", email: `client.${tag}@example.test`.toLowerCase() },
    parties: [{ party_kind: "COUNTERPARTY", source: "OVERRIDE", override_reason: "On the phone", full_name: "Their Signatory", email: `client.${tag}@example.test`.toLowerCase(), language: "en" }],
  });
  // The client has not signed it yet: it is unlocked to be corrected.
  const correct = (id) => notes.unlock(a, { id, reason: "Wrong gate", actor: user });

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
    [a, b, watch] = [await pool.connect(), await pool.connect(), await pool.connect()];
    for (const conn of [a, b, watch]) await conn.query("SET search_path TO live, public");
    user = await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Our Signatory', 'x', 'ACTIVE') RETURNING user_id, email", [`cross.${tag}@example.test`.toLowerCase()]);
    const { entity_id: entity } = await one("SELECT entity_id FROM corporate_entity ORDER BY created_at LIMIT 1");
    const { client_id: client } = await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Crossing ${tag}`]);
    dossier = (await one("INSERT INTO dossier (dossier_id, entity_id, client_id, ref) VALUES (gen_random_uuid(), $1, $2, $3) RETURNING dossier_id", [entity, client, `X-${tag}`])).dossier_id;
  });
  afterEach(async () => {
    for (const conn of [a, b]) if (conn) await conn.query("ROLLBACK").catch(() => {});
  });
  afterAll(async () => {
    for (const conn of [a, b, watch]) if (conn) conn.release();
    if (pool) await pool.end();
  });

  test.each([["signing it", sign], ["asking for a signature", ask]])("%s waits for the correction, then finds a draft", async (_what, act) => {
    const id = await issued();
    await a.query("BEGIN");
    await correct(id);
    const answer = codeOf(act(id));
    expect(await waits(b)).toBe(true);
    await a.query("COMMIT");
    expect(await answer).toBe("PAPER_IS_DRAFT");

    // Nothing reached the draft: it is edited like any other.
    expect(await inForce(id)).toBe(0);
    expect((await signed.facts(watch, TYPE, id))).toMatchObject({ locked: false, version: 1 });
    await notes.update(a, { id, patch: { address: "Gate 9" }, actor: user });
  });

  test("a correction waits for the signature, and then replaces it", async () => {
    const id = await issued();
    await b.query("BEGIN");
    await sign(id);
    const corrected = correct(id);
    expect(await waits(a)).toBe(true);
    await b.query("COMMIT");
    expect((await corrected).paper).toMatchObject({ version: 1, locked: false });
    expect(await inForce(id)).toBe(0);
  });

  test("the paper says something else than what was read: it is not signed", async () => {
    const id = await issued();
    await a.query("BEGIN");
    await signed.lock(a, refOf(id));
    await a.query("UPDATE delivery_note SET address = 'Gate 7' WHERE delivery_note_id = $1", [id]);
    const answer = codeOf(sign(id));
    expect(await waits(b)).toBe(true);
    await a.query("COMMIT");
    expect(await answer).toBe("PAPER_CHANGED");
    expect(await inForce(id)).toBe(0);
  });
});
