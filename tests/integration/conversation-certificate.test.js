"use strict";

/**
 * Print and Authenticate against a real schema (owner request, 24/12/2026).
 *
 * The promise is that a certified conversation is what was said, so the proof
 * has to be in the database that keeps it, not in a stub of it: the triggers
 * that write the history, the chain that locks it, and the SQL that reads both
 * back are all real here. So are the smartcomm router, the check, the
 * composer, the template and the vault's record of the PDF. Faked: login (a
 * header names the user), object storage (a Map), and Chromium, whose stand-in
 * returns the page it was given so a test can read what would be printed.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (search_path =
 * the tenant schema); self-skips otherwise, like every suite in this directory.
 */

const crypto = require("crypto");
const express = require("express");
const request = require("supertest");

const mockState = { pool: null, objects: new Map(), html: null };

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    req.user = { user_id: req.headers["x-user-id"] || null, display_name: "Test" };
    next();
  },
}));
jest.mock("../../src/middleware/rbac", () => ({
  requirePermission: () => (_req, _res, next) => next(),
  requireCeo: () => (_req, _res, next) => next(),
  readPermissions: async (_req, specs = []) => specs.map(() => false),
}));
jest.mock("../../src/middleware/feature-gate", () => ({
  requireFeature: () => (_req, _res, next) => next(),
}));
jest.mock("../../src/services/storage.service", () => ({
  put: async (buffer, { key }) => { mockState.objects.set(key, Buffer.from(buffer)); return { key }; },
  get: async (key) => {
    if (!mockState.objects.has(key)) throw new Error(`no object ${key}`);
    return mockState.objects.get(key);
  },
  delete: async (key) => { mockState.objects.delete(key); },
}));
jest.mock("../../src/services/pdf.service", () => ({
  ...jest.requireActual("../../src/services/pdf.service"),
  renderHtml: async (html) => {
    mockState.html = html;
    return Buffer.from(`%PDF-1.4\n${html}\n%%EOF\n`);
  },
}));
jest.mock("../../src/services/ai/transcription.service", () => ({
  transcribe: async () => ({ text: "the driver leaves at eleven", detected_language: "english", provider: "groq" }),
}));
jest.mock("../../src/realtime", () => ({ publishToUser: jest.fn(), publishToCommsUser: jest.fn(), publish: jest.fn() }));

const service = require("../../src/modules/smartcomm/smartcomm.certificate.service");
const portalChat = require("../../src/modules/portal/portal_chat.service");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const at = (time) => `2026-12-22T${time}+01:00`;

