"use strict";

/**
 * SIG-09: who may be asked to sign, read from a real tenant.
 *
 * The resolver is best-effort: a statement Postgres refuses is logged and the
 * list comes back empty. That is right for the screen and wrong for a test with
 * a stubbed connection, which said our own people were listed for five months
 * while LIVE logged "internal signatories could not be listed" every time. So
 * every statement in the file is run here, and not one may be refused.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise.
 */

const crypto = require("crypto");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("who may be asked to sign (SIG-09)", () => {
  let pool;
  let c;
  let candidates;
  let warned;
  const id = crypto.randomUUID();

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    c = await pool.connect();
    await c.query("SET search_path TO live, public");
    candidates = require("../../src/modules/vault/signature_request/signature_request.candidates");
    warned = jest.spyOn(require("../../src/config/logger").logger, "warn").mockImplementation(() => {});
    await c.query("BEGIN");
    await c.query(
      "INSERT INTO app_user (user_id, email, full_name, password_hash, status) VALUES ($1, $2, 'Signatory Test', 'x', 'ACTIVE')",
      [id, `sig09-${id}@example.test`],
    );
  });

  afterAll(async () => {
    await c.query("ROLLBACK").catch(() => {});
    c.release();
    await pool.end();
    jest.restoreAllMocks();
  });

  test("our own people are listed", async () => {
    const ours = await candidates.internalSignatories(c);
    expect(warned).not.toHaveBeenCalled();
    expect(ours).toContainEqual(expect.objectContaining({ source_ref: `app_user:${id}`, full_name: "Signatory Test" }));
  });

  test("a colleague whose account was removed is not", async () => {
    await c.query("UPDATE app_user SET archived_at = now(), status = 'SUSPENDED' WHERE user_id = $1", [id]);
    const ours = await candidates.internalSignatories(c);
    expect(ours.some((p) => p.source_ref === `app_user:${id}`)).toBe(false);
  });

  test("every type's client is looked up with a statement Postgres accepts", async () => {
    for (const docType of candidates.COUNTERPARTY_SQL.keys()) {
      await candidates.counterpartyFor(c, { docType, entityRef: `x:${crypto.randomUUID()}` });
    }
    expect(warned.mock.calls).toEqual([]);
  });
});
