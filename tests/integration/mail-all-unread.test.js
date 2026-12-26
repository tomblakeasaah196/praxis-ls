"use strict";

/**
 * How much is unread in every mailbox, and All Unread (year-end review, MLB-03
 * and MLB-04), against the real migrated schema inside one transaction that is
 * rolled back.
 *
 * What it holds down: the number on the button is the number of rows behind it;
 * only mail from people, in the Inbox; and a mailbox or a conversation somebody
 * may not open is neither listed nor counted, so they never learn of it.
 */
const threads = require("../../src/modules/mail/mail/thread.service");

const d = process.env.DATABASE_URL ? describe : describe.skip;

/** What the All Unread button asks for: every mailbox, so no mailbox is named. */
const ALL_UNREAD = { folder: "INBOX", stream: "HUMAN", unread: "true" };

d("unread mail across mailboxes", () => {
  let pool;
  let c;
  const who = {};
  const box = {};
  let n = 0;
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  const mailbox = async (name, { owner = null, kind = "SHARED", members = [] } = {}) => {
    const row = await one(
      `INSERT INTO email_connection (provider, email_address, owner_user_id, status, kind)
       VALUES ('imap_smtp', $1, $2, 'CONNECTED', $3) RETURNING email_connection_id, email_address`,
      [`${name}.${Date.now()}@example.org`, owner && who[owner].user_id, kind]);
    for (const m of members) {
      await c.query("INSERT INTO email_connection_member (email_connection_id, user_id, member_role) VALUES ($1, $2, 'AGENT')",
        [row.email_connection_id, who[m].user_id]);
    }
    // Mail in somebody's own mailbox is theirs alone; a team mailbox shows its members (visibility.js).
    box[name] = { ...row, starts: kind === "PERSONAL" ? "PRIVATE" : "TEAM" };
  };

  /** One conversation; `mail` is its messages, as folder or folder:read (read by Ada). */
  const conversation = async (name, subject, mail, { stream = "HUMAN", visibility = box[name].starts } = {}) => {
    const t = await one(
      `INSERT INTO email_thread (email_connection_id, thread_key, subject, stream, visibility, message_count, last_message_at)
       VALUES ($1, $2, $3, $4, $5, $6, now() - ($7 || ' minutes')::interval) RETURNING email_thread_id`,
      [box[name].email_connection_id, `<${n}@example.org>`, subject, stream, visibility, mail.length, String(n)]);
    for (const m of mail) {
      const [folder, read] = m.split(":");
      n += 1;
      const msg = await one(
        `INSERT INTO email_message (email_thread_id, email_connection_id, direction, folder, from_address, subject, received_at)
         VALUES ($1, $2, $3, $4, 'client@example.org', $5, now()) RETURNING email_message_id`,
        [t.email_thread_id, box[name].email_connection_id, folder === "SENT" ? "OUT" : "IN", folder, subject]);
      if (read) {
        await c.query("INSERT INTO email_message_state (email_message_id, user_id, is_read) VALUES ($1, $2, true)",
          [msg.email_message_id, who.ada.user_id]);
      }
    }
    return t.email_thread_id;
  };

  const subjects = async (person, query = ALL_UNREAD) => (await threads.list(c, who[person], query)).map((t) => t.subject).sort();
  const counted = (answer, name) => answer.mailboxes[box[name].email_connection_id];

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    for (const name of ["ada", "bruno"]) {
      who[name] = await one("INSERT INTO app_user (email, password_hash, full_name) VALUES ($1, 'x', $2) RETURNING user_id",
        [`${name}.${Date.now()}@example.org`, name]);
    }
    await mailbox("ada", { owner: "ada", kind: "PERSONAL" });
    await mailbox("sales", { members: ["ada", "bruno"] });
    await mailbox("payroll", { members: ["bruno"] });

    await conversation("ada", "Own, unread", ["INBOX"]);
    await conversation("ada", "Own, read", ["INBOX:read"]);
    await conversation("ada", "Own, one of two unread", ["INBOX:read", "INBOX"]);
    await conversation("ada", "Own, a notice", ["INBOX"], { stream: "SYSTEM" });
    await conversation("sales", "Sales, unread", ["INBOX"]);
    await conversation("sales", "Sales, read here and unread in Sent", ["INBOX:read", "SENT"]);
    await conversation("sales", "Sales, read here and unread in Spam", ["INBOX:read", "SPAM"]);
    await conversation("sales", "Sales, only sent", ["SENT"]);
    await conversation("sales", "Sales, spam", ["SPAM"]);
    await conversation("sales", "Sales, trash", ["TRASH"]);
    await conversation("sales", "Sales, archived", ["ARCHIVE"]);
    await conversation("sales", "Sales, private", ["INBOX"], { visibility: "PRIVATE" });
    await conversation("payroll", "Payroll, unread", ["INBOX"]);
  });
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK").catch(() => {}); c.release(); }
    if (pool) await pool.end();
  });

  test("the list holds mail from people, unread in the Inbox, of every mailbox the person may open", async () => {
    expect(await subjects("ada")).toEqual(["Own, one of two unread", "Own, unread", "Sales, unread"]);
  });

  test("each row says which address received it, and which mailbox answers it", async () => {
    const rows = await threads.list(c, who.ada, ALL_UNREAD);
    const sales = rows.find((r) => r.subject === "Sales, unread");
    expect(sales).toMatchObject({ mailbox_address: box.sales.email_address, email_connection_id: box.sales.email_connection_id });
  });

  test("the number on the button is the number of rows, and the sum of the numbers beside the addresses", async () => {
    for (const person of ["ada", "bruno"]) {
      const answer = await threads.unread(c, who[person]);
      expect(answer.all).toBe((await subjects(person)).length);
      expect(answer.all).toBe(Object.values(answer.mailboxes).reduce((sum, m) => sum + m.HUMAN, 0));
    }
    const ada = await threads.unread(c, who.ada);
    expect(counted(ada, "ada")).toEqual({ HUMAN: 2, SYSTEM: 1 });
    expect(counted(ada, "sales")).toEqual({ HUMAN: 1, SYSTEM: 0 });
  });

  test("each address says what its own Inbox says, folded or open", async () => {
    const all = await threads.unread(c, who.ada);
    for (const name of ["ada", "sales"]) {
      const rail = await threads.folders(c, who.ada, box[name].email_connection_id);
      expect(rail.streams).toEqual(counted(all, name));
      const listed = await subjects("ada", { ...ALL_UNREAD, connection_id: box[name].email_connection_id });
      expect(listed).toHaveLength(rail.streams.HUMAN);
    }
  });

  test("a mailbox the person cannot open is not in the answer, and neither is a private conversation", async () => {
    const answer = await threads.unread(c, who.ada);
    expect(Object.keys(answer.mailboxes)).not.toContain(box.payroll.email_connection_id);
    expect(await subjects("ada")).not.toContain("Sales, private");
    expect(counted(await threads.unread(c, who.bruno), "payroll")).toEqual({ HUMAN: 1, SYSTEM: 0 });
  });

  test("read by one person, it stays unread for the colleague who shares the mailbox", async () => {
    const sales = (await threads.list(c, who.ada, ALL_UNREAD)).find((r) => r.subject === "Sales, unread");
    await c.query("INSERT INTO email_message_state (email_message_id, user_id, is_read) SELECT email_message_id, $2, true FROM email_message WHERE email_thread_id = $1",
      [sales.email_thread_id, who.ada.user_id]);
    expect(await subjects("ada")).toEqual(["Own, one of two unread", "Own, unread"]);
    expect((await threads.unread(c, who.ada)).all).toBe(2);
    expect(await subjects("bruno")).toContain("Sales, unread");
  });

  test("somebody with hundreds of unread emails can load all of them", async () => {
    for (let i = 0; i < 210; i += 1) await conversation("ada", `Bulk ${i}`, ["INBOX"]);
    const rows = await threads.list(c, who.ada, { ...ALL_UNREAD, limit: "250" });
    expect(rows).toHaveLength(212);
    expect((await threads.unread(c, who.ada)).all).toBe(212);
  });
});
