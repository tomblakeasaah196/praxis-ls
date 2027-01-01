"use strict";
/**
 * The company wall (ACC-09), against a real schema: with the switch on, the
 * people of one company cannot see the people of another in the same workspace.
 *
 * Everything here reads as a login Postgres holds to the rules (see
 * helpers/company-wall.js for why that matters). Everything runs in one
 * transaction that is rolled back; self-skips without DATABASE_URL.
 */
const { ensureRole, world, turn, reader } = require("./helpers/company-wall");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("The company wall", () => {
  let pool;
  let su;
  let w;
  let live;
  const one = async (sql, p) => (await su.query(sql, p)).rows[0];
  const ids = (...people) => people.map((p) => p.user).sort();
  let everyone;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    su = await pool.connect();
    await ensureRole(su);
    await su.query("BEGIN");
    w = await world(su, "T1");
    everyone = [w.ann, w.abe, w.sue, w.sam, w.ceo];
    live = reader(su);
    await turn(su, true, { inTransaction: true });
  }, 60_000);
  afterAll(async () => {
    if (su) {
      await su.query("ROLLBACK");
      su.release();
    }
    if (pool) await pool.end();
  });

  // One failed statement must not fail every test after it.
  beforeEach(() => su.query("SAVEPOINT each_test"));
  afterEach(() => su.query("ROLLBACK TO SAVEPOINT each_test"));

  const USERS = "SELECT user_id FROM app_user WHERE user_id = ANY($1::uuid[]) ORDER BY 1";
  const users = (v) => live.list(v, USERS, [everyone.map((p) => p.user)]);
  const staff = (v) => live.list(v, "SELECT employee_id FROM employee WHERE employee_id = ANY($1::uuid[])", [everyone.map((p) => p.staff)]);

  describe("who sees whom", () => {
    it("shows a person their own company and the CEO, both ways", async () => {
      expect(await users(w.ann)).toEqual(ids(w.ann, w.abe, w.ceo));
      expect(await users(w.sue)).toEqual(ids(w.sue, w.sam, w.ceo));
    });

    it("shows a CEO everybody", async () => {
      expect(await users(w.ceo)).toEqual(ids(...everyone));
    });

    it("shows nobody to a connection nobody was named on, or named nonsense", async () => {
      expect(await users(null)).toEqual([]);
      expect(await users("SYSTEM ")).toEqual([]);
      expect(await users("00000000-0000-4000-8000-000000000000")).toEqual(ids(w.ceo));
      expect(await staff(null)).toEqual([]);
    });

    it("keeps a CEO's staff record, and so their pay, with their own company", async () => {
      expect((await staff(w.ann)).sort()).toEqual([w.ann.staff, w.abe.staff].sort());
      expect((await staff(w.sue)).sort()).toEqual([w.sue.staff, w.sam.staff, w.ceo.staff].sort());
    });

    it("lets background work read everybody", async () => {
      expect(await users("system")).toEqual(ids(...everyone));
    });

    it("leaves a login with no company seeing itself and the CEO, and seen by neither side", async () => {
      const lone = await one(
        "INSERT INTO live.app_user (email, full_name, password_hash, status) VALUES ('lone.t1@example.test', 'Lone T1', 'x', 'ACTIVE') RETURNING user_id");
      const seen = await live.list({ user: lone.user_id }, "SELECT user_id FROM app_user");
      expect(seen).toContain(lone.user_id);
      expect(seen).toContain(w.ceo.user);
      expect(seen).not.toContain(w.ann.user);
      for (const v of [w.ann, w.sue]) {
        expect(await live.list(v, "SELECT 1 FROM app_user WHERE user_id = $1", [lone.user_id])).toEqual([]);
      }
    });

    it("answers the same in TEST, for people who are always LIVE and staff who exist only there", async () => {
      const test = reader(su, { schema: "sandbox" });
      await su.query(
        "INSERT INTO sandbox.employee (full_name, entity_id, status, is_active) VALUES ('Only In Test North', $1, 'ACTIVE', true), ('Only In Test South', $2, 'ACTIVE', true)",
        [w.north.id, w.south.id]);
      const q = "SELECT full_name FROM employee WHERE full_name LIKE 'Only In Test %' ORDER BY 1";
      expect(await test.list(w.ann, q)).toEqual(["Only In Test North"]);
      expect(await test.list(w.sue, q)).toEqual(["Only In Test South"]);
      expect(await test.list(w.ceo, q)).toEqual(["Only In Test North", "Only In Test South"]);
      expect(await test.list(null, q)).toEqual([]);
    });
  });

  describe("what hangs from a person", () => {
    let run;
    beforeAll(async () => {
      for (const p of everyone) {
        await su.query("INSERT INTO live.attendance_log (employee_id, clock_in_at) VALUES ($1, now())", [p.staff]);
      }
      run = {};
      for (const [k, co, person] of [["n", w.north, w.abe], ["s", w.south, w.sam]]) {
        const r = await one("INSERT INTO live.payroll_run (entity_id, period_code, status) VALUES ($1, '2026-12', 'OPEN') RETURNING payroll_run_id AS id", [co.id]);
        const i = await one("INSERT INTO live.payroll_run_item (payroll_run_id, employee_id, gross, net_pay) VALUES ($1, $2, 100, 90) RETURNING payroll_run_item_id AS id", [r.id, person.staff]);
        run[k] = { run: r.id, item: i.id };
      }
    });

    it("hides clock-ins, payroll runs and pay lines of the other company", async () => {
      expect((await live.list(w.abe, "SELECT employee_id FROM attendance_log WHERE employee_id = ANY($1::uuid[])", [everyone.map((p) => p.staff)])).sort())
        .toEqual([w.ann.staff, w.abe.staff].sort());
      const runs = [run.n.run, run.s.run];
      expect(await live.list(w.abe, "SELECT payroll_run_id FROM payroll_run WHERE payroll_run_id = ANY($1::uuid[])", [runs])).toEqual([run.n.run]);
      expect(await live.list(w.sue, "SELECT payroll_run_id FROM payroll_run_item WHERE payroll_run_id = ANY($1::uuid[])", [runs])).toEqual([run.s.run]);
      expect(await live.list(w.ceo, "SELECT count(*)::int FROM payroll_run_item WHERE payroll_run_id = ANY($1::uuid[])", [runs])).toEqual([2]);
    });

    it("hides a filed paper by what it is about, and not a business paper", async () => {
      for (const ref of [`payslip:${run.s.item}`, `payslip:${run.n.item}`, `employee:${w.sue.staff}`, "invoice:7d3f0a52-0000-4000-8000-000000000001"]) {
        await su.query("INSERT INTO live.event_log (event_type_key, entity_ref) VALUES ('company.wall.test', $1)", [ref]);
      }
      const q = "SELECT split_part(entity_ref::text, ':', 1) || ':' || right(entity_ref::text, 4) FROM event_log WHERE event_type_key = 'company.wall.test' ORDER BY 1";
      const tail = (k, id) => `${k}:${id.slice(-4)}`;
      expect(await live.list(w.ann, q)).toEqual(["invoice:0001", tail("payslip", run.n.item)]);
      expect(await live.list(w.sue, q)).toEqual([tail("employee", w.sue.staff), "invoice:0001", tail("payslip", run.s.item)].sort());
    });
  });

  describe("a stored paper", () => {
    const vault = require("../../src/modules/vault/document_vault/document_vault.service");
    const file = (ref, title) => one("INSERT INTO live.document_vault (doc_type, entity_ref, title, storage_path, status) VALUES ('EMPLOYEE_DOCUMENT', $1, $2, 'wall/none.pdf', 'VERIFIED') RETURNING doc_id AS id", [ref, title]);
    // The stored bytes are not on this machine: past the wall the store is asked, and only then.
    const open = (v, id) => live.as(v, () => vault.fetchBytes(su, id)).then(() => "opened", (e) => (e.code === "NOT_FOUND" && /Document not found/.test(e.message) ? "no such paper" : "opened"));

    it("is opened by its own side and by a CEO, whoever has its number", async () => {
      const contract = await one("INSERT INTO live.hr_contract (employee_id, kind) VALUES ($1, 'CDI') RETURNING hr_contract_id AS id", [w.sue.staff]);
      for (const ref of [`employee:${w.sue.staff}`, `hr_contract:${contract.id}`]) {
        const doc = await file(ref, `${w.sue.name} paper`);
        expect([ref, await open(w.ann, doc.id), await open(w.sam, doc.id), await open(w.ceo, doc.id)]).toEqual([ref, "no such paper", "opened", "opened"]);
        // Its history, a link that shares it and the page printed to sign it go with it, even when a CEO made them.
        await su.query("INSERT INTO live.immutable_ledger (actor_user_id, action, module_key, entity_ref, after_json) VALUES ($1, 'wall.paper', 'MOD-64', $2, $3)", [w.ceo.user, `document_vault:${doc.id}`, { title: `${w.sue.name} paper` }]);
        await su.query("INSERT INTO live.signature_print_job (entity_ref, doc_type, content_hash, print_code) VALUES ($1, 'EMPLOYMENT_CONTRACT', 'x', $2)", [ref, doc.id.replace(/-/g, "").slice(0, 18).toUpperCase()]);
        await su.query("INSERT INTO live.signature_ingest (source, document_vault_id, match_status) VALUES ('UPLOAD', $1, 'REVIEW')", [doc.id]);
        const counts = [
          ["SELECT 1 FROM immutable_ledger WHERE entity_ref = $1", `document_vault:${doc.id}`],
          ["SELECT 1 FROM signature_print_job WHERE entity_ref = $1", ref],
          ["SELECT 1 FROM signature_ingest WHERE document_vault_id = $1", doc.id]];
        for (const [q, p] of counts) {
          expect([q, (await live.list(w.ann, q, [p])).length, (await live.list(w.sam, q, [p])).length]).toEqual([q, 0, 1]);
        }
      }
    });

    it("of the business is opened by both", async () => {
      const doc = await file("invoice:7d3f0a52-0000-4000-8000-000000000001", "Invoice");
      expect([await open(w.ann, doc.id), await open(w.sue, doc.id)]).toEqual(["opened", "opened"]);
    });

    describe("brought by email, of which one copy is kept (16610)", () => {
      const library = require("../../src/modules/vault/document_vault/document_vault.library");
      const trash = require("../../src/modules/vault/document_vault/document_vault.trash");
      const intake = require("../../src/modules/mail/binding/intake.service");
      const box = (p) => one("INSERT INTO live.email_connection (email_address, provider, kind, owner_user_id) VALUES ($1, 'imap_smtp', 'PERSONAL', $2) RETURNING email_connection_id AS id", [`f${Math.random().toString(36).slice(2)}@example.test`, p.user]);
      const email = async (b, subject) => {
        const t = await one("INSERT INTO live.email_thread (email_connection_id, thread_key) VALUES ($1, gen_random_uuid()::text) RETURNING email_thread_id AS id", [b.id]);
        return one("INSERT INTO live.email_message (email_connection_id, email_thread_id, direction, subject, from_address, message_id_header) VALUES ($1, $2, 'IN', $3, 'client@example.test', '<' || gen_random_uuid() || '@example.test>') RETURNING email_message_id AS id", [b.id, t.id, subject]);
      };
      const carry = (m, doc) => one("INSERT INTO live.email_attachment (email_message_id, vault_id, filename) VALUES ($1, $2, 'Proforma.pdf') RETURNING email_attachment_id AS id", [m.id, doc.id]);
      const subjectSeen = (v, doc) => live.list(v, `SELECT ${library.columns().mail_subject} FROM document_vault dv ${library.REF_JOIN} WHERE dv.doc_id = $1`, [doc.id]);
      let first;
      let doc;
      beforeEach(async () => {
        first = await email(await box(w.sue), "Between ourselves");
        doc = await file(`email_message:${first.id}`, "Proforma");
        await carry(first, doc);
      });

      it("is hidden while only the other side's email carries it, and opened once an email of one's own does", async () => {
        expect([await open(w.ann, doc.id), await open(w.sue, doc.id)]).toEqual(["no such paper", "opened"]);
        await carry(await email(await box(w.ann), "For Ann"), doc);
        expect([await open(w.ann, doc.id), await open(w.sue, doc.id), await open(w.ceo, doc.id), await open(null, doc.id)])
          .toEqual(["opened", "opened", "opened", "no such paper"]);
      });

      it("does not say the subject of the first email to the side it is hidden from", async () => {
        await carry(await email(await box(w.ann), "For Ann"), doc);
        expect([await subjectSeen(w.ann, doc), await subjectSeen(w.sue, doc), await subjectSeen(w.ceo, doc)])
          .toEqual([[null], ["Between ourselves"], ["Between ourselves"]]);
      });

      it("is read and filed through one's own email, and neither changed nor removed", async () => {
        const a = await carry(await email(await box(w.ann), "For Ann"), doc);
        const changed = await live.as(w.ann, () => su.query("UPDATE document_vault SET title = 'x' WHERE doc_id = $1", [doc.id]));
        expect(changed.rowCount).toBe(0);
        const removed = await live.as(w.ann, () => trash.removeFromLibrary({ query: (q, p) => (/^(BEGIN|COMMIT|ROLLBACK)$/.test(q) ? { rows: [] } : su.query(q, p)) },
          { ids: [doc.id], actor: { user_id: w.ann.user }, allowed: async () => true }));
        expect([removed.removed, removed.refused.map((r) => r.code)]).toEqual([[], ["SHARED_FILE"]]);

        const type = await one("INSERT INTO live.dictionary_ref (kind, code, name_en, name_fr) VALUES ('DOCUMENT_TYPE', 'WALL_PROFORMA', 'Pro forma', 'Pro forma') RETURNING ref_id AS id");
        const k = await one("INSERT INTO live.email_attachment_classification (email_attachment_id, suggested_doc_type_code, confidence, status) VALUES ($1, 'WALL_PROFORMA', 0.9, 'SUGGESTED') RETURNING email_attachment_classification_id AS id", [a.id]);
        const viewers = require("../../src/shared/db/viewer");
        await live.as(w.ann, async () => {
          await viewers.setViewer(su, w.ann.user);
          try { await intake.accept(su, k.id, {}, { user_id: w.ann.user }); } finally { viewers.forget(su); }
        });
        expect((await one("SELECT doc_type_ref_id AS id FROM live.document_vault WHERE doc_id = $1", [doc.id])).id).toBe(type.id);
      });

      it("stays with the person it is about when it is a contract somebody emailed", async () => {
        const contract = await one("INSERT INTO live.hr_contract (employee_id, kind) VALUES ($1, 'CDI') RETURNING hr_contract_id AS id", [w.sue.staff]);
        const paper = await file(`hr_contract:${contract.id}`, "Contract");
        await carry(await email(await box(w.ann), "Signed"), paper);
        expect([await open(w.ann, paper.id), await open(w.sam, paper.id)]).toEqual(["no such paper", "opened"]);
      });
    });
  });

  it("can look up every kind of record it knows, and answers no when it is nowhere", async () => {
    // Postgres does not check these lookups when the migration runs: a wrong
    // column name would only show as an error on the page that asks.
    const { rows: [{ src }] } = await su.query("SELECT pg_get_functiondef('live.company_wall_about_ok'::regproc) AS src");
    const kinds = [...new Set([...src.split("NOT IN (")[1].split(")")[0].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]))];
    expect(kinds.length).toBeGreaterThan(35);
    for (const schema of ["live", "sandbox"]) {
      for (const kind of kinds) {
        const { rows } = await su.query(`SELECT ${schema}.company_wall_ref_ok($1, '{}', '{}', NULL) AS ok`, [`${kind}:7d3f0a52-0000-4000-8000-000000000001`]);
        // Named by what they contain; a group, a mailbox or a training that does not exist hides nothing.
        expect([kind, rows[0].ok]).toEqual([kind, ["comms_group", "training", "vacancy", "applicant", "job_applicant", "email_connection"].includes(kind)]);
      }
    }
  });

  it("knows every table that points at a person: behind the wall, or a trace with a reason", async () => {
    // A trace: a business record that says WHO only by an id. The row stays, and
    // its name is read through person_seen or staff_seen. If a new table fails
    // here, ask: is the row itself about a person, or lists them (give it the
    // policy in its own migration, doc/COMPANY_WALL.md), or is it business (add it)?
    const TRACES = {
      money: ["cash_count", "client_master", "costing_nudge", "costing_request_notice", "debt_reminder_person", "fx_rate_daily", "fx_sync_run",
        "regie_advance", "supplier_master", "tax_calendar", "treasury_account", "treasury_account_signatory"],
      sales: ["contact_enquiry", "contact_enquiry_response", "insight_article", "lead", "lead_activity", "quote_request", "quote_request_attachment"],
      operations: ["fleet_dispatch", "fleet_incident", "milestone_rebaseline_log", "q_ticket_reply"],
      companies: ["company_seal_holder", "entity_establishment", "entity_tax_registration"],
      "clients and their portal, whose users are not staff": ["client_message", "client_message_cursor", "client_notify_person", "portal_invite",
        "portal_login_code", "portal_passkey", "portal_push_subscription", "portal_session", "portal_user"],
      "mail, by who is on the mailbox": ["email_inbound_legacy", "email_message", "email_send_queue", "email_server_draft", "email_thread", "email_thread_lock", "email_thread_note", "email_thread_share"],
      "papers and their signatures": ["document_activity", "signature_mark", "signature_otp", "signature_render", "signing_password_guard", "signing_window"],
      "never listed to anybody": ["idempotency_key"],
      // Business records whose only link to a person is who made, checked, approved
      // or is in charge of them. Looked at one by one, 29/12/2026.
      "who did it": `
      access_review advance_allocation ai_budget_period ai_feature_flag ai_vendor_credential attachment_extraction bank_statement cash_request_payment
      client_application client_application_form client_bank_account client_document client_email_not_paper client_place client_onboarding_step client_onboarding_template client_request
      close_checklist company_letter compliance_doc_received compliance_doc_request compliance_waiver corporate_entity costing costing_approval_snapshot
      costing_request costing_version cycle_count debt_change debt_charge debt_file_share debt_party debt_rate_change debt_reminder delivery_note
      deposit_invoice dictionary_item dictionary_item_bin_event dictionary_posting_review dossier dossier_extra_charge dossier_reconciliation
      dossier_reconciliation_document dossier_reconciliation_settlement email_attachment email_attachment_classification email_binding_suggestion
      email_stream_rule entity_document entity_letterhead entity_letterhead_line entity_registration execution_card extra_charge_simulation
      extra_charge_tariff goods_received_note hr_contract_template invoice invoice_advance_move invoice_client_bundle journal_entry mail_send_point_binding
      margin_simulation meeting meeting_discovery_section meeting_note milestone_instance office_expense outflow_override party_change_request
      party_registration party_signatory party_verified_domain payment_proof payroll_config purchase_order purchase_order_payment purchase_request reconciliation
      reconciliation_match regie_claim regie_retirement service_type_web_profile setting site_about site_ai_profile site_careers
      site_credential site_leader site_page site_partner site_social_link site_theme statement_profile stock_movement success_story supplier_bank_account
      supplier_document supplier_invoice supplier_invoice_payment task_dependency transit_order treasury_account_document treasury_category
      treasury_transfer wms_equipment`.trim().split(/\s+/),
    };
    // By the column's name, or by the key it holds: created_by and organiser_id
    // point at a person as surely as user_id does.
    const { rows } = await su.query(
      `SELECT DISTINCT c.relname AS t FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        WHERE c.relnamespace = 'live'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition
          AND ((a.atttypid = 'uuid'::regtype AND a.attname ~ '(^|_)(user|employee)_id$')
            OR EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'f' AND a.attnum = ANY (k.conkey)
                          AND k.confrelid IN ('live.app_user'::regclass, 'live.employee'::regclass)))
          AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'company_wall')`);
    expect(rows.map((r) => r.t).sort()).toEqual(Object.values(TRACES).flat().sort());
  });

  it("knows every table that keeps a copy of a name, an email or a phone, and how each is kept from the other side", async () => {
    // A copy says who somebody is whatever the rule on their own record. If a new
    // column fails here: can it hold one of our own people? Then give the table the
    // policy, or read the column through wall-words (asRead, told). If not, say who.
    const COPIES = {
      "said through wall-words when read": ["dossier.closed_by_name", "milestone_commitment_change.changed_by_name", "milestone_taken_off.taken_off_by_name",
        "q_ticket_reply.author_label", "recruitment_mail_template.updated_by_name", "reference_document.removed_by_name",
        "treasury_account_signatory.email", "treasury_account_signatory.full_name", "treasury_account_signatory.phone", "workflow_version.changed_by_name"],
      "a client, a supplier, a lead or a visitor": ["careers_alert.email", "client_application.signatory_email", "client_application.signatory_name",
        "client_beneficial_owner.full_name", "client_contact.email", "client_contact.phone", "client_master.email", "client_master.phone", "client_message.author_email",
        "client_place.contact_name", "client_place.contact_phone",
        "client_request.answered_by_email", "contact_enquiry.email", "contact_enquiry.phone", "debt_party.contact_name", "debt_party.email", "debt_party.phone",
        "dossier.delivery_contact_name", "dossier.delivery_contact_phone", "dossier.pickup_contact_name", "dossier.pickup_contact_phone",
        "lead.contact_name", "lead.email", "lead.phone", "party_signatory.email", "party_signatory.full_name", "party_signatory.phone", "payment_proof.submitted_by_email", "portal_access.invited_by_email", "portal_access.subject_email",
        "portal_notify_sent.subject_email", "portal_notify_setting.subject_email", "portal_user.email", "portal_user.full_name", "q_ticket.raised_by_email",
        "quotation.answered_by_email", "quotation.answered_by_name", "quote_request.requester_email", "quote_request.requester_phone",
        "supplier_beneficial_owner.full_name", "supplier_contact.email", "supplier_contact.phone", "supplier_master.email"],
      "the company's own address": ["corporate_entity.email", "corporate_entity.phone", "entity_contact.email", "entity_contact.phone"],
      "a paper as it was issued, printed the same for everybody": ["delivery_note.phone", "delivery_note.received_by_name", "transit_order.signed_by_name"],
      "the public website": ["insight_article.byline_name", "site_leader.email", "site_leader.full_name", "site_leader.phone"],
      "no screen or export reads it": ["dictionary_item_bin_event.actor_name"],
      "somebody else's web page": ["comms_link_preview.author_name"],
    };
    const { rows } = await su.query(
      `SELECT c.relname || '.' || a.attname AS col FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
         JOIN pg_type y ON y.oid = a.atttypid
        WHERE c.relnamespace = 'live'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND y.typname IN ('text', 'varchar', 'citext')
          AND a.attname ~ '(^|_)(full_name|by_name|author_name|actor_name|user_name|employee_name|signatory_name|contact_name|author_label|email|phone)$|^byline_name$'
          AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'company_wall')`);
    expect(rows.map((r) => r.col).sort()).toEqual(Object.values(COPIES).flat().sort());
  });

  it("knows every name kept beside somebody else's row, and that a rule on the row does not cover it", async () => {
    // The table has a rule, but by another person than the one named. If a new column
    // fails here: read it through wall-words, or say why its name is the row's own business.
    const BESIDE = {
      "said through wall-words when read": ["candidate_activity.actor_name", "candidate_document.uploaded_by_name", "candidate_document_request.created_by_name",
        "candidate_interview.created_by_name", "candidate_interview.panel_names", "candidate_interview_feedback.user_name", "candidate_note.author_name",
        "candidate_view_grant.granted_by_name", "email_certified_copy.issued_by_name", "purge_log.actor_name"],
      "signed by the person's own company or a CEO": ["hr_contract.countersigned_by_name", "hr_contract.signed_by_name"],
      "somebody from outside": ["comms_auditor_thread.auditor_name"],
      "the person the row is about": ["salary_advance_request.employee_name"],
    };
    const { rows } = await su.query(
      `SELECT c.relname || '.' || a.attname AS col FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
         JOIN pg_type y ON y.oid = a.atttypid JOIN pg_policy p ON p.polrelid = c.oid AND p.polname = 'company_wall'
        WHERE c.relnamespace = 'live'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND y.typname IN ('text', 'varchar', 'citext', '_text', '_citext')
          AND a.attname ~ '(^|_)(by_name|author_name|actor_name|user_name|employee_name|auditor_name|names)$'`);
    expect(rows.map((r) => r.col).sort()).toEqual(Object.values(BESIDE).flat().sort());
  });

  it("hides the other company's people in the lists that name them", async () => {
    const ask = await one("INSERT INTO live.reading_request (shelf, document_id, edition_id, due_on, asked_by) VALUES ('own', gen_random_uuid(), gen_random_uuid(), CURRENT_DATE, $1) RETURNING request_id AS id", [w.ceo.user]);
    await su.query("INSERT INTO live.reading_request_person (request_id, user_id) VALUES ($1, $2), ($1, $3)", [ask.id, w.ann.user, w.sue.user]);
    expect(await live.list(w.ann, "SELECT user_id FROM reading_request_person WHERE request_id = $1", [ask.id])).toEqual([w.ann.user]);
    for (const p of [w.ann, w.sue]) {
      await su.query("INSERT INTO live.entity_person (entity_id, role, full_name, employee_id) SELECT entity_id, 'OFFICER', full_name, employee_id FROM live.employee WHERE employee_id = $1", [p.staff]);
    }
    expect(await live.list(w.sue, "SELECT employee_id FROM entity_person WHERE employee_id = ANY($1::uuid[])", [[w.ann.staff, w.sue.staff]])).toEqual([w.sue.staff]);
  });

  /** The queue opens for every approver (APP-52): what it lists, what the home page counts, and what its window opens. */
  it("keeps the other company's leave out of an approver's queue, its count and its window", async () => {
    const queue = require("../../src/modules/workflow/workflow.repo");
    const raised = {};
    for (const p of [w.abe, w.sam]) {
      const leave = await one("INSERT INTO live.leave_request (employee_id, kind) VALUES ($1, 'leave') RETURNING leave_request_id AS id", [p.staff]);
      raised[p.user] = await one("INSERT INTO live.approval_task (entity_ref, module_key, status) VALUES ($1, 'MOD-16', 'PENDING') RETURNING approval_task_id AS id", [`leave_request:${leave.id}`]);
    }
    const north = raised[w.abe.user].id;
    const south = raised[w.sam.user].id;
    // The same right in both companies: only the wall can tell them apart.
    const seen = (p) => live.as(p, async () => {
      const viewer = { userId: p.user, roleIds: [], moduleKeys: ["MOD-16"], grants: [], isCeo: p === w.ceo };
      const rows = await queue.listApprovals(su, { status: "PENDING", limit: 200 }, viewer);
      const { sql, params } = queue.pendingCount(viewer);
      const opens = async (id) => (await queue.listApprovals(su, { approval_task_id: id, limit: 1 }, viewer)).length;
      return {
        listed: rows.map((r) => r.approval_task_id).filter((id) => [north, south].includes(id)).sort(),
        counted: (await su.query(sql, params)).rows[0].awaiting - rows.length,
        opens: [await opens(north), await opens(south)],
      };
    });
    expect(await seen(w.ann)).toEqual({ listed: [north], counted: 0, opens: [1, 0] });
    expect(await seen(w.sue)).toEqual({ listed: [south], counted: 0, opens: [0, 1] });
    expect(await seen(w.ceo)).toEqual({ listed: [north, south].sort(), counted: 0, opens: [1, 1] });
  });

  describe("chat, calls, tasks and the audit log", () => {
    const group = async (kind, ...people) => {
      const g = await one("INSERT INTO live.comms_group (name, kind) VALUES ('wall', $1) RETURNING group_id AS id", [kind]);
      for (const p of people) {
        await su.query("INSERT INTO live.comms_member (group_id, user_id) VALUES ($1, $2)", [g.id, p.user]);
        await su.query("INSERT INTO live.comms_message (group_id, sender_user_id, body) VALUES ($1, $2, $3)", [g.id, p.user, `from ${p.name}`]);
      }
      return g.id;
    };

    it("hides a chat between hidden people, and a hidden member and their words in a mixed group", async () => {
      const south = await group("DIRECT", w.sue, w.sam);
      const mixed = await group("GROUP", w.ann, w.sue, w.ceo);
      const withCeo = await group("DIRECT", w.ann, w.ceo);
      const groups = [south, mixed, withCeo];
      const q = "SELECT group_id FROM comms_group WHERE group_id = ANY($1::uuid[])";
      expect((await live.list(w.ann, q, [groups])).sort()).toEqual([mixed, withCeo].sort());
      expect((await live.list(w.sue, q, [groups])).sort()).toEqual([south, mixed].sort());
      expect(await live.list(w.ann, "SELECT count(*)::int FROM comms_message WHERE group_id = $1", [south])).toEqual([0]);
      expect((await live.list(w.ann, "SELECT user_id FROM comms_member WHERE group_id = $1", [mixed])).sort()).toEqual(ids(w.ann, w.ceo));
      expect((await live.list(w.ann, "SELECT body FROM comms_message WHERE group_id = $1", [mixed])).sort())
        .toEqual([`from ${w.ann.name}`, `from ${w.ceo.name}`]);
    });

    it("tells of a message only the members who may see its author, a scheduled one sent by a job included", async () => {
      const repo = require("../../src/modules/smartcomm/smartcomm.repo");
      const mixed = await group("GROUP", w.ann, w.abe, w.sue, w.sam, w.ceo);
      for (const viewer of [w.sue, "system"]) {
        const told = await live.as(viewer, () => repo.memberUserIds(su, mixed, w.sue.user));
        expect(told.sort()).toEqual(ids(w.sam, w.ceo));
      }
      expect((await live.as(w.ceo, () => repo.memberUserIds(su, mixed, w.ceo.user))).sort()).toEqual(ids(w.ann, w.abe, w.sue, w.sam));
      const strangers = async (p) => (await live.list("system", "SELECT unnest(live.company_wall_strangers($1))", [p && p.user])).filter((id) => ids(...everyone).includes(id)).sort();
      expect(await strangers(w.ann)).toEqual(ids(w.sue, w.sam));
      expect(await strangers(w.sam)).toEqual(ids(w.ann, w.abe));
      expect(await strangers(w.ceo)).toEqual([]);
      expect(await strangers(null)).toEqual([]);
    });

    it("lets the CEO write to either side, and neither side write to the other", async () => {
      const g = await group("DIRECT", w.ceo, w.ann);
      const msg = "INSERT INTO comms_message (group_id, sender_user_id, body) VALUES ($1, $2, 'hello') RETURNING message_id";
      expect(await live.code(w.ceo, msg, [g, w.ceo.user])).toBeNull();
      expect(await live.code(w.ann, msg, [g, w.ann.user])).toBeNull();
      // Being added to a conversation with somebody hidden is refused as a write.
      const other = await group("DIRECT", w.sue, w.sam);
      expect(await live.code(w.ann, msg, [other, w.ann.user])).toBe("42501");
      expect(await live.code(w.ann, "INSERT INTO comms_member (group_id, user_id) VALUES ($1, $2)", [g, w.sue.user])).toBe("42501");
    });

    it("hides a task between hidden people and keeps one given to the reader", async () => {
      const task = async (by, to, title) => su.query("INSERT INTO live.task (title, created_by, assigned_to) VALUES ($1, $2, $3)", [title, by.user, to.user]);
      await task(w.sue, w.sam, "wall south");
      await task(w.ceo, w.ann, "wall from the ceo");
      await task(w.ann, w.abe, "wall north");
      const q = "SELECT title FROM task WHERE title LIKE 'wall %' ORDER BY 1";
      expect(await live.list(w.ann, q)).toEqual(["wall from the ceo", "wall north"]);
      expect(await live.list(w.sam, q)).toEqual(["wall south"]);
    });

    it("writes an audit line whoever it is about, keeps its seal unbroken, and hides it from the other side", async () => {
      const write = "INSERT INTO immutable_ledger (actor_user_id, action, entity_ref, after_json) VALUES ($1, 'wall_test', $2, $3)";
      await live.rows(w.ann, write, [w.ann.user, `employee:${w.abe.staff}`, "{}"]);
      await live.rows(w.sue, write, [w.sue.user, `employee:${w.sam.staff}`, "{}"]);
      await live.rows(w.ann, write, [w.ann.user, `invoice:${w.abe.staff}`, JSON.stringify({ employee_id: w.sam.staff })]);
      const all = (await su.query("SELECT before_hash, after_hash, entity_ref FROM live.immutable_ledger WHERE action = 'wall_test' ORDER BY created_at, ledger_id")).rows;
      expect(all).toHaveLength(3);
      const seals = new Set(all.map((r) => r.after_hash));
      expect(all.filter((r) => seals.has(r.before_hash))).toHaveLength(2);
      const q = "SELECT entity_ref FROM immutable_ledger WHERE action = 'wall_test' ORDER BY 1";
      expect(await live.list(w.abe, q)).toEqual([`employee:${w.abe.staff}`]);
      expect(await live.list(w.sam, q)).toEqual([`employee:${w.sam.staff}`]);
    });
  });

  describe("writing still works for the reader's own company", () => {
    it("adds a staff member, reads them back, changes them and upserts", async () => {
      const rows = await live.rows(w.abe,
        "INSERT INTO employee (full_name, entity_id, status, is_active) VALUES ('New North', $1, 'ACTIVE', true) RETURNING employee_id, entity_id", [w.north.id]);
      expect(rows[0].entity_id).toBe(w.north.id);
      expect(await live.rows(w.abe, "UPDATE employee SET job_title = 'Clerk' WHERE employee_id = $1 RETURNING job_title", [rows[0].employee_id])).toEqual([{ job_title: "Clerk" }]);
      expect(await live.code(w.abe, "INSERT INTO attendance_log (employee_id, clock_in_at) VALUES ($1, now()) RETURNING attendance_id", [rows[0].employee_id])).toBeNull();
      const pref = "INSERT INTO comms_user_presence (user_id, last_seen_at) VALUES ($1, now()) ON CONFLICT (user_id) DO UPDATE SET last_seen_at = now() RETURNING user_id";
      expect(await live.code(w.abe, pref, [w.abe.user])).toBeNull();
      expect(await live.code(w.abe, pref, [w.abe.user])).toBeNull();
    });

    it("keeps the copies TEST holds of them", async () => {
      await live.rows(w.abe, "UPDATE employee SET job_title = 'Followed' WHERE employee_id = $1", [w.ann.staff]);
      expect((await su.query("SELECT job_title FROM sandbox.employee WHERE employee_id = $1", [w.ann.staff])).rows).toEqual([{ job_title: "Followed" }]);
    });

    it("keeps the checks that must read every row able to, in both schemas", async () => {
      // A later migration that replaces one of these must write SECURITY
      // DEFINER again, or it would judge by what the writer may see.
      const { rows } = await su.query(
        `SELECT n.nspname || '.' || p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname IN ('live', 'sandbox') AND NOT p.prosecdef
            AND p.proname IN ('ledger_chain_hash', 'comms_history_chain', 'sandbox_follow_live', 'sandbox_follow_live_scope', 'user_role_personal_owner', 'assert_one_exit')`);
      expect(rows).toEqual([]);
    });

    it("refuses to add, move or touch somebody across", async () => {
      expect(await live.code(w.abe, "INSERT INTO employee (full_name, entity_id, status) VALUES ('Spy', $1, 'ACTIVE')", [w.south.id])).toBe("42501");
      expect(await live.code(w.abe, "UPDATE employee SET entity_id = $1 WHERE employee_id = $2", [w.south.id, w.ann.staff])).toBe("42501");
      expect(await live.rows(w.abe, "UPDATE employee SET base_salary = 1 WHERE employee_id = $1 RETURNING 1", [w.sam.staff])).toEqual([]);
      expect(await live.rows(w.abe, "DELETE FROM employee WHERE employee_id = $1 RETURNING 1", [w.sam.staff])).toEqual([]);
    });

    it("keeps a record that points at somebody hidden: the reference still holds", async () => {
      // A foreign key is checked as the table's owner, whom no rule stops.
      const id = (await one("INSERT INTO live.task (title, created_by, assigned_to) VALUES ('wall ref', $1, $2) RETURNING task_id", [w.sue.user, w.ann.user])).task_id;
      expect(await live.rows(w.ann, "UPDATE task SET status = status WHERE task_id = $1 RETURNING created_by", [id])).toEqual([{ created_by: w.sue.user }]);
    });
  });

  describe("everybody added has a company", () => {
    const wall = require("../../src/services/tenant/company-wall.service");
    const put = (who, wanted) => live.as(who, () => wall.companyFor(su, wanted)).catch((e) => e.code);
    const login = (who, record) => live.as(who, () => wall.assertHasCompany(su, record)).then(() => "fine", (e) => e.code);

    it("puts new staff in the reader's own company, asks a CEO which, and lets only a CEO choose the other", async () => {
      expect(await put(w.abe, undefined)).toBe(w.north.id);
      expect(await put(w.abe, w.north.id)).toBe(w.north.id);
      expect(await put(w.abe, w.south.id)).toBe("CEO_ONLY");
      expect(await put(w.ceo, w.north.id)).toBe(w.north.id);
      expect(await put(w.ceo, undefined)).toBe("COMPANY_NEEDED");
      expect([await login(w.ceo, null), await login(w.abe, null), await login(w.abe, w.ann.staff)]).toEqual(["COMPANY_NEEDED", "COMPANY_NEEDED", "fine"]);
    });

    it("asks nothing with the wall off", async () => {
      await turn(su, false, { inTransaction: true });
      expect(await put(w.abe, undefined)).toBeUndefined();
      expect(await put(w.abe, w.south.id)).toBe(w.south.id);
      expect(await login(w.abe, null)).toBe("fine");
    });
  });

  describe("departments, whose names say what the other company does", () => {
    const wall = require("../../src/services/tenant/company-wall.service");
    const add = async (code, entity = null, parent = null) => (await one(
      "INSERT INTO live.scope (code, name, entity_id, parent_scope_id) VALUES ($1, $2, $3, $4) RETURNING scope_id AS id", [`${code}T1`, code, entity, parent])).id;
    const place = (p, scope) => su.query("UPDATE live.employee SET scope_id = $2 WHERE employee_id = $1", [p.staff, scope]);
    const seen = async (v, map) => {
      const got = await live.list(v, "SELECT scope_id FROM scope WHERE scope_id = ANY($1::uuid[])", [Object.values(map)]);
      return Object.keys(map).filter((k) => got.includes(map[k])).sort();
    };

    it("belong, with no company on them, to the company of the people in and under them", async () => {
      const t = {};
      t.head = await add("HEAD");
      t.north = await add("NORTH", w.north.id, t.head);
      t.sales = await add("SALES", null, t.head);
      t.desk = await add("DESK", null, t.sales);
      t.empty = await add("EMPTY", null, t.sales);
      t.board = await add("BOARD", null, t.head);
      t.free = await add("FREE");
      await place(w.ann, t.north);
      await place(w.sue, t.desk);
      await place(w.ceo, t.board);
      expect(await seen(w.ann, t)).toEqual(["board", "free", "head", "north"]);
      expect(await seen(w.sue, t)).toEqual(["board", "desk", "empty", "free", "head", "sales"]);
      expect(await seen(w.ceo, t)).toEqual(Object.keys(t).sort());
      // Shared, it is on both charts.
      await place(w.abe, t.sales);
      expect(await seen(w.ann, t)).toEqual(["board", "empty", "free", "head", "north", "sales"]);
    });

    it("carry their audit lines and their vacancies with them", async () => {
      const desk = await add("DESK");
      const gone = "00000000-0000-4000-8000-0000000000aa";
      await place(w.sue, desk);
      await su.query("INSERT INTO live.immutable_ledger (action, module_key, entity_ref, after_json) SELECT 'scope.created', 'MOD-67', 'scope:' || x, '{}' FROM unnest($1::text[]) x", [[desk, gone]]);
      await su.query("INSERT INTO live.vacancy (title, scope_id) VALUES ('Desk clerk T1', $1)", [desk]);
      const lines = (v) => live.list(v, "SELECT entity_ref FROM immutable_ledger WHERE entity_ref = ANY($1::text[])", [[`scope:${desk}`, `scope:${gone}`]]);
      const roles = (v) => live.list(v, "SELECT title FROM vacancy WHERE title = 'Desk clerk T1'");
      expect([await lines(w.ann), await roles(w.ann)]).toEqual([[], []]);
      expect([await lines(w.sue), await roles(w.sue)]).toEqual([[`scope:${desk}`], ["Desk clerk T1"]]);
      expect(await lines(w.ceo)).toHaveLength(2);
    });

    it("are added to the adder's company, or the one above, and a CEO chooses", async () => {
      const north = await add("NORTH", w.north.id);
      const put = (who, wanted, under) => live.as(who, () => wall.companyForDepartment(su, wanted, under)).catch((e) => e.code);
      expect(await put(w.abe, undefined, null)).toBe(w.north.id);
      expect(await put(w.abe, w.south.id, null)).toBe("CEO_ONLY");
      expect(await put(w.ceo, undefined, north)).toBe(w.north.id);
      expect(await put(w.ceo, w.south.id, null)).toBe(w.south.id);
      expect(await put(w.ceo, undefined, null)).toBeNull();
      await turn(su, false, { inTransaction: true });
      expect(await put(w.abe, undefined, null)).toBeUndefined();
    });

    it("are printed one company at a time by a CEO, and as one chart by everybody else", async () => {
      const chart = require("../../src/modules/master/employees/employees.orgchart");
      const apart = (v) => live.as(v, () => chart.companiesApart(su));
      expect((await apart(w.ceo)).map((c) => c.entity_id)).toEqual(expect.arrayContaining([w.north.id, w.south.id]));
      expect(await apart(w.ann)).toEqual([]);
      const rows = await live.as(w.ceo, async () => ({ departments: await chart.departmentRows(su), people: await chart.peopleRows(su) }));
      const north = chart.ofCompany(rows, w.north.id).people.map((p) => p.employee_id);
      expect(north).toEqual(expect.arrayContaining([w.ann.staff, w.abe.staff]));
      expect(north).not.toContain(w.sue.staff);
      await turn(su, false, { inTransaction: true });
      expect(await apart(w.ceo)).toEqual([]);
    });
  });

  describe("a CEO, seen from the other company", () => {
    it("can be found and written to, and nothing of their sign-ins, access notes, auditor or number is shown", async () => {
      const users = require("../../src/modules/security/app_user/app_user.repo");
      await su.query("UPDATE live.app_user SET whatsapp_number = '+237600000001' WHERE user_id = $1", [w.ceo.user]);
      await su.query("INSERT INTO live.user_session (user_id, ip) SELECT unnest($1::uuid[]), '192.0.2.7'", [[w.ceo.user, w.ann.user]]);
      const review = await one("INSERT INTO live.access_review (name) VALUES ('wall') RETURNING review_id AS id");
      await su.query("INSERT INTO live.access_review_entry (review_id, user_id, note) SELECT $1, unnest($2::uuid[]), 'why'", [review.id, [w.ceo.user, w.ann.user]]);
      const card = (v) => live.as(v, () => users.getUserSafe(su, w.ceo.user));
      expect(await card(w.ann)).toMatchObject({ full_name: w.ceo.name, whatsapp_number: null });
      expect(await card(w.sue)).toMatchObject({ whatsapp_number: "+237600000001" });
      for (const q of ["SELECT user_id FROM user_session WHERE ip::text LIKE '192.0.2.7%'", `SELECT user_id FROM access_review_entry WHERE review_id = '${review.id}'`]) {
        expect(await live.list(w.ann, q)).toEqual([w.ann.user]);
        expect(await live.list(w.sue, q)).toEqual([w.ceo.user]);
        expect((await live.list(w.ceo, q)).sort()).toEqual(ids(w.ann, w.ceo));
      }
      expect(await live.list(w.ann, "SELECT whatsapp_number FROM person_seen WHERE user_id = $1", [w.ceo.user])).toEqual([null]);
      // A review started by a Super Admin still covers the CEO they cannot read.
      expect(await live.code(w.ann, "INSERT INTO access_review_entry (review_id, user_id) VALUES ($1, $2)", [review.id, w.ceo.user])).toBeNull();
    });

    it("keeps their own mailbox at home, and shows a shared one by who holds it and who works in it", async () => {
      const box = async (tag, kind, owner, ...members) => {
        const c = await one("INSERT INTO live.email_connection (email_address, provider, kind, owner_user_id) VALUES ($1, 'imap_smtp', $2, $3) RETURNING email_connection_id AS id", [`${tag}.t1@example.test`, kind, owner && owner.user]);
        for (const m of members) await su.query("INSERT INTO live.email_connection_member (email_connection_id, user_id) VALUES ($1, $2)", [c.id, m.user]);
        return c.id;
      };
      const all = {
        ceoOwn: await box("ceo", "PERSONAL", w.ceo),
        annOwn: await box("ann", "PERSONAL", w.ann),
        heldHidden: await box("held-hidden", "SHARED", w.sue),
        heldHiddenWorkedHidden: await box("hh-wh", "SHARED", w.sue, w.sam),
        heldHiddenWorkedSeen: await box("hh-ws", "SHARED", w.sue, w.ann),
        heldSeen: await box("held-seen", "SHARED", w.abe),
        heldSeenWorkedHidden: await box("hs-wh", "SHARED", w.abe, w.sam),
        noHolder: await box("nobody", "SHARED", null),
        noHolderWorkedHidden: await box("n-wh", "SHARED", null, w.sam),
      };
      const got = await live.list(w.ann, "SELECT email_connection_id FROM email_connection WHERE email_connection_id = ANY($1::uuid[])", [Object.values(all)]);
      expect(Object.keys(all).filter((k) => got.includes(all[k])).sort())
        .toEqual(["annOwn", "heldHiddenWorkedSeen", "heldSeen", "heldSeenWorkedHidden", "noHolder"]);
      const own = await live.list(w.sue, "SELECT email_connection_id FROM email_connection WHERE email_connection_id = $1", [all.ceoOwn]);
      expect(own).toEqual([all.ceoOwn]);

      // What was noted about a mailbox, or a conversation in it, is read with it: by the app itself, or by its CEO.
      for (const id of Object.values(all)) {
        const t = await one("INSERT INTO live.email_thread (email_connection_id, thread_key) VALUES ($1, 'wall') RETURNING email_thread_id AS id", [id]);
        for (const ref of [`email_connection:${id}`, `email_thread:${t.id}`]) {
          await su.query("INSERT INTO live.event_log (event_type_key, entity_ref, actor_user_id, payload) VALUES ('wall.mail', $1, $2, $3)", [ref, w.ceo.user, { mailbox: id }]);
        }
      }
      const noted = await live.list(w.ann, "SELECT payload->>'mailbox' FROM event_log WHERE event_type_key = 'wall.mail'");
      expect(noted.sort()).toEqual([...got, ...got].sort());
    });

    it("hides a shared mailbox that carries a hidden person's own address, unless an ordinary colleague works in it", async () => {
      const mail = async (p) => (await one("SELECT email::text AS email FROM live.app_user WHERE user_id = $1", [p.user])).email;
      const box = async (address, owner, ...members) => {
        const c = await one("INSERT INTO live.email_connection (email_address, provider, kind, owner_user_id) VALUES ($1, 'imap_smtp', 'SHARED', $2) RETURNING email_connection_id AS id", [address, owner && owner.user]);
        for (const m of members) await su.query("INSERT INTO live.email_connection_member (email_connection_id, user_id) VALUES ($1, $2)", [c.id, m.user]);
        return c.id;
      };
      const handed = async (tag, from, ...members) => {
        const id = await box(`${tag}.t1@example.test`, null, ...members);
        await su.query("INSERT INTO live.email_access_audit (email_connection_id, action, subject_user_id) VALUES ($1, 'MAILBOX_HANDOVER', $2)", [id, from.user]);
        return id;
      };
      await su.query("UPDATE live.employee SET email = 'sam.work.t1@example.test' WHERE employee_id = $1", [w.sam.staff]);
      const all = {
        login: await box((await mail(w.sue)).toUpperCase(), null, w.ceo),
        workEmail: await box("sam.work.t1@example.test", null, w.ceo),
        handedOver: await handed("left", w.sam, w.ceo),
        handedOverToAColleague: await handed("moved", w.sam, w.ceo, w.abe),
        ours: await handed("ours", w.ann, w.ceo),
        business: await box("info.t1@example.test", null, w.ceo),
      };
      const seenBy = async (p) => {
        const got = await live.list(p, "SELECT email_connection_id FROM email_connection WHERE email_connection_id = ANY($1::uuid[])", [Object.values(all)]);
        return Object.keys(all).filter((k) => got.includes(all[k])).sort();
      };
      expect(await seenBy(w.ann)).toEqual(["business", "handedOverToAColleague", "ours"]);
      expect(await seenBy(w.sam)).toEqual(["business", "handedOver", "handedOverToAColleague", "login", "workEmail"]);
      expect(await seenBy(w.ceo)).toEqual(Object.keys(all).sort());
      // The list of who works in one says no more: not even that a CEO does.
      const membersOf = (p, id) => live.as(p, async () => (await require("../../src/modules/mail/mail/mailbox.repo").listMembers(su, id, { includeRevoked: true })).map((m) => m.user_id).sort());
      expect(await membersOf(w.ann, all.handedOver)).toEqual([]);
      expect(await membersOf(w.sam, all.handedOver)).toEqual([w.ceo.user]);
      expect(await membersOf(w.ann, all.handedOverToAColleague)).toEqual([w.ceo.user, w.abe.user].sort());

      // Neither such a mailbox nor a retired one is named where a sender or a promised answer time is chosen.
      const points = require("../../src/modules/mail/mail/sendpoint.repo");
      const workflow = require("../../src/modules/mail/triage/workflow.service");
      const { send_point_key: key } = await one("SELECT send_point_key FROM live.mail_send_point ORDER BY 1 LIMIT 1");
      await su.query("DELETE FROM live.mail_send_point_binding WHERE send_point_key = $1", [key]);
      for (const id of [all.login, all.business]) {
        await su.query("INSERT INTO live.mail_sla_policy (name, email_connection_id, first_response_minutes, resolution_minutes) VALUES ($2, $1, 60, 120)", [id, `wall ${id}`]);
      }
      const offered = (p) => live.as(p, async () => ({
        points: (await points.listWithBindings(su)).find((x) => x.send_point_key === key).bindings.map((b) => b.email_connection_id),
        bound: ((await points.bindingFor(su, key)) || {}).email_connection_id || null,
        policies: (await workflow.listPolicies(su)).filter((x) => x.name.startsWith("wall ")).map((x) => x.email_connection_id).sort(),
      }));
      await su.query("INSERT INTO live.mail_send_point_binding (send_point_key, email_connection_id) VALUES ($1, $2)", [key, all.login]);
      expect(await offered(w.ann)).toEqual({ points: [], bound: null, policies: [all.business] });
      expect(await offered(w.sue)).toEqual({ points: [all.login], bound: all.login, policies: [all.login, all.business].sort() });
      await su.query("UPDATE live.email_connection SET status = 'ARCHIVED' WHERE email_connection_id = ANY($1::uuid[])", [[all.login, all.business]]);
      expect(await offered(w.sue)).toEqual({ points: [], bound: null, policies: [] });
    });

    it("says the company, everywhere on a file, for somebody hidden who closed it", async () => {
      const files = require("../../src/modules/operations/operations_file/operations_file.repo");
      const f = await one("INSERT INTO live.dossier (ref, status, closed_at, closed_by, closed_by_name, title) VALUES ($1, 'COMPLETED', now(), $2, $3, 'Wall file') RETURNING dossier_id AS id", [`WALL${Date.now()}`, w.sue.user, w.sue.name]);
      const { VIEWER } = require("../../src/shared/db/viewer");
      // The whole row goes out with the file, beside the closing block made from it.
      const read = (p) => live.as(p, async () => {
        su[VIEWER] = p.user;
        try {
          return [
            JSON.stringify(await files.get(su, f.id)),
            JSON.stringify((await files.list(su, { limit: 200 })).find((x) => x.dossier_id === f.id)),
            JSON.stringify(await files.update(su, f.id, { title: "Wall file" })),
          ];
        } finally { delete su[VIEWER]; }
      });
      const [got, listed, saved] = await read(w.ann);
      for (const said of [got, listed, saved]) expect(said).not.toContain(w.sue.name);
      expect(got).toContain(w.south.name);
      expect((await read(w.sam))[0]).toContain(w.sue.name);
    });

    // Nine signatures are drawn, about a second each on CI, and the first test of a run to draw one also
    // waits for the browser to start (5 to 21 s measured). Jest runs the biggest files first: that can be this one.
    // Eight runs at once on GitHub took it past a minute (31/12/2026), and that held every deploy.
    it("signs as the team alone in a mailbox ordinary people of both companies work in, and as before in every other", async () => {
      const { VIEWER } = require("../../src/shared/db/viewer");
      const signatures = require("../../src/modules/mail/signature/signature.service");
      const box = async (tag, kind, owner, ...members) => {
        const c = await one("INSERT INTO live.email_connection (email_address, provider, kind, owner_user_id, display_name) VALUES ($1, 'imap_smtp', $2, $3, 'Front Desk') RETURNING email_connection_id AS id",
          [`sign-${tag}.t1@example.test`, kind, owner && owner.user]);
        for (const m of members) await su.query("INSERT INTO live.email_connection_member (email_connection_id, user_id) VALUES ($1, $2)", [c.id, m.user]);
        return c.id;
      };
      const boxes = {
        both: await box("both", "SHARED", null, w.ann, w.sue),
        heldAcross: await box("held", "SHARED", w.sue, w.ann),
        ours: await box("ours", "SHARED", null, w.ann, w.abe),
        withCeo: await box("ceo", "SHARED", null, w.ann, w.ceo),
        left: await box("left", "SHARED", null, w.ann, w.sue),
      };
      await su.query("UPDATE live.email_connection_member SET revoked_at = now() WHERE email_connection_id = $1 AND user_id = $2", [boxes.left, w.sue.user]);
      const signed = (p, id, signAs = "TEAM_AND_ME") => live.as(p, async () => {
        su[VIEWER] = p.user;
        try {
          const s = await signatures.resolveFor(su, { userId: p.user, connectionId: id, language: "en", signAs });
          return /Sent by/.test(s.text);
        } finally { delete su[VIEWER]; }
      });
      const all = async (p) => Object.fromEntries(await Object.entries(boxes).reduce(async (done, [k, id]) => [...(await done), [k, await signed(p, id)]], Promise.resolve([])));
      const asked = { both: false, heldAcross: false, ours: true, withCeo: true, left: true };
      expect(await all(w.ann)).toEqual(asked);
      expect(await signed(w.sue, boxes.both)).toBe(false);
      // A CEO's own name there would tell the other company nothing, but the mailbox signs one way for all.
      expect(await signed(w.ceo, boxes.both)).toBe(false);
      expect(await signed(w.ceo, boxes.withCeo)).toBe(true);
      expect(await signed(w.ann, boxes.ours, "TEAM")).toBe(false);
    }, 180_000);

    it("prints every managing director the law asks for, one of the other company too, by name and nothing else", async () => {
      const { VIEWER } = require("../../src/shared/db/viewer");
      const signatures = require("../../src/modules/mail/signature/signature.repo");
      const { line } = require("../../src/modules/mail/signature/signature.statutory");
      const co = await one("INSERT INTO live.corporate_entity (code, legal_name, country_code, legal_form) VALUES ($1, 'Wall Muster UG (haftungsbeschränkt)', 'DE', 'UG') RETURNING entity_id AS id", [`DE${Date.now()}`]);
      await su.query("INSERT INTO live.entity_registration (entity_id, country_code, kind, number, issuing_authority) VALUES ($1, 'DE', 'HRB', '123456', 'Musterstadt')", [co.id]);
      await su.query("INSERT INTO live.entity_address (entity_id, type, city, country_code) VALUES ($1, 'REGISTERED', 'Musterstadt', 'DE')", [co.id]);
      const direct = (name, p, extra = "") => one(`INSERT INTO live.entity_person (entity_id, role, role_tags, full_name, employee_id, title${extra ? ", effective_to" : ""}) VALUES ($1, 'SHAREHOLDER', '{DIRECTOR}', $2, $3, 'Secret Post'${extra ? `, ${extra}` : ""}) RETURNING person_id AS id`, [co.id, name, p && p.staff]);
      const own = await direct("Anna Muster", w.ann);
      await direct("Sina Beispiel", w.sue);
      await direct("Otto Vorher", null, "CURRENT_DATE - 1");
      const [facts, after] = await live.as(w.ann, async () => {
        su[VIEWER] = w.ann.user;
        try {
          const e = await signatures.loadEntity(su, co.id);
          return [e.statutory, (await su.query("SELECT full_name FROM entity_person WHERE entity_id = $1 AND effective_to IS NULL", [co.id])).rows];
        } finally { delete su[VIEWER]; }
      });
      expect(line(facts, "de")).toBe("Wall Muster UG (haftungsbeschränkt) · Sitz: Musterstadt · Registergericht: Amtsgericht Musterstadt · Handelsregister: HRB 123456 · Geschäftsführer: Anna Muster, Sina Beispiel");
      expect(facts.directors).toEqual([{ name: "Anna Muster", person_id: own.id }, { name: "Sina Beispiel", person_id: null }]);
      // And the reader is back behind the wall.
      expect(after).toEqual([{ full_name: "Anna Muster" }]);
    });

    it("says the company for a hidden person named in the log of emails sent, and on an interview's panel", async () => {
      const { VIEWER } = require("../../src/shared/db/viewer");
      const mail = require("../../src/modules/mail/mail/mail.repo");
      const candidates = require("../../src/modules/hr/candidate/candidate.repo");
      const id = `wall-${Date.now()}`;
      await su.query("INSERT INTO live.email_send_log (to_address, subject, status, provider_message_id) VALUES ('ceo-copy.t1@example.test', $1, 'SENT', $2)", [`Leave request for ${w.sue.name}`, id]);
      const a = await one("INSERT INTO live.job_applicant (full_name) VALUES ('Wall Candidate') RETURNING applicant_id AS id");
      const i = await one(
        `INSERT INTO live.candidate_interview (applicant_id, title, starts_at, ends_at, panel_user_ids, panel_names)
         VALUES ($1, 'First talk', now() + interval '1 day', now() + interval '25 hours', $2, $3) RETURNING candidate_interview_id AS id`,
        [a.id, [w.sue.user, w.ann.user], [w.sue.name, w.ann.name]]);
      const read = (p) => live.as(p, async () => {
        su[VIEWER] = p.user;
        try {
          return {
            subject: (await mail.listSentLog(su, { limit: 500 })).find((r) => r.provider_message_id === id).subject,
            panels: [(await candidates.listInterviews(su, a.id))[0], await candidates.getInterview(su, a.id, i.id),
              await candidates.nextInterview(su, a.id), await candidates.updateInterview(su, i.id, { location: "Room 1" })].map((x) => x.panel_names),
          };
        } finally { delete su[VIEWER]; }
      });
      const north = [w.south.name, w.ann.name];
      expect(await read(w.ann)).toEqual({ subject: `Leave request for ${w.south.name}`, panels: [north, north, north, north] });
      const south = [w.sue.name, w.north.name];
      expect(await read(w.sam)).toEqual({ subject: `Leave request for ${w.sue.name}`, panels: [south, south, south, south] });
    });

    it("shows the company, in the mail screens, for a colleague of the other side in a shared mailbox", async () => {
      const drafts = require("../../src/modules/mail/mail/server-draft.repo");
      const notes = require("../../src/modules/mail/binding/notes.service");
      const c = await one("INSERT INTO live.email_connection (email_address, provider, kind, owner_user_id) VALUES ('names.t1@example.test', 'imap_smtp', 'SHARED', $1) RETURNING email_connection_id AS id", [w.abe.user]);
      for (const m of [w.ann, w.sue, w.sam]) await su.query("INSERT INTO live.email_connection_member (email_connection_id, user_id) VALUES ($1, $2)", [c.id, m.user]);
      const t = await one("INSERT INTO live.email_thread (email_connection_id, thread_key) VALUES ($1, 'names') RETURNING email_thread_id AS id", [c.id]);
      const dr = await one(`INSERT INTO live.email_server_draft (email_connection_id, external_message_id, sent_by, sent_at)
        VALUES ($1, 'names-1', $2, now()) RETURNING email_server_draft_id AS id`, [c.id, w.sue.user]);
      for (const m of [w.sue, w.sam]) await su.query("INSERT INTO live.email_draft (user_id, email_connection_id, email_server_draft_id) VALUES ($1, $2, $3)", [m.user, c.id, dr.id]);
      await su.query("INSERT INTO live.email_thread_note (email_thread_id, author_user_id, body) VALUES ($1, $2, 'seen by both')", [t.id, w.sue.user]);
      await su.query("INSERT INTO live.email_send_queue (user_id, email_connection_id, email_server_draft_id, payload, status, release_at) VALUES ($1, $2, $3, '{}', 'SENDING', now())", [w.sue.user, c.id, dr.id]);
      const read = (v) => live.as(v, async () => ({
        sending: (await drafts.beingSent(su, dr.id, t.id)).full_name,
        sent: (await drafts.sentState(su, dr.id)).sent_by_name,
        going: await drafts.continuedBy(su, v.user, dr.id),
        notes: (await notes.list(su, t.id)).map((n) => n.author_name),
      }));
      const south = w.south.name;
      // A draft nobody has sent yet stays with whoever writes it.
      expect(await read(w.ann)).toEqual({ sending: south, sent: south, going: [], notes: [south] });
      expect(await read(w.sam)).toEqual({ sending: w.sue.name, sent: w.sue.name, going: [w.sue.name], notes: [w.sue.name] });
    });
  });

  describe("the organisation chart", () => {
    const chart = require("../../src/modules/master/employees/employees.orgchart");
    const scopes = require("../../src/modules/security/scope/scope.service");
    const people = require("../../src/modules/smartcomm/smartcomm.people");
    // The CEOs of this test's own companies: a database can hold others.
    const drawn = async (v) => {
      const c = await live.as(v, () => chart.orgChart(su));
      return { ...c, ceos: c.ceos.filter((x) => x.employee_id === w.ceo.staff) };
    };
    const mine = (c) => c.people.filter((p) => everyone.some((x) => x.staff === p.employee_id)).map((p) => p.employee_id).sort();

    it("shows the CEO of the other company as a card, outside the people and the totals", async () => {
      const north = await drawn(w.ann);
      expect(north.ceos).toEqual([{ employee_id: w.ceo.staff, full_name: w.ceo.name, job_title: "Officer", company: w.south.name }]);
      expect(mine(north)).toEqual([w.ann.staff, w.abe.staff].sort());
      expect(north.totals.people).toBe(north.people.length);
      // At home the CEO is one of the people, with their record.
      const south = await drawn(w.sue);
      expect(south.ceos).toEqual([]);
      expect(mine(south)).toContain(w.ceo.staff);
      expect((await drawn(w.ceo)).ceos).toEqual([]);
      // A paper of one company names the other's CEO too, and never its staff.
      expect((await live.as(w.ceo, () => chart.ceosNextDoor(su, w.north.id))).map((c) => c.employee_id)).toContain(w.ceo.staff);
      expect((await live.as(w.ceo, () => chart.ceosNextDoor(su, w.south.id))).map((c) => c.employee_id)).not.toContain(w.ceo.staff);
    });

    it("opens a card with their post, and no way to reach them outside the app", async () => {
      const card = await live.as(w.ann, () => people.personCard(su, { userId: w.ceo.user }));
      expect(card).toMatchObject({ full_name: w.ceo.name, job_title: "Officer", user_id: w.ceo.user,
        email: null, phone_mobile: null, phone_desk: null, manager: null, department: null, hired_on: null, employee_id: null });
      expect(await live.as(w.sue, () => people.personCard(su, { userId: w.ceo.user }))).toMatchObject({ email: w.ceo.email, employee_id: w.ceo.staff });
    });

    it("draws both sides when a CEO works in one company and sits, and reports, in the other", async () => {
      const dept = await one("INSERT INTO live.scope (code, name, entity_id) VALUES ('WOPS1', 'North Desk', $1) RETURNING scope_id AS id", [w.north.id]);
      await su.query("UPDATE live.scope SET head_employee_id = $2 WHERE scope_id = $1", [dept.id, w.ceo.staff]);
      await su.query("UPDATE live.employee SET scope_id = $2, reports_to = $3 WHERE employee_id = $1", [w.ceo.staff, dept.id, w.ann.staff]);
      await su.query("UPDATE live.employee SET reports_to = $2 WHERE employee_id = $1", [w.abe.staff, w.ceo.staff]);
      const north = await drawn(w.ann);
      expect(north.departments.find((x) => x.scope_id === dept.id)).toMatchObject({ head_employee_id: w.ceo.staff, headcount: 0 });
      expect(north.people.find((p) => p.employee_id === w.abe.staff).reports_to).toBe(w.ceo.staff);
      const south = await drawn(w.sue);
      expect(south.departments.map((x) => x.scope_id)).not.toContain(dept.id);
      expect(south.people.find((p) => p.employee_id === w.ceo.staff)).toMatchObject({ scope_id: null, reports_to: null });
    });

    it("gives a moved department, and what is under it, the company of the one above", async () => {
      const add = async (code, name, parent = null, entity = null) => (await one(
        "INSERT INTO live.scope (code, name, parent_scope_id, entity_id) VALUES ($1, $2, $3, $4) RETURNING scope_id AS id", [code, name, parent, entity])).id;
      const north = await add("WN1", "North Office", null, w.north.id);
      const south = await add("WS1", "South Office", null, w.south.id);
      const desk = await add("WD1", "Desk", south, w.south.id);
      const corner = await add("WC1", "Corner", desk);
      const sees = async (v) => live.list(v, "SELECT scope_id FROM scope WHERE scope_id = ANY($1::uuid[])", [[desk, corner]]);
      expect(await sees(w.ann)).toEqual([]);
      await live.as(w.ceo, () => scopes.update(su, { id: desk, patch: { parent_scope_id: north }, actor: { user_id: w.ceo.user } }));
      expect((await sees(w.ann)).sort()).toEqual([desk, corner].sort());
      expect(await sees(w.sue)).toEqual([]);
      // One a CEO adds under each side is that side's, and the other never reads it.
      for (const [under, ours, others] of [[north, w.ann, w.sue], [south, w.sue, w.ann]]) {
        const made = await live.as(w.ceo, () => scopes.create(su, { data: { code: `NEW${ours.name.slice(0, 3)}`, name: "New", parent_scope_id: under }, actor: { user_id: w.ceo.user } }));
        const reads = (v) => live.list(v, "SELECT scope_id FROM scope WHERE scope_id = $1", [made.scope_id]);
        expect(await reads(ours)).toEqual([made.scope_id]);
        expect(await reads(others)).toEqual([]);
      }
    });
  });

  describe("what an answer must not give away", () => {
    const wall = require("../../src/services/tenant/company-wall.service");
    const { VIEWER } = require("../../src/shared/db/viewer");
    // Named the way the app names a reader, so that asSystem finds one to put back.
    const named = (v, fn) => live.as(v, async () => { su[VIEWER] = v.user; try { return await fn(); } finally { delete su[VIEWER]; } });
    const said = (v, fn) => named(v, fn).then(() => null, (e) => ({ code: e.code, message: e.message }));

    it("does not say an address, a username or a staff number is used, when a hidden person holds it", async () => {
      await su.query("UPDATE live.app_user SET username = 'sue.t1' WHERE user_id = $1", [w.sue.user]);
      for (const [what, theirs, own] of [["app_user.email", w.sue.email.toUpperCase(), w.abe.email], ["app_user.username", "sue.t1", "nobody.t1"], ["employee.staff_no", "Sue-T1", "Abe-T1"]]) {
        const answer = await said(w.ann, () => wall.assertNotHeldBehind(su, what, theirs));
        expect(answer).toMatchObject({ code: "NOT_AVAILABLE" });
        expect(answer.message).not.toMatch(/already|exist|Sue|South/i);
        // Held by a colleague, or by nobody: today's own words follow.
        expect(await said(w.ann, () => wall.assertNotHeldBehind(su, what, own))).toBeNull();
        expect(await said(w.ceo, () => wall.assertNotHeldBehind(su, what, theirs))).toBeNull();
      }
    });

    it("refuses a CEO a group of both companies, and says why", async () => {
      const both = await said(w.ceo, () => wall.assertOneSide(su, [w.ceo.user, w.ann.user, w.sue.user]));
      expect(both).toMatchObject({ code: "COMPANIES_APART" });
      expect(both.message).toMatch(/kept apart/);
      expect(await said(w.ceo, () => wall.assertOneSide(su, [w.ceo.user, w.sue.user, w.sam.user]))).toBeNull();
      expect(await said(w.ceo, () => wall.assertOneSide(su, [w.ann.user], [w.ceo.user, w.sue.user]))).toMatchObject({ code: "COMPANIES_APART" });
      // One that held both before the wall can still take somebody.
      expect(await said(w.ceo, () => wall.assertOneSide(su, [w.abe.user], [w.ann.user, w.sue.user]))).toBeNull();
    });
  });

  describe("a name copied into a record", () => {
    it("of a bank signatory gives the company, and no way to reach them", async () => {
      const repo = require("../../src/modules/master/treasury_account/treasury_account.repo");
      const service = require("../../src/modules/master/treasury_account/treasury_account.service");
      const { VIEWER } = require("../../src/shared/db/viewer");
      const named = (v, fn) => live.as(v, async () => { su[VIEWER] = v.user; try { return await fn(); } finally { delete su[VIEWER]; } });
      const acc = await one("INSERT INTO live.treasury_account (entity_id, kind, label, coa_code) VALUES ($1, 'BANK', 'Wall bank', (SELECT code FROM live.chart_of_accounts LIMIT 1)) RETURNING treasury_account_id AS id", [w.north.id]);
      const add = (name, mail, user) => su.query(
        "INSERT INTO live.treasury_account_signatory (treasury_account_id, user_id, full_name, email, phone, notes) VALUES ($1, $2, $3, $4, '+237600000009', 'kept at home')", [acc.id, user, name, mail]);
      await add(w.sue.name, w.sue.email, w.sue.user);
      // Typed by hand, and linked to nobody.
      await add(w.sam.name, w.sam.email, null);
      await add(w.abe.name, w.abe.email, w.abe.user);
      const read = (v) => named(v, () => repo.listSignatories(su, acc.id));
      const mine = (await read(w.ann)).filter((r) => r.notes === "kept at home" || r.behind_wall);
      const south = mine.filter((r) => r.behind_wall);
      expect(south).toHaveLength(2);
      for (const r of south) expect(r).toMatchObject({ full_name: w.south.name, email: null, phone: null, notes: null, user_id: null });
      expect(mine.filter((r) => !r.behind_wall)).toEqual([expect.objectContaining({ full_name: w.abe.name, email: w.abe.email })]);
      expect((await read(w.ceo)).filter((r) => r.notes === "kept at home")).toHaveLength(3);
      await expect(named(w.ann, () => service.updateSignatory(su, { accountId: acc.id, signatoryId: south[0].signatory_id, patch: { notes: "x" }, actor: {} }))).rejects.toMatchObject({ code: "CEO_ONLY" });
    });

    it("is not in the log of emails sent, by what an email was about or by whom it went to", async () => {
      const { recordSend, listSentLog } = { ...require("../../src/services/email.repo"), ...require("../../src/modules/mail/mail/mail.repo") };
      const sent = (to_address, entity_ref) => recordSend(su, { to_address, subject: "wall sent", entity_ref });
      const log = async (v) => (await live.as(v, () => listSentLog(su, { limit: 500 }))).filter((r) => r.subject === "wall sent").map((r) => r.to_address).sort();
      const invoice = "invoice:7d3f0a52-0000-4000-8000-000000000001";
      // The sender may not read these lines, and still writes them.
      await live.as(w.ann, async () => {
        await sent(w.sue.email.toUpperCase(), null);
        await sent("outside@wall.test", `employee:${w.sam.staff}`);
        await sent(w.abe.email, `employee:${w.abe.staff}`);
        await sent("client@wall.test", invoice);
        await sent(w.ceo.email, null);
      });
      expect(await log(w.ann)).toEqual([w.abe.email, w.ceo.email, "client@wall.test"].sort());
      expect(await log(w.sue)).toEqual([w.sue.email.toUpperCase(), "outside@wall.test", "client@wall.test", w.ceo.email].sort());
      expect(await log(w.ceo)).toHaveLength(5);
    });

    it("of somebody asked to sign goes with their paper", async () => {
      const contract = await one("INSERT INTO live.hr_contract (employee_id, kind) VALUES ($1, 'CDI') RETURNING hr_contract_id AS id", [w.sue.staff]);
      const r = await one("INSERT INTO live.signature_request (entity_ref, doc_type, content_hash, allowed_presets, status, created_by) VALUES ($1, 'EMPLOYMENT_CONTRACT', 'x', '{DRAW}', 'SENT', $2) RETURNING request_id AS id", [`hr_contract:${contract.id}`, w.ceo.user]);
      const p = await one("INSERT INTO live.signature_party (request_id, sequence_no, party_kind, source, full_name, email, allowed_presets, status) VALUES ($1, 1, 'COUNTERPARTY', 'ON_FILE', $2, $3, '{DRAW}', 'PENDING') RETURNING party_id AS id", [r.id, w.sue.name, w.sue.email]);
      const q = "SELECT full_name FROM signature_party WHERE party_id = $1";
      expect(await live.list(w.ann, q, [p.id])).toEqual([]);
      expect(await live.list(w.sue, q, [p.id])).toEqual([w.sue.name]);
      expect(await live.list("system", q, [p.id])).toEqual([w.sue.name]);
    });

    it("answers for a hidden person's references what it answers for nobody", async () => {
      const repo = require("../../src/modules/master/employees/employees.repo");
      await su.query("INSERT INTO live.succession_plan (role_title, successor_id) VALUES ('Head', $1)", [w.sue.staff]);
      const count = (v, id) => live.as(v, () => repo.countReferences(su, id));
      expect(await count(w.ann, w.sue.staff)).toEqual(await count(w.ann, "00000000-0000-4000-8000-000000000000"));
      expect((await count(w.sue, w.sue.staff)).total).toBeGreaterThan(0);
    });
  });

  it("opens for everybody at once in an emergency, and leaves no rule awake", async () => {
    const wall = require("../../src/services/tenant/company-wall.service");
    expect(await users(w.ann)).toEqual(ids(w.ann, w.abe, w.ceo));
    expect(await wall.openNow(su)).toMatchObject({ on: false, installed: true });
    expect(await users(w.ann)).toEqual(ids(...everyone));
    expect((await wall.tables(su)).filter((t) => t.awake)).toEqual([]);
    expect(await wall.openNow(su)).toMatchObject({ changed: 0 });
  });

  describe("nobody opens the gate for themselves", () => {
    const give = "INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = 'CEO'";

    it("refuses the CEO role from anybody but a CEO, a Super Admin included", async () => {
      expect(await live.code(w.ann, give, [w.ann.user])).toBe("42501");
      expect(await live.code(w.ann, give, [w.abe.user])).toBe("42501");
      expect(await live.code(w.ceo, give, [w.sam.user])).toBeNull();
    });

    it("refuses to rename a role into CEO, or to take the CEO's away", async () => {
      // The reserved code has a rule of its own, which may answer first.
      expect(["42501", "23514"]).toContain(await live.code(w.ann, "UPDATE role SET code = 'CEO' WHERE code = 'HR'"));
      expect(await live.code(w.ann, "UPDATE role SET name = 'Anybody' WHERE code = 'CEO'")).toBe("42501");
      expect(await live.code(w.ann, "DELETE FROM user_role WHERE user_id = $1", [w.ceo.user])).toBe("42501");
    });

    it("refuses to change how a CEO signs in, or to join a login to the other company", async () => {
      expect(await live.code(w.ann, "UPDATE app_user SET password_hash = 'y' WHERE user_id = $1", [w.ceo.user])).toBe("42501");
      expect(await live.code(w.ann, "UPDATE app_user SET email = 'mine@example.test' WHERE user_id = $1", [w.ceo.user])).toBe("42501");
      expect(await live.code(w.ann, "UPDATE app_user SET employee_id = $1 WHERE user_id = $2", [w.sam.staff, w.ann.user])).toBe("42501");
    });

    it("refuses the switch itself to the app, and to turn the rules off", async () => {
      expect(await live.code(w.ann, "UPDATE feature_state SET state = 'off' WHERE feature_key = 'company_wall'")).toBe("42501");
      expect(await live.code(w.ann, "ALTER TABLE employee DISABLE ROW LEVEL SECURITY")).toBe("42501");
      expect(await live.code(w.ann, "SET LOCAL row_security = off; SELECT * FROM employee")).toBe("42501");
    });
  });

  describe("the names that stand on a record the reader may open", () => {
    it("shows the company in place of somebody hidden, with nothing else of them", async () => {
      const q = "SELECT * FROM person_seen WHERE user_id = $1";
      const [hidden] = await live.rows(w.ann, q, [w.sue.user]);
      expect(hidden).toEqual({
        user_id: w.sue.user, full_name: w.south.name, email: null, username: null, employee_id: null,
        archived_at: null, avatar_ref: null, whatsapp_number: null, status: null, behind_wall: true,
      });
      const [own] = await live.rows(w.ann, q, [w.abe.user]);
      expect(own).toMatchObject({ full_name: w.abe.name, email: w.abe.email, behind_wall: false });
      const [ceo] = await live.rows(w.ann, q, [w.ceo.user]);
      expect(ceo).toMatchObject({ full_name: w.ceo.name, behind_wall: false });
    });

    it("shows a CEO's card from the staff side, never the record behind it", async () => {
      const q = "SELECT * FROM staff_seen WHERE employee_id = $1";
      const [ceo] = await live.rows(w.ann, q, [w.ceo.staff]);
      expect(ceo).toMatchObject({ full_name: w.ceo.name, job_title: "Officer", staff_no: null, behind_wall: false });
      const [hidden] = await live.rows(w.ann, q, [w.sam.staff]);
      expect(hidden).toMatchObject({ full_name: w.south.name, job_title: null, email: null, staff_no: null, behind_wall: true });
    });

    it("shows nobody by name to a connection nobody was named on", async () => {
      const names = await live.list(null, "SELECT full_name FROM person_seen WHERE user_id = ANY($1::uuid[])", [ids(...everyone)]);
      expect(new Set(names)).toEqual(new Set([w.north.name, w.south.name]));
    });

    it("keeps a record's history whole: a hidden author's line stays, with their company and nothing of what they wrote about people", async () => {
      const ref = `lead:${w.ann.user}`;
      const line = "INSERT INTO live.immutable_ledger (actor_user_id, actor_name_snapshot, action, entity_ref, after_json) VALUES ($1, $2, $3, $4, $5)";
      await su.query(line, [w.sue.user, w.sue.name, "wall_saved", ref, JSON.stringify({ stage: "WON" })]);
      await su.query(line, [w.ann.user, w.ann.name, "wall_opened", ref, "{}"]);
      await su.query(line, [w.sue.user, w.sue.name, "wall_about_staff", `employee:${w.sam.staff}`, "{}"]);
      await su.query("INSERT INTO live.event_log (event_type_key, entity_ref, actor_user_id) VALUES ('wall.saved', $1, $2)", [ref, w.sue.user]);
      const q = "SELECT l.action, l.actor_name_snapshot AS name, l.behind_wall, p.full_name FROM ledger_seen l LEFT JOIN person_seen p ON p.user_id = l.actor_user_id WHERE l.action LIKE 'wall_%' ORDER BY 1";
      const seen = await live.rows(w.ann, q);
      expect(seen.map((r) => [r.action, r.behind_wall])).toEqual([["wall_opened", false], ["wall_saved", true]]);
      expect(seen[1].name).toBe(w.south.name);
      expect(JSON.stringify(seen)).not.toContain(w.sue.name);
      expect(await live.list(w.sam, "SELECT action FROM ledger_seen WHERE action LIKE 'wall_%' ORDER BY 1")).toEqual(["wall_about_staff", "wall_opened", "wall_saved"]);
      expect(await live.list(w.ann, "SELECT count(*)::int FROM event_seen WHERE event_type_key = 'wall.saved'")).toEqual([1]);
      expect(await live.list(w.ann, "SELECT count(*)::int FROM event_log WHERE event_type_key = 'wall.saved'")).toEqual([0]);
    });

    it("cannot be written through", async () => {
      expect(await live.code(w.ann, "UPDATE person_seen SET full_name = 'x' WHERE user_id = $1", [w.sue.user])).not.toBeNull();
      expect(await live.code(w.ann, "DELETE FROM staff_seen WHERE employee_id = $1", [w.sam.staff])).not.toBeNull();
    });
  });

  describe("switched off", () => {
    it("puts every rule back to sleep and shows everybody again, named or not", async () => {
      const out = await turn(su, false, { inTransaction: true });
      expect(out.on).toBe(false);
      expect(out.changed).toBeGreaterThan(200);
      const { rows } = await su.query("SELECT count(*)::int AS n FROM pg_class WHERE relrowsecurity AND relnamespace IN ('live'::regnamespace, 'sandbox'::regnamespace)");
      expect(rows[0].n).toBe(0);
      expect(await users(w.ann)).toEqual(ids(...everyone));
      expect(await users(null)).toEqual(ids(...everyone));
      expect((await turn(su, false, { inTransaction: true })).changed).toBe(0);
    });
  });
});
