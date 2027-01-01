"use strict";

/**
 * Five wrong signing codes are five, whatever else the refusal takes back.
 *
 * Most papers are approved and signed in one transaction. A wrong code refuses
 * it, and the refusal took the count back with it: "4 attempts left", every
 * time. On a real database, because only it knows what became of a transaction.
 *
 * The codes are kept in a temporary table of this connection, so nothing stays.
 */
const { Client } = require("pg");
const otp = require("../../src/services/signatures/otp");
const repo = require("../../src/modules/vault/signature_request/signature_request.repo");
const { atomically, runUndone } = require("../../src/shared/db/tx");

const d = process.env.DATABASE_URL ? describe : describe.skip;
const PAPER = { entityRef: "salary_advance_agreement:1", contentHash: "a".repeat(64) };

d("a wrong signing code counts (real Postgres)", () => {
  let c;
  const userId = "00000000-0000-4000-8000-000000000001";
  const counted = async () => (await c.query("SELECT attempts FROM signature_otp")).rows[0].attempts;
  const wrong = (code) => () => otp.verify(repo, c, { userId, ...PAPER, code });
  /** Another code than the one sent. */
  const other = (code) => (code === "000000" ? "000001" : "000000");

  beforeAll(async () => {
    c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    await c.query(`SET search_path = ${process.env.DB_SCHEMA || "live"}, public`);
  });
  beforeEach(async () => {
    await c.query("DROP TABLE IF EXISTS pg_temp.signature_otp");
    await c.query("CREATE TEMP TABLE signature_otp (LIKE signature_otp INCLUDING DEFAULTS INCLUDING CONSTRAINTS)");
  });
  afterAll(() => c.end());

  const sent = async () => (await otp.issue(repo, c, { userId, ...PAPER, sentTo: "someone@example.test" })).code;

  test("in a transaction that is taken back, until the code is used up", async () => {
    const code = await sent();
    for (let left = 4; left >= 0; left -= 1) {
      await expect(atomically(c, wrong(other(code)))).rejects.toMatchObject({ code: "OTP_INVALID", details: { attempts_remaining: left } });
      expect(await counted()).toBe(5 - left);
    }
    // The right one comes too late.
    await expect(atomically(c, wrong(code))).rejects.toMatchObject({ code: "OTP_EXHAUSTED" });
  });

  test("in a transaction opened by hand, once whoever lent the connection has it back", async () => {
    const code = await sent();
    await c.query("BEGIN");
    await expect(wrong(other(code))()).rejects.toMatchObject({ code: "OTP_INVALID" });
    await c.query("ROLLBACK");
    expect(await counted()).toBe(0);
    await runUndone(c);
    expect(await counted()).toBe(1);
  });

  test("once, and not twice, when nothing is taken back", async () => {
    const code = await sent();
    await expect(wrong(other(code))()).rejects.toMatchObject({ code: "OTP_INVALID" });
    await runUndone(c);
    expect(await counted()).toBe(1);
    // A code that was given is accepted after a wrong one.
    await expect(atomically(c, wrong(code))).resolves.toBeTruthy();
  });
});
