"use strict";

/**
 * A quotation, from approval to the client, against a real Postgres (owner and
 * CEO, 27/12/2026; QUO-7). The unit suite pins each rule with stand-ins; this
 * proves them together: the approval engine, the numbering, the signature
 * engine, what the paper prints and that sending it leaves the signature valid.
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
const workflow = require("../../src/modules/workflow/workflow.service");
const signingProof = require("../../src/modules/vault/document_signature/signing-proof.service");
const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
const templates = require("../../src/modules/documents/template/template.service");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const PASSWORD = `pw-${tag}`;

d("a quotation is approved, numbered and signed in one move (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  let pool;
  let raw;
  let c;
  const person = {};
  const { chainOn, waiting } = chains(() => c, () => person.boss);
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const ref = (id) => `quotation:${id}`;
  const lines = (price) => [{ label: "Clearance", qty: 1, unit_price: price, unit_cost: 0, vat_reason: "The client holds an exemption certificate." }];

  /** The boss presses Approve, and types this password. */
  async function approve(id) {
    const { approval_task_id: approvalTaskId } = await waiting(ref(id));
    const req = { body: { proof: { password: PASSWORD } }, user: { user_id: person.boss.user_id }, identityDb: (fn) => fn(c) };
    return workflow.actApproval(c, {
      approvalTaskId, action: "approve", actor: { ...person.boss, is_ceo: true }, proof: await signingProof.fromRequest(req),
    });
  }
  const send = (id, more = {}) => sending.send(c, {
    id, input: { to: "buyer@client.test", subject: "Your quotation", message: "Here it is.", follow_up: false, ...more },
    actor: person.sales, origin: "https://tenant.test", env: "live",
  });
  const live = async (id) => (await signatures.listByRef(c, ref(id))).filter((s) => !s.revoked_at);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    jest.spyOn(require("../../src/services/email.service"), "send").mockResolvedValue({ messageId: "<test@praxis>" });
    noBrowser();
    await raw.query("UPDATE workflow SET is_active = false");
    const hash = await require("argon2").hash(PASSWORD);
    const { employee_id: employee } = await one(
      "INSERT INTO employee (full_name, job_title, entity_id) VALUES ($1, 'General Manager', $2) RETURNING employee_id", [`Boss ${tag}`, ENTITY],
    );
    for (const who of ["sales", "boss"]) {
      person[who] = await one(
        "INSERT INTO app_user (email, full_name, password_hash, status, employee_id) VALUES ($1, $2, $3, 'ACTIVE', $4) RETURNING user_id",
        [`${who}.${tag}@example.test`, `${who === "boss" ? "Boss" : "Sales"} ${tag}`, hash, who === "boss" ? employee : null],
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

  test("approved, signed, changed, signed again, sent and sent again: one number, one signature that stays valid", async () => {
    const { client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${tag}`, `C-${tag}`],
    );
    const { quotation_id: id } = await quotations.createDraft(c, {
      data: { entity_id: ENTITY, client_id: clientId, valid_until: day(20), lines: lines(100000) }, actor: person.sales,
    });
    await quotations.submitForApproval(c, { id, actor: person.sales });
    expect((await approve(id)).dispatch.result.signed).toBe(true);
    const first = await quotations.get(c, id);
    expect(first).toMatchObject({
      status: "DRAFT", approval_state: "APPROVED", awaits_our_signature: false,
      our_signature: { name: `Boss ${tag}`, title: "General Manager" },
    });
    expect(first.doc_number).toMatch(/\d/);
    expect((await live(id))[0]).toMatchObject({ status: "VALID", assurance_level: "AES_PASSWORD", party: "INTERNAL", sign_reason: "APPROVED" });

    // Changed: approved and signed again, under the number it has.
    await quotations.updateDraft(c, { id, lines: lines(120000), actor: person.sales });
    expect(await quotations.get(c, id)).toMatchObject({ approval_state: null, our_signature: null, doc_number: first.doc_number });
    expect(await live(id)).toEqual([]);
    // What was signed shows as replaced, by no version number: it never left, and prints none.
    expect(await one("SELECT replaced_at IS NOT NULL AS replaced, replaced_by_version FROM document_signature WHERE entity_ref = $1", [ref(id)]))
      .toEqual({ replaced: true, replaced_by_version: null });
    await quotations.submitForApproval(c, { id, actor: person.sales });
    await approve(id);

    // Sent, and sent again after the client's record changed: what was signed is what goes.
    await send(id, { signatory: { full_name: "Their Director", email: "director@client.test" } });
    await c.query("UPDATE client_master SET niu = $2 WHERE client_id = $1", [clientId, `M${tag}`]);
    await send(id);
    const sent = await quotations.get(c, id);
    expect(sent).toMatchObject({ status: "SENT", doc_number: first.doc_number, our_signature: { name: `Boss ${tag}` } });
    const seals = await live(id);
    expect(seals).toHaveLength(1);
    expect(seals[0].status).toBe("VALID");

    // Sent, it is locked like any signed paper.
    await expect(quotations.updateDraft(c, { id, patch: { notes: "x" }, actor: person.sales })).rejects.toMatchObject({ code: "LOCKED" });

    // What goes out is the signed file; what that file was made from names who signed.
    const sheet = { docType: "QUOTATION", recordId: id, origin: "https://example.test", language: "en", env: "live" };
    expect((await templates.documentSheet(c, sheet)).pdf).toBeTruthy();
    const { html } = await templates.drawSheet(c, sheet);
    const printed = html.toLowerCase();
    expect([first.doc_number, `Boss ${tag}`, "General Manager"].filter((t) => !printed.includes(t.toLowerCase()))).toEqual([]);
  });
});
