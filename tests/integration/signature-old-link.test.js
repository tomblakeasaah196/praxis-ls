"use strict";

/**
 * SIG-04: a signing link sent before the change still opens, and still lets the
 * person sign. The three states a client can find it in: waiting, signed,
 * expired.
 *
 * The link is the one an email of December 2026 carries: the staff address,
 * /sign/<token>, no `?e=`. It is taken through the real server rule (the
 * redirect to the company's website) and then through the real public router,
 * service and database. Only the mail and the certificate's PDF are stood in
 * for.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything is rolled back.
 */

const crypto = require("crypto");
const express = require("express");
const request = require("supertest");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("a signing link already sent (SIG-04)", () => {
  let pool;
  let c;
  let app;
  let tokens;
  let repo;
  let codes;
  const user = crypto.randomUUID();
  const order = crypto.randomUUID();

  /** The path of an old link, as the email holds it, once the server has sent it on to the website. */
  const opened = (link) => {
    const { matcherFor, SIGN_PATHS, signPagePath } = require("../../src/shared/http/public-web-paths");
    const { pathname } = new URL(link);
    expect(matcherFor("/sign").test(pathname)).toBe(true);
    expect(SIGN_PATHS).toEqual(["/sign/:token"]);
    return signPagePath(pathname.split("/")[2]).replace(/^\/sign/, "");
  };

  async function oldLink({ expires = "7 days", status = "SENT" } = {}) {
    const service = require("../../src/modules/vault/document_signature/document_signature.service");
    const canonical = require("../../src/services/signatures/canonical");
    const doc = await service.loadDoc(c, { docType: "TRANSIT_ORDER", entityRef: `transit_order:${order}` });
    const { hash, version } = canonical.build("TRANSIT_ORDER", doc);
    const { token, hmac } = tokens.mintSignToken();
    const { rows: [{ at }] } = await c.query("SELECT now() + $1::interval AS at", [expires]);
    const req = await repo.insertRequest(c, {
      entity_ref: `transit_order:${order}`, doc_type: "TRANSIT_ORDER", payload_version: version, content_hash: hash,
      allowed_presets: ["STAMP", "DRAWN"], status: "SENT", expires_at: at, created_by: user,
    });
    await repo.insertParty(c, {
      request_id: req.request_id, sequence_no: 1, party_kind: "COUNTERPARTY", source: "ON_FILE", source_ref: "client",
      full_name: "Peter Example", party_role: null, email: "peter@example.test", language: "en",
      allowed_presets: ["STAMP", "DRAWN"], status, sign_token_hmac: hmac, sign_expires_at: at,
    });
    return `https://erp.example.test/sign/${token}`;
  }

  beforeAll(async () => {
    process.env.SIGNATURE_TOKEN_PEPPER = process.env.SIGNATURE_TOKEN_PEPPER || "p".repeat(40);
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    c = await pool.connect();
    await c.query("SET search_path TO live, public");
    tokens = require("../../src/services/signatures/tokens");
    repo = require("../../src/modules/vault/signature_request/signature_request.repo");
    const mail = require("../../src/modules/vault/signature_request/signature_request.mail");
    const requests = require("../../src/modules/vault/signature_request/signature_request.service");
    codes = [];
    jest.spyOn(mail, "send").mockImplementation(async (_c, m) => { codes.push((String(m.text).match(/^\d{6}$/m) || [])[0]); });
    jest.spyOn(requests, "generateCertificate").mockResolvedValue({ doc_id: null });
    await c.query("BEGIN");
    await c.query(
      "INSERT INTO app_user (user_id, email, full_name, password_hash, status) VALUES ($1, $2, 'Sender Test', 'x', 'ACTIVE')",
      [user, `sig04-${user}@example.test`],
    );
    await c.query("INSERT INTO transit_order (transit_order_id, status, ot_number) VALUES ($1, 'ISSUED', 'OT-TEST-1')", [order]);

    const { router } = require("../../src/modules/vault/signature_public/signature_public.routes");
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.tenant = { name: "Example", slug: "example" };
      req.tenantDbIn = async (env, fn) => { expect(env).toBe("live"); return fn(c); };
      next();
    });
    app.use(router);
    app.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ error: { code: err.code, message: err.message } }));
  });

  afterAll(async () => {
    await c.query("ROLLBACK").catch(() => {});
    c.release();
    await pool.end();
    jest.restoreAllMocks();
  });

  test("waiting: it opens, and the person signs with no login", async () => {
    const at = opened(await oldLink());
    const page = (await request(app).get(at).expect(200)).body.data;
    expect(page).toMatchObject({ state: "OPEN", language: "en", test_environment: false, signer: { full_name: "Peter Example" } });
    expect(page.menu.cards.length).toBeGreaterThan(0);
    // The page a browser kept from before counts this list (SIG-06 took its cards away).
    expect(page.menu.blocked).toEqual([]);

    // The name box left empty is refused in words, and no code goes out.
    for (const body of [{ lang: "en" }, { lang: "en", full_name: " " }]) {
      expect((await request(app).post(`${at}/otp`).send(body).expect(422)).body.error).toMatchObject({ code: "NAME_REQUIRED", message: expect.stringMatching(/^Enter your full name first\./) });
    }
    expect(codes).toEqual([]);
    await request(app).post(`${at}/otp`).send({ lang: "en", full_name: "Peter Example" }).expect(200);
    await request(app).post(`${at}/verify`).send({ code: codes.at(-1) }).expect(200);
    // Opened in another browser: the page is told nothing of it, and signs nothing (SIG-35).
    expect((await request(app).get(at).expect(200)).body.data.otp).toBeNull();
    await request(app).post(`${at}/complete`).send({ preset_code: "STAMP", full_name: "Peter Example", lang: "en" }).expect(403);
    await request(app).post(`${at}/complete`).send({ code: codes.at(-1), preset_code: "STAMP", full_name: "Peter Example", lang: "en" }).expect(201);

    const { rows } = await c.query("SELECT signer_name, party, assurance_level FROM document_signature WHERE entity_ref = $1", [`transit_order:${order}`]);
    expect(rows).toEqual([{ signer_name: "Peter Example", party: "EXTERNAL", assurance_level: "AES_OTP" }]);

    // SIGNED: the same link again says who signed and when, with nothing left to fill in.
    const again = (await request(app).get(at).expect(200)).body.data;
    expect(again).toMatchObject({ state: "SIGNED", signed: { name: "Peter Example" }, menu: { cards: [], default: null, blocked: [] } });
    expect(again.signed.verify_code).toMatch(/\S/);
    await request(app).post(`${at}/complete`).send({ preset_code: "STAMP", full_name: "Peter Example", lang: "en" }).expect(409);
  });

  test("expired: it answers that it is no longer valid, and signs nothing", async () => {
    const at = opened(await oldLink({ expires: "-1 day" }));
    expect((await request(app).get(at).expect(404)).body.error).toEqual({ code: "NOT_FOUND", message: "This signing link is not valid." });
    await request(app).post(`${at}/otp`).send({ lang: "en" }).expect(404);
    await request(app).post(`${at}/complete`).send({ preset_code: "STAMP", full_name: "Peter Example", lang: "en" }).expect(404);
  });
});
