"use strict";

/**
 * 15758: opening a file starts its first milestone, and closing it answers for
 * all of them. Against a real Postgres.
 *
 * The owner, on 23/12/2026: a file could be opened, started and completed in
 * three clicks with no milestone moved and no document on it. What closing now
 * promises is spread over a dozen tables, so it is checked on a real file: its
 * milestones, documents, papers, money, tasks and diary.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (CI sets it after
 * `provision-tenant`); self-skips otherwise, like every suite in this directory.
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const files = require("../../src/modules/operations/operations_file/operations_file.service");
const milestones = require("../../src/modules/operations/milestone/milestone.service");
const itinerary = require("../../src/modules/operations/itinerary/itinerary.service");
const portal = require("../../src/modules/portal/portal_client.repo");
const orders = require("../../src/modules/operations/transit_order/transit_order.service");
const notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
const tasks = require("../../src/modules/dashboard/workspace/tasks.service");
const notifications = require("../../src/modules/notification/notification.service");
const { atomically } = require("../../src/shared/db/tx");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const entity = process.env.TEST_ENTITY_ID;
const WHY = "The client collected the goods and wants the file closed today.";
/** A person who reads everything but may not close an unfinished file. */
const OPERATIONS = { mayApprove: false };
const CEO = { mayApprove: true };

let pool;
let c;
let told;
const one = async (sql, params) => (await c.query(sql, params)).rows[0];
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString();

