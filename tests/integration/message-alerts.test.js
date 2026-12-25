"use strict";
/**
 * A chat message that is edited or deleted, and the alerts it raised, against a
 * real Postgres: only the alerts of THAT message change, and French words stay
 * where a French title is.
 *
 * Needs DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as
 * CI's `migrations` job sets them; skipped otherwise, per this directory.
 */
const crypto = require("crypto");
const repo = require("../../src/modules/notification/notification.repo");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the alerts of a chat message (real Postgres)", () => {
  let pool;
  let c;
  const reader = crypto.randomUUID();
  const deleted = crypto.randomUUID();
  const kept = crypto.randomUUID();

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    await c.query("INSERT INTO app_user (user_id, email, full_name, password_hash, status) VALUES ($1,$2,'Alert Reader','not-a-hash','ACTIVE')", [reader, `${reader}@alerts.test`]);
  });
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
  });

  it("rewords the alerts of that message, and no other", async () => {
    const alert = (over) => repo.insertForUser(c, {
      userId: reader, eventTypeKey: "comms.message_posted", category: "comms", title: "Awa", titleFr: "Awa",
      body: "the door code", bodyFr: "the door code", entityRef: `comms_message:${deleted}`, ...over,
    });
    await alert({});
    await alert({ title: "Before French", titleFr: null, bodyFr: null });
    await alert({ title: "Another message", entityRef: `comms_message:${kept}` });
    await alert({ title: "Not the chat's", category: "tasks" });

    expect(await repo.rewordMessageAlerts(c, {
      messageId: deleted, body: "This message was deleted", bodyFr: "Ce message a été supprimé",
    })).toBe(2);

    const { rows } = await c.query("SELECT title, body, body_fr FROM notification WHERE user_id = $1 ORDER BY title", [reader]);
    expect(rows).toEqual([
      { title: "Another message", body: "the door code", body_fr: "the door code" },
      { title: "Awa", body: "This message was deleted", body_fr: "Ce message a été supprimé" },
      { title: "Before French", body: "This message was deleted", body_fr: null },
      { title: "Not the chat's", body: "the door code", body_fr: "the door code" },
    ]);
  });
});