d("a certified conversation, on a real schema", () => {
  let app;
  let jean;
  let awa;
  let boss;
  let group;
  const m = {};
  const stamp = `${Date.now()}-${process.pid}`;
  const q = (sql, params) => mockState.pool.query(sql, params);
  const one = async (sql, params) => (await q(sql, params)).rows[0];
  const base = () => `/channels/${group}`;
  const as = (user) => ({
    get: (url) => request(app).get(url).set("x-user-id", user),
    post: (url, body) => request(app).post(url).set("x-user-id", user).send(body),
  });
  const ends = (from, to) => ({ from_message_id: from, to_message_id: to });
  const say = async (who, time, body) =>
    (await one("INSERT INTO comms_message (group_id, sender_user_id, body, created_at) VALUES ($1,$2,$3,$4) RETURNING message_id", [group, who, body, at(time)])).message_id;

  /** Interfere with the conversation, look, and put everything back. */
  async function having(change, look) {
    const c = await mockState.pool.connect();
    try {
      await c.query("BEGIN");
      await change(c);
      // `summary` opens its own snapshot; inside a transaction it is refused
      // one, so what it reads is read here the same way.
      const repo = require("../../src/modules/smartcomm/smartcomm.certificate.repo");
      const { check } = require("../../src/modules/smartcomm/smartcomm.certificate.check");
      const source = service.chatSource(group);
      const from = await repo.endOf(c, source, m.first);
      const to = await repo.endOf(c, source, m.last);
      const messages = await repo.liveMessages(c, source, from, to);
      const ids = messages.map((x) => x.message_id);
      const out = check({ messages, files: await repo.liveFiles(c, source, ids), history: await repo.historyOf(c, source, from, to, ids) });
      return look(out.problems.map((p) => p.reason), c);
    } finally {
      await c.query("ROLLBACK").catch(() => {});
      c.release();
    }
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    mockState.pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 6 });
    const users = await q(
      `INSERT INTO app_user (email, full_name, password_hash)
       VALUES ($1, 'Jean Mballa', 'x'), ($2, 'Awa Ndongo', 'x'), ($3, 'The Boss', 'x') RETURNING user_id`,
      [`cert-jean-${stamp}@example.test`, `cert-awa-${stamp}@example.test`, `cert-boss-${stamp}@example.test`],
    );
    [jean, awa, boss] = users.rows.map((r) => r.user_id);
    if (!(await one("SELECT 1 FROM corporate_entity LIMIT 1"))) {
      await q("INSERT INTO corporate_entity (code, legal_name) VALUES ($1, 'Certificate Test SARL')", [`CT${process.pid}`]);
    }
    group = (await one("INSERT INTO comms_group (kind, name) VALUES ('DIRECT', 'certificate') RETURNING group_id")).group_id;
    await q("INSERT INTO comms_member (group_id, user_id, joined_at) VALUES ($1,$2,$4), ($1,$3,$4)", [group, jean, awa, at("07:00:00")]);

    m.first = await say(jean, "08:41:12.123456", "Has the container been released?");
    m.edited = await say(awa, "08:47:00", "I authorise 85 000 XAF.");
    await q("UPDATE comms_message SET body = 'I authorise 75 000 XAF.', edited_at = $2 WHERE message_id = $1", [m.edited, at("08:49:00")]);
    m.deleted = await say(jean, "08:55:00", "SECRET WORDS");
    await q("UPDATE comms_message SET body = NULL, deleted_at = $2 WHERE message_id = $1", [m.deleted, at("08:56:00")]);
    m.markup = await say(awa, "09:10:00", "<img src=x onerror=alert(1)> done");
    m.last = await say(jean, "09:20:00", "Thank you.");
    m.after = await say(awa, "18:00:00", "Outside the period.");

    const smartcomm = require("../../src/modules/smartcomm/smartcomm.routes");
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.tenant = { slug: "citenant", db_name: "tenant_citenant" };
      req.env = "live";
      req.tenantDb = async (fn) => {
        const c = await mockState.pool.connect();
        try {
          return await fn(c);
        } finally {
          c.release();
        }
      };
      // The conversation is live in both modes (smartcomm.env.js).
      req.identityDb = req.tenantDb;
      next();
    });
    app.use(smartcomm.router || smartcomm);
    app.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ error: { code: err.code, message: err.message } }));
  });

  afterAll(async () => {
    if (mockState.pool) await mockState.pool.end();
  });

  it("keeps every version of a message, and refuses to change what it kept", async () => {
    const { rows } = await q("SELECT kind, body FROM comms_history WHERE message_id = ANY($1::uuid[]) ORDER BY happened_at, history_id", [[m.edited, m.deleted]]);
    expect(rows).toEqual([
      { kind: "SENT", body: "I authorise 85 000 XAF." },
      { kind: "EDITED", body: "I authorise 75 000 XAF." },
      { kind: "SENT", body: "SECRET WORDS" },
      // The words that were deleted: what an authorised person can look up.
      { kind: "DELETED", body: "SECRET WORDS" },
    ]);
    await expect(q("UPDATE comms_history SET body = 'x' WHERE message_id = $1", [m.edited])).rejects.toThrow();
    await expect(q("DELETE FROM comms_history WHERE message_id = $1", [m.edited])).rejects.toThrow();
  });

  it("lists the messages of a day to pick from, and points at the nearest day when there are none", async () => {
    const day = await as(jean).get(`${base()}/certificate/messages`).query({ since: at("00:00:00"), until: "2026-12-23T00:00:00+01:00" });
    expect(day.status).toBe(200);
    expect(day.body.data.messages).toHaveLength(6);
    const gone = day.body.data.messages.find((x) => x.message_id === m.deleted);
    expect(gone).toMatchObject({ deleted: true, text: null, author: "Jean Mballa" });
    const empty = await as(jean).get(`${base()}/certificate/messages`).query({ since: "2026-12-10T00:00:00+01:00", until: "2026-12-11T00:00:00+01:00" });
    expect(empty.body.data.messages).toEqual([]);
    expect(new Date(empty.body.data.nearest_after).toISOString()).toBe("2026-12-22T07:41:12.123Z");
  });

  it("certifies everything between the two ends, marks what was edited or deleted, and prints no removed words", async () => {
    const summary = await as(jean).get(`${base()}/certificate/summary`).query(ends(m.first, m.last));
    expect(summary.body.data).toMatchObject({ problem_count: 0, over: [], counts: { messages: 5, edited: 1, deleted: 1 } });

    const made = await as(jean).post(`${base()}/certificates`, { ...ends(m.first, m.last), language: "en", entity_id: null });
    expect(made.status).toBe(201);
    const { certificate_id: id, number, message_count: count } = made.body.data;
    expect(count).toBe(5);
    expect(number).toMatch(/^CONV-\d{4}-[0-9A-Z]{6}$/);

    const page = mockState.html;
    expect(page).toContain("Has the container been released?");
    expect(page).toContain("I authorise 75 000 XAF.");
    expect(page).not.toContain("85 000 XAF");
    expect(page).not.toContain("SECRET WORDS");
    expect(page).not.toContain("Outside the period.");
    // What somebody typed is words on the page, never markup in it.
    expect(page).not.toContain("<img src=x");
    // The system certifies. The person who asked is a participant, no more.
    expect(page).not.toMatch(/certified by jean/i);

    const file = await as(jean).get(`/certificates/${id}/file`).buffer(true).parse((res, done) => {
      const parts = [];
      res.on("data", (b) => parts.push(b));
      res.on("end", () => done(null, Buffer.concat(parts)));
    });
    expect(file.status).toBe(200);
    const cert = await one("SELECT * FROM comms_certificate WHERE certificate_id = $1", [id]);
    expect(sha(file.body)).toBe(cert.file_hash);
    expect(cert.requested_by).toBe(jean);
    await expect(q("UPDATE comms_certificate SET message_count = 3 WHERE certificate_id = $1", [id])).rejects.toThrow();

    // Only the person who asked, even against somebody else in the conversation.
    expect((await as(awa).get(`/certificates/${id}/file`)).status).toBe(404);
    expect((await as(awa).get(`${base()}/certificates`)).body.data.certificates).toEqual([]);
    expect((await as(jean).get(`${base()}/certificates`)).body.data.certificates.map((c) => c.number)).toEqual([number]);

    // What a stranger with the QR is told: proof, and not one word of it.
    const proof = await service.publicView(mockState.pool, cert);
    expect(proof).toMatchObject({ number, message_count: 5, intact: true, with_client: false });
    expect(JSON.stringify(proof)).not.toMatch(/released|authorise|Jean Mballa certified/);
    expect(proof.participants.map((p) => p.name).sort()).toEqual(["Awa Ndongo", "Jean Mballa"]);
  });

  it("lets nobody outside the conversation look, whoever they are", async () => {
    for (const url of [`${base()}/certificate/summary?from_message_id=${m.first}&to_message_id=${m.last}`, `${base()}/certificates`]) {
      const res = await as(boss).get(url);
      expect([403, 404]).toContain(res.status);
    }
    const res = await as(boss).post(`${base()}/certificates`, { ...ends(m.first, m.last), language: "en" });
    expect([403, 404]).toContain(res.status);
  });

  it("refuses ends the wrong way round, and a message from elsewhere", async () => {
    const back = await as(jean).get(`${base()}/certificate/summary`).query(ends(m.last, m.first));
    expect(back.body.error.code).toBe("ENDS_REVERSED");
    const other = await as(jean).get(`${base()}/certificate/summary`).query(ends(m.first, crypto.randomUUID()));
    expect(other.body.error.code).toBe("MESSAGE_NOT_FOUND");
  });

  it.each([
    ["nothing touched", () => {}, []],
    ["words changed in SQL", (c) => c.query("UPDATE comms_message SET body = 'I authorise 750 000 XAF.' WHERE message_id = $1", [m.edited]), ["ALTERED"]],
    ["the time moved by 400 microseconds", (c) => c.query("UPDATE comms_message SET created_at = created_at + interval '400 microseconds' WHERE message_id = $1", [m.markup]), ["ALTERED"]],
    ["the sender swapped", (c) => c.query("UPDATE comms_message SET sender_user_id = $2 WHERE message_id = $1", [m.markup, jean]), ["ALTERED"]],
    ["typed words passed off as the system's", (c) => c.query(`UPDATE comms_message SET auto = '{"kind": "DONE"}' WHERE message_id = $1`, [m.markup]), ["ALTERED"]],
    ["the row deleted", (c) => c.query("DELETE FROM comms_message WHERE message_id = $1", [m.markup]), ["MISSING"]],
    ["the triggers switched off first", async (c) => {
      await c.query("ALTER TABLE comms_message DISABLE TRIGGER USER");
      await c.query("UPDATE comms_message SET body = 'x' WHERE message_id = $1", [m.markup]);
    }, ["DIFFERENT"]],
    ["the history rewritten to match", async (c) => {
      await c.query("ALTER TABLE comms_message DISABLE TRIGGER USER");
      await c.query("ALTER TABLE comms_history DISABLE TRIGGER USER");
      await c.query("UPDATE comms_message SET body = 'x' WHERE message_id = $1", [m.markup]);
      await c.query("UPDATE comms_history SET body = 'x' WHERE message_id = $1", [m.markup]);
    }, ["BROKEN"]],
  ])("sees it: %s", async (_what, change, expected) => {
    await having(change, (reasons) => expect(reasons).toEqual(expected));
  });

  it("lets a person make a message the system wrote for them their own, and nothing else do it", async () => {
    const write = async (c) => (await c.query(
      `INSERT INTO comms_message (group_id, sender_user_id, body, auto, created_at)
       VALUES ($1, $2, 'Hello Awa, please take care of this task.', '{"kind": "ASSIGNED"}', $3) RETURNING message_id`,
      [group, jean, at("09:15:00")])).rows[0].message_id;
    await having(write, (reasons) => expect(reasons).toEqual([]));
    await having(async (c) => {
      const { editMessage } = require("../../src/modules/smartcomm/smartcomm.repo");
      expect(await editMessage(c, await write(c), "Awa, call the port today.")).toMatchObject({ auto: null });
    }, (reasons) => expect(reasons).toEqual([]));
    await having(async (c) => c.query("UPDATE comms_message SET auto = NULL WHERE message_id = $1", [await write(c)]),
      (reasons) => expect(reasons).toEqual(["ALTERED"]));
  });

  it("will not print a period that no longer matches", async () => {
    const broken = await say(jean, "10:00:00", "Agreed at 10.");
    const end = await say(awa, "10:05:00", "Noted.");
    await q("UPDATE comms_message SET body = 'Agreed at 12.' WHERE message_id = $1", [broken]);
    const summary = await as(jean).get(`${base()}/certificate/summary`).query(ends(broken, end));
    expect(summary.body.data).toMatchObject({ problem_count: 1, problems: [{ message_id: broken, reason: "ALTERED" }] });
    const res = await as(jean).post(`${base()}/certificates`, { ...ends(broken, end), language: "en" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("PERIOD_NOT_INTACT");
  });

  it("shows the original words to somebody allowed to look, and records that they looked", async () => {
    const res = await as(awa).get(`/messages/${m.deleted}/history`);
    expect(res.body.data.entries).toMatchObject([
      { kind: "SENT", body: "SECRET WORDS", intact: true },
      { kind: "DELETED", intact: true },
    ]);
    const seen = await one("SELECT actor_user_id, is_sensitive FROM immutable_ledger WHERE entity_ref = $1 AND action = 'comms.message_history_read'", [`comms_message:${m.deleted}`]);
    expect(seen).toEqual({ actor_user_id: awa, is_sensitive: true });
    expect([403, 404]).toContain((await as(boss).get(`/messages/${m.deleted}/history`)).status);
  });

  it("certifies a client's thread the same way", async () => {
    const client = (await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Certificate Client ${stamp}`])).client_id;
    const write = async (direction, time, body) =>
      (await one(
        `INSERT INTO client_message (client_id, direction, body, author_user_id, author_email, created_at)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING message_id`,
        [client, direction, body, direction === "STAFF" ? jean : null, direction === "CLIENT" ? "marc@client.test" : null, at(time)],
      )).message_id;
    const first = await write("CLIENT", "14:03:00", "When will our cement arrive?");
    const last = await write("STAFF", "14:21:00", "Before 16:00.");
    const db = async (fn) => {
      const c = await mockState.pool.connect();
      try {
        return await fn(c);
      } finally {
        c.release();
      }
    };
    const made = await service.issue({
      db, sourceFor: (c) => portalChat.certificateSource(c, { clientId: client, thread: "general" }),
      body: { ...ends(first, last), language: "fr", entity_id: null }, actor: { user_id: awa }, slug: "citenant", origin: "https://example.test",
    });
    expect(made).toMatchObject({ language: "fr", message_count: 2 });
    expect(made.file_name).toBe(`Conversation certifiée ${made.number}.pdf`);
    expect(mockState.html).toContain("When will our cement arrive?");
    expect(mockState.html).toContain("Certifié par le système");
    const cert = await one("SELECT * FROM comms_certificate WHERE certificate_id = $1", [made.certificate_id]);
    expect(await service.publicView(mockState.pool, cert)).toMatchObject({ with_client: true, intact: true });
  });
});
