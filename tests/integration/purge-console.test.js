"use strict";
/**
 * The purge console's whole flow against the real platform and tenant
 * databases (PRG-01, PRG-02, PRG-04):
 *
 *   request -> the CEO approves on the emailed link -> a 6-digit code to the
 *   admin -> password + code -> the records go, the tenant log is written and
 *   copied to platform.purge_log, and the receipt goes to the CEO.
 *
 * Also: the link works once, a wrong code is refused and counted, a plan that
 * changed after the CEO's yes is refused, and the platform log is insert-only.
 *
 * Mail is captured, not sent. Needs the CI migrations job's databases: the
 * platform database (DB_*), the `citenant` tenant (TENANT_DB_SUPERUSER) and
 * DATABASE_URL / TEST_ENTITY_ID. Unlike purge-engine.test.js this suite
 * COMMITS, because the service opens its own connection; what it creates it
 * purges or removes.
 */
const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID && !!process.env.TENANT_DB_SUPERUSER;
const d = hasDb ? describe : describe.skip;

const mockSent = [];
jest.mock("../../src/services/platform/platform-mail.service", () => ({
  send: jest.fn(async (msg) => {
    mockSent.push(msg);
    return { ok: true };
  }),
  transportFrom: jest.fn(),
}));

const sent = mockSent;

