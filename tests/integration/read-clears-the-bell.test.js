"use strict";

/**
 * What a person has read is not still waiting in their bell, and the number
 * beside Drafts is the number of drafts behind it (owner, 31/12/2026), against
 * the real migrated schema inside one transaction that is rolled back.
 *
 * What it holds down: reading an email or a chat takes the reader's own alerts
 * about it out of the bell and nobody else's; an alert that asks for something
 * else stays; and Drafts counts exactly what the list shows, whichever program
 * a draft was written in.
 */
const threads = require("../../src/modules/mail/mail/thread.service");
const threadRepo = require("../../src/modules/mail/mail/thread.repo");
const outbox = require("../../src/modules/mail/mail/outbox.service");
const serverDrafts = require("../../src/modules/mail/mail/server-draft.service");
const chat = require("../../src/modules/smartcomm/smartcomm.service");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("what is read, and what is a draft", () => {
  let pool;
  let c;
  let n = 0;
  const who = {};
  const box = {};
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  const mailbox = async (name, { owner = null, kind = "SHARED", members = [] } = {}) => {
    box[name] = (await one(
      `INSERT INTO email_connection (provider, email_address, owner_user_id, status, kind)
       VALUES ('imap_smtp', $1, $2, 'CONNECTED', $3) RETURNING email_connection_id`,
      [`${name}.${Date.now()}.${n += 1}@example.org`, owner && who[owner].user_id, kind])).email_connection_id;
    for (const m of members) {
      await c.query("INSERT INTO email_connection_member (email_connection_id, user_id, member_role) VALUES ($1, $2, 'AGENT')",
        [box[name], who[m].user_id]);
    }
  };
  const conversation = async (name, messages = 1) => {
    const t = await one(
      `INSERT INTO email_thread (email_connection_id, thread_key, subject, stream, visibility, message_count, last_message_at)
       VALUES ($1, $2, 'Quote for Douala', 'HUMAN', $3, $4, now()) RETURNING email_thread_id`,
      [box[name], `<${n += 1}@example.org>`, name === "ada" ? "PRIVATE" : "TEAM", messages]);
    const ids = [];
    for (let i = 0; i < messages; i += 1) {
      ids.push((await one(
        `INSERT INTO email_message (email_thread_id, email_connection_id, direction, folder, from_address, subject, received_at)
         VALUES ($1, $2, 'IN', 'INBOX', 'client@example.org', 'Quote for Douala', now()) RETURNING email_message_id`,
        [t.email_thread_id, box[name]])).email_message_id);
    }
    return { id: t.email_thread_id, messages: ids };
  };
  const alert = (person, eventTypeKey, link, category = "comms") => c.query(
    `INSERT INTO notification (user_id, event_type_key, title, category, link_url) VALUES ($1, $2, $3, $4, $5)`,
    [who[person].user_id, eventTypeKey, eventTypeKey, category, link]);
  /** What is still unread in this person's bell, by the kind of alert. */
  const bell = async (person) => (await c.query(
    "SELECT event_type_key FROM notification WHERE user_id = $1 AND read_at IS NULL ORDER BY event_type_key", [who[person].user_id],
  )).rows.map((r) => r.event_type_key);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
  });
  beforeEach(async () => {
    await c.query("BEGIN");
    for (const name of ["ada", "bruno"]) {
      who[name] = await one("INSERT INTO app_user (email, password_hash, full_name) VALUES ($1, 'x', $2) RETURNING user_id",
        [`${name}.${Date.now()}.${n += 1}@example.org`, name]);
    }
    await mailbox("ada", { owner: "ada", kind: "PERSONAL" });
    await mailbox("info", { members: ["ada", "bruno"] });
    await mailbox("payroll", { members: ["bruno"] });
  });
  afterEach(() => c.query("ROLLBACK"));
  afterAll(async () => { if (c) c.release(); if (pool) await pool.end(); });

  describe("reading an email", () => {
    test("takes the reader's alerts about it out of their bell, and leaves a colleague theirs", async () => {
      const mail = await conversation("info", 2);
      const link = `/comms/mail?thread=${mail.id}`;
      await alert("ada", "email.thread.created", link);
      await alert("ada", "email.thread.replied", link);
      await alert("bruno", "email.thread.created", link);

      const read = await threads.markRead(c, who.ada, mail.id, true);

      expect(read).toMatchObject({ is_read: true, alerts: 2 });
      expect(await bell("ada")).toEqual([]);
      expect(await bell("bruno")).toEqual(["email.thread.created"]);
    });

    test("leaves the alerts about another email, a note that names them and a reminder to follow up", async () => {
      const mail = await conversation("info");
      const other = await conversation("info");
      await alert("ada", "email.thread.created", `/comms/mail?thread=${mail.id}`);
      await alert("ada", "email.thread.replied", `/comms/mail?thread=${other.id}`);
      await alert("ada", "mention.created", `/comms/mail?thread=${mail.id}`);
      await alert("ada", "mail.followup.due", `/comms/mail?thread=${mail.id}&followup=1`);

      expect((await threads.markRead(c, who.ada, mail.id, true)).alerts).toBe(1);
      expect(await bell("ada")).toEqual(["email.thread.replied", "mail.followup.due", "mention.created"]);
    });

    test("one that was read already, and was handed over since: opening it clears that alert too", async () => {
      const mail = await conversation("info");
      expect(await threads.markRead(c, who.ada, mail.id, true)).toMatchObject({ messages: 1, alerts: 0 });
      const at = () => one("SELECT read_at FROM email_message_state WHERE email_message_id = $1 AND user_id = $2", [mail.messages[0], who.ada.user_id]);
      const before = await at();
      await alert("ada", "email.thread.assigned", `/comms/mail?thread=${mail.id}`);
      // Nothing about the email itself changes: when it was read is not rewritten.
      expect(await threads.markRead(c, who.ada, mail.id, true)).toMatchObject({ messages: 0, alerts: 1 });
      expect(await at()).toEqual(before);
      expect(await threads.markRead(c, who.ada, mail.id, false)).toMatchObject({ messages: 1, is_read: false });
    });

    test("several at once from the list do the same", async () => {
      const mails = [await conversation("info"), await conversation("info")];
      for (const m of mails) await alert("ada", "email.thread.created", `/comms/mail?thread=${m.id}`);
      expect(await threads.bulk(c, who.ada, { ids: mails.map((m) => m.id), op: "read" })).toMatchObject({ succeeded: 2 });
      expect(await bell("ada")).toEqual([]);
    });

    test("in Outlook: a personal mailbox says so once nothing in the conversation is left unread", async () => {
      const mail = await conversation("ada", 2);
      expect(await threadRepo.markReadForOwner(c, mail.messages[0], box.ada)).toBe(false);
      expect(await threadRepo.markReadForOwner(c, mail.messages[1], box.ada)).toBe(true);
      // Said once: the next sync that sees it read has nothing to do.
      expect(await threadRepo.markReadForOwner(c, mail.messages[1], box.ada)).toBe(false);
      // On a shared mailbox, somebody read it. Nobody knows who.
      const shared = await conversation("info");
      expect(await threadRepo.markReadForOwner(c, shared.messages[0], box.info)).toBe(false);
    });

    test("one conversation can be read as the row it has in its folder, by who may open it", async () => {
      const mail = await conversation("info");
      await conversation("info");
      const row = (person, over = {}) => threads.list(c, who[person], { thread_id: mail.id, connection_id: box.info, folder: "INBOX", stream: "HUMAN", ...over });
      expect((await row("ada")).map((t) => t.email_thread_id)).toEqual([mail.id]);
      expect(await row("ada", { folder: "TRASH" })).toEqual([]);
      const payroll = await conversation("payroll");
      expect(await threads.list(c, who.ada, { thread_id: payroll.id })).toEqual([]);
    });
  });

  test("reading a chat clears its alerts, and not a summary still to be reviewed or another chat's", async () => {
    const group = async () => {
      const g = (await one("INSERT INTO comms_group (kind, name) VALUES ('GROUP', 'Ops') RETURNING group_id")).group_id;
      for (const p of ["ada", "bruno"]) await c.query("INSERT INTO comms_member (group_id, user_id) VALUES ($1, $2)", [g, who[p].user_id]);
      return g;
    };
    const [ops, other] = [await group(), await group()];
    const said = (await one("INSERT INTO comms_message (group_id, sender_user_id, body) VALUES ($1, $2, 'hi') RETURNING message_id", [ops, who.bruno.user_id])).message_id;
    await alert("ada", "comms.message_posted", `/comms?channel=${ops}&message=${said}`);
    await alert("ada", "comms.mentioned", `/comms?channel=${ops}&message=${said}`);
    await alert("ada", "comms.sent_summary", `/comms?channel=${ops}`);
    await alert("ada", "comms.call_summary_ready", `/comms?channel=${ops}&summary=${said}`);
    await alert("ada", "comms.other_chat", `/comms?channel=${other}&message=${said}`);
    await alert("bruno", "comms.message_posted", `/comms?channel=${ops}&message=${said}`);

    expect(await chat.markRead(c, { groupId: ops, actor: who.ada })).toEqual({ ok: true, alerts: 3 });
    expect(await bell("ada")).toEqual(["comms.call_summary_ready", "comms.other_chat"]);
    expect(await bell("bruno")).toEqual(["comms.message_posted"]);
  });

  describe("the number beside Drafts", () => {
    const own = async (person, connection, over = {}) => (await one(
      "INSERT INTO email_draft (user_id, email_connection_id, subject, email_server_draft_id) VALUES ($1, $2, 'Mine', $3) RETURNING email_draft_id",
      [who[person].user_id, connection, over.continues || null])).email_draft_id;
    const outside = async (connection, over = {}) => (await one(
      `INSERT INTO email_server_draft (email_connection_id, external_message_id, provider_folder, subject, status, draft_ref, saved_at)
       VALUES ($1, $2, 'Drafts', 'Begun in Outlook', $3, $4, now() - ($5 || ' minutes')::interval) RETURNING email_server_draft_id`,
      [connection, `<${n += 1}@example.org>`, over.status || "LIVE", over.ref || null, String(over.ago || 0)])).email_server_draft_id;
    /** The number, and what opening Drafts shows. They are asked for separately, as the screen does. */
    const drafts = async (person, connection) => {
      const listed = [
        ...await outbox.listDrafts(c, who[person], { connection_id: connection, limit: 200 }),
        ...await serverDrafts.list(c, who[person], { status: "LIVE", connection_id: connection }),
      ];
      const { drafts: counted } = await threads.folders(c, who[person], connection);
      expect(counted).toBe(listed.length);
      return counted;
    };

    test("counts the reader's own and the ones written in Outlook, in the mailbox they belong to", async () => {
      await own("ada", box.ada);
      await own("ada", box.info);
      await own("ada", box.info);
      await outside(box.info);
      await outside(box.payroll);
      await own("bruno", box.info);
      expect(await drafts("ada", box.ada)).toBe(1);
      expect(await drafts("ada", box.info)).toBe(3);
      expect(await drafts("bruno", box.info)).toBe(2);
    });

    test("one with no mailbox, or one the reader lost, is with the reader's own", async () => {
      await own("ada", null);
      await own("ada", box.payroll);
      expect(await drafts("ada", box.ada)).toBe(2);
      expect(await drafts("ada", box.info)).toBe(0);
    });

    test("one draft is counted once: saved twice, being finished in Praxis, or thrown away", async () => {
      await outside(box.info, { ref: "same", ago: 5 });
      const newest = await outside(box.info, { ref: "same" });
      await outside(box.info, { status: "TRASHED" });
      expect(await drafts("ada", box.info)).toBe(1);
      await own("ada", box.info, { continues: newest });
      expect(await drafts("ada", box.info)).toBe(1);
      expect(await drafts("bruno", box.info)).toBe(1);
    });

    test("a mailbox that is not one is refused in words", async () => {
      await expect(outbox.listDrafts(c, who.ada, { connection_id: "nope" })).rejects.toMatchObject({ status: 422 });
    });
  });
});
