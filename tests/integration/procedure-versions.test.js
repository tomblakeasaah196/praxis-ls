"use strict";

/**
 * A new version of a procedure keeps the old one with its PDF, carries its
 * words, and takes the house rules and open onboarding tasks with it (15722).
 *
 * Everything runs in a rolled-back transaction. Runs only with DATABASE_URL
 * pointing at a provisioned tenant; self-skips otherwise.
 */
const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("the versions of a procedure", () => {
  let pool;
  let c;
  const sops = require("../../src/modules/hr/sop_onboarding/sop_onboarding.service");
  const actor = { user_id: null };
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
  });
  beforeEach(() => c.query("BEGIN"));
  afterEach(() => c.query("ROLLBACK"));
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });

  const first = () =>
    sops.create(c, { data: { title: "ZZ Gate Checks", body_md: "## Procedure\nStop the truck.", scope: "COMPANY", effective_on: "2026-01-01" }, actor });

  test("starts with the same words, and the one before is archived as it was", async () => {
    const v1 = await first();
    await c.query("UPDATE sop_document SET pdf_rendered_at = now() WHERE sop_document_id = $1", [v1.sop_document_id]);
    const v2 = await sops.newVersion(c, { id: v1.sop_document_id, data: { effective_on: "2026-12-22" }, actor });
    expect(v2).toMatchObject({ version_no: 2, is_active: true, body_md: v1.body_md, pdf_vault_id: null, pdf_rendered_at: null });
    expect(v2.versions.map((v) => [v.version_no, v.is_active])).toEqual([[2, true], [1, false]]);
    const old = await sops.get(c, v1.sop_document_id);
    expect(old).toMatchObject({ is_active: false, body_md: v1.body_md });
    expect(old.pdf_rendered_at).not.toBeNull();
  });

  test("a procedure is one line of the register and one procedure in the figures", async () => {
    const before = await sops.summary(c);
    const v1 = await first();
    const v2 = await sops.newVersion(c, { id: v1.sop_document_id, actor });
    const rows = await sops.list(c, { q: "ZZ Gate Checks" });
    expect(rows.map((r) => r.sop_document_id)).toEqual([v2.sop_document_id]);
    const after = await sops.summary(c);
    expect([after.total - before.total, after.active - before.active]).toEqual([1, 1]);
    await sops.archive(c, { id: v2.sop_document_id, actor });
    expect((await sops.list(c, { q: "ZZ Gate Checks" })).map((r) => r.version_no)).toEqual([2]);
  });

  test("the house rule and the open tasks follow, a ticked task does not", async () => {
    const v1 = await first();
    const id = v1.sop_document_id;
    const rule = await one("INSERT INTO hr_rule (code, name, kind, sop_document_id) VALUES ('ZZ_GATE', 'ZZ gate', 'CONDUCT', $1) RETURNING hr_rule_id", [id]);
    const list = await one("INSERT INTO onboarding_checklist (status) VALUES ('OPEN') RETURNING onboarding_checklist_id");
    const task = async (label, done) =>
      (await one("INSERT INTO onboarding_item (onboarding_checklist_id, label, is_done, sop_document_id) VALUES ($1, $2, $3, $4) RETURNING onboarding_item_id",
        [list.onboarding_checklist_id, label, done, id])).onboarding_item_id;
    const todo = await task("Read it", false);
    const ticked = await task("Was read", true);
    const v2 = await sops.newVersion(c, { id, actor });
    const of = async (item) => (await one("SELECT sop_document_id FROM onboarding_item WHERE onboarding_item_id = $1", [item])).sop_document_id;
    expect((await one("SELECT sop_document_id FROM hr_rule WHERE hr_rule_id = $1", [rule.hr_rule_id])).sop_document_id).toBe(v2.sop_document_id);
    expect([await of(todo), await of(ticked)]).toEqual([v2.sop_document_id, id]);
  });

  test("only the version in force is replaced, and two are never in force together", async () => {
    const v1 = await first();
    const v2 = await sops.newVersion(c, { id: v1.sop_document_id, actor });
    await expect(sops.newVersion(c, { id: v1.sop_document_id, actor })).rejects.toMatchObject({ code: "PROCEDURE_NOT_IN_FORCE", status: 409 });
    await expect(sops.update(c, { id: v1.sop_document_id, patch: { is_active: true }, actor })).rejects.toMatchObject({ code: "PROCEDURE_HAS_VERSION_IN_FORCE", status: 409 });
    await sops.archive(c, { id: v2.sop_document_id, actor });
    expect(await sops.update(c, { id: v1.sop_document_id, patch: { is_active: true }, actor })).toMatchObject({ is_active: true });
    // The number goes on from the highest one ever used.
    expect(await sops.newVersion(c, { id: v1.sop_document_id, actor })).toMatchObject({ version_no: 3 });
  });
});
