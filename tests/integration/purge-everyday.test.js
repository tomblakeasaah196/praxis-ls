"use strict";
/**
 * The records without a number (the owner's brief of 26/12/2026, part C), on
 * the real tenant schema. For each kind:
 *
 *   - found by the console's search, under the name people know it by;
 *   - a finished one goes with everything only it uses, and nothing in any
 *     table names it any more, but in tables that refuse deletion;
 *   - what it has already done refuses it, in plain words: a payslip, the
 *     accounts, a certificate, a sanction, another record that uses it;
 *   - what belongs to somebody else stays.
 *
 * Every test rolls back. Needs DATABASE_URL and TEST_ENTITY_ID (the CI fixture).
 */
const paper = require("../helpers/purge-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const { insert, one, uniq } = paper;
const entityId = process.env.TEST_ENTITY_ID;
const NOON = "2026-12-14T11:00:00Z";
const LATER = "2026-12-14T12:00:00Z";

d("purge of the records without a number (real Postgres)", () => {
  let pool;
  let plan;
  let execute;
  let batch;
  let types;
  let journalEntry;

  beforeAll(() => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    plan = require("../../src/services/platform/purge/plan");
    execute = require("../../src/services/platform/purge/execute");
    batch = require("../../src/services/platform/purge/batch");
    types = require("../../src/services/platform/purge/types");
    journalEntry = require("../../src/modules/finance/journal_entry/journal_entry.service");
  });
  afterAll(async () => {
    if (pool) await pool.end();
  });

  async function inTx(fn) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      return await fn(c);
    } finally {
      await c.query("ROLLBACK").catch(() => {});
      c.release();
    }
  }

  const meta = () => ({
    purge_id: require("crypto").randomUUID(), ref: `PG-TEST-${uniq()}`, reason: "integration test",
    actor: { name: "Test Admin", email: "admin@example.test", ip: "127.0.0.1" }, approval: {},
  });
  const idOf = (type, row) => row[types.TYPES[type].pk];
  const build = (c, type, row, more = {}) => plan.build(c, { type, id: idOf(type, row), ...more });
  const has = async (c, table, col, value) => (await c.query(`SELECT 1 FROM ${table} WHERE ${col} = $1`, [value])).rowCount > 0;
  const messages = (p) => p.blockers.map((b) => b.message).join("\n");
  const notes = (p) => p.notes.map((n) => n.message).join("\n");
  const offered = (p) => p.candidates.map((x) => [x.type, x.role, x.ticked]);

  /** What still names these texts, but in tables that refuse deletion and the log of the purge itself. */
  async function leftBehind(c, texts) {
    const kept = await paper.keptForGood(c);
    const out = [];
    for (const t of texts) for (const table of await paper.tablesHolding(c, t)) if (!kept.has(table)) out.push(`${table}: ${t}`);
    return out;
  }

  /* ── who and what they are about ──────────────────────────────────────── */

  const employee = (c, more = {}) => insert(c, "employee", { full_name: `Zoelle Testperson ${uniq()}`, entity_id: entityId, ...more });
  const file = (c) => insert(c, "dossier", { ref: `DAY-${uniq()}`, entity_id: entityId, status: "OPEN" });
  const vehicle = (c, more = {}) => insert(c, "vehicle", { registration: `TT-${uniq()}`, category: "Truck", entity_id: entityId, ...more });
  const scanned = (c, ref, name = "scan.pdf") => insert(c, "document_vault", { storage_path: `pending://everyday/${uniq()}`, original_name: name, entity_ref: ref });
  /** The payroll of a month, run with this person in it. */
  async function payroll(c, person, month, { status = "VALIDATED", breakdown = {} } = {}) {
    const run = (await one(c, "SELECT * FROM payroll_run WHERE entity_id = $1 AND period_code = $2", [entityId, month]))
      || (await insert(c, "payroll_run", { entity_id: entityId, period_code: month, status }));
    await insert(c, "payroll_run_item", { payroll_run_id: run.payroll_run_id, employee_id: person.employee_id, breakdown });
    return run;
  }
  async function post(c, ref) {
    const { entry } = await journalEntry.buildAndInsert(c, {
      journalCode: "OD", entityId, entryDate: new Date().toISOString().slice(0, 10), description: "Test entry", sourceDocRef: ref, source: "SYSTEM_RULE",
      lines: [{ account_code: "6051", debit: 1000, credit: 0 }, { account_code: "4011", debit: 0, credit: 1000 }],
      validate: true, actor: {},
    });
    return entry;
  }

  /* ── one of each kind, finished: [the row, the ids and texts only it has] ─ */

  const KINDS = {
    extra_charge_simulation: async (c) => {
      const f = await file(c);
      const s = await insert(c, "extra_charge_simulation", { dossier_id: f.dossier_id, shipping_line: "Testing Line", total_amount: 250000 });
      return { row: s, search: f.ref, name: new RegExp(`^Testing Line, ${f.ref}, \\d\\d/\\d\\d/\\d{4}$`) };
    },
    meeting: async (c) => {
      const event = await insert(c, "calendar_event", { title: "Kick-off", start_at: NOON, end_at: LATER });
      const tape = await scanned(c, null, "tape.txt");
      const m = await insert(c, "meeting", { subject: `Kick-off ${uniq()}`, scheduled_at: NOON, calendar_event_id: event.calendar_event_id, transcript_vault_id: tape.doc_id });
      const note = await insert(c, "meeting_note", { meeting_id: m.meeting_id });
      return { row: m, name: m.subject, gone: [event.calendar_event_id, tape.doc_id, note.meeting_note_id] };
    },
    task: async (c) => {
      const user = await paper.staff(c);
      const t = await insert(c, "task", { title: `Call the depot ${uniq()}`, created_by: user.user_id });
      const under = await insert(c, "task", { title: "Then write to them", created_by: user.user_id, parent_task_id: t.task_id });
      const step = await insert(c, "task_subtask", { task_id: t.task_id, title: "Find the number" });
      const told = await insert(c, "workspace_reminder", { owner_type: "task", owner_id: under.task_id, ordinal: 1 });
      return { row: t, name: t.title, gone: [under.task_id, step.task_subtask_id, told.workspace_reminder_id] };
    },
    calendar_event: async (c) => {
      const e = await insert(c, "calendar_event", { title: `Rehearsal ${uniq()}`, start_at: NOON, end_at: LATER, is_deleted: true });
      const who = await insert(c, "calendar_participant", { calendar_event_id: e.calendar_event_id, external_name: "Ada Testperson" });
      return { row: e, name: e.title, status: "DELETED", gone: [who.calendar_participant_id] };
    },
    vacancy: async (c) => {
      const v = await insert(c, "vacancy", { title: `Test driver ${uniq()}`, status: "OPEN", posted_to_website: true, published_at: "2026-12-01T08:00:00Z" });
      const question = await insert(c, "vacancy_question", { vacancy_id: v.vacancy_id, position: 1, question: "Can you drive?" });
      const cv = await scanned(c, `vacancy:${v.vacancy_id}`, "cv.pdf");
      const a = await insert(c, "job_applicant", { vacancy_id: v.vacancy_id, full_name: "Ada Testperson", cv_vault_id: cv.doc_id });
      await insert(c, "applicant_answer", { applicant_id: a.applicant_id, vacancy_question_id: question.vacancy_question_id });
      return { row: v, name: v.title, gone: [question.vacancy_question_id, a.applicant_id, cv.doc_id], warns: /^Vacancy Test driver \w+ was published on the website on 01\/12\/2026\.$/m };
    },
    job_applicant: async (c) => {
      const v = await insert(c, "vacancy", { title: `Test clerk ${uniq()}`, status: "OPEN" });
      const user = await paper.staff(c);
      const cv = await scanned(c, `vacancy:${v.vacancy_id}`, "cv.pdf");
      const a = await insert(c, "job_applicant", { vacancy_id: v.vacancy_id, full_name: `Ada Testperson ${uniq()}`, email: `ada-${uniq()}@example.test`, cv_vault_id: cv.doc_id });
      const event = await insert(c, "calendar_event", { title: "Interview", start_at: NOON, end_at: LATER });
      const talk = await insert(c, "candidate_interview", { applicant_id: a.applicant_id, vacancy_id: v.vacancy_id, title: "First talk", starts_at: NOON, ends_at: LATER, format: "PHONE", calendar_event_id: event.calendar_event_id });
      await insert(c, "candidate_interview_feedback", { candidate_interview_id: talk.candidate_interview_id, applicant_id: a.applicant_id, user_id: user.user_id });
      await insert(c, "candidate_note", { applicant_id: a.applicant_id, body_html: "<p>Good</p>", body_text: "Good" });
      const diploma = await scanned(c, `applicant:${a.applicant_id}`, "diploma.pdf");
      const doc = await insert(c, "candidate_document", { applicant_id: a.applicant_id, vault_doc_id: diploma.doc_id, label: "Diploma", source: "CANDIDATE" });
      const asked = await insert(c, "candidate_document_request", { applicant_id: a.applicant_id, token_hash: uniq(), expires_at: LATER });
      await insert(c, "candidate_document_request_item", { candidate_document_request_id: asked.candidate_document_request_id, label: "Diploma", position: 1, candidate_document_id: doc.candidate_document_id });
      const bench = await insert(c, "talent_pool", { applicant_id: a.applicant_id, full_name: a.full_name });
      return {
        row: a, search: a.email, name: a.full_name, stays: ["vacancy", v.vacancy_id],
        gone: [a.email, cv.doc_id, diploma.doc_id, event.calendar_event_id, talk.candidate_interview_id, asked.candidate_document_request_id, bench.talent_pool_id],
      };
    },
    talent_pool: async (c) => {
      const cv = await scanned(c, null, "cv.pdf");
      const t = await insert(c, "talent_pool", { full_name: `Ada Testperson ${uniq()}`, cv_vault_id: cv.doc_id });
      return { row: t, name: t.full_name, gone: [cv.doc_id] };
    },
    leave_request: async (c) => {
      const e = await employee(c);
      const kind = await one(c, "SELECT leave_type_id FROM leave_type ORDER BY created_at LIMIT 1") || await insert(c, "leave_type", { code: `T${uniq()}`, name: "Test leave" });
      const proof = await scanned(c, null, "note.pdf");
      const l = await insert(c, "leave_request", { employee_id: e.employee_id, kind: "leave", leave_type_id: kind.leave_type_id, starts_on: "2026-12-14", ends_on: "2026-12-15", status: "APPROVED", days: 2, document_vault_id: proof.doc_id });
      const taken = await insert(c, "leave_ledger", { employee_id: e.employee_id, leave_type_id: kind.leave_type_id, period_year: 2026, kind: "TAKEN", days: -2, leave_request_id: l.leave_request_id });
      // One day it was counted on, and one HR corrected by hand: that one stays.
      const away = await insert(c, "attendance_day", { employee_id: e.employee_id, work_date: "2026-12-14", status: "ON_LEAVE", leave_request_id: l.leave_request_id });
      const corrected = await insert(c, "attendance_day", { employee_id: e.employee_id, work_date: "2026-12-15", status: "ON_LEAVE", corrected_status: "PRESENT", leave_request_id: l.leave_request_id });
      return {
        row: l, search: e.full_name, name: `${e.full_name}, 14/12/2026 to 15/12/2026`, gone: [proof.doc_id, taken.leave_ledger_id, away.attendance_day_id],
        stays: ["attendance_day", corrected.attendance_day_id], notes: "1 attendance day counted as Leave Request",
      };
    },
    attendance_day: async (c) => {
      const e = await employee(c);
      const clock = await insert(c, "attendance_log", { employee_id: e.employee_id, clock_in_at: NOON });
      const asked = await insert(c, "hr_query", { employee_id: e.employee_id, subject: "Late", body: "Why?", source: "CLOCK_IN", work_date: "2026-12-14", attendance_id: clock.attendance_id });
      const weekly = await insert(c, "hr_query", { employee_id: e.employee_id, subject: "This week", body: "Why?", source: "WEEKLY", work_date: "2026-12-14" });
      const day = await insert(c, "attendance_day", { employee_id: e.employee_id, work_date: "2026-12-14", status: "LATE", attendance_id: clock.attendance_id, hr_query_id: asked.hr_query_id });
      return { row: day, search: e.full_name, name: `${e.full_name}, 14/12/2026`, gone: [clock.attendance_id, asked.hr_query_id], stays: ["hr_query", weekly.hr_query_id] };
    },
    appraisal_cycle: async (c) => {
      const e = await employee(c);
      const y = await insert(c, "appraisal_cycle", { code: `T-${uniq()}`, name: `Test round ${uniq()}`, starts_on: "2026-07-01", ends_on: "2026-12-31", status: "RELEASED" });
      const goal = await insert(c, "kpi_target", { employee_id: e.employee_id, appraisal_cycle_id: y.appraisal_cycle_id, period_code: "2026-H2", metric: "Files closed" });
      const mark = await insert(c, "appraisal", { employee_id: e.employee_id, kpi_target_id: goal.kpi_target_id, appraisal_cycle_id: y.appraisal_cycle_id, period_code: "2026-H2" });
      const review = await insert(c, "appraisal_review", { employee_id: e.employee_id, appraisal_cycle_id: y.appraisal_cycle_id });
      const bonus = await insert(c, "employee_earning", { employee_id: e.employee_id, entity_id: entityId, period_code: "2026-12", kind: "BONUS", amount: 5000, source_ref: `appraisal:${mark.appraisal_id}` });
      return { row: y, name: y.name, gone: [goal.kpi_target_id, mark.appraisal_id, review.appraisal_review_id, bonus.employee_earning_id], stays: ["employee", e.employee_id] };
    },
    training: async (c) => {
      const e = await employee(c);
      const event = await insert(c, "calendar_event", { title: "Forklift", start_at: NOON, end_at: LATER });
      const t = await insert(c, "training", { title: `Forklift ${uniq()}`, scheduled_on: "2026-12-14", status: "DONE", calendar_event_id: event.calendar_event_id });
      const certificate = await scanned(c, `training:${t.training_id}`, "certificate.pdf");
      const seat = await insert(c, "training_attendance", { training_id: t.training_id, employee_id: e.employee_id, attended: true, certificate_vault_id: certificate.doc_id });
      return { row: t, name: t.title, gone: [event.calendar_event_id, certificate.doc_id, seat.training_attendance_id] };
    },
    onboarding_checklist: async (c) => {
      const e = await employee(c);
      const o = await insert(c, "onboarding_checklist", { employee_id: e.employee_id, status: "OPEN" });
      const item = await insert(c, "onboarding_item", { onboarding_checklist_id: o.onboarding_checklist_id, label: "Give the badge" });
      return { row: o, search: e.full_name, name: e.full_name, gone: [item.onboarding_item_id], stays: ["employee", e.employee_id] };
    },
    vehicle: async (c) => {
      const v = await vehicle(c);
      const card = await scanned(c, null, "insurance.pdf");
      const insured = await insert(c, "vehicle_compliance", { vehicle_id: v.vehicle_id, kind: "INSURANCE", document_vault_id: card.doc_id });
      const fuel = await insert(c, "fuel_log", { vehicle_id: v.vehicle_id, litres: 40, cost: 30000 });
      const trip = await insert(c, "fleet_dispatch", { vehicle_id: v.vehicle_id, status: "RETURNED" });
      const repair = await insert(c, "work_order", { vehicle_id: v.vehicle_id, kind: "CORRECTIVE", cost: 45000 });
      const crash = await insert(c, "fleet_incident", { vehicle_id: v.vehicle_id, severity: "MINOR" });
      const claim = await insert(c, "fleet_claim", { fleet_incident_id: crash.fleet_incident_id });
      return { row: v, name: v.registration, gone: [card.doc_id, insured.compliance_id, fuel.fuel_log_id, trip.fleet_dispatch_id, repair.work_order_id, crash.fleet_incident_id, claim.fleet_claim_id] };
    },
    driver_license: async (c) => {
      const e = await employee(c);
      const copy = await scanned(c, null, "licence.pdf");
      const l = await insert(c, "driver_license", { employee_id: e.employee_id, license_class: "C", license_number: `L${uniq()}`, document_vault_id: copy.doc_id });
      return { row: l, search: l.license_number, name: `${e.full_name}, ${l.license_number}`, gone: [copy.doc_id], stays: ["employee", e.employee_id] };
    },
    fleet_dispatch: async (c) => {
      const v = await vehicle(c);
      const t = await insert(c, "fleet_dispatch", { vehicle_id: v.vehicle_id, status: "OUT", check_out_at: NOON });
      return { row: t, search: v.registration, name: `${v.registration}, 14/12/2026`, stays: ["vehicle", v.vehicle_id] };
    },
    work_order: async (c) => {
      const v = await vehicle(c);
      const w = await insert(c, "work_order", { vehicle_id: v.vehicle_id, kind: "PREVENTIVE", opened_on: "2026-12-14", cost: 45000, status: "DONE" });
      const part = await insert(c, "work_order_part", { work_order_id: w.work_order_id, label: "Filter", qty: 1, unit_cost: 45000 });
      return { row: w, search: v.registration, name: `${v.registration}, 14/12/2026`, gone: [part.work_order_part_id], stays: ["vehicle", v.vehicle_id] };
    },
    asset: async (c) => {
      const a = await insert(c, "asset", { entity_id: entityId, tag: `T-${uniq()}`, label: "Test pallet truck", acquisition_cost: 900000, useful_life_months: 36, acquired_on: "2026-12-01" });
      const month = await insert(c, "depreciation_schedule", { asset_id: a.asset_id, period_code: "2026-12", amount: 25000, posted: false });
      const v = await vehicle(c, { asset_id: a.asset_id });
      const asked = await insert(c, "cash_request", { doc_number: `PRQ-T-${uniq()}`, amount: 900000, status: "DRAFT", source_kind: "ASSET_PURCHASE", source_id: a.asset_id });
      return { row: a, search: a.tag, name: `${a.tag} Test pallet truck`, numbers: ["Payment Request"], gone: [month.depreciation_id, asked.cash_request_id], stays: ["vehicle", v.vehicle_id] };
    },
    office_expense: async (c) => {
      const asked = await insert(c, "cash_request", { doc_number: `PRQ-T-${uniq()}`, amount: 15000, status: "DRAFT", origin: "LEGACY_OFFICE_EXPENSE" });
      const o = await insert(c, "office_expense", { entity_id: entityId, category: "SUPPLIES", label: `Test paper ${uniq()}`, amount: 15000, expense_date: "2026-12-14", expense_coa: "6051", currency: "XAF", cash_request_id: asked.cash_request_id });
      return { row: o, name: o.label, numbers: ["Payment Request"], gone: [asked.cash_request_id] };
    },
    library_document: async (c) => {
      const f = await scanned(c, null, `loose-${uniq()}.pdf`);
      return { row: f, name: f.original_name, what: "File", bare: true };
    },
    comms_group: async (c) => {
      const user = await paper.staff(c);
      const other = await paper.staff(c);
      const g = await insert(c, "comms_group", { name: `Rehearsal ${uniq()}`, kind: "PROJECT", created_by: user.user_id, avatar_ref: `/media/tenant_test/avatars/group_${uniq()}.webp` });
      await insert(c, "comms_member", { group_id: g.group_id, user_id: user.user_id });
      const media = await insert(c, "comms_media", { group_id: g.group_id, kind: "IMAGE", storage_path: `tenant_test/chat/media_${uniq()}.jpg`, content_type: "image/jpeg", size_bytes: 10, original_name: "depot.jpg" });
      const doc = await scanned(c, `comms_group:${g.group_id}`, "plan.pdf");
      const first = await insert(c, "comms_message", { group_id: g.group_id, sender_user_id: user.user_id, body: "Here is the plan" });
      const answer = await insert(c, "comms_message", { group_id: g.group_id, sender_user_id: other.user_id, body: "Thank you", reply_to_message_id: first.message_id });
      await insert(c, "comms_attachment", { message_id: first.message_id, attachment_kind: "MEDIA", media_id: media.media_id });
      await insert(c, "comms_attachment", { message_id: first.message_id, attachment_kind: "VAULT", vault_id: doc.doc_id });
      const call = await insert(c, "comms_call", { group_id: g.group_id, caller_id: user.user_id, callee_id: other.user_id, status: "ENDED" });
      const tape = await insert(c, "comms_call_recording", { call_id: call.call_id, side: "caller", part_index: 1, part_count: 1, vault_ref: `tenant_test/calls/${uniq()}.webm`, media_type: "audio/webm", size_bytes: 10, duration_seconds: 5 });
      return {
        row: g, name: g.name, gone: [media.media_id, doc.doc_id, first.message_id, answer.message_id, call.call_id, tape.recording_id],
        stored: [media.storage_path, tape.vault_ref, g.avatar_ref.replace("/media/", "")], notes: "The sealed copy of what was written in it stays, like the audit trail.",
      };
    },
  };

  test("every kind without a number is tested here", () => {
    const { EVERYDAY } = require("../../src/services/platform/purge/everyday");
    expect(Object.keys(KINDS).sort()).toEqual(Object.keys(EVERYDAY).sort());
  });

  test.each(Object.keys(KINDS))("%s: found by name, goes with everything only it uses, and nothing names it any more", async (type) => {
    await inTx(async (c) => {
      const made = await KINDS[type](c);
      const t = types.TYPES[type];
      const id = idOf(type, made.row);
      const user = await paper.staff(c);
      // Whatever people do around any record: approvals, signatures, bells, tasks, emails. A loose document has none.
      const around = made.bare ? null : await paper.leaveTraces(c, { ref: `${t.table}:${id}`, user, connection: await paper.mailbox(c), docType: t.table.toUpperCase() });

      const found = (await t.find(c, { text: made.search || String(made.name) })).find((r) => r.id === id);
      expect(found).toBeTruthy();
      expect(found.number).toMatch(made.name instanceof RegExp ? made.name : new RegExp(`^${made.name}$`));
      if (made.status) expect(found.status).toBe(made.status);

      const p = await build(c, type, made.row);
      expect(messages(p)).toBe("");
      expect(p.root).toMatchObject({ what: made.what || t.label, number: found.number });
      // It has none itself; the payment request that goes with it does.
      expect(p.numbers.map((n) => n.what)).toEqual(made.numbers || []);
      if (made.warns) expect(p.warnings.map((w) => w.message).join("\n")).toMatch(made.warns);
      if (made.notes) expect(notes(p)).toContain(made.notes);
      for (const path of made.stored || []) expect(p.files.map((f) => f.storage_path)).toContain(path);

      const out = await execute.run(c, p, meta());
      expect(out.total).toBe(p.total);
      const traces = around ? [around.pdf.doc_id, around.request.request_id, around.window.window_id, around.todo.task_id, around.draft.email_draft_id] : [];
      expect(await leftBehind(c, [id, ...(made.gone || []), ...traces])).toEqual([]);
      if (made.stays) expect(await has(c, made.stays[0], types.TYPES[made.stays[0]] ? types.TYPES[made.stays[0]].pk : `${made.stays[0]}_id`, made.stays[1])).toBe(true);
      if (around) expect(await has(c, "email_message", "email_message_id", around.received.email_message_id)).toBe(true);
    });
  });

  /* ── meetings and tasks ───────────────────────────────────────────────── */

  test("a personal task is never read out, and the other dates of a repeating one go with it", async () => {
    await inTx(async (c) => {
      const user = await paper.staff(c);
      const secret = await insert(c, "task", { title: `Doctor ${uniq()}`, created_by: user.user_id, is_personal: true });
      expect(await types.TYPES.task.find(c, { text: secret.title })).toEqual([]);
      const mine = (await types.TYPES.task.find(c, { text: user.full_name })).find((r) => r.id === secret.task_id);
      expect(mine.number).toBe(`Personal, ${user.full_name}`);
      expect((await build(c, "task", secret)).root.number).toBe(`Personal, ${user.full_name}`);

      const first = await insert(c, "task", { title: "Weekly check", created_by: user.user_id, recurrence_rule: "FREQ=WEEKLY" });
      await c.query("UPDATE task SET recurrence_series_id = task_id WHERE task_id = $1", [first.task_id]);
      const second = await insert(c, "task", { title: "Weekly check", created_by: user.user_id, recurrence_rule: "FREQ=WEEKLY", recurrence_series_id: first.task_id });
      const p = await build(c, "task", first);
      expect(offered(p)).toEqual([["task", "related", true]]);
      expect(p.candidates[0].why).toBe("another date of the same repeating task");
      const kept = await build(c, "task", first, { exclude: [`task:${second.task_id}`] });
      await execute.run(c, kept, meta());
      expect(await one(c, "SELECT recurrence_series_id FROM task WHERE task_id = $1", [second.task_id])).toEqual({ recurrence_series_id: null });
    });
  });

  test("a calendar event leaves the meeting it was made for, and offers it", async () => {
    await inTx(async (c) => {
      const { row: meeting } = await KINDS.meeting(c);
      const event = { calendar_event_id: meeting.calendar_event_id };
      const p = await build(c, "calendar_event", event);
      expect(offered(p)).toEqual([["meeting", "related", false]]);
      await execute.run(c, p, meta());
      expect(await one(c, "SELECT calendar_event_id FROM meeting WHERE meeting_id = $1", [meeting.meeting_id])).toEqual({ calendar_event_id: null });
    });
  });

  /* ── recruitment ──────────────────────────────────────────────────────── */

  test("a CV stays with the person while another of their applications holds it", async () => {
    await inTx(async (c) => {
      const v = await insert(c, "vacancy", { title: "First job", status: "CLOSED" });
      const w = await insert(c, "vacancy", { title: "Second job", status: "OPEN" });
      const cv = await scanned(c, `vacancy:${v.vacancy_id}`, "cv.pdf");
      const a = await insert(c, "job_applicant", { vacancy_id: v.vacancy_id, full_name: "Ada Testperson", cv_vault_id: cv.doc_id });
      const again = await insert(c, "job_applicant", { vacancy_id: w.vacancy_id, full_name: "Ada Testperson", cv_vault_id: cv.doc_id, sourced_from_applicant_id: a.applicant_id });

      // The application alone: the CV is still on the second one.
      const alone = await build(c, "job_applicant", a);
      expect(offered(alone)).toEqual([["job_applicant", "related", false]]);
      expect(alone.files).toEqual([]);
      // The whole vacancy: the CV was filed under it, and moves to the person who stays.
      const p = await build(c, "vacancy", v);
      expect(p.files).toEqual([]);
      await execute.run(c, p, meta());
      expect(await leftBehind(c, [v.vacancy_id, a.applicant_id])).toEqual([]);
      expect(await one(c, "SELECT entity_ref FROM document_vault WHERE doc_id = $1", [cv.doc_id])).toEqual({ entity_ref: `applicant:${again.applicant_id}` });
      // With the last of them, it goes.
      expect((await build(c, "job_applicant", again)).files.map((f) => f.doc_id)).toEqual([cv.doc_id]);
    });
  });

  test("an applicant unticked stays without the vacancy; one who was hired leaves their employee record", async () => {
    await inTx(async (c) => {
      const e = await employee(c);
      const v = await insert(c, "vacancy", { title: "Test job", status: "OPEN" });
      const a = await insert(c, "job_applicant", { vacancy_id: v.vacancy_id, full_name: "Ada Testperson", status: "HIRED", employee_id: e.employee_id });
      const list = await insert(c, "onboarding_checklist", { employee_id: e.employee_id, applicant_id: a.applicant_id, status: "OPEN" });
      const kept = await build(c, "vacancy", v, { exclude: [`job_applicant:${a.applicant_id}`] });
      expect(kept.nodes.map((n) => n.table)).toEqual(["vacancy"]);
      expect(kept.unlink.map((u) => `${u.table}.${u.column}`)).toEqual(["job_applicant.vacancy_id"]);

      const p = await build(c, "vacancy", v);
      expect(notes(p)).toBe(`Applicant Ada Testperson was hired. The employee record of ${e.full_name} stays: a person is purged on their own.`);
      await execute.run(c, p, meta());
      expect(await has(c, "employee", "employee_id", e.employee_id)).toBe(true);
      expect(await one(c, "SELECT applicant_id FROM onboarding_checklist WHERE onboarding_checklist_id = $1", [list.onboarding_checklist_id])).toEqual({ applicant_id: null });
    });
  });

  /* ── staff time: only before anything is on a payslip ─────────────────── */

  test("leave and attendance are refused once a payroll of their month was run with the person in it", async () => {
    await inTx(async (c) => {
      const { row: leave } = await KINDS.leave_request(c);
      const { row: day } = await KINDS.attendance_day(c);
      const named = async (type, row) => (await build(c, type, row)).root.number;
      // Another month, or a run that was taken back, changes nothing.
      for (const row of [leave, day]) {
        await payroll(c, row, "2026-11");
        const back = await payroll(c, row, "2026-12");
        await c.query("UPDATE payroll_run SET cancelled_at = now() WHERE payroll_run_id = $1", [back.payroll_run_id]);
      }
      expect(messages(await build(c, "leave_request", leave))).toBe("");
      expect(messages(await build(c, "attendance_day", day))).toBe("");

      for (const row of [leave, day]) await c.query("UPDATE payroll_run r SET cancelled_at = NULL FROM payroll_run_item i WHERE i.payroll_run_id = r.payroll_run_id AND i.employee_id = $1", [row.employee_id]);
      expect(messages(await build(c, "leave_request", leave))).toBe(`The payroll of 12/2026 was run with Leave Request ${await named("leave_request", leave)} in it, so it cannot be removed. Leave this one out.`);
      expect(messages(await build(c, "attendance_day", day))).toBe(`The payroll of 12/2026 was run with Attendance Day ${await named("attendance_day", day)} in it, so it cannot be removed. Leave this one out.`);
      // Leave nobody approved never reached the payslip.
      await c.query("UPDATE leave_request SET status = 'REJECTED' WHERE leave_request_id = $1", [leave.leave_request_id]);
      expect(messages(await build(c, "leave_request", leave))).toBe("");
    });
  });

  test("an appraisal cycle is refused once a reward it gave is on a payslip, even one not validated yet", async () => {
    await inTx(async (c) => {
      const { row: cycle, gone } = await KINDS.appraisal_cycle(c);
      const bonus = gone[3];
      const said = `A reward given in Appraisal Cycle ${cycle.name} is already on a payslip, so it cannot be removed. Leave this one out.`;
      const { employee_id: person } = await one(c, "SELECT employee_id FROM employee_earning WHERE employee_earning_id = $1", [bonus]);
      const run = await payroll(c, { employee_id: person }, "2026-12", { status: "COMPUTED", breakdown: { cash_lines: [{ ref: `employee_earning:${bonus}`, amount: 5000 }] } });
      expect(messages(await build(c, "appraisal_cycle", cycle))).toBe(said);
      await c.query("UPDATE payroll_run SET cancelled_at = now() WHERE payroll_run_id = $1", [run.payroll_run_id]);
      expect(messages(await build(c, "appraisal_cycle", cycle))).toBe("");
      await c.query("UPDATE employee_earning SET status = 'APPLIED' WHERE employee_earning_id = $1", [bonus]);
      expect(messages(await build(c, "appraisal_cycle", cycle))).toBe(said);
    });
  });

  test("an attendance day stays while a sanction rests on the question it raised", async () => {
    await inTx(async (c) => {
      const { row: day } = await KINDS.attendance_day(c);
      await insert(c, "hr_sanction", { employee_id: day.employee_id, hr_query_id: day.hr_query_id, type: "WARNING", reason: "Late again" });
      const p = await build(c, "attendance_day", day);
      expect(messages(p)).toBe(`The question asked about Attendance Day ${p.root.number} led to a sanction, which stays. Leave this one out.`);
    });
  });

  /* ── fleet, assets, office: only while nothing is in the accounts ─────── */

  test("a vehicle, a work order, an asset or an office expense whose cost is in the accounts is refused", async () => {
    await inTx(async (c) => {
      const { row: v } = await KINDS.vehicle(c);
      const fuel = await one(c, "SELECT fuel_log_id FROM fuel_log WHERE vehicle_id = $1", [v.vehicle_id]);
      const repair = await one(c, "SELECT work_order_id FROM work_order WHERE vehicle_id = $1", [v.vehicle_id]);
      await c.query("UPDATE fuel_log SET entry_id = $2 WHERE fuel_log_id = $1", [fuel.fuel_log_id, (await post(c, `fuel_log:${fuel.fuel_log_id}`)).entry_id]);
      expect(messages(await build(c, "vehicle", v))).toBe(`The fuel of Vehicle ${v.registration} is in the accounts, so it cannot be removed. Leave this one out.`);
      await c.query("UPDATE fuel_log SET entry_id = NULL WHERE fuel_log_id = $1", [fuel.fuel_log_id]);

      // Known only by the entry that names it.
      await c.query("DELETE FROM fuel_log WHERE fuel_log_id = $1", [fuel.fuel_log_id]);
      await post(c, `work_order:${repair.work_order_id}`);
      const work = await build(c, "work_order", repair);
      expect(messages(work)).toBe(`Work Order ${work.root.number} is in the accounts, so it cannot be removed. Leave this one out.`);
      // Under its vehicle it can be unticked, and the vehicle goes without it.
      expect(messages(await build(c, "vehicle", v))).toBe(`Work Order ${work.root.number} is in the accounts, so it cannot be removed. Untick it to keep it.`);
      const without = await build(c, "vehicle", v, { exclude: [`work_order:${repair.work_order_id}`] });
      expect(messages(without)).toBe("");
      expect(without.unlink.map((u) => `${u.table}.${u.column}`)).toContain("work_order.vehicle_id");

      const { row: a } = await KINDS.asset(c);
      const entry = await post(c, `asset:${a.asset_id}`);
      await c.query("UPDATE depreciation_schedule SET posted = true, entry_id = $2 WHERE asset_id = $1", [a.asset_id, entry.entry_id]);
      expect(messages(await build(c, "asset", a))).toBe(
        `The depreciation of Asset ${a.tag} Test pallet truck is in the accounts, so it cannot be removed. Leave this one out.`,
      );
      const { row: o } = await KINDS.office_expense(c);
      await c.query("UPDATE office_expense SET status = 'POSTED' WHERE office_expense_id = $1", [o.office_expense_id]);
      expect(messages(await build(c, "office_expense", o))).toBe(`Office Expense ${o.label} is in the accounts, so it cannot be removed. Leave this one out.`);
    });
  });

  test("an operation file takes its simulations and dispatches, and only offers its chat group", async () => {
    await inTx(async (c) => {
      const f = await file(c);
      const s = await insert(c, "extra_charge_simulation", { dossier_id: f.dossier_id, shipping_line: "Testing Line" });
      const trip = await insert(c, "fleet_dispatch", { dossier_id: f.dossier_id, vehicle_id: (await vehicle(c)).vehicle_id });
      const g = await insert(c, "comms_group", { name: f.ref, kind: "DOSSIER", dossier_id: f.dossier_id });
      const p = await build(c, "dossier", f);
      expect(offered(p)).toEqual([["extra_charge_simulation", "child", true], ["fleet_dispatch", "child", true], ["comms_group", "related", false]]);
      await execute.run(c, p, meta());
      expect(await leftBehind(c, [f.dossier_id, s.extra_charge_simulation_id, trip.fleet_dispatch_id])).toEqual([]);
      expect(await one(c, "SELECT dossier_id FROM comms_group WHERE group_id = $1", [g.group_id])).toEqual({ dossier_id: null });
    });
  });

  /* ── the Library and the chat ─────────────────────────────────────────── */

  test("only a document filed against nothing and used by nothing is offered", async () => {
    await inTx(async (c) => {
      const f = await file(c);
      const filed = await scanned(c, `dossier:${f.dossier_id}`, `filed-${uniq()}.pdf`);
      const picture = await insert(c, "document_vault", { storage_path: "pending://x", original_name: `site-${uniq()}.jpg`, doc_type: "SITE_MEDIA" });
      for (const x of [filed, picture]) expect(await types.TYPES.library_document.find(c, { text: x.original_name })).toEqual([]);
      expect(messages(await build(c, "library_document", filed))).toBe(`File ${filed.original_name} is filed under another record. Purge that record instead: its files go with it.`);

      const loose = await scanned(c, null, `loose-${uniq()}.pdf`);
      const connection = await paper.mailbox(c);
      const thread = await insert(c, "email_thread", { email_connection_id: connection.email_connection_id, thread_key: uniq(), subject: "Here it is" });
      const sent = await insert(c, "email_message", { email_thread_id: thread.email_thread_id, email_connection_id: connection.email_connection_id, direction: "OUT", from_address: connection.email_address });
      const attached = await insert(c, "email_attachment", { email_message_id: sent.email_message_id, vault_id: loose.doc_id, direction: "OUT", filename: loose.original_name });
      expect(messages(await build(c, "library_document", loose))).toBe(`File ${loose.original_name} is still used by email attachment. Remove it there first, or leave this one out.`);
      await c.query("DELETE FROM email_attachment WHERE email_attachment_id = $1", [attached.email_attachment_id]);
      const p = await build(c, "library_document", loose);
      expect(messages(p)).toBe("");
      expect(p.files.map((x) => x.doc_id)).toEqual([loose.doc_id]);
    });
  });

  test("the sealed copy of a chat stays, a certified one is refused, and so is a conversation between two people", async () => {
    await inTx(async (c) => {
      const { row: g, gone } = await KINDS.comms_group(c);
      // The same photo, sent on to another group.
      const elsewhere = await insert(c, "comms_group", { name: "Elsewhere", kind: "PROJECT" });
      const on = await insert(c, "comms_message", { group_id: elsewhere.group_id, body: "Look" });
      const sentOn = await insert(c, "comms_attachment", { message_id: on.message_id, attachment_kind: "MEDIA", media_id: gone[0] });
      const p = await build(c, "comms_group", g);
      expect(notes(p)).toContain(`1 file of Chat Group ${g.name} was forwarded to another conversation, which loses it too.`);
      expect(p.warnings).toEqual([]);

      const written = () => one(c, "SELECT count(*)::int AS n FROM comms_history WHERE conversation_key = $1 AND kind = 'SENT'", [g.group_id]);
      expect((await written()).n).toBe(2);
      await c.query("SAVEPOINT before_purge");
      await execute.run(c, p, meta());
      expect((await written()).n).toBe(2);
      expect(await one(c, "SELECT media_id FROM comms_attachment WHERE attachment_id = $1", [sentOn.attachment_id])).toEqual({ media_id: null });
      await c.query("ROLLBACK TO SAVEPOINT before_purge");

      const user = await paper.staff(c);
      const [from, to] = [gone[2], gone[3]];
      const certificate = await insert(c, "comms_certificate", {
        number: `CRT-${uniq()}`, surface: "CHAT", conversation_key: g.group_id, conversation_name: g.name, language: "en", from_message_id: from, to_message_id: to,
        period_from: NOON, period_to: LATER, time_zone: "UTC", message_count: 2, counts: {}, participants: {}, content_hash: "a".repeat(64), file_hash: "b".repeat(64),
        doc_id: gone[1], verify_code: uniq(), requested_by: user.user_id,
      });
      expect(messages(await build(c, "comms_group", g))).toBe(`A certificate was made of Chat Group ${g.name} (${certificate.number}), so the chat it certifies is kept. Leave this one out.`);

      const two = await insert(c, "comms_group", { name: `Ada and Zoelle ${uniq()}`, kind: "DIRECT" });
      expect(await types.TYPES.comms_group.find(c, { text: two.name })).toEqual([]);
      expect(messages(await build(c, "comms_group", two))).toBe(`Chat Group ${two.name} is a conversation between two people, not a group, so it is not purged. Leave this one out.`);
    });
  });

  test("several kinds go in one request, each planned once", async () => {
    await inTx(async (c) => {
      const { row: v, gone } = await KINDS.vehicle(c);
      const { row: g } = await KINDS.comms_group(c);
      const items = [["work_order", gone[4]], ["comms_group", g.group_id], ["vehicle", v.vehicle_id]].map(([type, id]) => ({ type, id }));
      const p = await batch.build(c, { items });
      expect(messages(p)).toBe("");
      expect(p.root.what).toBe("1 vehicle, 1 work order and 1 chat group");
      expect(p.items.find((it) => it.type === "work_order").covered_by).toBe(`Vehicle ${v.registration}`);
      expect(notes(p)).toContain("sealed copy");
      expect(p.mail.choice).toBe("unlink");
      await batch.run(c, p, meta());
      expect(await leftBehind(c, [v.vehicle_id, g.group_id, gone[4]])).toEqual([]);
    });
  });
});
