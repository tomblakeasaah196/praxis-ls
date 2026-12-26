"use strict";
/* global FormData, Blob */

/**
 * A certified copy of emails, from the mailbox to the public page
 * (src/modules/mail/certified_copy), against the real migrated schema inside
 * one transaction that is rolled back.
 *
 * What it holds down is the owner's answers of 24/12/2026: the copy says what
 * was left out; the public page gives the details of each email and NEVER its
 * text; only whoever may read the conversation reaches the file; every copy
 * made, downloaded, looked up or withdrawn is in the audit trail.
 */

const http = require("http");

const mockFiles = new Map();
jest.mock("../../src/services/storage.service", () => ({
  ...jest.requireActual("../../src/services/storage.service"),
  put: async (buffer, { key }) => { mockFiles.set(key, buffer); return { key }; },
  get: async (key) => mockFiles.get(key),
  stat: async (key) => ({ size: mockFiles.get(key).length }),
}));

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

/** Said in the emails, and never to be read anywhere but in the PDF. */
const PRIVATE = ["4 850 000", "remboursement", "virement"];
/** Done by a visitor nobody signed in. */
const PUBLIC = new Set(["email.copy.opened", "email.copy.checked"]);

d("a certified copy of emails", () => {
  let pool;
  let c;
  let server;
  let base;
  const svc = () => require("../../src/modules/mail/certified_copy/certified_copy.service");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const run = (fn) => fn(c);
  const x = {};
  const printed = [];
  const print = async (html, bodies) => {
    printed.push({ html, bodies });
    return { buffer: Buffer.from(`%PDF-1.4 copy ${printed.length}`), pages: 2 };
  };
  const signature = async () => ({ state: "SENDER", domain: "kribi-agro.test", matches: true });
  /** A mail server that no longer has any of them. `signature` answers all the same. */
  const originals = { read: async () => null, close: async () => { /* nothing was opened */ } };
  const issue = async (messageIds, language = "en") => {
    const copy = await svc().request(c, { thread: x.thread, messageIds, language, actor: x.issuer });
    expect(copy.status).toBe("PREPARING");
    await svc().prepare(copy.email_certified_copy_id, { run, slug: "test", originals, signature, print });
    return svc().get(c, x.thread.email_thread_id, copy.email_certified_copy_id);
  };
  const audited = async (action) =>
    (await c.query("SELECT actor_user_id, after_json AS after FROM immutable_ledger WHERE action = $1 AND actor_user_id IS NOT DISTINCT FROM $2", [action, PUBLIC.has(action) ? null : x.issuer.user_id])).rows;

  beforeAll(async () => {
    const { Pool } = require("pg");
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    const tag = Date.now();
    const user = (name) => one("INSERT INTO app_user (email, password_hash, full_name) VALUES ($1, 'x', $2) RETURNING user_id, full_name, email", [`${name}.${tag}@example.org`, name]);
    x.issuer = await user("Nadege");
    x.colleague = await user("Colleague");
    x.stranger = await user("Stranger");
    await c.query("INSERT INTO feature_state (feature_key, state) VALUES ('signatures.portal', 'on') ON CONFLICT (feature_key) DO UPDATE SET state = 'on'");
    const box = await one("INSERT INTO email_connection (email_address, owner_user_id) VALUES ($1, $2) RETURNING email_connection_id", [`ops.${tag}@example.org`, x.issuer.user_id]);
    for (const who of [x.issuer, x.colleague]) await c.query("INSERT INTO email_connection_member (email_connection_id, user_id) VALUES ($1, $2)", [box.email_connection_id, who.user_id]);
    x.thread = await one(
      "INSERT INTO email_thread (email_connection_id, thread_key, subject, visibility) VALUES ($1, $2, 'Dossier LT-118', 'TEAM') RETURNING *", [box.email_connection_id, `t-${tag}`]);
    const add = async (n, direction, text, folder = "INBOX") => (await one(
      `INSERT INTO email_message (email_thread_id, email_connection_id, direction, folder, from_address, from_name, to_address, bcc_address, subject, body_text, received_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::citext[], $8::citext[], 'Dossier LT-118', $9, $10) RETURNING email_message_id`,
      [x.thread.email_thread_id, box.email_connection_id, direction, folder, direction === "IN" ? "dg@kribi-agro.test" : `ops.${tag}@example.org`, direction === "IN" ? "Paul Etoundi" : "Nadege",
        [direction === "IN" ? `ops.${tag}@example.org` : "dg@kribi-agro.test"], direction === "OUT" ? ["hidden.reader@example.org"] : [], text, `2026-11-0${n}T08:00:00Z`])).email_message_id;
    x.first = await add(1, "IN", "Merci de préfinancer 4 850 000 XAF, remboursement sous 30 jours.");
    x.second = await add(2, "OUT", "Bien reçu, le virement part demain.");
    x.third = await add(3, "IN", "Je confirme.");
    x.draft = await add(4, "OUT", "Brouillon", "DRAFTS");

    const express = require("express");
    const { errorHandler } = require("../../src/middleware/error-handler");
    const app = express();
    app.use((req, _res, next) => { req.tenantDbIn = (_env, fn) => fn(c); next(); });
    app.use("/v", require("../../src/modules/vault/document_verification/document_verification.routes").router);
    app.use(errorHandler);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}/v`;
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (c) {
      await c.query("ROLLBACK").catch(() => {});
      c.release();
    }
    if (pool) await pool.end();
  });

  test("refuses a draft, an email from elsewhere, and a company whose public page is off", async () => {
    const ask = (messageIds) => svc().request(c, { thread: x.thread, messageIds, language: "en", actor: x.issuer });
    await expect(ask([x.first, x.draft])).rejects.toMatchObject({ code: "COPY_EMAIL_NOT_IN_CONVERSATION" });
    await expect(ask(["00000000-0000-4000-8000-000000000001"])).rejects.toMatchObject({ code: "COPY_EMAIL_NOT_IN_CONVERSATION" });
    await c.query("UPDATE feature_state SET state = 'off' WHERE feature_key = 'signatures.portal'");
    await expect(ask([x.first])).rejects.toMatchObject({ code: "COPY_PORTAL_OFF" });
    await c.query("UPDATE feature_state SET state = 'on' WHERE feature_key = 'signatures.portal'");
  });

  test("is printed with what was left out, in the order sent, and never a Bcc", async () => {
    x.copy = await issue([x.third, x.first]);
    expect(x.copy).toMatchObject({ status: "READY", emails: 2, emails_total: 3, page_count: 2, issued_by_name: "Nadege" });
    const { html, bodies } = printed.at(-1);
    expect(html).toContain("2 of the 3 emails");
    expect(bodies[1].html).toContain("4 850 000");
    expect(bodies[2].html).toContain("Je confirme");
    await issue([x.first, x.second, x.third], "fr");
    expect(printed.at(-1).html).not.toContain("hidden.reader");
  });

  test("the public page gives the details of each email and none of its text", async () => {
    for (const lang of ["en", "fr"]) {
      const res = await fetch(`${base}/${x.copy.code}?lang=${lang}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const text = await res.text();
      const { data } = JSON.parse(text);
      expect(data).toMatchObject({ kind: "mail_copy", status: "ISSUED", language: lang });
      expect(data.emails).toHaveLength(2);
      expect(text).toContain("dg@kribi-agro.test");
      for (const words of [...PRIVATE, "Je confirme", "hidden.reader"]) expect(text).not.toContain(words);
    }
    const kept = await one("SELECT facts::text AS facts FROM email_certified_copy WHERE email_certified_copy_id = $1", [x.copy.email_certified_copy_id]);
    for (const words of PRIVATE) expect(kept.facts).not.toContain(words);
  });

  test("a file is compared with the one issued, and a code that opens nothing takes no file", async () => {
    const post = async (code, body) => {
      const form = new FormData();
      if (body) form.append("file", new Blob([body], { type: "application/pdf" }), "copy.pdf");
      const res = await fetch(`${base}/${code}/check?lang=en`, { method: "POST", body: form });
      return { status: res.status, ...(await res.json()) };
    };
    await expect(post(x.copy.code, "%PDF-1.4 copy 1")).resolves.toMatchObject({ status: 200, data: { state: "ok" } });
    await expect(post(x.copy.code, "just some text")).resolves.toMatchObject({ status: 200, data: { state: "warn" } });
    await expect(post(x.copy.code, null)).resolves.toMatchObject({ status: 400, error: { code: "NO_FILE" } });
    await expect(post("AAAABBBBCCCC", "%PDF-1.4 copy 1")).resolves.toMatchObject({ status: 404 });
    // A test link opens no mail: there is none there.
    expect((await fetch(`${base}/${x.copy.code}?e=sandbox`)).status).toBe(404);
  });

  test("the PDF is reached by whoever may read the conversation, and nobody else", async () => {
    const vault = require("../../src/modules/vault/document_vault/document_vault.service");
    const open = (who) => vault.assertDocumentAccess(c, c, x.copy.document_vault_id, who, "view");
    await expect(open(x.issuer)).resolves.toMatchObject({ doc_type: "MAIL_CERTIFIED_COPY" });
    await expect(open(x.colleague)).resolves.toBeTruthy();
    await expect(open(x.stranger)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    // From another conversation, the copy does not exist.
    await expect(svc().get(c, "00000000-0000-4000-8000-000000000001", x.copy.email_certified_copy_id)).rejects.toMatchObject({ status: 404 });
    // Made private, the conversation is its owner's again, and so is its copy.
    await c.query("UPDATE email_thread SET visibility = 'PRIVATE' WHERE email_thread_id = $1", [x.thread.email_thread_id]);
    await expect(open(x.issuer)).resolves.toBeTruthy();
    await expect(open(x.colleague)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  test("its file cannot be deleted from under it: the public page still has to compare with it", async () => {
    await c.query("SAVEPOINT erase");
    // 23503 is what the Library's Trash reads as "still in use: keep it" (document_vault.trash.js).
    await expect(c.query("DELETE FROM document_vault WHERE doc_id = $1", [x.copy.document_vault_id])).rejects.toMatchObject({ code: "23503" });
    await c.query("ROLLBACK TO SAVEPOINT erase");
  });

  test("once withdrawn the page says so, and keeps the reason to the company", async () => {
    const id = x.copy.email_certified_copy_id;
    const { buffer, filename } = await svc().download(c, x.thread.email_thread_id, id, x.issuer);
    expect(buffer.toString()).toBe("%PDF-1.4 copy 1");
    expect(filename).toBe(`Certified Copy ${x.copy.code}.pdf`);
    const reason = "Sent to the wrong client";
    await expect(svc().withdraw(c, x.thread.email_thread_id, id, { reason, actor: x.issuer })).resolves.toMatchObject({ withdrawn_reason: reason });
    await expect(svc().withdraw(c, x.thread.email_thread_id, id, { reason, actor: x.issuer })).rejects.toMatchObject({ code: "COPY_NOT_WITHDRAWABLE" });
    const text = await (await fetch(`${base}/${x.copy.code}`)).text();
    expect(JSON.parse(text).data.status).toBe("WITHDRAWN");
    expect(text).not.toContain(reason);
  });

  test("a copy that cannot be prepared says so and is not left waiting", async () => {
    const copy = await svc().request(c, { thread: x.thread, messageIds: [x.first], language: "en", actor: x.issuer });
    const id = copy.email_certified_copy_id;
    await expect(svc().prepare(id, { run, slug: "test", originals, signature, print: async () => { throw new Error("no browser"); } })).rejects.toThrow("no browser");
    await expect(svc().get(c, x.thread.email_thread_id, id)).resolves.toMatchObject({ status: "FAILED", failure: expect.stringContaining("Try again") });
    expect((await fetch(`${base}/${copy.code}`)).status).toBe(404);

    const lost = await svc().request(c, { thread: x.thread, messageIds: [x.first], language: "en", actor: x.issuer });
    await c.query("UPDATE email_certified_copy SET issued_at = now() - interval '1 hour' WHERE email_certified_copy_id = $1", [lost.email_certified_copy_id]);
    await expect(svc().get(c, x.thread.email_thread_id, lost.email_certified_copy_id)).resolves.toMatchObject({ status: "FAILED" });
  });

  test("counts the emails as they are checked, the ones we sent included, and closes the mailbox whatever happens", async () => {
    const copy = await svc().request(c, { thread: x.thread, messageIds: [x.first, x.second, x.third], language: "en", actor: x.issuer });
    const id = copy.email_certified_copy_id;
    expect(copy).toMatchObject({ emails: 3, emails_done: 0, can_retry: false });
    const seen = [];
    const asked = [];
    const close = jest.fn();
    const watched = { read: async (messageId) => { asked.push(messageId); seen.push((await svc().get(c, x.thread.email_thread_id, id)).emails_done); return null; }, close };
    await svc().prepare(id, {
      run, slug: "test", originals: watched, signature,
      print: async (...args) => {
        // The mailbox is let go before the printing, which takes a while.
        expect(close).toHaveBeenCalledTimes(1);
        await expect(svc().get(c, x.thread.email_thread_id, id)).resolves.toMatchObject({ status: "PREPARING", emails_done: 3 });
        return print(...args);
      },
    });
    // Only what we received is read back; what we sent has nobody else's signature.
    expect(asked).toEqual([x.first, x.third]);
    expect(seen).toEqual([0, 2]);

    const broken = await svc().request(c, { thread: x.thread, messageIds: [x.first], language: "en", actor: x.issuer });
    close.mockClear();
    await expect(svc().prepare(broken.email_certified_copy_id, {
      run, slug: "test", originals: { read: async () => { throw new Error("database gone"); }, close }, signature, print,
    })).rejects.toThrow("database gone");
    expect(close).toHaveBeenCalledTimes(1);
  });

  test("one that failed is tried again with the same emails and code, in the name of whoever asks", async () => {
    const threadId = x.thread.email_thread_id;
    const fail = (error) => ({ run, slug: "test", originals, signature, print: async () => { throw error; } });
    const { AppError } = require("../../src/utils/errors");
    const copy = await svc().request(c, { thread: x.thread, messageIds: [x.first, x.third], language: "fr", actor: x.issuer });
    const id = copy.email_certified_copy_id;
    await expect(svc().retry(c, threadId, id, x.issuer)).rejects.toMatchObject({ code: "COPY_NOT_RETRYABLE" });
    await expect(svc().prepare(id, fail(new Error("no browser")))).rejects.toThrow();
    await expect(svc().get(c, threadId, id)).resolves.toMatchObject({ status: "FAILED", can_retry: true });

    const again = await svc().retry(c, threadId, id, x.colleague);
    expect(again).toMatchObject({ status: "PREPARING", failure: null, emails: 2, emails_done: 0, code: copy.code, language: "fr", issued_by_name: "Colleague" });
    // Pressed twice, it starts once.
    await expect(svc().retry(c, threadId, id, x.issuer)).rejects.toMatchObject({ code: "COPY_NOT_RETRYABLE" });
    await svc().prepare(id, { run, slug: "test", originals, signature, print });
    await expect(svc().get(c, threadId, id)).resolves.toMatchObject({ status: "READY", can_retry: false, issued_by_name: "Colleague" });
    await expect(svc().retry(c, threadId, id, x.issuer)).rejects.toMatchObject({ code: "COPY_NOT_RETRYABLE" });
    // Another conversation has no such copy.
    await expect(svc().retry(c, "00000000-0000-4000-8000-000000000001", id, x.issuer)).rejects.toMatchObject({ status: 404 });

    // Its worker stopped: twenty minutes on, it can be tried again too.
    const lost = await svc().request(c, { thread: x.thread, messageIds: [x.first], language: "en", actor: x.issuer });
    await c.query("UPDATE email_certified_copy SET issued_at = now() - interval '1 hour' WHERE email_certified_copy_id = $1", [lost.email_certified_copy_id]);
    await expect(svc().retry(c, threadId, lost.email_certified_copy_id, x.issuer)).resolves.toMatchObject({ status: "PREPARING" });

    // Too long is too long: the window says to choose fewer and does not offer the same again.
    const long = await svc().request(c, { thread: x.thread, messageIds: [x.first], language: "en", actor: x.issuer });
    await expect(svc().prepare(long.email_certified_copy_id, fail(new AppError("PDF_TIMEOUT", "too long", 503)))).rejects.toThrow();
    await expect(svc().get(c, threadId, long.email_certified_copy_id)).resolves.toMatchObject({ status: "FAILED", can_retry: false, failure: expect.stringContaining("Choose fewer") });
    await expect(svc().retry(c, threadId, long.email_certified_copy_id, x.issuer)).rejects.toMatchObject({ code: "COPY_NOT_RETRYABLE" });
  });

  test("every step is in the audit trail, with the name of who took it", async () => {
    const mine = (rows) => rows.filter((r) => r.after.code === x.copy.code).map((r) => r.after);
    expect(mine(await audited("email.copy.issued"))).toEqual([expect.objectContaining({ emails: 2, emails_total: 3 })]);
    expect(mine(await audited("email.copy.downloaded"))).toHaveLength(1);
    expect(mine(await audited("email.copy.withdrawn"))).toEqual([expect.objectContaining({ reason: "Sent to the wrong client" })]);
    expect(mine(await audited("email.copy.opened")).length).toBeGreaterThanOrEqual(3);
    expect(mine(await audited("email.copy.checked")).map((r) => r.verdict).sort()).toEqual(["EXACT", "UNREADABLE"]);
  });
});
