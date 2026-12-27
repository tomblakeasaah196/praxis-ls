"use strict";

/**
 * Praxis answers a support ticket and the person who raised it gets an email
 * (year-end review, MLB-07), from the console's reply to the drawn letter,
 * against the real migrated schema inside one transaction that is rolled back.
 * Only the platform's own tables, the queue and the mail server are stood in for.
 *
 * What it holds down: it emails without anybody asking for it; what a person said
 * about Mail & Messages silences no ticket (15970), what they said about tickets does; "we have started" stays in the
 * app and on the phone; and the button opens the ticket, though the console
 * that sends it belongs to no company.
 */

const fs = require("node:fs");
const path = require("node:path");

const mockSent = [];
const mockPushed = [];
const mockPlatform = {};
let mockClient = null;
jest.mock("../../src/services/email.service", () => ({ send: async (_c, mail) => { mockSent.push(mail); } }));
jest.mock("../../src/shared/push/push.service", () => ({
  sendToUser: async (_c, push) => { mockPushed.push(push); return { sent: 1, failed: 0, total: 1 }; },
  getPublicKey: async () => null,
}));
// No line to join: the delivery happens here, on the console's own call.
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: async () => { throw new Error("no Redis"); } }));
jest.mock("../../src/services/platform/db", () => ({ query: async (sql) => mockPlatform.query(sql) }));
jest.mock("../../src/services/tenant/registry.service", () => ({
  ...jest.requireActual("../../src/services/tenant/registry.service"),
  resolveBySlug: async (slug) => ({ slug, tenant_id: "t-1", db_name: "tenant_acme" }),
  workspaceOrigin: async () => ({ origin: "https://acme.app.test" }),
  withTenantConnection: async (_meta, _env, fn) => fn(mockClient),
}));

const d = process.env.DATABASE_URL ? describe : describe.skip;
const TICKET = "11111111-2222-4333-8444-555555555555";
const MIGRATION = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15941_support_notification_category.sql"), "utf8");
const LET_THROUGH = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15970_ticket_answers_reach_who_asked.sql"), "utf8");