d("purge console flow (real Postgres)", () => {
  const SLUG = "citenant";
  const PASSWORD = "Purge-test-password-1";
  const entityId = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  let pool;
  let platformDb;
  let service;
  let numbering;
  let adminId;
  let ceoUserId;
  let ceoEmail;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    platformDb = require("../../src/services/platform/db");
    service = require("../../src/services/platform/purge/purge.service");
    numbering = require("../../src/services/documents/numbering.service");
    const argon2 = require("argon2");

    const tag = Math.random().toString(36).slice(2, 8);
    const { rows: [admin] } = await platformDb.query(
      `INSERT INTO platform.platform_user (email, full_name, password_hash, role, is_active)
       VALUES ($1, 'Purge Test Admin', $2, 'PLATFORM_ROOT_ADMIN', true) RETURNING platform_user_id`,
      [`purge-admin-${tag}@example.test`, await argon2.hash(PASSWORD)],
    );
    adminId = admin.platform_user_id;

    // The tenant's CEO: the one already there, or one made for the test.
    const { rows: ceos } = await pool.query(
      `SELECT u.user_id, u.email FROM app_user u JOIN user_role ur ON ur.user_id = u.user_id
         JOIN role r ON r.role_id = ur.role_id WHERE r.code = 'CEO' AND u.status = 'ACTIVE'
        ORDER BY u.created_at ASC LIMIT 1`,
    );
    if (ceos[0]) {
      ceoEmail = ceos[0].email;
    } else {
      const { rows: [u] } = await pool.query(
        `INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Test Ceo', 'x', 'ACTIVE') RETURNING user_id, email`,
        [`ceo-${tag}@example.test`],
      );
      await pool.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = 'CEO'", [u.user_id]);
      ceoUserId = u.user_id;
      ceoEmail = u.email;
    }
  });

  afterAll(async () => {
    if (ceoUserId) {
      await pool.query("DELETE FROM user_role WHERE user_id = $1", [ceoUserId]).catch(() => {});
      await pool.query("DELETE FROM app_user WHERE user_id = $1", [ceoUserId]).catch(() => {});
    }
    if (adminId) await platformDb.query("UPDATE platform.platform_user SET is_active = false WHERE platform_user_id = $1", [adminId]).catch(() => {});
    if (pool) await pool.end();
    if (platformDb) await platformDb.close();
  });

  /** A file with a costing and a quotation from it, committed. */
  async function fixture() {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const { rows: [file] } = await c.query(
        "INSERT INTO dossier (ref, entity_id, status) VALUES ($1, $2, 'OPEN') RETURNING *",
        [`PURGE-C-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, entityId],
      );
      const { rows: [costing] } = await c.query(
        "INSERT INTO costing (dossier_id, doc_number) VALUES ($1, $2) RETURNING *",
        [file.dossier_id, `CST-C-${Math.random().toString(36).slice(2, 8)}`],
      );
      await c.query("INSERT INTO costing_line (costing_id, label) VALUES ($1, 'Freight')", [costing.costing_id]);
      const quote = await addQuote(c, file, costing);
      await c.query("COMMIT");
      return { file, costing, quote };
    } catch (err) {
      await c.query("ROLLBACK");
      throw err;
    } finally {
      c.release();
    }
  }

  async function addQuote(c, file, costing) {
    const qNum = await numbering.allocate(c, { moduleKey: "MOD-27", entityId, date: today });
    const { rows: [quote] } = await c.query(
      "INSERT INTO quotation (doc_number, entity_id, dossier_id, costing_id, status) VALUES ($1, $2, $3, $4, 'DRAFT') RETURNING *",
      [qNum.number, entityId, file.dossier_id, costing.costing_id],
    );
    return quote;
  }

  async function cleanup(f) {
    await pool.query("DELETE FROM quotation WHERE costing_id = $1", [f.costing.costing_id]);
    await pool.query("DELETE FROM costing WHERE costing_id = $1", [f.costing.costing_id]);
    await pool.query("DELETE FROM dossier WHERE dossier_id = $1", [f.file.dossier_id]);
  }

  const tokenFrom = (msg) => (String(msg.text).match(/purge\/approve\/([A-Za-z0-9_-]{20,})/) || [])[1];
  const codeFrom = (msg) => (String(msg.text).match(/\b(\d{6})\b/) || [])[1];
  const exists = async (table, pk, id) => (await pool.query(`SELECT 1 FROM ${table} WHERE ${pk} = $1`, [id])).rowCount > 0;

  test("request, CEO approval on the link, code, run: the records go and the log is kept twice", async () => {
    const f = await fixture();
    sent.length = 0;

    const req = await service.createRequest(adminId, {
      slug: SLUG, type: "costing", id: f.costing.costing_id, reason: "Created by mistake on the wrong file.",
    }, "127.0.0.1");
    expect(req.status).toBe("awaiting_ceo");
    expect(req.approval_token_hash).toBeUndefined();
    expect(req.approval_email_sent).toBe(true);

    const approvalMail = sent.find((m) => [].concat(m.to).includes(ceoEmail));
    expect(approvalMail).toBeTruthy();
    expect(approvalMail.text).toContain("/#/purge/approve/");
    const token = tokenFrom(approvalMail);
    expect(token).toBeTruthy();

    // What the CEO sees.
    const view = await service.approvalView(token);
    expect(view.ref).toBe(req.ref);
    expect(view.documents.some((x) => x.number === f.quote.doc_number)).toBe(true);

    // A code cannot be asked for before the CEO's yes.
    await expect(service.sendCode(adminId, req.purge_id, "127.0.0.1")).rejects.toMatchObject({ code: "PURGE_STATE" });

    const yes = await service.decide(token, { decision: "approve", name: "Test Ceo" }, "203.0.113.7");
    expect(yes.status).toBe("approved");
    // Single use.
    await expect(service.decide(token, { decision: "approve", name: "Test Ceo" }, "203.0.113.7")).rejects.toMatchObject({ code: "PURGE_LINK_INVALID" });

    sent.length = 0;
    const codeOut = await service.sendCode(adminId, req.purge_id, "127.0.0.1");
    expect(codeOut.sent_to).toMatch(/^pu•+@example\.test$/);
    const code = codeFrom(sent[0]);
    expect(code).toMatch(/^\d{6}$/);

    // A wrong password, then a wrong code, are refused; neither runs anything.
    await expect(service.run(adminId, req.purge_id, { password: "wrong", code }, "127.0.0.1")).rejects.toMatchObject({ code: "INVALID_CURRENT_PASSWORD" });
    const wrong = code === "000000" ? "111111" : "000000";
    await expect(service.run(adminId, req.purge_id, { password: PASSWORD, code: wrong }, "127.0.0.1")).rejects.toMatchObject({ code: "PURGE_CODE_INVALID" });
    expect(await exists("costing", "costing_id", f.costing.costing_id)).toBe(true);

    sent.length = 0;
    const done = await service.run(adminId, req.purge_id, { password: PASSWORD, code }, "127.0.0.1");
    expect(done.status).toBe("executed");
    expect(done.result.mirrored).toBe(true);
    expect(await exists("costing", "costing_id", f.costing.costing_id)).toBe(false);
    expect(await exists("quotation", "quotation_id", f.quote.quotation_id)).toBe(false);
    expect(await exists("dossier", "dossier_id", f.file.dossier_id)).toBe(true);

    // The code is spent.
    await expect(service.run(adminId, req.purge_id, { password: PASSWORD, code }, "127.0.0.1")).rejects.toMatchObject({ code: "PURGE_STATE" });

    // Receipt to the CEO.
    expect(sent.some((m) => [].concat(m.to).includes(ceoEmail) && /^Deleted:/.test(m.subject))).toBe(true);

    // The tenant log and the platform copy carry the same snapshot.
    const { rows: [tlog] } = await pool.query("SELECT * FROM purge_log WHERE purge_id = $1", [req.purge_id]);
    const plog = await service.getLog(req.purge_id);
    expect(tlog.snapshot_sha256).toBe(plog.snapshot_sha256);
    expect(plog.approval.via).toBe("link");
    expect(plog.approval.by).toBe("Test Ceo");
    expect(plog.actor_id).toBe(adminId);
    await expect(platformDb.query("UPDATE platform.purge_log SET reason = 'x' WHERE purge_id = $1", [req.purge_id])).rejects.toThrow();
    await expect(platformDb.query("DELETE FROM platform.purge_log WHERE purge_id = $1", [req.purge_id])).rejects.toThrow();

    await pool.query("DELETE FROM dossier WHERE dossier_id = $1", [f.file.dossier_id]);
  });

  test("a record that changed after the CEO's yes is not purged", async () => {
    const f = await fixture();
    sent.length = 0;
    const req = await service.createRequest(adminId, {
      slug: SLUG, type: "costing", id: f.costing.costing_id, reason: "Duplicate costing entered twice.",
    }, null);
    const token = tokenFrom(sent.find((m) => [].concat(m.to).includes(ceoEmail)));
    await service.decide(token, { decision: "approve", name: "Test Ceo" }, null);

    // A second quotation appears on the costing after the approval.
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await addQuote(c, f.file, f.costing);
      await c.query("COMMIT");
    } finally {
      c.release();
    }

    sent.length = 0;
    await service.sendCode(adminId, req.purge_id, null);
    const code = codeFrom(sent[0]);
    await expect(service.run(adminId, req.purge_id, { password: PASSWORD, code }, null)).rejects.toMatchObject({ code: "PURGE_PLAN_CHANGED" });
    expect(await exists("costing", "costing_id", f.costing.costing_id)).toBe(true);
    // Still approved, so it can be cancelled and asked again.
    expect((await service.getRequest(req.purge_id)).status).toBe("approved");
    expect((await service.cancel(adminId, req.purge_id, null)).status).toBe("cancelled");
    await cleanup(f);
  });

  test("a declined request cannot be run", async () => {
    const f = await fixture();
    sent.length = 0;
    const req = await service.createRequest(adminId, {
      slug: SLUG, type: "costing", id: f.costing.costing_id, reason: "Testing the decline path here.",
    }, null);
    const token = tokenFrom(sent.find((m) => [].concat(m.to).includes(ceoEmail)));
    const no = await service.decide(token, { decision: "decline", name: "Test Ceo", note: "Keep it." }, null);
    expect(no.status).toBe("declined");
    await expect(service.sendCode(adminId, req.purge_id, null)).rejects.toMatchObject({ code: "PURGE_STATE" });
    expect(await exists("costing", "costing_id", f.costing.costing_id)).toBe(true);
    await cleanup(f);
  });

  test("a reason in a few words is refused before anything is planned", async () => {
    await expect(service.createRequest(adminId, { slug: SLUG, type: "costing", id: "00000000-0000-4000-8000-000000000000", reason: "oops" }, null))
      .rejects.toMatchObject({ code: "PURGE_REASON_REQUIRED" });
  });
});