d("closing a file follows its milestones (15758)", () => {
  const person = {};
  let serviceId;
  let docTypes;

  /** A file of the test's own service, opened the way the product opens one. */
  const openFile = async (n) => files.create(c, {
    data: { entity_id: entity, service_type_id: serviceId, title: `Closing ${tag} ${n}`, owner_ops_id: person.ops.user_id },
    actor: person.ops,
  });
  const chain = (id) => milestones.chain(c, id);
  const stage = async (id, code) => (await chain(id)).find((s) => s.code === code);
  const complete = async (id, code, extra = {}) => {
    const s = await stage(id, code);
    if (s.status === "PENDING") await milestones.advance(c, { instanceId: s.milestone_instance_id, to: "IN_PROGRESS", actor: person.ops });
    return milestones.advance(c, { instanceId: s.milestone_instance_id, to: "DONE", actor: person.ops, ...extra });
  };
  const document = async (dossierId, type) => (await one(
    `INSERT INTO document_vault (dossier_id, doc_type_ref_id, storage_path, original_name, status)
     VALUES ($1, $2, 'test/none.pdf', $3, 'VERIFIED') RETURNING doc_id`, [dossierId, docTypes[type], `${type}.pdf`],
  )).doc_id;
  const status = async (id) => (await one("SELECT * FROM dossier WHERE dossier_id = $1", [id]));

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    for (const who of ["ops", "boss", "helper"]) {
      person[who] = await one(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id, email, full_name AS display_name",
        [`${who}.${tag}@example.test`, `${who} ${tag}`],
      );
    }
    serviceId = (await one(
      "INSERT INTO service_type (key, name_fr, name_en, captures_containers) VALUES ($1, 'Essai', 'Trial', false) RETURNING service_type_id", [`CLOSE_${tag}`],
    )).service_type_id;
    const step = (code, extra = {}) => ({ code, label_fr: code, label_en: code, weight: 25, ...extra });
    await milestones.saveStages(c, {
      serviceTypeId: serviceId,
      stages: [
        step("PRE_ALERT"),
        step("LODGED", { required_evidence_doc_type: "CUSTOMS_DECLARATION" }),
        step("BONDED", { is_optional: true, required_evidence_doc_type: "BOND" }),
        step("FILE_CLOSED", { auto_advance_on_event: "dossier.completed" }),
      ],
    });
    docTypes = Object.fromEntries((await c.query("SELECT code::text, ref_id FROM dictionary_ref WHERE kind = 'DOCUMENT_TYPE'")).rows.map((r) => [r.code, r.ref_id]));
    told = jest.spyOn(notifications, "notify").mockResolvedValue({ sent: true });
  });

  beforeEach(() => told.mockClear());

  afterAll(async () => {
    if (!pool) return;
    const mine = "SELECT dossier_id FROM dossier WHERE title LIKE $1";
    const like = [`Closing ${tag}%`];
    await c.query(`DELETE FROM task WHERE dossier_id IN (${mine})`, like);
    await c.query(`DELETE FROM calendar_event WHERE entity_id IN (${mine})`, like);
    await c.query(`DELETE FROM approval_task WHERE entity_ref IN (SELECT 'transit_order:' || transit_order_id FROM transit_order WHERE dossier_id IN (${mine}))`, like);
    await c.query(`DELETE FROM transit_order WHERE dossier_id IN (${mine})`, like);
    await c.query(`DELETE FROM delivery_note WHERE dossier_id IN (${mine})`, like);
    await c.query(`DELETE FROM invoice WHERE dossier_id IN (${mine})`, like);
    await c.query(`UPDATE milestone_instance SET evidence_vault_id = NULL WHERE dossier_id IN (${mine})`, like);
    await c.query(`DELETE FROM document_vault WHERE dossier_id IN (${mine})`, like);
    await c.query("DELETE FROM dossier WHERE title LIKE $1", like);
    c.release();
    await pool.end();
  });

  test("the types the shipped chains ask for can all be chosen", async () => {
    const { rows } = await c.query(
      `SELECT DISTINCT s.required_evidence_doc_type AS code FROM milestone_template_stage s
        WHERE s.required_evidence_doc_type IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM dictionary_ref r WHERE r.kind = 'DOCUMENT_TYPE' AND r.code = s.required_evidence_doc_type)`,
    );
    expect(rows).toEqual([]);
  });

  describe("opening", () => {
    test("starts the first milestone, and only that one", async () => {
      const file = await openFile("opening");
      expect(file.status).toBe("OPEN");
      const stages = await chain(file.dossier_id);
      expect(stages.map((s) => [s.code, s.status])).toEqual([
        ["PRE_ALERT", "IN_PROGRESS"], ["LODGED", "PENDING"], ["BONDED", "PENDING"], ["FILE_CLOSED", "PENDING"],
      ]);
      expect(stages[0].actual_start).toBeTruthy();
    });

    test("the file is under way as soon as a milestone is completed, with nobody pressing Start", async () => {
      const file = await openFile("under way");
      await complete(file.dossier_id, "PRE_ALERT");
      expect((await status(file.dossier_id)).status).toBe("IN_PROGRESS");
    });

    test("files open before this are put in step: none is left where it could never be completed", async () => {
      const sql = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15758_closing_a_file_follows_its_milestones.sql"), "utf8");
      const step = sql.match(/^-- ── 5\.[\s\S]*?(?=^-- ── 6\.)/m)[0];
      const ids = {};
      for (const name of ["nothing moved", "first done", "later one started", "opened today"]) ids[name] = (await openFile(name)).dossier_id;
      // As the old code left them: milestones moved, and the file still "Open".
      await c.query("UPDATE milestone_instance SET status = 'PENDING', actual_start = NULL WHERE dossier_id = ANY($1)", [[ids["nothing moved"], ids["later one started"]]]);
      await c.query("UPDATE milestone_instance SET status = 'DONE' WHERE dossier_id = $1 AND code = 'PRE_ALERT'", [ids["first done"]]);
      await c.query("UPDATE milestone_instance SET status = 'IN_PROGRESS' WHERE dossier_id = $1 AND code = 'LODGED'", [ids["later one started"]]);
      const now = async () => Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([name, id]) =>
        [name, [(await status(id)).status, (await stage(id, "PRE_ALERT")).status]])));
      await c.query(step);
      const after = await now();
      expect(after).toEqual({
        "nothing moved": ["OPEN", "IN_PROGRESS"], "first done": ["IN_PROGRESS", "DONE"],
        "later one started": ["IN_PROGRESS", "PENDING"], "opened today": ["OPEN", "IN_PROGRESS"],
      });
      await c.query(step);
      expect(await now()).toEqual(after);
    });
  });

  describe("starting the next one with it", () => {
    let id;
    beforeEach(async () => { id = (await openFile("next one")).dossier_id; });
    const shown = async () => (await chain(id)).map((s) => s.status);

    test("starts the one the person was shown, and none when they said no", async () => {
      await complete(id, "PRE_ALERT", { startNextId: (await stage(id, "LODGED")).milestone_instance_id });
      expect(await shown()).toEqual(["DONE", "IN_PROGRESS", "PENDING", "PENDING"]);
      expect((await stage(id, "LODGED")).actual_start).toBeTruthy();
      await complete(id, "LODGED", { missingReason: WHY });
      expect(await shown()).toEqual(["DONE", "DONE", "PENDING", "PENDING"]);
    });

    test("leaves one that somebody began, or put on hold, in between as they left it", async () => {
      const next = (await stage(id, "LODGED")).milestone_instance_id;
      await milestones.advance(c, { instanceId: next, to: "BLOCKED", actor: person.ops });
      await complete(id, "PRE_ALERT", { startNextId: next });
      expect(await shown()).toEqual(["DONE", "BLOCKED", "PENDING", "PENDING"]);
    });

    test("is not another file's, and then nothing is completed", async () => {
      const other = (await openFile("another file")).dossier_id;
      const foreign = (await stage(other, "LODGED")).milestone_instance_id;
      await expect(complete(id, "PRE_ALERT", { startNextId: foreign })).rejects.toMatchObject({ code: "NOT_ON_FILE" });
      expect((await shown())[0]).toBe("IN_PROGRESS");
      expect((await stage(other, "LODGED")).status).toBe("PENDING");
    });
  });

  describe("a milestone that asks for a document", () => {
    let id;
    beforeAll(async () => { id = (await openFile("documents")).dossier_id; });

    test("is not completed without it, nor with another file's", async () => {
      await expect(complete(id, "LODGED")).rejects.toMatchObject({ code: "EVIDENCE_REQUIRED", status: 422 });
      const other = await openFile("another");
      const theirs = await document(other.dossier_id, "CUSTOMS_DECLARATION");
      await expect(complete(id, "LODGED", { evidenceVaultId: theirs })).rejects.toMatchObject({ code: "EVIDENCE_NOT_ON_FILE" });
      expect((await stage(id, "LODGED")).status).toBe("IN_PROGRESS");
    });

    test("is completed without it when somebody says why, and the reason stays on it", async () => {
      await expect(complete(id, "LODGED", { missingReason: "no" })).rejects.toMatchObject({ code: "EVIDENCE_REQUIRED" });
      await complete(id, "LODGED", { missingReason: WHY });
      expect(await stage(id, "LODGED")).toMatchObject({ status: "DONE", evidence_missing_reason: WHY, document: null, required_document: { code: "CUSTOMS_DECLARATION" } });
    });

    test("takes the document later, and the reason goes", async () => {
      const doc = await document(id, "CUSTOMS_DECLARATION");
      const s = await stage(id, "LODGED");
      await milestones.addDocument(c, { instanceId: s.milestone_instance_id, evidenceVaultId: doc, actor: person.ops });
      expect(await stage(id, "LODGED")).toMatchObject({ evidence_missing_reason: null, document: { doc_id: doc, linked: true } });
    });

    test("is the client's to open only once it is ticked, only on their file, and never on an Internal milestone", async () => {
      const client = (await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Client ${tag}`])).client_id;
      await c.query("UPDATE dossier SET client_id = $2 WHERE dossier_id = $1", [id, client]);
      const s = await stage(id, "LODGED");
      const asked = { clientId: client, dossierId: id, stageId: s.milestone_instance_id };
      const journey = async () => (await portal.stageIds(c, id)).find((x) => x.milestone_instance_id === s.milestone_instance_id);
      expect(await portal.stageDocument(c, asked)).toBeNull();
      expect((await journey()).document).toBeNull();
      await milestones.showDocument(c, { instanceId: s.milestone_instance_id, showToClient: true, actor: person.ops });
      expect(await portal.stageDocument(c, asked)).toMatchObject({ doc_id: s.document.doc_id });
      expect((await journey()).document).toMatchObject({ original_name: "CUSTOMS_DECLARATION.pdf" });
      expect(await portal.stageDocument(c, { ...asked, clientId: person.ops.user_id })).toBeNull();
      await c.query("UPDATE milestone_instance SET is_client_visible = false WHERE milestone_instance_id = $1", [s.milestone_instance_id]);
      expect(await portal.stageDocument(c, asked)).toBeNull();
      expect(await journey()).toBeUndefined();
      await c.query("UPDATE milestone_instance SET is_client_visible = true WHERE milestone_instance_id = $1", [s.milestone_instance_id]);
    });

    test("one already on the file is taken by itself", async () => {
      const file = await openFile("already there");
      const doc = await document(file.dossier_id, "CUSTOMS_DECLARATION");
      expect((await stage(file.dossier_id, "LODGED")).document).toMatchObject({ doc_id: doc, linked: false });
      await complete(file.dossier_id, "LODGED");
      expect((await stage(file.dossier_id, "LODGED")).evidence_vault_id).toBe(doc);
    });

    test("the one closing the file completes is nobody's to complete", async () => {
      await expect(complete(id, "FILE_CLOSED")).rejects.toMatchObject({ code: "CLOSES_WITH_FILE" });
    });
  });

  describe("closing a file that is not finished", () => {
    let id;
    let open;
    beforeAll(async () => {
      id = (await openFile("unfinished")).dossier_id;
      await complete(id, "PRE_ALERT");
      const task = async (title, over = {}) => (await one(
        `INSERT INTO task (title, status, created_by, assigned_to, dossier_id, due_at, recurrence_rule, recurrence_series_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING task_id`,
        [title, over.status || "TO_DO", person.ops.user_id, over.assigned_to || null, id, over.due_at || null, over.rule || null, over.rule ? crypto.randomUUID() : null],
      )).task_id;
      const event = async (title, at) => (await one(
        `INSERT INTO calendar_event (title, start_at, end_at, created_by, entity_type, entity_id)
         VALUES ($1, $2, $2, $3, 'dossier', $4) RETURNING calendar_event_id`, [title, at, person.boss.user_id, id],
      )).calendar_event_id;
      open = {
        task: await task("Call the terminal", { assigned_to: person.helper.user_id }),
        weekly: await task("Chase the documents", { rule: "FREQ=WEEKLY", due_at: inDays(3) }),
        done: await task("Pre-alert sent", { status: "DONE", rule: "FREQ=WEEKLY", due_at: inDays(-3) }),
        coming: await event("Site visit", inDays(2)),
        past: await event("Kick-off", inDays(-2)),
      };
      await c.query("INSERT INTO invoice (entity_id, type, dossier_id, status, total_ttc, currency) VALUES ($1, 'FINAL', $2, 'DRAFT', 119000, 'XAF')", [entity, id]);
      await orders.create(c, { dossierId: id, actor: person.ops });
    });

    test("says everything that is still open", async () => {
      const found = await files.closingCheck(c, { id, to: "COMPLETED", ...OPERATIONS, readable: ["MOD-51"] });
      expect(found).toMatchObject({ needs_reason: true, needs_approval: true, may_close: false, money_hidden: false, tasks: 2, events: 1 });
      expect(found.milestones.total).toBe(4);
      expect(found.milestones.open.map((s) => s.code)).toEqual(["LODGED"]);
      expect(found.documents.map((x) => [x.code, x.stage.code])).toEqual([["CUSTOMS_DECLARATION", "LODGED"]]);
      expect(found.papers.map((p) => p.kind)).toEqual(["TRANSIT_ORDER_NOT_ISSUED"]);
      expect(found.money).toEqual([{ kind: "INVOICE_NOT_ISSUED", records: [expect.objectContaining({ amount: 119000, currency: "XAF" })] }]);
    });

    test("tells somebody without money rights only that some is open", async () => {
      const found = await files.closingCheck(c, { id, to: "COMPLETED", ...OPERATIONS, readable: [] });
      expect(found).toMatchObject({ money: [], money_hidden: true, needs_reason: true });
    });

    test("is not Operations' to do, and nothing is touched", async () => {
      await expect(files.transition(c, { id, to: "COMPLETED", reason: WHY, ...OPERATIONS, actor: person.ops })).rejects.toMatchObject({ code: "APPROVAL_NEEDED", status: 403 });
      expect((await status(id)).status).toBe("IN_PROGRESS");
      expect((await one("SELECT status FROM task WHERE task_id = $1", [open.task])).status).toBe("TO_DO");
    });

    test("takes a reason, even from the CEO", async () => {
      await expect(files.transition(c, { id, to: "COMPLETED", ...CEO, actor: person.boss })).rejects.toMatchObject({ code: "REASON_REQUIRED", status: 422 });
      await expect(files.transition(c, { id, to: "COMPLETED", reason: "ok", ...CEO, actor: person.boss })).rejects.toMatchObject({ code: "REASON_REQUIRED" });
      expect((await status(id)).status).toBe("IN_PROGRESS");
    });

    test("closes its tasks and coming events with it, and keeps the record", async () => {
      const row = await files.transition(c, { id, to: "COMPLETED", reason: `  ${WHY} `, ...CEO, actor: person.boss });
      expect(row).toMatchObject({ status: "COMPLETED", closing_reason: WHY, closed_by: person.boss.user_id, closed_by_name: `boss ${tag}` });
      expect(row.closed_at).toBeTruthy();
      expect(row.closed_with).toMatchObject({ milestones_total: 4, tasks: 2, events: 1, money: 1 });
      expect(row.closed_with.milestones.map((m) => m.code)).toEqual(["LODGED"]);
      // Not everybody who reads the file may read its money.
      expect(JSON.stringify(row.closed_with)).not.toMatch(/119000|INVOICE_NOT_ISSUED/);

      const { rows } = await c.query("SELECT task_id, status, recurrence_rule FROM task WHERE dossier_id = $1", [id]);
      const task = Object.fromEntries(rows.map((r) => [r.task_id, r]));
      expect(rows).toHaveLength(3);
      expect(task[open.task].status).toBe("CANCELLED");
      expect(task[open.weekly]).toMatchObject({ status: "CANCELLED", recurrence_rule: null });
      expect(task[open.done]).toMatchObject({ status: "DONE", recurrence_rule: null });
      expect((await one("SELECT is_deleted FROM calendar_event WHERE calendar_event_id = $1", [open.coming])).is_deleted).toBe(true);
      expect((await one("SELECT is_deleted FROM calendar_event WHERE calendar_event_id = $1", [open.past])).is_deleted).toBe(false);
    });

    test("told each person whose work closed, once, and not whoever closed it", async () => {
      const again = await openFile("told");
      await c.query("INSERT INTO task (title, created_by, assigned_to, dossier_id) VALUES ('A', $1, $2, $3), ('B', $1, $2, $3)", [person.ops.user_id, person.helper.user_id, again.dossier_id]);
      await files.transition(c, { id: again.dossier_id, to: "CANCELLED", reason: WHY, ...CEO, actor: person.boss });
      const calls = told.mock.calls.map(([, args]) => args).filter((a) => a.eventTypeKey === "dossier.closed");
      expect(calls.map((a) => a.userId).sort()).toEqual([person.ops.user_id, person.helper.user_id].sort());
      expect(calls[0]).toMatchObject({ entityRef: `dossier:${again.dossier_id}`, about: { variant: "cancelled", note: WHY } });
      expect(calls[0].body).toBe("Tasks closed with it: 2.");
    });

    test("the milestone that says the file is closed is completed by it", async () => {
      expect((await stage(id, "FILE_CLOSED")).status).toBe("DONE");
      expect((await stage(id, "LODGED")).status).toBe("PENDING");
    });

    test("nothing on it changes any more, but a late document may still be added", async () => {
      const lodged = await stage(id, "LODGED");
      const locked = { code: "LOCKED" };
      await expect(milestones.advance(c, { instanceId: lodged.milestone_instance_id, to: "IN_PROGRESS", actor: person.ops })).rejects.toMatchObject(locked);
      await expect(milestones.addStage(c, { dossierId: id, afterSeq: 1, code: "LATE", label: "Late", actor: person.ops })).rejects.toMatchObject(locked);
      await expect(itinerary.replace(c, id, [])).rejects.toMatchObject(locked);
      await expect(orders.create(c, { dossierId: id, actor: person.ops })).rejects.toMatchObject(locked);
      await expect(notes.create(c, { dossierId: id, actor: person.ops })).rejects.toMatchObject(locked);
      await expect(files.closingCheck(c, { id, to: "COMPLETED", ...CEO })).rejects.toMatchObject(locked);
      const doc = await document(id, "CUSTOMS_DECLARATION");
      await milestones.addDocument(c, { instanceId: lodged.milestone_instance_id, evidenceVaultId: doc, actor: person.ops });
      expect((await stage(id, "LODGED")).document).toMatchObject({ doc_id: doc });
    });

    test("its page and its row in the list say so", async () => {
      const page = await files.overview(c, id);
      expect(page.closing).toMatchObject({ reason: WHY, closed_by_name: `boss ${tag}`, with: { tasks: 2 } });
      expect(page.dossier).toMatchObject({ current_milestone: null, milestone_left: 1 });
      const { rows } = await files.listPaged(c, { ids: id });
      expect(rows[0]).toMatchObject({ milestone_total: 4, milestone_done: 2, milestone_left: 1, current_milestone: null });
    });

    test("is not offered for a new paper, which takes open files only", async () => {
      const open = (await openFile("still open")).dossier_id;
      const { rows } = await files.listPaged(c, { ids: `${id},${open}`, open: "true" });
      expect(rows.map((r) => r.dossier_id)).toEqual([open]);
    });
  });

  describe("the orders and notes left on it", () => {
    let id;
    const paper = {};
    beforeAll(async () => {
      id = (await openFile("papers")).dossier_id;
      await complete(id, "PRE_ALERT");
      const order = async (on) => (await orders.create(c, {
        dossierId: on, customsRegime: "IM4", serviceDirection: "IMPORT", declaredValue: 1000, lines: [{ label: "Crates", packages: 2 }], actor: person.ops,
      })).transit_order_id;
      paper.waiting = await order(id);
      await orders.submitForApproval(c, { id: paper.waiting, actor: person.ops });
      // A file has one order. One from before that rule may have two, and closing it still takes both.
      paper.approved = await order((await openFile("second paper")).dossier_id);
      await c.query("UPDATE transit_order SET approval_state = 'APPROVED', dossier_id = $2 WHERE transit_order_id = $1", [paper.approved, id]);
      paper.note = (await notes.create(c, { dossierId: id, address: "Gate 4", lines: [{ label: "Crates", qty: 2 }], actor: person.ops })).delivery_note_id;
      await c.query("UPDATE delivery_note SET status = 'ISSUED', doc_number = $2 WHERE delivery_note_id = $1", [paper.note, `DN-${tag}`]);
    });

    test("nobody is asked to approve one any more", async () => {
      const asked = async () => (await one("SELECT count(*)::int AS n FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", [`transit_order:${paper.waiting}`])).n;
      expect(await asked()).toBeGreaterThan(0);
      expect((await files.closingCheck(c, { id, to: "COMPLETED", ...CEO })).approvals).toBe(1);
      const row = await files.transition(c, { id, to: "COMPLETED", reason: WHY, ...CEO, actor: person.boss });
      expect(row.closed_with).toMatchObject({ approvals: 1 });
      expect(await asked()).toBe(0);
      expect(await orders.get(c, paper.waiting)).toMatchObject({ status: "DRAFT", approval_state: null });
    });

    test("a draft goes nowhere any more: it can only be cancelled", async () => {
      const locked = { code: "LOCKED", status: 422 };
      await expect(orders.submitForApproval(c, { id: paper.waiting, actor: person.ops })).rejects.toMatchObject(locked);
      await expect(orders.update(c, { id: paper.approved, patch: { instructions: "Hurry" }, actor: person.ops })).rejects.toMatchObject(locked);
      await expect(orders.issue(c, { id: paper.approved, actor: person.ops })).rejects.toMatchObject(locked);
      expect(await orders.get(c, paper.approved)).toMatchObject({ approval_state: "APPROVED", file_closed: true, allowed_transitions: ["CANCELLED"] });
      expect((await orders.cancel(c, { id: paper.approved, reason: WHY, actor: person.ops })).status).toBe("CANCELLED");
    });

    test("one that had gone out is not changed, but the client may still sign for it", async () => {
      await expect(notes.update(c, { id: paper.note, patch: { phone: "+237 6 00 00 00 00" }, actor: person.ops })).rejects.toMatchObject({ code: "LOCKED" });
      expect((await notes.confirmDelivery(c, { id: paper.note, receivedByName: "Awa Njoya", proof: "NONE", reason: "The driver has the signed copy", actor: person.ops })).status).toBe("DELIVERED");
    });

    test("issuing one while the file is being closed waits, and is refused", async () => {
      const file = (await openFile("same moment")).dossier_id;
      await complete(file, "PRE_ALERT");
      const { transit_order_id: order } = await orders.create(c, {
        dossierId: file, customsRegime: "IM4", serviceDirection: "IMPORT", declaredValue: 1000, lines: [{ label: "Crates", packages: 2 }], actor: person.ops,
      });
      await c.query("UPDATE transit_order SET approval_state = 'APPROVED' WHERE transit_order_id = $1", [order]);
      const boss = await pool.connect();
      try {
        await atomically(boss, async () => {
          await files.transition(boss, { id: file, to: "COMPLETED", reason: WHY, ...CEO, actor: person.boss });
          const issuing = orders.issue(c, { id: order, actor: person.ops }).then(() => "issued", (e) => e.code);
          expect(await Promise.race([issuing, new Promise((done) => { setTimeout(done, 300, "waiting"); })])).toBe("waiting");
          paper.issuing = issuing;
        });
        expect(await paper.issuing).toBe("LOCKED");
        expect((await orders.get(c, order)).status).toBe("DRAFT");
      } finally {
        boss.release();
      }
    });

    test("one may be moved to a file that is still open", async () => {
      const elsewhere = (await openFile("elsewhere")).dossier_id;
      await orders.update(c, { id: paper.waiting, patch: { dossier_id: elsewhere }, actor: person.ops });
      expect(await orders.get(c, paper.waiting)).toMatchObject({ dossier_id: elsewhere, file_closed: false });
    });
  });

  describe("closing a finished file", () => {
    test("is Operations' own, with no reason to give when nothing is open", async () => {
      const id = (await openFile("finished")).dossier_id;
      await document(id, "CUSTOMS_DECLARATION");
      await complete(id, "PRE_ALERT");
      await complete(id, "LODGED");
      await c.query("INSERT INTO invoice (entity_id, type, dossier_id, status, total_ttc, currency) VALUES ($1, 'FINAL', $2, 'POSTED_LOCKED', 0, 'XAF')", [entity, id]);
      const found = await files.closingCheck(c, { id, to: "COMPLETED", ...OPERATIONS, readable: ["MOD-51"] });
      expect(found).toMatchObject({ needs_reason: false, needs_approval: false, may_close: true, documents: [], papers: [], money: [], tasks: 0, events: 0 });
      expect(found.milestones).toEqual({ total: 4, open: [] });
      const row = await files.transition(c, { id, to: "COMPLETED", ...OPERATIONS, actor: person.ops });
      expect(row).toMatchObject({ status: "COMPLETED", closing_reason: null, closed_by_name: `ops ${tag}` });
      expect((await stage(id, "FILE_CLOSED")).status).toBe("DONE");
      // The milestone nobody had to do is not done, and asked for nothing.
      expect((await stage(id, "BONDED")).status).toBe("PENDING");
    });

    test("still takes a reason when only money or work is left", async () => {
      const id = (await openFile("money left")).dossier_id;
      await document(id, "CUSTOMS_DECLARATION");
      await complete(id, "PRE_ALERT");
      await complete(id, "LODGED");
      const found = await files.closingCheck(c, { id, to: "COMPLETED", ...OPERATIONS, readable: ["MOD-51"] });
      expect(found).toMatchObject({ needs_reason: true, needs_approval: false, may_close: true, money: [{ kind: "NO_FINAL_INVOICE", records: [] }] });
      await expect(files.transition(c, { id, to: "COMPLETED", ...OPERATIONS, actor: person.ops })).rejects.toMatchObject({ code: "REASON_REQUIRED" });
      await files.transition(c, { id, to: "COMPLETED", reason: WHY, ...OPERATIONS, actor: person.ops });
      expect((await status(id)).status).toBe("COMPLETED");
    });
  });

  test("a task that repeats stays on its file, so closing the file ends it", async () => {
    const file = await openFile("repeats");
    const first = await stage(file.dossier_id, "PRE_ALERT");
    const { task_id: source } = await one(
      `INSERT INTO task (title, created_by, assigned_to, dossier_id, milestone_instance_id, due_at, recurrence_rule, recurrence_series_id)
       VALUES ('Weekly check', $1, $1, $2, $3, now() - interval '1 hour', 'FREQ=WEEKLY', gen_random_uuid()) RETURNING task_id`,
      [person.ops.user_id, file.dossier_id, first.milestone_instance_id],
    );
    await c.query("INSERT INTO task_milestone (task_id, milestone_instance_id) VALUES ($1, $2)", [source, first.milestone_instance_id]);
    await tasks.spawnDue(c, {});
    const next = await one("SELECT * FROM task WHERE dossier_id = $1 AND task_id <> $2", [file.dossier_id, source]);
    expect(next).toMatchObject({ title: "Weekly check", milestone_instance_id: first.milestone_instance_id });
    expect(await one("SELECT count(*)::int AS n FROM task_milestone WHERE task_id = $1", [next.task_id])).toEqual({ n: 1 });
  });
});
