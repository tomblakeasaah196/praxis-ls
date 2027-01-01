"use strict";

/**
 * A transit order, from draft to ready to send, against a real Postgres
 * (owner, 26/12/2026; TRO-02). The unit suites pin each rule with stand-ins;
 * this proves them together: the approval engine, the numbering, the signature
 * engine and what the paper prints.
 *
 * "It carries his name and Job Title. Not Role. Job Title."
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (CI sets it after
 * `provision-tenant`); self-skips otherwise, like every suite in this directory.
 */

const crypto = require("crypto");
const { Pool } = require("pg");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const orders = require("../../src/modules/operations/transit_order/transit_order.service");
const workflow = require("../../src/modules/workflow/workflow.service");
const signingProof = require("../../src/modules/vault/document_signature/signing-proof.service");
const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
const templates = require("../../src/modules/documents/template/template.service");
const notifications = require("../../src/modules/notification/notification.service");
const requests = require("../../src/modules/vault/signature_request/signature_request.service");
const declined = require("../../src/orchestration/handlers/signature-declined-tell-sender");
const { paperHistory } = require("../../src/modules/operations/_shared/paper-history");
const { pendingApprovalFor } = require("../../src/modules/workflow/pending-approval");
const requestContext = require("../../src/config/request-context");
const chains = require("./helpers/approval-chain");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const PASSWORD = `pw-${tag}`;

