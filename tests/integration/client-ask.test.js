"use strict";

/**
 * "Ask the Client" (MAI-40), against a real Postgres: a client nobody has ever
 * signed in for is asked by email, and nothing is written when that email does
 * not leave. Only the mail server is a stand-in.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips otherwise.
 */
jest.mock("sanitize-html", () => Object.assign((h) => String(h), { defaults: { allowedTags: [], allowedAttributes: {} } }));

const crypto = require("crypto");
const { Pool } = require("pg");

const d = process.env.DATABASE_URL ? describe : describe.skip;

const email = require("../../src/services/email.service");
const registry = require("../../src/services/tenant/registry.service");
const asking = require("../../src/modules/portal/portal_ask.service");
const repo = require("../../src/modules/portal/portal_notify.repo");

const tag = crypto.randomBytes(3).toString("hex");
const AMA = `ama.${tag}@client.test`;
const TENANT = { slug: "forwarder", tenant_id: null };

d("something asked of a client by email", () => {
  let pool;
  let c;
  let clientId;
  const left = [];
  const count = async () => (await c.query("SELECT count(*)::int AS n FROM client_request WHERE client_id = $1", [clientId])).rows[0].n;
  const ask = (more) => asking.ask(c, { clientId, kind: "DOCUMENT", title: "Packing list", actor: {}, tenant: TENANT, ...more });

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    c = await pool.connect();
    clientId = (await c.query(
      "INSERT INTO client_master (name, legal_name, preferred_language) VALUES ($1, $1, 'fr') RETURNING client_id", [`Ask trial ${tag}`],
    )).rows[0].client_id;
    await c.query("INSERT INTO client_contact (client_id, name, email, is_primary) VALUES ($1, 'Ama Mensah', $2, true)", [clientId, AMA]);
    jest.spyOn(registry, "publicSurfaceOrigin").mockResolvedValue("https://portal.test");
    jest.spyOn(email, "send").mockImplementation(async (_c, m) => {
      if (m.subject === "fails") throw new Error("no mail server");
      left.push(m);
      return { sent: true };
    });
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ["portal_notify_sent", "portal_notify_outbox", "client_request", "client_contact", "client_master"]) {
      await c.query(`DELETE FROM ${t} WHERE client_id = $1`, [clientId]);
    }
    c.release();
    await pool.end();
  });

  test("the window opens on the client's contact and a subject in their language", async () => {
    const o = await asking.options(c, { clientId, send: { actor: {}, mail: null } });
    expect(o.contacts).toEqual([expect.objectContaining({ name: "Ama Mensah", email: AMA })]);
    expect(o.email.subject).toBe("Nous attendons un élément de votre part");
  });

  test("nobody to tell and no address: refused, nothing written", async () => {
    await expect(ask({})).rejects.toMatchObject({ code: "NOBODY_TO_TELL", status: 409 });
    expect(await count()).toBe(0);
  });

  test("an email that does not leave takes the request with it", async () => {
    await expect(ask({ to: AMA, window: { ctx: null, choice: { subject: "fails" }, into: null } })).rejects.toThrow("no mail server");
    expect(await count()).toBe(0);
  });

  test("it leaves in their language, says to reply, and names no portal to somebody who has none", async () => {
    const out = await ask({ to: AMA, note: "Signée.\n\nMerci.", dueOn: "2027-02-01", window: { ctx: null, choice: { cc: [`boss.${tag}@client.test`] }, into: null } });
    expect(out).toMatchObject({ status: "OPEN", emailed_to: AMA, test_mode: false });
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ to: AMA, cc: [`boss.${tag}@client.test`], language: "fr", entityRef: `client_request:${out.client_request_id}` });
    expect(left[0].text).toContain("Merci de répondre à cet e-mail en le joignant.");
    expect(left[0].text).toContain("Packing list");
    // An empty line typed stays one (MAI-39).
    expect(left[0].text).toContain("Signée.\n\nMerci.");
    expect(left[0].html).toMatch(/Signée\.<\/p><p[^>]*>&nbsp;<\/p><p[^>]*>Merci\./);
    expect(`${left[0].text}${left[0].html}`).not.toMatch(/portail|portal\.test\/portal/);
    // The portal's own sender knows they hold it already.
    expect((await repo.emailedRequests(c, [out.client_request_id])).get(out.client_request_id)).toEqual(new Set([AMA]));
  });

  test("somebody with the portal is given it too", async () => {
    await c.query("INSERT INTO portal_access (client_id, subject_email, portal, access_scope, is_active) VALUES ($1, $2, 'CLIENT', 'ALL', true)", [clientId, AMA]);
    await ask({ kind: "INFO", title: "Your tax number?", to: AMA });
    const last = left[left.length - 1];
    expect(last.text).toContain("Your tax number?");
    expect(last.text).toContain("depuis votre portail");
    expect(last.text).toContain("https://portal.test/portal/documents");
    await c.query("DELETE FROM portal_access WHERE client_id = $1", [clientId]);
  });
});
