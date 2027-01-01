"use strict";

/**
 * What a quotation keeps to itself, and when it gets its number, against a real
 * Postgres (owner, 31/12/2026).
 *
 *   NOTES   what our people wrote on the costing is read on the quotation, and
 *           is nowhere in what the client can open or receive (QUO-31).
 *   NUMBER  given when it is approved: refused and sent again it has none, and
 *           once given it is kept for life (ACC-15).
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID, as CI sets them; skipped otherwise.
 */

const crypto = require("crypto");
const { nested } = require("./helpers/nested-transaction");
const { noBrowser } = require("./helpers/no-browser");
const chains = require("./helpers/approval-chain");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const quotations = require("../../src/modules/commercial/quotation/quotation.service");
const sending = require("../../src/modules/commercial/quotation/quotation.send");
const publicPage = require("../../src/modules/commercial/quotation_public/quotation_public.service");
const templates = require("../../src/modules/documents/template/template.service");
const workflow = require("../../src/modules/workflow/workflow.service");
const signingProof = require("../../src/modules/vault/document_signature/signing-proof.service");
const email = require("../../src/services/email.service");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const PASSWORD = `pw-${tag}`;
const NOTE = `Crane booked twice ${tag}`;

d("a quotation's own notes and its number (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const person = {};
  let pool;
  let raw;
  let c;
  const { chainOn, waiting } = chains(() => c, () => person.boss);
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const lines = (price) => [{ label: "Clearance", qty: 1, unit_price: price, unit_cost: 0, vat_reason: "The client holds an exemption certificate." }];

  async function decide(id, action) {
    const { approval_task_id: approvalTaskId } = await waiting(`quotation:${id}`);
    // Approving signs it for the company, so the approver types their password.
    const req = { body: { proof: { password: PASSWORD } }, user: { user_id: person.boss.user_id }, identityDb: (fn) => fn(c) };
    return workflow.actApproval(c, {
      approvalTaskId, action, note: action === "reject" ? "The price is too low." : null, actor: { ...person.boss, is_ceo: true },
      proof: action === "approve" ? await signingProof.fromRequest(req) : undefined,
    });
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    jest.spyOn(email, "send").mockResolvedValue({ messageId: "<test@praxis>" });
    noBrowser();
    await raw.query("UPDATE workflow SET is_active = false");
    const hash = await require("argon2").hash(PASSWORD);
    for (const who of ["sales", "boss"]) {
      person[who] = await one(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, $3, 'ACTIVE') RETURNING user_id", [`${who}.${tag}@example.test`, `${who} ${tag}`, hash],
      );
    }
    await chainOn("quotation.submitted");
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  const draft = async (more = {}) => {
    const { client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${crypto.randomBytes(3).toString("hex")}`, `C-${crypto.randomBytes(3).toString("hex")}`],
    );
    return (await quotations.createDraft(c, { data: { entity_id: ENTITY, client_id: clientId, valid_until: day(20), lines: lines(100000), ...more }, actor: person.sales })).quotation_id;
  };

  test("the costing's notes are read on it, and are in nothing the client opens or receives", async () => {
    const { costing_id: costingId } = await one("INSERT INTO costing (currency, status, remarks) VALUES ('XAF', 'APPROVED_LOCKED', $1) RETURNING costing_id", [`  ${NOTE}\n`]);
    const id = await draft({ costing_id: costingId });
    expect((await quotations.get(c, id)).costing).toMatchObject({ costing_id: costingId, notes: NOTE });

    await c.query("UPDATE quotation SET approval_state = 'APPROVED' WHERE quotation_id = $1", [id]);
    email.send.mockClear();
    const sent = await sending.send(c, {
      id, actor: person.sales, origin: "https://tenant.test", env: "live",
      input: { to: "buyer@client.test", subject: "Your quotation", message: null, follow_up: false, signatory: { full_name: "Their Director", email: "director@client.test" } },
    });
    const token = sent.link.url.split("/").pop();
    const { html } = await templates.drawSheet(c, { docType: "QUOTATION", recordId: id, origin: "https://tenant.test", language: "en", env: "live" });
    const mails = email.send.mock.calls.map(([, m]) => `${m.subject} ${m.html} ${m.text}`);
    expect(mails.length).toBeGreaterThan(0);
    const page = JSON.stringify(await publicPage.open(c, { token, ip: "", userAgent: "" }));
    expect(page).toContain("lines");
    for (const read of [page, html, ...mails]) expect(read).not.toContain(NOTE);
  });

  test("a costing with nothing written on it has no notes, not an empty one", async () => {
    const { costing_id: costingId } = await one("INSERT INTO costing (currency, status, remarks) VALUES ('XAF', 'APPROVED_LOCKED', '  ') RETURNING costing_id");
    expect((await quotations.get(c, await draft({ costing_id: costingId }))).costing.notes).toBeNull();
  });

  test("the Send window opens on the message the email would say, in each language", async () => {
    const id = await draft();
    const { message } = await sending.defaults(c, { id, actor: person.sales });
    expect(message.EN).toMatch(/^Dear Sir or Madam,\n\n/);
    expect(message.FR).toMatch(/^Madame, Monsieur,\n\n/);
  });

  test("it has no number while it is written, sent for approval or refused; approving gives it one, kept for life", async () => {
    const id = await draft();
    const number = async () => (await quotations.get(c, id)).doc_number;
    expect(await number()).toBeNull();
    await quotations.submitForApproval(c, { id, actor: person.sales });
    expect(await number()).toBeNull();
    await decide(id, "reject");
    expect(await number()).toBeNull();
    await quotations.submitForApproval(c, { id, actor: person.sales });
    expect(await number()).toBeNull();
    await decide(id, "approve");
    const given = await number();
    expect(given).toMatch(/\d/);

    // Changed and approved again, it is the same quotation: the same number.
    await quotations.updateDraft(c, { id, lines: lines(120000), actor: person.sales });
    expect(await number()).toBe(given);
    await quotations.submitForApproval(c, { id, actor: person.sales });
    await decide(id, "approve");
    expect(await number()).toBe(given);
  });
});
