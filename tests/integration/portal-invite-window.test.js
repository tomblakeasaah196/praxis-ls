"use strict";

/**
 * A portal invitation somebody else can read (MAI-40), against a real Postgres:
 * it carries no way in, the person is shown as invited, and they sign in with a
 * code sent to their own address. Only the mail server is a stand-in.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips otherwise.
 */
jest.mock("sanitize-html", () => Object.assign((h) => String(h), { defaults: { allowedTags: [], allowedAttributes: {} } }));

const crypto = require("crypto");
const { Pool } = require("pg");

const d = process.env.DATABASE_URL ? describe : describe.skip;

const email = require("../../src/services/email.service");
const auth = require("../../src/modules/portal_auth/portal_auth.service");
const { signInState } = require("../../src/modules/portal/portal_client.controller");

const tag = crypto.randomBytes(3).toString("hex");
const ESI = `esi.${tag}@client.test`;

d("an invitation with people in copy", () => {
  let pool;
  let c;
  const left = [];

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("BEGIN");
    jest.spyOn(email, "send").mockImplementation(async (_c, m) => { left.push(m); return { sent: true }; });
  });
  afterAll(async () => {
    if (!pool) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  const stands = async () => {
    const [user] = await auth.usersByEmails(c, [ESI]);
    const [invite] = await auth.latestInvites(c, [user.portal_user_id]);
    return signInState(user, invite);
  };
  const invite = (choice) => auth.inviteUser(c, {
    email: ESI, fullName: "Esi Mensah", origin: "https://portal.test", tenantName: "Forwarder", language: "en",
    window: { ctx: { actor: { user_id: null }, mail: null, env: "live", slug: null }, choice, into: null },
  });

  test("alone it holds the password link, in copy it holds none and never runs out", async () => {
    await invite({});
    expect(left[0].text).toMatch(/set-password\?token=/);
    // Everything here is one transaction, and its clock does not move.
    await c.query("UPDATE portal_invite SET created_at = created_at - interval '1 hour' WHERE portal_user_id = (SELECT portal_user_id FROM portal_user WHERE email = $1)", [ESI]);
    await invite({ cc: [`boss.${tag}@client.test`] });
    expect(left[1].cc).toEqual([`boss.${tag}@client.test`]);
    expect(`${left[1].text}${left[1].html}`).not.toMatch(/token=/);
    // The first email's link went with it: one invitation at a time.
    const token = /token=([a-f0-9]+)/.exec(left[0].text)[1];
    await expect(auth.acceptInvite(c, { token, password: "Correct-Horse-9-Battery" })).rejects.toMatchObject({ code: "INVALID_INVITE" });
    expect(await stands()).toBe("INVITED");
  });

  test("they sign in with the code sent to their own address", async () => {
    await auth.requestCode(c, { email: ESI, language: "en", tenantName: "Forwarder" });
    const sent = left[left.length - 1];
    expect(sent.to).toBe(ESI);
    expect(sent.cc).toBeUndefined();
    const code = /\b(\d{6})\b/.exec(sent.subject)[1];
    expect((await auth.verifyCode(c, { email: ESI, code })).access_token).toBeTruthy();
    expect(await stands()).toBe("ACTIVE");
  });
});