d("an answer to a support ticket", () => {
  let pool;
  let c;
  const people = {};
  const support = require("../../src/services/platform/support.service");
  const notifications = require("../../src/modules/notification/notification.service");

  /** The ticket as the platform holds it, raised by this person. */
  const raisedBy = (who, status = "TRIAGED") => {
    const ticket = {
      ticket_id: TICKET, tenant_id: "t-1", raised_by_email: who.email, raised_by_user_id: who.kept || null, kind: "BUG",
      title: "The invoice PDF is empty", body: "It opens on a blank page.", status, created_at: "2026-12-20T09:30:00.000Z",
    };
    mockPlatform.query = async (sql) => {
      if (/FROM platform\.tenant WHERE/.test(sql)) return { rows: [{ tenant_id: "t-1", slug: "acme" }] };
      if (/^SELECT status/.test(sql)) return { rows: [{ status }] };
      if (/^UPDATE platform\.support_ticket/.test(sql)) return { rows: [ticket] };
      if (/support_ticket_reply|support_attachment/.test(sql) && /^SELECT/.test(sql)) return { rows: [] };
      if (/^INSERT INTO platform\.support_ticket_reply/.test(sql)) return { rows: [{ reply_id: "r-1", is_internal: false }] };
      return { rows: [ticket] };
    };
  };
  const answer = async (who) => {
    raisedBy(who);
    await support.reply(TICKET, { body: "Fixed: clear the page and print it again." }, "actor-1");
  };
  const bell = async (who) =>
    (await c.query("SELECT title, category, link_url FROM notification WHERE user_id = $1 ORDER BY created_at", [who.user_id])).rows;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    mockClient = c;
    await c.query("BEGIN");
    const tag = Date.now();
    const says = { asksNothing: [], emailOff: [["EMAIL", false]], silenced: [["IN_APP", false]], emailOn: [["EMAIL", true]], french: [] };
    for (const [name, answers] of Object.entries(says)) {
      const { rows: [who] } = await c.query(
        "INSERT INTO app_user (email, password_hash, full_name) VALUES ($1, 'x', $2) RETURNING user_id, email", [`${name}.${tag}@example.org`, name]);
      people[name] = who;
      // What each had said about "Mail & Messages", where the answers used to be filed.
      for (const [channel, enabled] of answers) {
        await c.query("INSERT INTO notification_preference (user_id, channel, category, enabled) VALUES ($1, $2, 'comms', $3)", [who.user_id, channel, enabled]);
      }
    }
    const { setLanguage } = require("../../src/modules/preference/preference.service");
    await setLanguage(c, { userId: people.asksNothing.user_id, language: "en" });
    await setLanguage(c, { userId: people.french.user_id, language: "fr" });
    await c.query(
      "INSERT INTO notification (user_id, channel, event_type_key, title, category) VALUES ($1, 'IN_APP', 'support.replied', 'An old answer', 'comms'), ($1, 'IN_APP', 'comms.message_posted', 'A chat', 'comms')",
      [people.emailOn.user_id]);
    await c.query(MIGRATION);
    await c.query(MIGRATION); // and again: nobody's answer moves
  });
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK").catch(() => {}); c.release(); }
    if (pool) await pool.end();
  });
  beforeEach(() => { mockSent.length = 0; mockPushed.length = 0; });

  test("emails the person who raised it, with the answer, the facts and a button to the ticket", async () => {
    await answer(people.asksNothing);
    expect(mockSent).toHaveLength(1);
    const [mail] = mockSent;
    expect(mail.to).toBe(people.asksNothing.email);
    expect(mail.subject).toMatch(/^Praxis replied to your ticket/);
    for (const half of [mail.html, mail.text]) {
      expect(half).toContain("The invoice PDF is empty");
      expect(half).toContain("Fixed: clear the page and print it again.");
      expect(half).toContain("Bug");
      expect(half).toContain("20 Dec");
      expect(half).toContain(`https://acme.app.test/support?ticket=${TICKET}`);
      expect(half).toContain("Open the Ticket");
      // Why they got it, and where to stop it.
      expect(half).toContain("Support Tickets");
      expect(half).toContain("/workspace/notifications?tab=preferences");
      expect(half).not.toMatch(/[\u2013\u2014]/);
    }
    expect(mockPushed).toHaveLength(1);
    expect(await bell(people.asksNothing)).toEqual([{ title: "Praxis replied to your ticket", category: "support", link_url: `/support?ticket=${TICKET}` }]);
  });

  test("in the reader's language", async () => {
    await answer(people.french);
    expect(mockSent[0].subject).toMatch(/^Praxis a répondu à votre ticket/);
    expect(mockSent[0].text).toContain("Anomalie");
    expect(mockSent[0].text).toContain("Ouvrir le ticket");
  });

  test.each([
    ["SHIPPED", "Your ticket is resolved"], ["DECLINED", "Your ticket was declined"],
  ])("%s is emailed too", async (status, subject) => {
    raisedBy(people.asksNothing);
    await support.setStatus(TICKET, status, "actor-1");
    expect(mockSent.map((m) => m.subject)).toEqual([expect.stringMatching(new RegExp(`^${subject}`))]);
  });

  test("that work has started is told in the app and on the phone, never by email", async () => {
    raisedBy(people.asksNothing);
    await support.setStatus(TICKET, "IN_PROGRESS", "actor-1");
    expect(mockSent).toHaveLength(0);
    expect(mockPushed.map((p) => p.title)).toEqual(["Praxis is working on your ticket"]);
    expect((await bell(people.asksNothing)).at(-1).title).toBe("Praxis is working on your ticket");
  });

  test("what a person said about Mail & Messages no longer silences the answer they wait for (15970)", async () => {
    // As 15941 left them: no email for the one, nothing at all for the other.
    await answer(people.emailOff);
    expect([mockSent.length, mockPushed.length]).toEqual([0, 1]);
    await answer(people.silenced);
    expect([mockSent.length, mockPushed.length]).toEqual([0, 1]);

    // A "no" about the tickets themselves, given since, is theirs and stays.
    await c.query(
      "INSERT INTO notification_preference (user_id, channel, category, enabled, updated_at) VALUES ($1, 'EMAIL', 'support', false, now() + interval '1 hour') " +
        "ON CONFLICT (user_id, channel, category) DO UPDATE SET enabled = false, updated_at = now() + interval '1 hour'", [people.french.user_id]);
    // Another suite's people may have answered before: this company is these five.
    await c.query("DELETE FROM notification_preference WHERE category = 'support' AND user_id <> ALL($1::uuid[])", [Object.values(people).map((p) => p.user_id)]);
    await c.query(LET_THROUGH);
    await c.query(LET_THROUGH);

    mockSent.length = 0;
    mockPushed.length = 0;
    await answer(people.emailOff);
    await answer(people.silenced);
    await answer(people.emailOn);
    expect(mockSent.map((m) => m.to)).toEqual([people.emailOff.email, people.silenced.email, people.emailOn.email]);
    expect(mockPushed).toHaveLength(3);
    expect(await bell(people.silenced)).toHaveLength(1);
    await answer(people.french);
    expect(mockSent).toHaveLength(3);
    expect(mockPushed).toHaveLength(4);
  });

  test("each person can turn it off for themselves", async () => {
    await notifications.setPreferences(c, { actor: people.asksNothing, prefs: [{ channel: "EMAIL", category: "support", enabled: false }] });
    await answer(people.asksNothing);
    expect(mockSent).toHaveLength(0);
    expect(mockPushed).toHaveLength(1);
  });

  test("an answer finds the person whose sign-in address changed since they asked (SUP-1)", async () => {
    const { audit } = require("../../src/shared/events/emit");
    const who = people.emailOn;
    const now = { ...who, email: `moved.${who.email}` };
    await c.query("UPDATE app_user SET email = $2 WHERE user_id = $1", [who.user_id, now.email]);
    await audit(c, { action: "app_user.updated", moduleKey: "MOD-67", entityRef: `app_user:${who.user_id}`, before: { email: who.email }, after: { email: now.email } });
    // A ticket from before knows the old address alone; one raised since keeps the account.
    await answer(who);
    expect(mockSent.map((m) => m.to)).toEqual([now.email]);
    await answer({ email: "nobody@example.org", kept: who.user_id });
    expect(mockSent.map((m) => m.to)).toEqual([now.email, now.email]);
  });

  test("answers already in the inbox are filed with the new ones, and nothing else moves", async () => {
    const { rows } = await c.query(
      "SELECT title, category FROM notification WHERE user_id = $1 AND title IN ('An old answer', 'A chat') ORDER BY title", [people.emailOn.user_id]);
    expect(rows).toEqual([{ title: "A chat", category: "comms" }, { title: "An old answer", category: "support" }]);
  });
});
