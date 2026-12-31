"use strict";
/**
 * A client is made Active once its required papers are checked and in date
 * (owner, 31/12/2026, D16, PPL-29), against a real Postgres: the client screen's
 * own update, and the flag its page reads.
 *
 * Needs DATABASE_URL (search_path = the tenant schema), as CI's `migrations`
 * job sets it; skipped otherwise, per this directory.
 */
const crypto = require("crypto");

const d = process.env.DATABASE_URL ? describe : describe.skip;
const tag = crypto.randomBytes(3).toString("hex");

d("a client becomes Active (real Postgres)", () => {
  const clients = require("../../src/modules/master/client_master/client_master.service");
  const compliance = require("../../src/modules/master/compliance/compliance.service");
  let pool;
  let c;
  let type;
  let client;
  let others = [];

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
  const activate = () => clients.update(c, { id: client.client_id, patch: { registration_status: "ACTIVE" }, env: "TEST" });

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    // Only this test's type is asked for, so the seeded ones do not answer for it.
    others = (await c.query(
      "UPDATE party_document_type SET required_for_activation = false WHERE required_for_activation RETURNING document_type_id",
    )).rows.map((r) => r.document_type_id);
    ({ document_type_id: type } = await one(
      `INSERT INTO party_document_type (code, name, applies_to, is_required, required_for_activation, default_severity)
       VALUES ($1, $2, 'CLIENT', true, true, 'ESCALATED') RETURNING document_type_id`,
      [`ZZ_${tag}`, `Trade Licence ${tag}`],
    ));
    client = await clients.create(c, {
      data: { name: `Example ${tag}`, legal_name: `Example ${tag} SA`, country_code: "CM", no_niu: true },
      enforceRequired: false,
    });
  });

  afterAll(async () => {
    if (c) {
      await c.query("UPDATE party_document_type SET required_for_activation = true WHERE document_type_id = ANY($1)", [others]);
      await c.query("UPDATE party_document_type SET is_active = false, required_for_activation = false, is_required = false WHERE document_type_id = $1", [type]);
      c.release();
    }
    if (pool) await pool.end();
  });

  const refusedFor = async (reason) => {
    await expect(activate()).rejects.toMatchObject({
      code: "ACTIVATION_REQUIREMENTS_MISSING",
      details: { papers: [expect.objectContaining({ document_type_id: type, reason })] },
    });
    const { registration_status: status } = await one("SELECT registration_status FROM client_master WHERE client_id = $1", [client.client_id]);
    expect(status).toBe("DRAFT");
  };

  it("is refused while its paper is missing, not checked or expired, and accepted once it is right", async () => {
    await refusedFor("missing");

    const { doc_id: scan } = await one(
      "INSERT INTO document_vault (doc_type, content_hash, storage_path, status) VALUES ('CLIENT_DOCUMENT', $1, $2, 'PENDING') RETURNING doc_id",
      [crypto.randomBytes(32).toString("hex"), `test/${tag}.pdf`],
    );
    const { document_id: id } = await one(
      `INSERT INTO client_document (client_id, document_type_id, vault_id, scan_status, verification_status)
       VALUES ($1, $2, $3, 'SCANNED', 'PENDING') RETURNING document_id`,
      [client.client_id, type, scan],
    );
    await refusedFor("unchecked");
    const { flags } = await compliance.sync(c, { kind: "client", partyId: client.client_id });
    expect(flags).toContainEqual(expect.objectContaining({ rule_key: "party.doc_unchecked", document_type_id: type, onboarding: true }));

    await c.query("UPDATE client_document SET verification_status = 'VERIFIED', expires_on = current_date - 5 WHERE document_id = $1", [id]);
    await refusedFor("expired");

    await c.query("UPDATE client_document SET expires_on = current_date + 300 WHERE document_id = $1", [id]);
    await expect(activate()).resolves.toMatchObject({ registration_status: "ACTIVE" });
    const after = await compliance.sync(c, { kind: "client", partyId: client.client_id });
    expect(after.flags.filter((f) => f.rule_key === "party.doc_unchecked")).toEqual([]);
  });
});