d("a transit order is approved, numbered and signed in one move", () => {
  let pool;
  let c;
  const person = {};
  const { chainOn, waiting } = chains(() => c, () => person.boss);
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  let files = 0;
  /** A file of its own for each order: a file has one. */
  const file = async () => (await one(
    "INSERT INTO dossier (ref, entity_id, status, title) VALUES ($1, $2, 'OPEN', $1) RETURNING dossier_id",
    [`F-${tag}-${(files += 1)}`, process.env.TEST_ENTITY_ID],
  )).dossier_id;
  const on = (dossierId, client = c) => orders.create(client, {
    dossierId, customsRegime: "IM4", serviceDirection: "IMPORT", declaredValue: 1000,
    lines: [{ label: "Pump parts", packages: 3, value_amount: 1000 }], actor: person.ops,
  });
  const draft = async () => on(await file());
  const ref = (order) => `transit_order:${order.transit_order_id}`;
  /** The boss presses Approve, and types this password when one is given. */
  async function approve(order, password = null) {
    const { approval_task_id: approvalTaskId } = await waiting(ref(order));
    const req = { body: password ? { proof: { password } } : {}, user: { user_id: person.boss.user_id }, identityDb: (fn) => fn(c) };
    return workflow.actApproval(c, {
      approvalTaskId, action: "approve", actor: { ...person.boss, is_ceo: true }, proof: await signingProof.fromRequest(req),
    });
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    const hash = await require("argon2").hash(PASSWORD);
    const { employee_id: employee } = await one(
      "INSERT INTO employee (full_name, job_title, entity_id) VALUES ($1, 'General Manager', $2) RETURNING employee_id",
      [`Boss ${tag}`, process.env.TEST_ENTITY_ID],
    );
    for (const who of ["ops", "boss", "officer"]) {
      person[who] = await one(
        "INSERT INTO app_user (email, full_name, password_hash, status, employee_id) VALUES ($1, $2, $3, 'ACTIVE', $4) RETURNING user_id",
        [`${who}.${tag}@example.test`, `${who === "boss" ? "Boss" : "Ops"} ${tag}`, hash, who === "boss" ? employee : null],
      );
    }
    await chainOn("transit_order.submitted");
    jest.spyOn(notifications, "notify").mockResolvedValue({ sent: true });
  });

  afterAll(async () => {
    if (!pool) return;
    await c.query("UPDATE workflow SET is_active = false WHERE name = 'Chain transit_order.submitted'");
    c.release();
    await pool.end();
  });

  test("nothing happens until the approver confirms it is them", async () => {
    const order = await draft();
    expect(await orders.submitForApproval(c, { id: order.transit_order_id, actor: person.ops })).toMatchObject({ status: "DRAFT", approval_state: "PENDING" });
    await expect(approve(order)).rejects.toMatchObject({ code: "SIGNING_PROOF_REQUIRED", status: 428 });
    await expect(approve(order, "not it")).rejects.toMatchObject({ code: "SIGNING_PASSWORD_INVALID" });
    expect(await waiting(ref(order))).toBeTruthy();
    expect(await orders.get(c, order.transit_order_id)).toMatchObject({ status: "DRAFT", ref: null, our_signature: null });

    // Its page offers the answer to whoever may give it, and to nobody else (TRO-01).
    const turn = (user) => pendingApprovalFor({ user, tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c) }, ref(order));
    expect(await turn({ ...person.boss, is_ceo: true })).toMatchObject({ may_decide: true, can_override: false });
    expect(await turn({ ...person.ops, is_ceo: true })).toMatchObject({ may_decide: true, can_override: true });
    expect(await turn({ ...person.ops, role_ids: [] })).toMatchObject({ may_decide: false });
    expect(await pendingApprovalFor({ user: person.ops, tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c) }, "transit_order:none")).toBeNull();
  });

  test("one Approve gives the number and the approver's name and job title", async () => {
    const order = await draft();
    await orders.submitForApproval(c, { id: order.transit_order_id, actor: person.ops });
    const out = await approve(order, PASSWORD);
    expect(out.dispatch.result.signed).toBe(true);
    const ready = await orders.get(c, order.transit_order_id);
    expect(ready).toMatchObject({
      status: "ISSUED", approval_state: "APPROVED", awaits_our_signature: false,
      our_signature: { name: `Boss ${tag}`, title: "General Manager" },
    });
    expect(ready.ref).toMatch(/\d/);
    // The signature is on the numbered paper, and covers it as it stands.
    const [seal] = await signatures.listByRef(c, ref(order));
    expect(seal).toMatchObject({ status: "VALID", assurance_level: "AES_PASSWORD", party: "INTERNAL", sign_reason: "REVIEWED_ACCEPTED" });
    const { html } = await templates.documentSheet(c, { docType: "TRANSIT_ORDER", recordId: order.transit_order_id, origin: "https://example.test", language: "en", env: "live" });
    const printed = html.toLowerCase();
    const missing = [ready.ref, `Boss ${tag}`, "General Manager"].filter((t) => !printed.includes(t.toLowerCase()));
    expect(missing).toEqual([]);
  });

  /** "Correct and resend": the client says no, and it comes back under its number. */
  test("refused by the client, it is told, opened, corrected and approved again", async () => {
    const order = await draft();
    const id = order.transit_order_id;
    await orders.submitForApproval(c, { id, actor: person.ops });
    await approve(order, PASSWORD);
    const { ref: number } = await orders.get(c, id);
    // Asked to sign online, and declined, as the signing page writes it.
    const { request_id: requestId } = await one(
      `INSERT INTO signature_request (entity_ref, doc_type, status, content_hash, allowed_presets, created_by)
       VALUES ($1, 'TRANSIT_ORDER', 'SENT', 'h', ARRAY['TYPED'], $2) RETURNING request_id`,
      [ref(order), person.ops.user_id],
    );
    const { party_id: partyId } = await one(
      `INSERT INTO signature_party (request_id, sequence_no, party_kind, source, full_name, email, allowed_presets, status)
       VALUES ($1, 1, 'COUNTERPARTY', 'ON_FILE', 'Awa Test', $2, ARRAY['TYPED'], 'SENT') RETURNING party_id`,
      [requestId, `client.${tag}@example.test`],
    );
    await requests.decline(c, {
      request: await one("SELECT * FROM signature_request WHERE request_id = $1", [requestId]),
      party: await one("SELECT * FROM signature_party WHERE party_id = $1", [partyId]),
      reason: "The declared value is wrong",
    });
    expect((await orders.get(c, id)).client_refusal).toMatchObject({ name: "Awa Test", reason: "The declared value is wrong" });

    // The one who asked is told, once.
    const event = await one("SELECT entity_ref, payload FROM event_log WHERE event_type_key = 'document_signature.declined' AND entity_ref = $1", [ref(order)]);
    notifications.notify.mockClear();
    expect(await declined.run(c, event)).toEqual({ told: 1 });
    expect(await declined.run(c, event)).toEqual({ skipped: "told already" });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify.mock.calls[0][1]).toMatchObject({ userId: person.ops.user_id, eventTypeKey: "transit_order.refused" });

    // Locked. The correction opens it, or it stays as it is: one that is refused leaves our signature on it.
    const correct = (patch, more = {}) => orders.update(c, { id, patch, unlockReason: "The declared value is wrong", actor: person.ops, ...more });
    await expect(orders.update(c, { id, patch: { declared_value: 900 }, actor: person.ops })).rejects.toMatchObject({ code: "LOCKED" });
    await expect(correct({ dossier_id: await file(), declared_value: 900 })).rejects.toMatchObject({ code: "LOCKED", details: { fields: ["dossier_id"] } });
    const untouched = await orders.get(c, id);
    expect(untouched).toMatchObject({ status: "ISSUED", ref: number, dossier_id: order.dossier_id, unlocked_at: null, our_signature: { name: `Boss ${tag}` } });
    expect(Number(untouched.declared_value)).toBe(1000);

    // Opened again: same number, no approval, and our first signature is replaced.
    expect(await correct({ declared_value: 900 }, { lines: [{ label: "Pump parts", packages: 3, value_amount: 900 }] })).toMatchObject({
      status: "DRAFT", ref: number, approval_state: null, our_signature: null, client_refusal: null, unlock_reason: "The declared value is wrong",
    });
    await orders.submitForApproval(c, { id, actor: person.ops });
    await approve(order, PASSWORD);
    const again = await orders.get(c, id);
    expect(again).toMatchObject({ status: "ISSUED", ref: number, client_refusal: null, our_signature: { name: `Boss ${tag}` } });
    expect(Number(again.declared_value)).toBe(900);
    const seals = await signatures.listByRef(c, ref(order));
    expect(seals.filter((s) => s.status === "VALID")).toHaveLength(1);
    expect(seals).toHaveLength(2);

    // Its History tells it in order, newest first, with who and why.
    const story = await paperHistory(c, { prefix: "transit_order", id });
    expect(story.map((h) => h.what)).toEqual([
      "SIGNED_BY_US", "NUMBERED", "APPROVED", "ASKED_APPROVAL", "CHANGED", "UNLOCKED", "CLIENT_REFUSED",
      "SIGNED_BY_US", "NUMBERED", "APPROVED", "ASKED_APPROVAL", "CREATED",
    ]);
    expect(story[0].by).toBe(`Boss ${tag}`);
    expect(story[5]).toMatchObject({ by: `Ops ${tag}`, note: "The declared value is wrong" });
  });

  test("an order with nothing on it is not sent for approval", async () => {
    const order = await orders.create(c, {
      dossierId: await file(), customsRegime: "IM4", serviceDirection: "IMPORT", declaredValue: 1000, actor: person.ops,
    });
    expect(order).toMatchObject({ status: "DRAFT", issue_blockers: ["at least one cargo line with a description"], approval_chain: true });
    await expect(orders.submitForApproval(c, { id: order.transit_order_id, actor: person.ops })).rejects.toMatchObject({ code: "INCOMPLETE" });
  });

  test("signed on paper, it carries the day the client signed", async () => {
    const order = await draft();
    const id = order.transit_order_id;
    await orders.submitForApproval(c, { id, actor: person.ops });
    await approve(order, PASSWORD);
    await c.query("UPDATE transit_order SET issued_at = now() - interval '5 days' WHERE transit_order_id = $1", [id]);
    const { doc_id: scan } = await one(
      "INSERT INTO document_vault (doc_type, entity_ref, storage_path, original_name, status) VALUES ('TRANSIT_ORDER_SIGNED', $1, 'x/signed.pdf', 'signed.pdf', 'VERIFIED') RETURNING doc_id",
      [ref(order)],
    );
    const day = async (ago) => (await one("SELECT to_char((now() AT TIME ZONE 'Africa/Douala')::date - $1::int, 'YYYY-MM-DD') AS d", [ago])).d;
    const sign = (signedAt) => orders.sign(c, { id, signatureVaultId: scan, signedByName: "Awa Test", signedAt, actor: person.ops });
    await expect(sign(await day(-1))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(sign(await day(6))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const threeDaysAgo = await day(3);
    const signed = await sign(threeDaysAgo);
    expect(signed.status).toBe("SIGNED");
    expect(new Date(signed.signed_at).toISOString().slice(0, 10)).toBe(threeDaysAgo);
  });

  /** Owner, 26/12/2026: once the client has signed, no edit, "until we request unlock and probably a new version". */
  test("signed by the client on paper, it is corrected as version 2, and version 1 keeps their scan", async () => {
    const order = await draft();
    const id = order.transit_order_id;
    await orders.submitForApproval(c, { id, actor: person.ops });
    await approve(order, PASSWORD);
    const { ref: number } = await orders.get(c, id);
    const reason = "The port of loading was wrong";
    await expect(orders.correct(c, { id, reason, actor: person.boss })).rejects.toMatchObject({ code: "BAD_STATE" });
    const { doc_id: scan } = await one(
      `INSERT INTO document_vault (entity_ref, doc_type, storage_path, content_hash, status)
       VALUES ($1, 'TRANSIT_ORDER_SIGNED', $2, 'scan', 'VERIFIED') RETURNING doc_id`,
      [ref(order), `documents/scan-${tag}.pdf`],
    );
    await orders.sign(c, { id, signatureVaultId: scan, signedByName: "Awa Test", actor: person.ops });

    // Locked for everybody, and the unlocking of an unsigned order does not open it.
    await expect(orders.update(c, { id, patch: { declared_value: 900 }, actor: person.boss })).rejects.toMatchObject({ code: "LOCKED" });
    await expect(orders.unlock(c, { id, reason, actor: person.boss })).rejects.toMatchObject({ code: "PAPER_SIGNED" });
    // Nor does saving the form with a reason, which only asks for `edit`.
    await expect(orders.update(c, { id, patch: { declared_value: 900 }, unlockReason: reason, actor: person.boss })).rejects.toMatchObject({ code: "PAPER_SIGNED" });
    await expect(orders.correct(c, { id, reason: "  ", actor: person.boss })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    // One move: a correction that is refused leaves the signed order as it was, both signatures on it.
    const lines = [{ label: "Pump parts", packages: 3, value_amount: 900 }];
    await expect(orders.correct(c, { id, reason, patch: { dossier_id: await file() }, lines, actor: person.boss })).rejects.toMatchObject({ code: "LOCKED" });
    const kept = await orders.get(c, id);
    expect(kept).toMatchObject({ status: "SIGNED", ref: number, signature_vault_id: scan, signed_by_name: "Awa Test", our_signature: { name: `Boss ${tag}` }, paper: { version: 1, earlier: [] } });
    expect(Number(kept.declared_value)).toBe(1000);

    // Whoever asked for it and the officer of its file hear that it is open again, and why (TRO-20).
    await c.query("UPDATE dossier SET owner_ops_id = $2 WHERE dossier_id = (SELECT dossier_id FROM transit_order WHERE transit_order_id = $1)", [id, person.officer.user_id]);
    notifications.notify.mockClear();
    const second = await orders.correct(c, { id, reason, patch: { declared_value: 900 }, lines, actor: person.boss });
    const told = notifications.notify.mock.calls.map(([, n]) => n).filter((n) => n.eventTypeKey === "transit_order.unlocked");
    expect(told.map((n) => n.userId).sort()).toEqual([person.ops.user_id, person.officer.user_id].sort());
    for (const n of told) expect(n).toMatchObject({ entityRef: ref(order), about: { actorUserId: person.boss.user_id, note: reason, variant: "team" } });
    expect((await one("SELECT count(*)::int AS n FROM event_log WHERE entity_ref = $1 AND payload->>'reason' = $2 AND event_type_key = 'transit_order.unlocked'", [ref(order), reason])).n).toBe(1);
    expect(Number(second.declared_value)).toBe(900);
    // Saved from a page that was open before that: said, and not written over it.
    await expect(orders.correct(c, { id, reason, patch: { declared_value: 800 }, actor: person.boss })).rejects.toMatchObject({ message: expect.stringMatching(/^Somebody else opened/) });
    expect(second).toMatchObject({
      status: "DRAFT", ref: number, approval_state: null, our_signature: null, client_signature: null,
      signature_vault_id: null, signed_at: null, signed_by_name: null, unlock_reason: reason, unlocked_by_name: `Boss ${tag}`,
      paper: { version: 2, signed: false, locked: false },
    });
    expect(second.paper.earlier).toEqual([expect.objectContaining({ version_no: 1, reason, replaced_by_name: `Boss ${tag}`, doc_id: scan })]);

    // Then approved and signed again like any other, under the same number.
    await orders.submitForApproval(c, { id, actor: person.ops });
    await approve(order, PASSWORD);
    expect(await orders.get(c, id)).toMatchObject({ status: "ISSUED", ref: number, our_signature: { name: `Boss ${tag}` }, paper: { version: 2 } });
    const story = await paperHistory(c, { prefix: "transit_order", id });
    expect(story.map((h) => h.what).slice(4, 7)).toEqual(["CHANGED", "NEW_VERSION", "CLIENT_SIGNED_BY_HAND"]);
    expect(story[5]).toMatchObject({ by: `Boss ${tag}`, note: reason });
  });

  /** Owner, 26/12/2026: "We have 1 transit order per file". */
  test("a file has one order, whoever saves first, until it is cancelled", async () => {
    const mine = await file();
    const colleague = await pool.connect();
    try {
      const saved = await Promise.allSettled([on(mine), on(mine, colleague)]);
      const kept = saved.filter((r) => r.status === "fulfilled").map((r) => r.value);
      expect(kept).toHaveLength(1);
      const { transit_order_id: id } = kept[0];
      expect(saved.find((r) => r.status === "rejected").reason).toMatchObject({
        code: "DUPLICATE_ORDER", details: { existing: { transit_order_id: id, status: "DRAFT" } },
      });
      expect((await orders.prefill(c, { dossier_id: mine })).existing).toMatchObject({ transit_order_id: id });

      // Nor is another file's order moved to it. Its own file is still its own.
      const other = await draft();
      await expect(orders.update(c, { id: other.transit_order_id, patch: { dossier_id: mine }, actor: person.ops }))
        .rejects.toMatchObject({ code: "DUPLICATE_ORDER" });
      await expect(orders.update(c, { id, patch: { dossier_id: mine, instructions: "Fragile" }, actor: person.ops })).resolves.toBeTruthy();

      await orders.cancel(c, { id, reason: "Wrong file", actor: person.ops });
      expect((await orders.prefill(c, { dossier_id: mine })).existing).toBeNull();
      await expect(on(mine)).resolves.toMatchObject({ status: "DRAFT" });
    } finally {
      colleague.release();
    }
  });

  /** The sender's open page re-reads the order the moment it hears: it has to read the approved one (TRO-03). */
  test("the sender's page hears of the approval once it is saved, never before", async () => {
    const order = await draft();
    await orders.submitForApproval(c, { id: order.transit_order_id, actor: person.ops });
    // Only the open tab is told here: nothing is mailed or pushed.
    jest.spyOn(require("../../src/jobs/queue-producer"), "enqueue").mockResolvedValue({});
    jest.spyOn(require("../../src/services/email.service"), "send").mockResolvedValue({});
    jest.spyOn(require("../../src/shared/push/push.service"), "sendToUser").mockResolvedValue({});
    const reads = [];
    jest.spyOn(require("../../src/realtime"), "publishToUser").mockImplementation((_slug, _env, userId, _event, said) => {
      // Another connection, as the page's own request is.
      if (userId === person.ops.user_id) reads.push(pool.query("SELECT status, ot_number FROM live.transit_order WHERE transit_order_id = $1", [said.entity_ref.split(":")[1]]));
    });
    notifications.notify.mockRestore();
    await requestContext.run({ tenant: "test", env: "live" }, () => approve(order, PASSWORD));
    const seen = (await Promise.all(reads)).map((r) => r.rows[0]);
    expect(seen).toEqual([{ status: "ISSUED", ot_number: expect.any(String) }]);
  });
});
