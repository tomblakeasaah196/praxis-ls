"use strict";

/**
 * Two emails of one person, signed at the same moment (seen by the company
 * check on 01/01/2027). The picture kept of a signature was replaced by a
 * DELETE and an INSERT: two at once both found nothing to delete, and the
 * second was refused by `ux_signature_render`. It reached the sender as "A
 * record with these values already exists", or the email left unsigned.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise.
 */

const crypto = require("crypto");
const repo = require("../../src/modules/mail/signature/signature.repo");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("the picture kept of a signature", () => {
  let pool;
  const key = `document:${crypto.randomUUID()}:test`;
  const kept = (content) => ({ identity_key: key, language: "en", format: "HTML", scale: 1, content, source_hash: content });

  beforeAll(() => { pool = new (require("pg").Pool)({ connectionString: process.env.DATABASE_URL, max: 2 }); });
  afterAll(async () => {
    await repo.deleteCachedForIdentity(pool, key);
    await pool.end();
  });

  test("two at the same moment are both served, and the last one is kept", async () => {
    const [one, two] = [await pool.connect(), await pool.connect()];
    try {
      await one.query("BEGIN");
      await two.query("BEGIN");
      await repo.putCached(one, kept("first"));
      // Waits for the first to finish: both started before either was written.
      const second = repo.putCached(two, kept("second"));
      await new Promise((done) => { setTimeout(done, 100); });
      await one.query("COMMIT");
      await expect(second).resolves.toMatchObject({ content: "second" });
      await two.query("COMMIT");
    } finally {
      await one.query("ROLLBACK");
      await two.query("ROLLBACK");
      one.release();
      two.release();
    }
    expect(await repo.getCached(pool, { identityKey: key, language: "en", format: "HTML", scale: 1 })).toMatchObject({ content: "second", source_hash: "second" });
  });
});
