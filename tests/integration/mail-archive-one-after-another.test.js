"use strict";

/**
 * Emails filed at the same instant are sealed one after the other (MAI-36).
 *
 * On LIVE, three times, two mailboxes filed an email 3 to 5 thousandths of a
 * second apart and both seals named the same one before them. The lock was
 * there, on a connection with no transaction: it was gone as soon as it was
 * taken. Only two real connections show that.
 *
 * On its own copy of the table: a seal can never be deleted, so a test that
 * commits some would leave them in the archive for good. Needs DATABASE_URL.
 */

const { randomUUID } = require("crypto");
const hooks = require("../../src/modules/mail/triage/ingest-hooks");
const chain = require("../../src/modules/mail/triage/archive-chain");

const d = process.env.DATABASE_URL ? describe : describe.skip;
const COPY = `archive_race_${process.pid}`;
const EMAILS = 40;

d("emails filed at the same instant (real Postgres)", () => {
  let pool;
  let mailboxes;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
    mailboxes = await Promise.all([1, 2, 3, 4].map(() => pool.connect()));
    await mailboxes[0].query(`CREATE SCHEMA ${COPY}`);
    await mailboxes[0].query(`CREATE TABLE ${COPY}.email_archive (LIKE live.email_archive INCLUDING ALL)`);
    for (const c of mailboxes) await c.query(`SET search_path = ${COPY}, live, public`);
  });
  beforeEach(() => mailboxes[0].query(`TRUNCATE ${COPY}.email_archive`));
  afterAll(async () => {
    await mailboxes[0].query(`DROP SCHEMA IF EXISTS ${COPY} CASCADE`);
    // Not back to the pool with a search_path of our own.
    mailboxes.forEach((c) => c.release(true));
    await pool.end();
  });

  const file = (c, i) => hooks.appendToArchive(c, { messageId: randomUUID(), message: { subject: `Email ${i}`, body_text: "Hello" } });
  const seals = async () => (await mailboxes[0].query("SELECT seq, content_hash, prev_hash, chain_hash FROM email_archive ORDER BY seq")).rows;
  /** Every mailbox files its emails as fast as it can, all of them together. */
  const together = (one) => Promise.all(mailboxes.map(async (c) => {
    for (let i = 0; i < EMAILS; i += 1) await one(c, i);
  }));

  test("each follows the one before, when nothing else holds a transaction, as in the sync", async () => {
    await together(file);
    expect(chain.verify(await seals())).toEqual({ ok: true, count: 4 * EMAILS, side_by_side: 0 });
  });

  test("each follows the one before, when the email and its seal are saved together", async () => {
    await together(async (c, i) => {
      await c.query("BEGIN");
      await file(c, i);
      await c.query("COMMIT");
    });
    expect(chain.verify(await seals())).toEqual({ ok: true, count: 4 * EMAILS, side_by_side: 0 });
  });

  test("an email whose filing is undone leaves no seal, and the next one follows the last that stands", async () => {
    const [a, b] = mailboxes;
    await file(a, 1);
    await a.query("BEGIN");
    await file(a, 2);
    const next = file(b, 3);
    await a.query("ROLLBACK");
    await next;
    expect(chain.verify(await seals())).toEqual({ ok: true, count: 2, side_by_side: 0 });
  });
});
