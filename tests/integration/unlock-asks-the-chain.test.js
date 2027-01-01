"use strict";

/**
 * A request to unlock a costing or a purchase order is asked of the people who
 * approve that paper (CST-17), against a REAL Postgres.
 *
 * It went to every holder of the approve right, who may never have seen the
 * paper. Pinned here:
 *
 *   - the steps of the chain that apply to its amount are asked, and nobody else;
 *   - with no chain, the approvers are, and with none of those, the CEO;
 *   - whoever asked is never asked to decide;
 *   - whoever the chain names passes the route's check without the approver's
 *     authority, for that request and not for their own;
 *   - the 24-hour reminder goes to the same people;
 *   - whoever approved a transit order or a delivery note hears it was unlocked.
 *
 * Everything runs in one transaction that is rolled back. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("an unlock request goes to the approval chain (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  const WHY = "The carrier changed its rate";

  let pool;
  let raw;
  let c;
  let costings;
  const unlocks = require("../../src/services/workflow/unlock-deciders");
  const reminders = require("../../src/services/workflow/approval-reminders");
  const notifyApprovals = require("../../src/services/workflow/notify-approvals");
  const who = {};
  const roles = {};

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const ref = (id) => `costing:${id}`;

  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** A role of the company's own, with the rights it holds on one module. */
  async function role(name, { approve = null } = {}) {
    const { role_id: id } = await one("INSERT INTO role (code, name) VALUES ($1, $2) RETURNING role_id", [`${name}_${tag}`.toUpperCase(), `${name} ${tag}`]);
    for (const moduleKey of approve || []) {
      await c.query("INSERT INTO permission (role_id, module_key, can_read, can_approve) VALUES ($1, $2, true, true)", [id, moduleKey]);
    }
    roles[name] = id;
    return id;
  }
  async function person(name, { role: held = null, authority = null } = {}) {
    const { user_id: id } = await one(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
      [`${name}.${tag}@example.test`, `${name} ${tag}`],
    );
    if (held) await c.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [id, held]);
    if (authority) {
      await c.query("INSERT INTO user_capability (user_id, capability_id, document_type) SELECT $1, capability_id, 'ALL' FROM capability WHERE code = $2", [id, authority]);
    }
    who[name] = id;
    return id;
  }

  /** A chain on this event: one step for each role, from `min` francs up when it says so. */
  async function chain(eventKey, steps) {
    await c.query("UPDATE event_type SET is_approvable = true, approval_needed = NULL WHERE key = $1", [eventKey]);
    const { workflow_id: id } = await one(
      "INSERT INTO workflow (event_type_id, name, is_active) SELECT event_type_id, 'Chain ' || key, true FROM event_type WHERE key = $1 RETURNING workflow_id",
      [eventKey],
    );
    for (const [i, s] of steps.entries()) {
      await c.query(
        "INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id, min_amount_xaf) VALUES ($1, $2, $3, $4, $5)",
        [id, i + 1, s.kind || "APPROVE", s.role, s.min || null],
      );
    }
  }

  /** An approved costing of this amount, on an operations file, that `asker` asks to unlock. */
  async function askedToUnlock({ amount = 500000, asker = who.officer } = {}) {
    const { dossier_id: file } = await one(
      `INSERT INTO dossier (ref, client_id, entity_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id`,
      [`OPS-${tag}-${Math.random().toString(36).slice(2, 7)}`, who.client, ENTITY],
    );
    const { costing_id: id } = await costings.createDraft(c, {
      data: { dossier_id: file, lines: [{ label: "Haulage", qty: 1, unit_cost: amount, is_disbursement: false }] }, actor: { user_id: who.officer },
    });
    await c.query("UPDATE costing SET status = 'APPROVED_LOCKED', doc_number = $2 WHERE costing_id = $1", [id, `CST-${tag}-${id.slice(0, 4)}`]);
    await costings.unlockTransition(c, { id, action: "REQUEST_UNLOCK", reason: WHY, actor: { user_id: asker } });
    return id;
  }
  const told = async (entityRef, eventKey = "approval.pending") =>
    (await c.query("SELECT user_id, title, body, link_url FROM notification WHERE entity_ref = $1 AND event_type_key = $2", [entityRef, eventKey])).rows;
  const names = (rows) => rows.map((r) => Object.keys(who).find((k) => who[k] === r.user_id) || "somebody else").sort();
  /** As the unlock route asks it, for somebody with these roles. */
  const passes = (id, name, held = []) => unlocks.decidesByChain(c, {
    entityRef: ref(id), actor: { user_id: who[name], role_ids: held, scope_ids: [], capabilities: [] },
  });

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    costings = require("../../src/modules/costing/costing/costing.service");
    // Only the people of this test: nobody else of the tenant answers for them.
    await raw.query("UPDATE workflow SET is_active = false");
    await raw.query("UPDATE permission SET can_approve = false");

    await role("finance", { approve: ["MOD-46", "MOD-60"] });
    await role("direction", { approve: ["MOD-46", "MOD-60"] });
    await role("operations");
    await role("approvers", { approve: ["MOD-46", "MOD-60"] });
    await person("officer", { role: roles.operations });
    await person("accountant", { role: roles.finance });
    await person("director", { role: roles.direction });
    await person("approver", { role: roles.approvers, authority: "APPROVER" });
    await person("reader", { role: roles.approvers });
    who.client = (await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Client ${tag}`])).client_id;
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("the steps that apply to its amount are asked, and nobody else", () => isolated(async () => {
    await chain("costing.submitted", [{ role: roles.finance, kind: "VALIDATE" }, { role: roles.direction, min: 1000000 }]);

    const small = await askedToUnlock({ amount: 500000 });
    const alerts = await told(ref(small));
    expect(names(alerts)).toEqual(["accountant"]);
    // From the alert to the costing, where Grant and Refuse are.
    expect(alerts[0].link_url).toBe(`/costing/costing/${small}`);
    expect(alerts[0].body).toMatch(/^Costing unlock request: Costing CST-/);

    const large = await askedToUnlock({ amount: 5000000 });
    expect(names(await told(ref(large)))).toEqual(["accountant", "director"]);
  }));

  test("with no chain the approvers are asked, those who can answer it", () => isolated(async () => {
    const id = await askedToUnlock();
    // The reader holds the approve right and not the approver's authority, which the route asks for.
    expect(names(await told(ref(id)))).toEqual(["approver"]);
  }));

  test("with nobody to approve it, the CEO is asked", () => isolated(async () => {
    await c.query("DELETE FROM user_capability");
    const { role_id: ceo } = await one("SELECT role_id FROM role WHERE code = 'CEO'");
    await person("boss", { role: ceo });
    const alerts = names(await told(ref(await askedToUnlock())));
    expect(alerts).toContain("boss");
    expect(alerts).not.toContain("reader");
  }));

  test("whoever asked is not asked to decide: the next group is", () => isolated(async () => {
    await chain("costing.submitted", [{ role: roles.finance }]);
    expect(names(await told(ref(await askedToUnlock({ asker: who.accountant }))))).toEqual(["approver"]);
  }));

  test("whoever the chain names may grant it, without the approver's authority", () => isolated(async () => {
    await chain("costing.submitted", [{ role: roles.finance }, { role: roles.direction, min: 1000000 }]);
    const id = await askedToUnlock();
    expect(await passes(id, "accountant", [roles.finance])).toBe(true);
    // Not of this chain, or of a step above this amount.
    expect(await passes(id, "reader", [roles.approvers])).toBe(false);
    expect(await passes(id, "director", [roles.direction])).toBe(false);

    const own = await askedToUnlock({ asker: who.accountant });
    expect(await passes(own, "accountant", [roles.finance])).toBe(false);

    // Granted, nothing waits any more, so the chain opens nothing.
    await costings.unlockTransition(c, { id, action: "UNLOCK", actor: { user_id: who.accountant } });
    expect(await passes(id, "accountant", [roles.finance])).toBe(false);
    expect(names(await told(ref(id), "approval.approved"))).toEqual(["officer"]);
  }));

  test("a day later the same people are reminded", () => isolated(async () => {
    await chain("costing.submitted", [{ role: roles.finance }]);
    await c.query("UPDATE approval_task SET status = 'CANCELLED' WHERE status = 'PENDING'");
    const id = await askedToUnlock();
    await c.query("UPDATE approval_task SET created_at = now() - interval '25 hours' WHERE entity_ref = $1", [ref(id)]);
    await reminders.sweep(c);
    expect(names(await told(ref(id), "approval.reminder"))).toEqual(["accountant"]);
  }));

  test("a purchase order's request goes to its own chain", () => isolated(async () => {
    await chain("po.issued", [{ role: roles.direction }]);
    const entityRef = `purchase_order:${(await one("SELECT gen_random_uuid() AS id")).id}`;
    expect(await unlocks.decidersOf(c, { entityRef, amountXaf: 100, except: who.officer })).toEqual([who.director]);
  }));

  test("whoever approved a transit order or a delivery note hears that it was unlocked, and why", () => isolated(async () => {
    for (const [prefix, noun] of [["transit_order", "Transit order"], ["delivery_note", "Delivery note"]]) {
      const entityRef = `${prefix}:${(await one("SELECT gen_random_uuid() AS id")).id}`;
      const reopen = (actorUserId) => notifyApprovals.onReopened(c, { entityRef, eventKey: `${prefix}.unlocked`, actorUserId, reason: "The declared value is wrong" });
      expect(await reopen(who.officer)).toBe(0); // approved by nobody
      for (const [person_, ago] of [["accountant", 3], ["director", 1]]) {
        await c.query(
          "INSERT INTO approval_task (entity_ref, status, acted_by, acted_at) VALUES ($1, 'APPROVED', $2, now() - make_interval(hours => $3))",
          [entityRef, who[person_], ago],
        );
      }
      expect(await reopen(who.director)).toBe(0); // their own unlocking
      expect(await reopen(who.officer)).toBe(1);
      const alerts = await told(entityRef, `${prefix}.unlocked`);
      expect(names(alerts)).toEqual(["director"]);
      expect(alerts[0]).toMatchObject({ title: `${noun} unlocked`, body: expect.stringContaining("Reason: The declared value is wrong.") });
    }
  }));

  test("whoever asked for it, whoever sent it and the officer of its file hear it too, each once (TRO-20)", () => isolated(async () => {
    await person("sender", { role: roles.operations });
    await person("asker", { role: roles.operations });
    await person("gone", { role: roles.operations });
    await c.query("UPDATE app_user SET status = 'SUSPENDED' WHERE user_id = $1", [who.gone]);
    const { dossier_id: file } = await one(
      "INSERT INTO dossier (ref, client_id, entity_id, status, owner_ops_id) VALUES ($1, $2, $3, 'OPEN', $4) RETURNING dossier_id",
      [`OPS-${tag}-TRO20`, who.client, ENTITY, who.officer],
    );
    for (const [prefix, noun] of [["transit_order", "Transit order"], ["delivery_note", "Delivery note"]]) {
      const { id } = await one(`INSERT INTO ${prefix} (dossier_id, entity_id) VALUES ($1, $2) RETURNING ${prefix}_id AS id`, [file, ENTITY]);
      const entityRef = `${prefix}:${id}`;
      await c.query(
        "INSERT INTO approval_task (entity_ref, status, requested_by, acted_by, acted_at, created_at) VALUES ($1, 'APPROVED', $2, $4, now(), now() - interval '2 days'), ($1, 'APPROVED', $3, $4, now(), now() - interval '1 day')",
        [entityRef, who.gone, who.asker, who.director],
      );
      const reopen = (actorUserId, sentBy) => notifyApprovals.onReopened(c, { entityRef, eventKey: `${prefix}.unlocked`, actorUserId, reason: "The declared value is wrong", sentBy });
      expect(await reopen(who.accountant, who.sender)).toBe(4);
      const alerts = await told(entityRef, `${prefix}.unlocked`);
      expect(names(alerts)).toEqual(["asker", "director", "officer", "sender"]);
      // Only the one who approved it reads that they did.
      for (const a of alerts) {
        expect(a.title).toBe(`${noun} unlocked`);
        expect(a.body).toMatch(a.user_id === who.director ? /to be changed, after your approval\. Reason: / : /to be changed\. Reason: The declared value is wrong\./);
      }
      // Nobody twice, and nobody of their own unlocking: the officer sent it, and opens it.
      await c.query("DELETE FROM notification WHERE entity_ref = $1", [entityRef]);
      expect(await reopen(who.officer, who.officer)).toBe(2);
      expect(names(await told(entityRef, `${prefix}.unlocked`))).toEqual(["asker", "director"]);
    }
  }));
});
