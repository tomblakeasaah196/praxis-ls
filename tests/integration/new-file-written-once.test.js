"use strict";

/**
 * A new file gets its steps once (click test, 1 January 2027: 2 files out of 14
 * had every milestone twice, the second set a quarter of a second after the
 * first). The person's own request and the worker, which answers
 * `dossier.created`, both give a file its chain, each on its own connection.
 * So this runs on two connections and commits, against a real Postgres, and
 * takes its files away at the end.
 *
 * Needs DATABASE_URL and TEST_ENTITY_ID; self-skips otherwise.
 */

const crypto = require("node:crypto");
const { Pool } = require("pg");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const files = require("../../src/modules/operations/operations_file/operations_file.service");
const milestones = require("../../src/modules/operations/milestone/milestone.service");
const worker = require("../../src/orchestration/handlers/dossier-created-instantiate-milestones");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const TEN = Array.from({ length: 10 }, (_, i) => i + 1);

d("a new file is written once, whoever gets there first (real Postgres)", () => {
  let pool;
  let a;
  let b;
  let serviceTypeId;
  let stages;
  const made = [];
  const one = async (sql, params) => (await a.query(sql, params)).rows[0];
  const newFile = async (n, { status = "OPEN", key = "WAREHOUSING" } = {}) => {
    const row = await one(
      `INSERT INTO dossier (ref, entity_id, service_type_id, status, title)
       SELECT $1, $2, service_type_id, $3, $1 FROM service_type WHERE key = $4 RETURNING dossier_id`,
      [`${status === "DRAFT" ? "DRAFT-" : ""}ONCE-${tag}-${n}`, process.env.TEST_ENTITY_ID, status, key],
    );
    made.push(row.dossier_id);
    return row.dossier_id;
  };
  const stepsOf = async (dossierId) => (await a.query("SELECT code FROM milestone_instance WHERE dossier_id = $1 ORDER BY stage_seq", [dossierId])).rows.map((r) => r.code);
  const announced = async (dossierId, key) => (await one(
    "SELECT count(*)::int AS n FROM event_log WHERE entity_ref = $1 AND event_type_key = $2", [`dossier:${dossierId}`, key],
  )).n;
  const codesOf = (results) => results.map((r) => (r.status === "fulfilled" ? "made" : r.reason.code || r.reason.message)).sort();

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, options: "-c search_path=live,public" });
    [a, b] = [await pool.connect(), await pool.connect()];
    for (const c of [a, b]) await c.query("SET search_path = live, public");
    serviceTypeId = (await one("SELECT service_type_id FROM service_type WHERE key = 'WAREHOUSING'")).service_type_id;
    stages = (await a.query(
      `SELECT s.code FROM milestone_template_stage s JOIN milestone_template t USING (milestone_template_id)
        WHERE t.service_type_id = $1 AND t.is_active ORDER BY s.stage_seq`, [serviceTypeId],
    )).rows.map((r) => r.code);
  }, 60000);
  afterAll(async () => {
    if (!pool) return;
    await a.query("DELETE FROM milestone_instance WHERE dossier_id = ANY($1)", [made]);
    await a.query("DELETE FROM dossier WHERE dossier_id = ANY($1)", [made]);
    a.release();
    b.release();
    await pool.end();
  });

  test.each(TEN)("two at once give file %i one chain, and the second is told it has one", async (n) => {
    const dossierId = await newFile(n);
    const results = await Promise.allSettled([a, b].map((c) => milestones.instantiate(c, { dossierId, serviceTypeId, actor: {} })));
    expect(codesOf(results)).toEqual(["ALREADY_INSTANTIATED", "made"]);
    expect(results.find((r) => r.status === "rejected").reason.status).toBe(409);
    expect(await stepsOf(dossierId)).toEqual(stages);
    expect(await announced(dossierId, "milestone.instantiated")).toBe(1);
  });

  test("the worker takes it as done, without an error, when the request was first", async () => {
    const dossierId = await newFile("worker");
    const [, second] = await Promise.all([
      milestones.instantiate(a, { dossierId, serviceTypeId, actor: {} }),
      worker.run(b, { entity_ref: `dossier:${dossierId}` }),
    ].map((p) => p.catch((err) => err)));
    expect([{ skipped: "ALREADY_INSTANTIATED" }, { instantiated: stages.length }]).toContainEqual(second);
    expect(await stepsOf(dossierId)).toEqual(stages);
  });

  test("a draft opened twice at once keeps one reference and is announced once", async () => {
    const dossierId = await newFile("draft", { status: "DRAFT", key: "BUSINESS_REPRESENTATION" });
    const data = { details: { mandate_start: "2027-01-04", scope_summary: "One year" } };
    const results = await Promise.allSettled([a, b].map((c) => files.promote(c, { id: dossierId, data, actor: {} })));
    expect(codesOf(results)).toEqual(["NOT_A_DRAFT", "made"]);
    const { ref, status } = await one("SELECT ref, status FROM dossier WHERE dossier_id = $1", [dossierId]);
    expect({ ref, status }).toEqual({ ref: results.find((r) => r.status === "fulfilled").value.ref, status: "OPEN" });
    expect(await announced(dossierId, "dossier.created")).toBe(1);
    expect(await announced(dossierId, "milestone.instantiated")).toBe(1);
  });
});
