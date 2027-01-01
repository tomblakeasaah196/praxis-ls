"use strict";

/**
 * Two people decide one purchase order, or one purchase request, at the same
 * moment (1 January 2027). Each read where it stood before anything held it, so
 * both approvals went through, each took a number, and the first was lost. It
 * is held now: they take turns, and the second is told that it is decided.
 *
 * This runs on two connections and commits, against a real Postgres, and takes
 * what it made away at the end.
 *
 * Needs DATABASE_URL and TEST_ENTITY_ID; self-skips otherwise.
 */

const crypto = require("node:crypto");
const { Pool } = require("pg");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const orders = require("../../src/modules/procurement/purchase_order/purchase_order.service");
const requests = require("../../src/modules/procurement/purchase_request/purchase_request.service");
const approverSigns = require("../../src/modules/vault/document_signature/approver-signs");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const YEAR = new Date().getFullYear();
const ENTITY = process.env.TEST_ENTITY_ID;
const actor = {};

/** The two papers, by what each calls its steps. */
const PAPERS = [
  ["purchase order", {
    table: "purchase_order", pk: "po_id", module: "MOD-60", waits: "ISSUED_LOCKED", approved: "APPROVED_LOCKED",
    write: async (c, supplierId) => (await orders.createDraft(c, { supplierId, currency: "XAF", noRequestReason: "URGENT", adv_paid: 0, air_rate: 0, items: [{ label: `Tyres ${tag}`, qty: 2, unit_price: 50000 }], actor })).po_id,
    move: (c, id, to, reason) => orders.transition(c, { poId: id, to, reason, entityId: ENTITY, actor }),
  }],
  ["purchase request", {
    table: "purchase_request", pk: "pr_id", module: "MOD-62", waits: "SUBMITTED", approved: "APPROVED",
    write: async (c) => (await requests.createDraft(c, { justification: `Paper ${tag}`, actor })).pr_id,
    move: (c, id, to, reason) => requests.transition(c, { id, to, reason, entityId: ENTITY, actor }),
  }],
];

d.each(PAPERS)("a %s decided by two people at once (real Postgres)", (_name, paper) => {
  let pool;
  let a;
  let b;
  let supplierId = null;
  let chains = [];
  const made = [];
  const one = async (sql, params) => (await a.query(sql, params)).rows[0];
  const stands = (id) => one(`SELECT status, doc_number AS number FROM ${paper.table} WHERE ${paper.pk} = $1`, [id]);
  const lastNumber = async () => Number((await one("SELECT seq FROM doc_sequence WHERE module_key = $1 AND year = $2 AND entity_id = $3", [paper.module, YEAR, ENTITY]))?.seq || 0);
  const told = async (id, event) => (await one("SELECT count(*)::int AS n FROM event_log WHERE entity_ref = $1 AND event_type_key = $2", [`${paper.table}:${id}`, `${paper.table}.${event.toLowerCase()}`])).n;
  const codesOf = (results) => results.map((r) => (r.status === "fulfilled" ? "done" : r.reason.code || r.reason.message)).sort();
  async function waiting() {
    const id = await paper.write(a, supplierId);
    made.push(id);
    await paper.move(a, id, paper.waits);
    return id;
  }

  beforeAll(async () => {
    // Approving is signing; that has its own suite (approver-signs).
    jest.spyOn(approverSigns, "confirm").mockResolvedValue(null);
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, options: "-c search_path=live,public" });
    [a, b] = [await pool.connect(), await pool.connect()];
    for (const c of [a, b]) await c.query("SET search_path = live, public");
    // With no approval chain, whoever may approve decides on the paper itself.
    chains = (await a.query("UPDATE workflow SET is_active = false WHERE is_active RETURNING workflow_id")).rows.map((r) => r.workflow_id);
    supplierId = (await one(
      "INSERT INTO supplier_master (name, registration_status, verification_status, avl_status) VALUES ($1, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id", [`Example Supplies ${tag}`],
    )).supplier_id;
  }, 60000);
  afterAll(async () => {
    jest.restoreAllMocks();
    if (!pool) return;
    await a.query("UPDATE workflow SET is_active = true WHERE workflow_id = ANY($1)", [chains]);
    const refs = made.map((id) => `${paper.table}:${id}`);
    await a.query("DELETE FROM approval_task WHERE entity_ref = ANY($1)", [refs]);
    await a.query("DELETE FROM document_vault WHERE entity_ref = ANY($1)", [refs]);
    await a.query(`DELETE FROM ${paper.table} WHERE ${paper.pk} = ANY($1)`, [made]);
    await a.query("DELETE FROM supplier_master WHERE supplier_id = $1", [supplierId]);
    a.release();
    b.release();
    await pool.end();
  });

  test.each([1, 2, 3, 4, 5])("two approvals give it one number, and the second is told (%i)", async () => {
    const id = await waiting();
    const before = await lastNumber();
    const results = await Promise.allSettled([a, b].map((c) => paper.move(c, id, paper.approved)));
    expect(codesOf(results)).toEqual(["BAD_STATE", "done"]);
    const { status, number } = await stands(id);
    expect(status).toBe(paper.approved);
    expect(number).toBe(results.find((r) => r.status === "fulfilled").value.doc_number);
    // No number was taken and lost.
    expect(await lastNumber()).toBe(before + 1);
    expect(await told(id, paper.approved)).toBe(1);
  });

  test.each([1, 2, 3, 4, 5])("an approval and a refusal: the first one stands (%i)", async () => {
    const id = await waiting();
    const before = await lastNumber();
    const results = await Promise.allSettled([paper.move(a, id, paper.approved), paper.move(b, id, "DRAFT", "Too many")]);
    expect(codesOf(results)).toEqual(["BAD_STATE", "done"]);
    const approved = results[0].status === "fulfilled";
    const { status, number } = await stands(id);
    expect(status).toBe(approved ? paper.approved : "DRAFT");
    expect(Boolean(number)).toBe(approved);
    expect(await lastNumber()).toBe(before + (approved ? 1 : 0));
  });
});
