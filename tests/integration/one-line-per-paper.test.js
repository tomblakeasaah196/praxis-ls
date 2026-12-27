"use strict";

/**
 * Two lines of the document list that are one paper become one (PPL-07), against
 * a real schema: the run a company gets after its owner has read what it will do.
 *
 *   - counting writes nothing, and says exactly what applying does;
 *   - a client who gave the paper under the other name stops being asked for it;
 *   - asked twice on the portal is asked once, and an answer already sent is kept;
 *   - with a paper on each line, the valid one is the one that counts;
 *   - suppliers keep a line of their own when only clients' papers join;
 *   - emails, the online form and the Trash name the line that stays;
 *   - the ledger holds what moved, and a second run finds nothing to do.
 *
 * The run opens and commits its own transaction, so what this suite makes is
 * deleted at the end. Runs only with DATABASE_URL pointing at a provisioned
 * tenant (search_path = the tenant schema); self-skips otherwise, like every
 * suite in this directory.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("one paper, one line of the document list", () => {
  let pool;
  let c;
  const { run, planJoins } = require("../../src/modules/master/party_document_type/party_document_type.join");
  const compliance = require("../../src/modules/master/compliance/compliance.service");
  const applications = require("../../src/modules/master/client_application/client_application.repo");
  const stamp = String(Date.now()).slice(-7);
  const id = {};
  const type = {};
  const made = { vault: [] };

  const rowsOf = async (sql, params) => (await c.query(sql, params)).rows;
  const one = async (sql, params) => (await rowsOf(sql, params))[0];
  const pairs = [[`OUR_ACF_${stamp}`, "FISCAL_COMPLIANCE"], [`OUR_CV_${stamp}`, "EMP_CV"]];

  const line = async (key, code, name, appliesTo) => {
    type[key] = (await one("INSERT INTO party_document_type (code, name, applies_to) VALUES ($1, $2, $3) RETURNING document_type_id", [code, name, appliesTo])).document_type_id;
  };
  const client = async (key) => {
    id[key] = (await one("INSERT INTO client_master (name, legal_name, country_code) VALUES ($1, $1, 'CM') RETURNING client_id", [`Joining ${key} ${stamp}`])).client_id;
  };
  const paper = async (key, typeId, over = {}) => (await one(
    `INSERT INTO client_document (client_id, document_type_id, verification_status, rejection_reason, expires_on, scan_status, created_at)
     VALUES ($1, $2, $3, $4, current_date + $5::int, 'SCANNED', now() - ($6 || ' days')::interval) RETURNING document_id`,
    [id[key], typeId, over.status || "VERIFIED", over.status === "REJECTED" ? "Unreadable" : null, over.days ?? 200, String(over.age ?? 10)],
  )).document_id;
  const ask = (key, typeId, status, source = "RULE") => c.query(
    "INSERT INTO client_request (client_id, source, kind, party_document_type_id, status) VALUES ($1, $2, 'DOCUMENT', $3, $4)", [id[key], source, typeId, status],
  );
  const asked = async (key) => (await rowsOf(
    `SELECT CASE party_document_type_id WHEN $2 THEN 'kept' WHEN $3 THEN 'other' END AS line, status FROM client_request WHERE client_id = $1 ORDER BY 1, 2`, [id[key], type.acf, type.ours],
  )).map((r) => `${r.line} ${r.status}`);
  const missing = async (key) => (await rowsOf(
    "SELECT message FROM compliance_flag WHERE entity_ref = $1 AND resolved_at IS NULL AND rule_key = 'party.doc_missing' ORDER BY message", [`client:${id[key]}`],
  )).map((r) => r.message).filter((m) => /compliance/i.test(m));
  /** Everything the run may write to, read inside the database, so that no setting of the driver shows as a change. */
  const photo = async () => ({
    types: await rowsOf("SELECT to_jsonb(t) AS row FROM party_document_type t ORDER BY document_type_id"),
    papers: await rowsOf("SELECT to_jsonb(d) AS row FROM client_document d WHERE document_type_id = ANY($1) ORDER BY document_id", [[type.acf, type.ours]]),
    asked: await rowsOf("SELECT to_jsonb(r) AS row FROM client_request r WHERE party_document_type_id = ANY($1) ORDER BY client_request_id", [[type.acf, type.ours]]),
    flags: await rowsOf("SELECT to_jsonb(f) AS row FROM compliance_flag f ORDER BY flag_id"),
    form: await rowsOf("SELECT to_jsonb(a) AS row FROM client_application_form a ORDER BY entity_id"),
    ledger: await rowsOf("SELECT count(*)::int AS n FROM immutable_ledger"),
  });

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    type.acf = (await one("SELECT document_type_id FROM party_document_type WHERE code = 'FISCAL_COMPLIANCE'")).document_type_id;
    type.cv = (await one("SELECT document_type_id FROM party_document_type WHERE code = 'EMP_CV'")).document_type_id;
    // Written straight into the table: the list itself refuses them now.
    await line("ours", `OUR_ACF_${stamp}`, "Tax Compliance Certification", "BOTH");
    await line("resume", `OUR_CV_${stamp}`, "CV", "EMPLOYEE");
    await c.query("UPDATE party_document_type SET is_required = true WHERE document_type_id = $1", [type.ours]);

    for (const key of ["gave", "twice", "answered", "each", "excused"]) await client(key);
    await paper("gave", type.ours);
    await ask("gave", type.acf, "OPEN");
    await ask("twice", type.acf, "OPEN");
    await ask("twice", type.ours, "OPEN");
    await ask("answered", type.acf, "OPEN");
    await ask("answered", type.ours, "SUBMITTED");
    id.valid = await paper("each", type.acf, { age: 30 });
    id.refused = await paper("each", type.ours, { status: "REJECTED", age: 1 });
    await c.query("INSERT INTO compliance_waiver (entity_ref, rule_key, document_type_id, reason) VALUES ($1, 'party.doc_missing', $2, 'Has the other one')", [`client:${id.excused}`, type.ours]);
    for (const key of ["gave", "twice", "answered", "each", "excused"]) await compliance.sync(c, { kind: "client", partyId: id[key] });

    made.supplier = (await one("INSERT INTO supplier_master (name) VALUES ($1) RETURNING supplier_id", [`Joining supplier ${stamp}`])).supplier_id;
    await c.query("INSERT INTO supplier_document (supplier_id, document_type_id) VALUES ($1, $2)", [made.supplier, type.ours]);

    made.employee = (await one("INSERT INTO employee (full_name, hired_on) VALUES ($1, '2020-01-01') RETURNING employee_id", [`Joining ${stamp}`])).employee_id;
    for (const [typeId, status] of [[type.cv, "OPEN"], [type.resume, "SUBMITTED"]]) {
      await c.query("INSERT INTO employee_document_request (employee_id, document_type_id, status) VALUES ($1, $2, $3)", [made.employee, typeId, status]);
    }

    await c.query(
      "INSERT INTO compliance_doc_request (entity_ref, party_kind, party_id, document_type_ids) VALUES ($1, 'client', $2, $3), ($1, 'client', $2, $4)",
      [`client:${id.twice}`, id.twice, [type.acf, type.ours], [type.ours]],
    );
    made.vault.push((await one(
      `INSERT INTO document_vault (doc_type, storage_path, content_hash, status, trashed_at, trash_payload)
       VALUES ('CLIENT_DOCUMENT', $1, $2, 'VERIFIED', now(), $3::jsonb) RETURNING doc_id`,
      [`test/joining/${stamp}.pdf`, "b".repeat(64), JSON.stringify({ kind: "client", party_id: id.gave, row: { document_type_id: type.ours } })],
    )).doc_id);

    // The sample company's own form, put back at the end.
    made.entity = (await one("SELECT entity_id FROM corporate_entity ORDER BY created_at LIMIT 1")).entity_id;
    made.form = await one("SELECT layout, layout_version FROM client_application_form WHERE entity_id = $1", [made.entity]);
    await c.query(
      `INSERT INTO client_application_form (entity_id, layout, link_token) VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (entity_id) DO UPDATE SET layout = EXCLUDED.layout, layout_version = 1`,
      [made.entity, JSON.stringify({ documents: [{ key: "TAX_COMPLIANCE" }, { key: "D_JOINING", type_id: type.ours, label: { fr: "Certificat fiscal" } }] }), `joining_${stamp}`.padEnd(32, "x")],
    );
  });

  afterAll(async () => {
    if (!c) return;
    const clients = ["gave", "twice", "answered", "each", "excused"].map((k) => id[k]).filter(Boolean);
    const refs = clients.map((x) => `client:${x}`).concat(`employee:${made.employee}`);
    await c.query("DELETE FROM compliance_doc_request WHERE entity_ref = ANY($1)", [refs]);
    await c.query("DELETE FROM compliance_waiver WHERE entity_ref = ANY($1)", [refs]);
    await c.query("DELETE FROM compliance_flag WHERE entity_ref = ANY($1)", [refs]);
    await c.query("DELETE FROM client_request WHERE client_id = ANY($1)", [clients]);
    await c.query("DELETE FROM client_master WHERE client_id = ANY($1)", [clients]);
    if (made.supplier) await c.query("DELETE FROM supplier_master WHERE supplier_id = $1", [made.supplier]);
    if (made.employee) await c.query("DELETE FROM employee WHERE employee_id = $1", [made.employee]);
    await c.query("DELETE FROM document_vault WHERE doc_id = ANY($1)", [made.vault]);
    if (made.form) await c.query("UPDATE client_application_form SET layout = $2::jsonb, layout_version = $3 WHERE entity_id = $1", [made.entity, JSON.stringify(made.form.layout), made.form.layout_version]);
    else if (made.entity) await c.query("DELETE FROM client_application_form WHERE entity_id = $1", [made.entity]);
    await c.query("DELETE FROM party_document_type WHERE document_type_id = ANY($1)", [[type.ours, type.resume].filter(Boolean)]);
    c.release();
    await pool.end();
  });

  test("the lists Praxis ships hold no paper twice", async () => {
    const shipped = await rowsOf("SELECT * FROM party_document_type WHERE is_system OR code IN ('FISCAL_COMPLIANCE', 'OTHER')");
    expect(shipped.length).toBeGreaterThan(40);
    expect(planJoins(shipped).map((j) => [j.off.code, j.kept.code])).toEqual([]);
  });

  test("before: who gave the paper under the other name is counted as missing it", async () => {
    expect(await missing("gave")).toEqual(["Missing Tax Compliance Certificate (ACF)"]);
    expect(await missing("twice")).toEqual(["Missing Tax Compliance Certificate (ACF)", "Missing Tax Compliance Certification"]);
  });

  test("counting finds both, says what would move, and writes nothing", async () => {
    const before = await photo();
    const { joins } = await run(c);
    const mine = joins.filter((j) => j.off.code.endsWith(stamp));
    expect(mine.map((j) => [j.off.code, j.kept.code, j.stays]).sort()).toEqual([[pairs[0][0], pairs[0][1], "SUPPLIER"], [pairs[1][0], pairs[1][1], null]]);
    expect(mine.find((j) => j.kept.code === "FISCAL_COMPLIANCE").sides.CLIENT).toMatchObject({ papers: 2, holders: 2, excused: 1 });
    expect(await photo()).toEqual(before);
  });

  test("nothing is joined that nobody named", async () => {
    await expect(run(c, { apply: true })).rejects.toThrow("Name the lines to join");
  });

  describe("applied", () => {
    let done;
    beforeAll(async () => { done = await run(c, { pairs, apply: true }); });

    test("a client who gave it is no longer asked for it", async () => {
      expect(await missing("gave")).toEqual([]);
      expect(await asked("gave")).toEqual(["kept ACCEPTED"]);
      expect(await one("SELECT count(*)::int AS n FROM client_document WHERE document_type_id = $1", [type.ours])).toEqual({ n: 0 });
    });

    test("asked twice is asked once, and an answer already sent is the one that goes on", async () => {
      expect(await asked("twice")).toEqual(["kept OPEN", "other CANCELLED"]);
      expect(await asked("answered")).toEqual(["kept SUBMITTED", "other CANCELLED"]);
      expect(await missing("twice")).toEqual(["Missing Tax Compliance Certificate (ACF)"]);
      expect(await rowsOf("SELECT document_type_id, status FROM employee_document_request WHERE employee_id = $1 ORDER BY status", [made.employee]))
        .toEqual([{ document_type_id: type.cv, status: "CANCELLED" }, { document_type_id: type.cv, status: "SUBMITTED" }]);
    });

    test("with a paper on each line, the valid one counts and not the one that moved last", async () => {
      const [onFile] = await rowsOf(
        "SELECT document_id FROM client_document WHERE client_id = $1 AND document_type_id = $2 ORDER BY updated_at DESC LIMIT 1", [id.each, type.acf],
      );
      expect(onFile.document_id).toBe(id.valid);
      expect(await one("SELECT count(*)::int AS n FROM client_document WHERE client_id = $1", [id.each])).toEqual({ n: 2 });
    });

    test("a client excused from the repeat is still asked for the paper", async () => {
      expect(await missing("excused")).toEqual(["Missing Tax Compliance Certificate (ACF)"]);
    });

    test("suppliers keep the line, under its own name and for them alone; nobody uses the staff's one any more", async () => {
      expect(await one("SELECT applies_to, is_active, name FROM party_document_type WHERE document_type_id = $1", [type.ours]))
        .toEqual({ applies_to: "SUPPLIER", is_active: true, name: "Tax Compliance Certification" });
      expect(await one("SELECT document_type_id FROM supplier_document WHERE supplier_id = $1", [made.supplier])).toEqual({ document_type_id: type.ours });
      expect(await one("SELECT is_active FROM party_document_type WHERE document_type_id = $1", [type.resume])).toEqual({ is_active: false });
    });

    test("emails and the Trash name the line that stays, and the online form asks once", async () => {
      expect(await rowsOf("SELECT document_type_ids FROM compliance_doc_request WHERE entity_ref = $1", [`client:${id.twice}`]))
        .toEqual([{ document_type_ids: [type.acf] }, { document_type_ids: [type.acf] }]);
      expect((await one("SELECT trash_payload FROM document_vault WHERE doc_id = $1", [made.vault[0]])).trash_payload.row.document_type_id).toBe(type.acf);
      const form = await one("SELECT layout, layout_version FROM client_application_form WHERE entity_id = $1", [made.entity]);
      expect(form.layout_version).toBe(2);
      expect(form.layout.documents).toEqual([{ key: "TAX_COMPLIANCE" }, { key: "D_JOINING", type_id: type.acf, label: { fr: "Certificat fiscal" }, off: true }]);
    });

    test("an application filled in before is filed under the line in use", async () => {
      expect(await applications.activeTypeId(c, type.acf)).toBe(type.acf);
      await c.query("UPDATE party_document_type SET is_active = false WHERE document_type_id = $1", [type.ours]);
      expect(await applications.activeTypeId(c, type.ours)).toBe(type.acf);
      await c.query("UPDATE party_document_type SET is_active = true WHERE document_type_id = $1", [type.ours]);
    });

    test("the ledger holds what moved, so that it can be taken back", async () => {
      const entry = await one(
        "SELECT action, metadata FROM immutable_ledger WHERE entity_ref = $1 ORDER BY created_at DESC LIMIT 1", [`party_document_type:${type.ours}`],
      );
      expect(entry.action).toBe("party_document_type.updated");
      expect(entry.metadata.joined).toEqual({ from: pairs[0][0], into: pairs[0][1] });
      expect(entry.metadata.moved.client_document.sort()).toEqual(done.joins[0].moved.client_document.sort());
      expect(entry.metadata.forms[0].before.documents).toHaveLength(2);
    });

    test("a second run finds nothing to do", async () => {
      const { joins } = await run(c);
      expect(joins.filter((j) => j.off.code.endsWith(stamp))).toEqual([]);
    });
  });
});
