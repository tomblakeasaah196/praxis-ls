"use strict";
/**
 * Any numbered paper can be removed on its own (the owner's brief of
 * 26/12/2026, parts B and 10), on the real tenant schema. For each kind:
 *
 *   - found by the console's search, by its number;
 *   - a finished one (approved, signed, emailed, with older PDFs) goes, and
 *     nothing in any table names it any more;
 *   - its number is free again when it was the last one given, and the next
 *     paper gets it; when it was not, the gap is recorded;
 *   - what it has already done refuses it, in plain words.
 *
 * Every test rolls back. Needs DATABASE_URL and TEST_ENTITY_ID (the CI fixture).
 */
const paper = require("../helpers/purge-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const { insert, one, uniq } = paper;
const entityId = process.env.TEST_ENTITY_ID;
const today = new Date().toISOString().slice(0, 10);
const month = today.slice(0, 7);
const dmy = (iso) => iso.split("-").reverse().join("/");

d("purge of any numbered paper (real Postgres)", () => {
  let pool;
  let plan;
  let execute;
  let batch;
  let numbering;
  let journalEntry;
  let types;

  beforeAll(() => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    plan = require("../../src/services/platform/purge/plan");
    execute = require("../../src/services/platform/purge/execute");
    batch = require("../../src/services/platform/purge/batch");
    types = require("../../src/services/platform/purge/types");
    numbering = require("../../src/services/documents/numbering.service");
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
  const next = async (c, moduleKey) => (await numbering.allocate(c, { moduleKey, entityId, date: today })).number;
  const has = async (c, table, col, value) => (await c.query(`SELECT 1 FROM ${table} WHERE ${col} = $1`, [value])).rowCount > 0;
  const messages = (p) => p.blockers.map((b) => b.message).join("\n");
  const outcome = (p, number) => (p.numbers.find((n) => n.number === number) || {}).outcome;
  const build = (c, type, row, more = {}) => plan.build(c, { type, id: row[types.TYPES[type].pk], ...more });

  /** What still names these texts, but in tables that refuse deletion and the log of the purge itself. */
  async function leftBehind(c, texts) {
    const kept = await paper.keptForGood(c);
    const out = [];
    for (const t of texts) for (const table of await paper.tablesHolding(c, t)) if (!kept.has(table)) out.push(`${table}: ${t}`);
    return out;
  }

  /* ── what a paper needs around it ─────────────────────────────────────── */

  const client = (c) => insert(c, "client_master", { name: `Testing Freight ${uniq()} SARL` });
  const supplier = (c) => insert(c, "supplier_master", { name: `Testing Supplies ${uniq()} SARL` });
  const lead = (c) => insert(c, "lead", { company_name: `Testing Lead ${uniq()} SARL` });
  const employee = (c, more = {}) => insert(c, "employee", { full_name: "Zoelle Testperson", entity_id: entityId, ...more });
  const file = (c, more = {}) => insert(c, "dossier", { ref: `PAPER-${uniq()}`, entity_id: entityId, status: "OPEN", ...more });
  /** A till or a bank account with a ledger account of its own, so only this test's money is in it. */
  async function account(c, { kind = "CASH", label = "Test Till" } = {}) {
    const code = `${kind === "CASH" ? "571" : "521"}9${uniq()}`;
    await insert(c, "chart_of_accounts", { code, label_fr: label, class: 5, normal_balance: "D", is_postable: true });
    return insert(c, "treasury_account", { entity_id: entityId, kind, label: `${label} ${uniq()}`, coa_code: code });
  }
  const TRANSIT = "5811"; // money on its way, or in somebody's hands
  async function post(c, { ref, debit, credit, amount = 1000, date = today }) {
    const { entry } = await journalEntry.buildAndInsert(c, {
      journalCode: "OD", entityId, entryDate: date, description: "Test entry", sourceDocRef: ref, source: "SYSTEM_RULE",
      lines: [{ account_code: debit, debit: amount, credit: 0 }, { account_code: credit, debit: 0, credit: amount }],
      validate: true, actor: {},
    });
    return entry;
  }

  /* ── one of each kind ─────────────────────────────────────────────────── */

  const stamp = (n) => ({ status: "ISSUED", ...n });
  const KINDS = {
    quote_request: {
      number: (c) => next(c, "MOD-20-INTAKE"),
      make: async (c, number) => insert(c, "quote_request", { public_ref: number, lead_id: (await lead(c)).lead_id, requester_company: "Testing Freight SARL", title: "Sea freight" }),
    },
    deposit_invoice: {
      number: (c) => next(c, "MOD-50-DI"),
      make: async (c, number) => {
        const { client_id } = await client(c);
        return insert(c, "deposit_invoice", { doc_number: number, entity_id: entityId, client_id, dossier_id: (await file(c, { client_id })).dossier_id, amount: 9000000, issued_on: today });
      },
      done: { cancelled_at: "2026-12-20T10:00:00Z", cancel_reason: "Asked for the wrong amount" },
    },
    transit_order: {
      number: (c) => next(c, "MOD-30"),
      make: async (c, number) => insert(c, "transit_order", stamp({ ot_number: number, entity_id: entityId, dossier_id: (await file(c)).dossier_id })),
      done: { status: "SIGNED", signed_at: "2026-12-20T10:00:00Z", signed_by_name: "Ada Testperson" },
      said: /was signed by Ada Testperson on 20\/12\/2026/,
    },
    delivery_note: {
      number: (c) => next(c, "MOD-32"),
      make: async (c, number) => insert(c, "delivery_note", stamp({ doc_number: number, entity_id: entityId, dossier_id: (await file(c)).dossier_id })),
      done: { received_at: "2026-12-20T10:00:00Z", received_by_name: "Ada Testperson" },
      said: /was signed by Ada Testperson/,
    },
    purchase_request: {
      number: (c) => next(c, "MOD-62"),
      make: async (c, number) => insert(c, "purchase_request", { doc_number: number, department: "Operations" }),
      done: { status: "APPROVED" },
      rows: (c, row) => insert(c, "purchase_request_line", { pr_id: row.pr_id, label: "Pallets" }),
    },
    purchase_order: {
      number: (c) => next(c, "MOD-60"),
      make: async (c, number) => insert(c, "purchase_order", { doc_number: number, entity_id: entityId, supplier_id: (await supplier(c)).supplier_id }),
      said: /was emailed to the supplier on 18\/12\/2026/,
    },
    goods_received_note: {
      number: (c) => next(c, "MOD-33"),
      make: async (c, number) => insert(c, "goods_received_note", { doc_number: number, entity_id: entityId, po_id: (await insert(c, "purchase_order", { doc_number: `PO-T-${uniq()}`, entity_id: entityId })).po_id }),
    },
    supplier_invoice: {
      number: (c) => next(c, "MOD-61"),
      make: async (c, number) => insert(c, "supplier_invoice", { doc_number: number, entity_id: entityId, supplier_id: (await supplier(c)).supplier_id }),
    },
    cash_request: {
      number: (c) => next(c, "MOD-49"),
      make: (c, number) => insert(c, "cash_request", { doc_number: number, amount: 5000 }),
      done: { status: "APPROVED" },
    },
    salary_advance_request: {
      number: (c) => next(c, "MOD-17-ADV"),
      make: async (c, number) => insert(c, "salary_advance_request", {
        doc_number: number, entity_id: entityId, employee_id: (await employee(c)).employee_id, employee_name: "Zoelle Testperson", amount: 5000, instalment_amount: 5000, first_period_code: month,
      }),
      done: { status: "REQUESTED", signed_at: "2026-12-20T10:00:00Z" },
    },
    company_letter: {
      number: (c) => next(c, "MOD-09-AUT"),
      make: async (c, number) => insert(c, "company_letter", {
        doc_number: number, entity_id: entityId, kind: "BANK_AUTHORISATION", written_on: today, content: {},
        treasury_account_id: (await account(c, { kind: "BANK", label: "Test Bank" })).treasury_account_id,
      }),
      done: { status: "APPROVED" },
      // Its line among the account's documents goes with it.
      rows: (c, row) => insert(c, "treasury_account_document", { treasury_account_id: row.treasury_account_id, letter_id: row.letter_id, document_type: "BANK_MANDATE", title: "Authorisation letter" }),
    },
    treasury_transfer: {
      number: (c) => next(c, "MOD-82"),
      make: async (c, number) => insert(c, "treasury_transfer", {
        doc_number: number, entity_id: entityId, amount: 1000, target_amount: 1000,
        source_account_id: (await account(c)).treasury_account_id, target_account_id: (await account(c, { kind: "BANK", label: "Test Bank" })).treasury_account_id,
      }),
      done: { status: "APPROVED" },
    },
    debt_engagement: {
      number: (c) => next(c, "MOD-53"),
      make: async (c, number) => insert(c, "debt_engagement", {
        doc_number: number, entity_id: entityId, lender_name: "Testing Bank", principal: 1000000, currency: "XAF",
        party_id: (await insert(c, "debt_party", { kind: "BANK", name: `Testing Bank ${uniq()}` })).debt_party_id,
      }),
      done: { status: "APPROVED" },
      rows: async (c, row) => {
        const id = { debt_engagement_id: row.debt_engagement_id };
        await insert(c, "debt_schedule_line", { ...id, line_no: 1, due_on: today, principal: 1000000 });
        await insert(c, "debt_reminder", { ...id, timing: "BEFORE", days_before: 7 });
        await insert(c, "debt_reminder_person", { ...id, user_id: (await paper.staff(c)).user_id });
      },
    },
    reconciliation: {
      number: (c) => next(c, "MOD-09"),
      make: async (c, number) => insert(c, "reconciliation", {
        doc_number: number, entity_id: entityId, treasury_account_id: (await account(c, { kind: "BANK", label: "Test Bank" })).treasury_account_id, period_start: "2026-11-01", period_end: "2026-11-30",
      }),
      done: { status: "SUBMITTED_FOR_APPROVAL" },
    },
    cash_count: {
      number: (c) => next(c, "MOD-09"),
      make: async (c, number) => insert(c, "cash_count", { doc_number: number, entity_id: entityId, treasury_account_id: (await account(c)).treasury_account_id, counted_total: 100, ledger_balance: 100, custodian_user_id: (await paper.staff(c)).user_id }),
      done: { status: "ATTESTED", attested_at: "2026-12-20T10:00:00Z" },
    },
    hr_contract: {
      number: (c) => next(c, "MOD-12"),
      make: async (c, number) => insert(c, "hr_contract", { doc_number: number, kind: "EMPLOYMENT", entity_id: entityId, employee_id: (await employee(c)).employee_id }),
      done: { status: "SIGNED", signed_on: "2026-12-20", signed_by_name: "Zoelle Testperson", effective_on: "2026-12-01" },
    },
    client_application: {
      // No counter: the next one is the highest of its year plus one, so the test takes a year of its own.
      number: async (c) => `AO-2094-${String(1 + (await c.query("SELECT count(*)::int AS n FROM client_application WHERE ref LIKE 'AO-2094-%'")).rows[0].n).padStart(4, "0")}`,
      make: (c, number) => insert(c, "client_application", {
        ref: number, entity_id: entityId, answers: {}, company_name: "Testing Freight SARL", country_code: "CM", signatory_name: "Ada Testperson",
        signatory_email: `ada-${uniq()}@example.test`, supplier_name: "Praxis Test", declaration_text: "I declare.", follow_token_hash: uniq(),
      }),
      done: { status: "SUBMITTED", signed_at: "2026-12-20T10:00:00Z", submitted_at: "2026-12-20T10:00:00Z" },
    },
    client_document: {
      number: async (c) => (await numbering.allocatePartyDocument(c, { moduleKey: "MOD-03-DOC", partyKind: "client", date: today })).number,
      make: async (c, number) => insert(c, "client_document", { document_number: number, client_id: (await client(c)).client_id }),
      done: { verification_status: "VERIFIED" },
    },
    supplier_document: {
      number: async (c) => (await numbering.allocatePartyDocument(c, { moduleKey: "MOD-04-DOC", partyKind: "supplier", date: today })).number,
      make: async (c, number) => insert(c, "supplier_document", { document_number: number, supplier_id: (await supplier(c)).supplier_id }),
      done: { verification_status: "VERIFIED" },
    },
    entity_document: {
      number: (c) => next(c, "MOD-01-DOC"),
      make: (c, number) => insert(c, "entity_document", { document_number: number, entity_id: entityId, title: "Test licence" }),
      done: { verification_status: "VERIFIED" },
    },
  };

  test("every numbered kind of the brief is tested here", () => {
    const { NUMBERED } = require("../../src/services/platform/purge/numbers");
    // The operation file's costing, quotation and invoice, and a party's own code, have tests of their own.
    const elsewhere = ["invoice", "quotation", "costing", "client_master", "supplier_master"];
    expect([...Object.keys(KINDS), "regie_advance", ...elsewhere].sort()).toEqual(Object.keys(NUMBERED).sort());
  });

  describe.each(Object.keys(KINDS))("%s", (type) => {
    const k = KINDS[type];
    const pkOf = () => types.TYPES[type].pk;

    test("a finished one goes, nothing names it any more, and the next paper takes its number", async () => {
      await inTx(async (c) => {
        const number = await k.number(c);
        const row = await k.make(c, number);
        const id = row[pkOf()];
        const t = types.TYPES[type];
        const done = Object.entries(k.done || {});
        if (done.length) await c.query(`UPDATE ${t.table} SET ${done.map(([col], i) => `${col} = $${i + 2}`).join(", ")} WHERE ${t.pk} = $1`, [id, ...done.map(([, v]) => v)]);
        if (k.rows) await k.rows(c, row);
        const user = await paper.staff(c);
        const around = await paper.leaveTraces(c, { ref: `${t.table}:${id}`, user, connection: await paper.mailbox(c), docType: t.table.toUpperCase() });

        // The console finds it by its number, and shows it under its own name.
        const found = await t.find(c, { text: number });
        expect(found.map((r) => [r.id, r.number])).toContainEqual([id, number]);

        const p = await plan.build(c, { type, id });
        expect(p.blockers).toEqual([]);
        expect(p.root).toMatchObject({ what: t.label, number });
        expect(outcome(p, number)).toBe("freed");
        expect(p.mail).toMatchObject({ choice: "unlink", threads: 1, messages: 2 });
        expect(p.files.map((x) => x.storage_path)).toContain(around.oldPath);
        if (k.said) expect(p.warnings.map((w) => w.message).join("\n")).toMatch(k.said);

        await execute.run(c, p, meta());
        expect(await leftBehind(c, [id, number, around.pdf.doc_id, around.request.request_id, around.ours.signature_id, around.window.window_id, around.task.approval_task_id, around.draft.email_draft_id])).toEqual([]);
        expect(await has(c, "email_message", "email_message_id", around.received.email_message_id)).toBe(true);
        expect(await k.number(c)).toBe(number);
      });
    });

    test("a draft that is not the last leaves a gap; the last one, or both together, are free again", async () => {
      await inTx(async (c) => {
        const first = await k.number(c);
        const a = await k.make(c, first);
        const second = await k.number(c);
        const b = await k.make(c, second);
        expect(outcome(await build(c, type, a), first)).toBe("gap");
        expect(outcome(await build(c, type, b), second)).toBe("freed");
        const both = await batch.build(c, { items: [a, b].map((r) => ({ type, id: r[pkOf()] })) });
        expect(both.blockers).toEqual([]);
        expect(both.mail.choice).toBe("unlink");
        expect(both.numbers.map((n) => n.outcome)).toEqual(["freed", "freed"]);
        await batch.run(c, both, meta());
        expect(await k.number(c)).toBe(first);
      });
    });
  });

  /* ── what goes with it ────────────────────────────────────────────────── */

  test("a website enquiry goes with the answers we wrote and what the visitor attached", async () => {
    await inTx(async (c) => {
      const from = await lead(c);
      const e = await insert(c, "contact_enquiry", { public_ref: `MSG-${uniq()}`, name: "Ada Testperson", email: "ada@example.test", subject: "Rates", message: "Hello", lead_id: from.lead_id });
      await insert(c, "contact_enquiry_response", { contact_enquiry_id: e.contact_enquiry_id, to_address: "ada@example.test", body: "Thank you" });
      const doc = await insert(c, "document_vault", { storage_path: "pending://x", original_name: "photo.jpg", entity_ref: `contact_enquiry:${e.contact_enquiry_id}` });
      await insert(c, "contact_enquiry_attachment", { contact_enquiry_id: e.contact_enquiry_id, doc_id: doc.doc_id, original_name: "photo.jpg", content_type: "image/jpeg", byte_size: 10 });
      expect((await types.TYPES.contact_enquiry.find(c, { text: e.public_ref })).map((r) => r.id)).toEqual([e.contact_enquiry_id]);
      const p = await build(c, "contact_enquiry", e);
      expect(p.blockers).toEqual([]);
      expect(p.numbers).toEqual([]);
      await execute.run(c, p, meta());
      expect(await leftBehind(c, [e.contact_enquiry_id, e.public_ref, doc.doc_id])).toEqual([]);
      expect(await has(c, "lead", "lead_id", from.lead_id)).toBe(true);
    });
  });

  test("a quote request takes the costing and quotation made for it; the operation file is only offered", async () => {
    await inTx(async (c) => {
      const f = await file(c);
      const q = await insert(c, "quote_request", { public_ref: await next(c, "MOD-20-INTAKE"), lead_id: (await lead(c)).lead_id, dossier_id: f.dossier_id, stage: "WON" });
      const costing = await insert(c, "costing", { quote_request_id: q.quote_request_id, doc_number: await next(c, "MOD-46") });
      const quotation = await insert(c, "quotation", { quote_request_id: q.quote_request_id, entity_id: entityId, doc_number: await next(c, "MOD-27") });
      // A costing priced for a request has no file yet, and is still found, by the request's number.
      expect((await types.TYPES.costing.find(c, { text: q.public_ref })).map((r) => [r.id, r.file_ref])).toEqual([[costing.costing_id, q.public_ref]]);

      const p = await build(c, "quote_request", q);
      expect(p.blockers).toEqual([]);
      expect(p.candidates.map((x) => [x.type, x.role, x.ticked])).toEqual([["costing", "child", true], ["quotation", "child", true], ["dossier", "related", false]]);
      const kept = await build(c, "quote_request", q, { exclude: [`quotation:${quotation.quotation_id}`] });
      expect(messages(kept)).toBe(`On Quote Request ${q.public_ref}, a quotation was made (${quotation.doc_number}) and that paper stays. Remove both, or keep both.`);

      await execute.run(c, p, meta());
      expect(await leftBehind(c, [q.quote_request_id, costing.costing_id, quotation.quotation_id])).toEqual([]);
      expect(await one(c, "SELECT status FROM dossier WHERE dossier_id = $1", [f.dossier_id])).toEqual({ status: "OPEN" });
      expect(await next(c, "MOD-27")).toBe(quotation.doc_number);
    });
  });

  test("an account opening application stays with the client it opened, and goes with that client", async () => {
    await inTx(async (c) => {
      const cl = await client(c);
      const app = await KINDS.client_application.make(c, "AO-2093-0001");
      await c.query("UPDATE client_application SET client_id = $2, status = 'APPROVED', signed_at = now() WHERE client_application_id = $1", [app.client_application_id, cl.client_id]);
      const alone = await build(c, "client_application", app);
      expect(messages(alone)).toBe(`Account Opening Application AO-2093-0001 opened the client ${cl.name}, who stays. Purge the client instead: this goes with it.`);
      // In one request with the client, in any order, both go.
      const both = await batch.build(c, { items: [{ type: "client_application", id: app.client_application_id }, { type: "client", id: cl.client_id }] });
      expect(both.blockers).toEqual([]);
      expect(both.items[1]).toMatchObject({ type: "client_application", covered_by: `Client ${cl.name}` });
      expect(both.mail.choice).toBe("unlink");
      expect(both.root.what).toBe("1 client and 1 account opening application");
      await batch.run(c, both, meta());
      expect(await leftBehind(c, [app.client_application_id, cl.client_id])).toEqual([]);
    });
  });

  test("a client's document takes its file, even filed under the client; not one another paper uses", async () => {
    await inTx(async (c) => {
      const cl = await client(c);
      const own = await insert(c, "document_vault", { storage_path: "pending://a", original_name: "permit.pdf", entity_ref: `client:${cl.client_id}`, client_id: cl.client_id });
      const shared = await insert(c, "document_vault", { storage_path: "pending://b", original_name: "shared.pdf", entity_ref: `client:${cl.client_id}`, client_id: cl.client_id });
      const doc = await insert(c, "client_document", { client_id: cl.client_id, vault_id: own.doc_id });
      const both = await insert(c, "client_document", { client_id: cl.client_id, vault_id: shared.doc_id });
      await insert(c, "client_document", { client_id: cl.client_id, vault_id: shared.doc_id });
      expect((await build(c, "client_document", doc)).files.map((f) => f.doc_id)).toEqual([own.doc_id]);
      expect((await build(c, "client_document", both)).files).toEqual([]);
    });
  });

  /* ── buying ───────────────────────────────────────────────────────────── */

  test("a purchase request with an order goes only with the order, and what came of it", async () => {
    await inTx(async (c) => {
      const pr = await insert(c, "purchase_request", { doc_number: await next(c, "MOD-62"), status: "ORDERED" });
      const po = await insert(c, "purchase_order", { pr_id: pr.pr_id, entity_id: entityId, doc_number: await next(c, "MOD-60") });
      const grn = await insert(c, "goods_received_note", { po_id: po.po_id, entity_id: entityId, doc_number: await next(c, "MOD-33") });
      const si = await insert(c, "supplier_invoice", { po_id: po.po_id, entity_id: entityId, doc_number: await next(c, "MOD-61") });
      const kept = await build(c, "purchase_request", pr, { exclude: [`purchase_order:${po.po_id}`] });
      expect(messages(kept)).toBe(`On Purchase Request ${pr.doc_number}, an order was made (${po.doc_number}) and that paper stays. Remove both, or keep both.`);
      const alone = await build(c, "purchase_order", po, { exclude: [`goods_received_note:${grn.grn_id}`] });
      expect(messages(alone)).toContain(`On Purchase Order ${po.doc_number}, goods were received (${grn.doc_number}) and that paper stays.`);

      const p = await build(c, "purchase_request", pr);
      expect(p.blockers).toEqual([]);
      expect(p.numbers.map((n) => n.outcome)).toEqual(["freed", "freed", "freed", "freed"]);
      await execute.run(c, p, meta());
      expect(await leftBehind(c, [pr.pr_id, po.po_id, grn.grn_id, si.supplier_invoice_id])).toEqual([]);
    });
  });

  test("a paid supplier invoice or payment request, and a posted one in a closed month, are refused", async () => {
    await inTx(async (c) => {
      const si = await insert(c, "supplier_invoice", { entity_id: entityId, doc_number: await next(c, "MOD-61"), status: "PAID", amount_ttc: 10, amount_paid: 10 });
      expect(messages(await build(c, "supplier_invoice", si))).toBe(`Money already left on Supplier Invoice ${si.doc_number}. Undo the payment in the app first.`);
      const cr = await insert(c, "cash_request", { doc_number: await next(c, "MOD-49"), amount: 10, status: "DISBURSED", disbursed_amount: 10 });
      expect(messages(await build(c, "cash_request", cr))).toBe(`Money already left on Payment Request ${cr.doc_number}. Undo the payment in the app first.`);

      const posted = await insert(c, "supplier_invoice", { entity_id: entityId, doc_number: await next(c, "MOD-61") });
      const entry = await post(c, { ref: `supplier_invoice:${posted.supplier_invoice_id}`, debit: "6051", credit: "4011" });
      await c.query("UPDATE supplier_invoice SET entry_id = $2 WHERE supplier_invoice_id = $1", [posted.supplier_invoice_id, entry.entry_id]);
      const open = await build(c, "supplier_invoice", posted);
      expect(open.blockers).toEqual([]);
      expect(open.journal).toHaveLength(1);
      await c.query("UPDATE accounting_period SET status = 'CLOSED' WHERE period_id = $1", [entry.period_id]);
      expect((await build(c, "supplier_invoice", posted)).blockers.map((b) => b.code)).toEqual(["period_closed"]);
    });
  });

  test("a deposit invoice goes while nobody paid it; with money on it, it is refused, and so is its operation file", async () => {
    await inTx(async (c) => {
      const deposit = await KINDS.deposit_invoice.make(c, await next(c, "MOD-50-DI"));
      expect((await build(c, "deposit_invoice", deposit)).blockers).toEqual([]);
      await insert(c, "advance", { client_id: deposit.client_id, dossier_id: deposit.dossier_id, amount: 1000, received_on: today, deposit_invoice_id: deposit.deposit_invoice_id });
      const paid = await build(c, "deposit_invoice", deposit);
      expect(paid.blockers.map((b) => b.code)).toEqual(["payment"]);
      expect(messages(paid)).toBe(`Money was received on Deposit Invoice ${deposit.doc_number}, so it cannot be removed.`);
      expect((await plan.build(c, { type: "dossier", id: deposit.dossier_id })).blockers.map((b) => b.code)).toContain("payment");
    });
  });

  /* ── money that only went round ───────────────────────────────────────── */

  /** A cash advance handed out on a payment request, as the app books it, and `back` of it returned as cash. */
  async function advance(c, { back = 0, writeOff = 0 } = {}) {
    const till = await account(c);
    const holder = await paper.staff(c);
    const request = await insert(c, "cash_request", { doc_number: await next(c, "MOD-49"), amount: 1000, status: "DISBURSED", disbursed_amount: 1000, is_cash_advance: true });
    const adv = await insert(c, "regie_advance", { doc_number: await next(c, "MOD-49"), entity_id: entityId, holder_user_id: holder.user_id, amount: 1000, returned_amount: back + writeOff, state: back + writeOff >= 1000 ? "JUSTIFIED" : "ISSUED" });
    const out = await post(c, { ref: `regie_advance:${adv.regie_advance_id}`, debit: TRANSIT, credit: till.coa_code });
    await c.query("UPDATE regie_advance SET issue_entry_id = $2 WHERE regie_advance_id = $1", [adv.regie_advance_id, out.entry_id]);
    await c.query("UPDATE cash_request SET regie_advance_id = $2 WHERE cash_request_id = $1", [request.cash_request_id, adv.regie_advance_id]);
    await insert(c, "cash_request_payment", { cash_request_id: request.cash_request_id, amount: 1000, entry_id: out.entry_id, regie_advance_id: adv.regie_advance_id, treasury_account_id: till.treasury_account_id });
    let home = null;
    if (back) {
      home = await post(c, { ref: `regie_advance:${adv.regie_advance_id}`, debit: till.coa_code, credit: TRANSIT, amount: back });
      await insert(c, "regie_retirement", { regie_advance_id: adv.regie_advance_id, kind: "CASH_RETURN", amount: back, entry_id: home.entry_id, treasury_account_id: till.treasury_account_id });
    }
    if (writeOff) await insert(c, "regie_retirement", { regie_advance_id: adv.regie_advance_id, kind: "WRITE_OFF", amount: writeOff });
    return { till, request, adv, out, home };
  }

  test("a cash advance brought back in full goes with its payment request, from either side; part of it, or a write-off, does not", async () => {
    await inTx(async (c) => {
      const { request, adv, out, home } = await advance(c, { back: 1000 });
      for (const [type, row] of [["regie_advance", adv], ["cash_request", request]]) {
        const p = await build(c, type, row);
        expect(messages(p)).toBe("");
        expect(p.warnings).toEqual([]);
        expect(p.journal.map((j) => j.entry_id).sort()).toEqual([out.entry_id, home.entry_id].sort());
      }
      const alone = await build(c, "regie_advance", adv, { exclude: [`cash_request:${request.cash_request_id}`] });
      expect(messages(alone)).toBe(`Cash Advance ${adv.doc_number} was handed out on Payment Request ${request.doc_number}, which stays. Remove both, or keep both.`);
      const other = await build(c, "cash_request", request, { exclude: [`regie_advance:${adv.regie_advance_id}`] });
      expect(messages(other)).toBe(`Money already left on Payment Request ${request.doc_number}. Undo the payment in the app first.`);

      const p = await build(c, "regie_advance", adv);
      expect(p.numbers.map((n) => n.outcome)).toEqual(["freed", "freed"]);
      await execute.run(c, p, meta());
      expect(await leftBehind(c, [adv.regie_advance_id, request.cash_request_id, out.entry_id, home.entry_id])).toEqual([]);
      expect(await next(c, "MOD-49")).toBe(request.doc_number);
    });
    await inTx(async (c) => {
      const part = await advance(c, { back: 400, writeOff: 600 });
      for (const [type, row] of [["regie_advance", part.adv], ["cash_request", part.request]]) {
        expect(messages(await build(c, type, row))).toBe(`Cash Advance ${part.adv.doc_number} was not fully returned. Record the return of the cash in the app first, or keep it with its payment request.`);
      }
    });
  });

  /** Money sent from a till to a bank account and received, as the app books it. */
  async function transfer(c, more = {}) {
    const till = await account(c);
    const bank = await account(c, { kind: "BANK", label: "Test Bank" });
    const slip = await insert(c, "document_vault", { storage_path: "pending://slip", original_name: "slip.pdf" });
    const tr = await insert(c, "treasury_transfer", {
      doc_number: await next(c, "MOD-82"), entity_id: entityId, amount: 1000, target_amount: 1000, source_account_id: till.treasury_account_id, target_account_id: bank.treasury_account_id, slip_vault_ids: [slip.doc_id], ...more,
    });
    const out = await post(c, { ref: `treasury_transfer:${tr.treasury_transfer_id}`, debit: TRANSIT, credit: till.coa_code });
    const home = await post(c, { ref: `treasury_transfer:${tr.treasury_transfer_id}`, debit: bank.coa_code, credit: TRANSIT });
    await c.query("UPDATE treasury_transfer SET status = 'RECEIVED', send_entry_id = $2, receive_entry_id = $3, sent_on = $4, received_on = $4 WHERE treasury_transfer_id = $1", [tr.treasury_transfer_id, out.entry_id, home.entry_id, today]);
    return { till, bank, slip, tr, out, home };
  }

  test("a transfer between our own accounts goes with its entries and its slip, until its month is closed", async () => {
    await inTx(async (c) => {
      const { slip, tr, out, home } = await transfer(c);
      const p = await build(c, "treasury_transfer", tr);
      expect(messages(p)).toBe("");
      expect(p.journal).toHaveLength(2);
      expect(p.files.map((f) => f.doc_id)).toEqual([slip.doc_id]);
      await c.query("SAVEPOINT s");
      await execute.run(c, p, meta());
      expect(await leftBehind(c, [tr.treasury_transfer_id, slip.doc_id, out.entry_id, home.entry_id])).toEqual([]);
      await c.query("ROLLBACK TO SAVEPOINT s");
      await c.query("UPDATE accounting_period SET status = 'CLOSED' WHERE period_id = $1", [out.period_id]);
      expect(new Set((await build(c, "treasury_transfer", tr)).blockers.map((b) => b.code))).toEqual(new Set(["period_closed"]));
    });
  });

  test("a transfer's bank fee did leave: it is refused, and unticked the transfer still goes", async () => {
    await inTx(async (c) => {
      const { tr } = await transfer(c, { fee_amount: 10 });
      const fee = await insert(c, "cash_request", { doc_number: await next(c, "MOD-49"), amount: 10, status: "DISBURSED", disbursed_amount: 10, source_kind: "TREASURY_TRANSFER", source_id: tr.treasury_transfer_id });
      await c.query("UPDATE treasury_transfer SET fee_request_id = $2 WHERE treasury_transfer_id = $1", [tr.treasury_transfer_id, fee.cash_request_id]);
      expect(messages(await build(c, "treasury_transfer", tr))).toBe(`Money already left on Payment Request ${fee.doc_number}. Untick it to keep it, or undo the payment in the app first.`);
      const p = await build(c, "treasury_transfer", tr, { exclude: [`cash_request:${fee.cash_request_id}`] });
      expect(messages(p)).toBe("");
      await execute.run(c, p, meta());
      expect(await one(c, "SELECT status, source_id FROM cash_request WHERE cash_request_id = $1", [fee.cash_request_id])).toEqual({ status: "DISBURSED", source_id: null });
    });
  });

  test("a line somebody matched to the bank statement refuses, until the match is undone", async () => {
    await inTx(async (c) => {
      const { tr, bank, home } = await transfer(c);
      const user = await paper.staff(c);
      const statement = await insert(c, "bank_statement", { treasury_account_id: bank.treasury_account_id, entity_id: entityId, source_kind: "MANUAL", file_hash: uniq() });
      const line = await insert(c, "bank_statement_line", { statement_id: statement.statement_id, treasury_account_id: bank.treasury_account_id, row_index: 1, booking_date: today, amount: 1000, row_hash: uniq() });
      const ledger = await one(c, "SELECT line_id FROM journal_line WHERE entry_id = $1 AND account_code = $2", [home.entry_id, bank.coa_code]);
      const match = await insert(c, "reconciliation_match", { statement_line_id: line.statement_line_id, journal_line_id: ledger.line_id, treasury_account_id: bank.treasury_account_id, amount: 1000, tier: 1, confidence: 1, method: "EXACT", status: "CONFIRMED", confirmed_by: user.user_id, confirmed_at: new Date() });
      expect(messages(await build(c, "treasury_transfer", tr))).toBe(`Treasury Transfer ${tr.doc_number} is matched to a line of a bank statement. Undo the match in the app first.`);
      await c.query("UPDATE reconciliation_match SET status = 'SUGGESTED' WHERE match_id = $1", [match.match_id]);
      const p = await build(c, "treasury_transfer", tr);
      expect(messages(p)).toBe("");
      await execute.run(c, p, meta());
      expect(await has(c, "bank_statement_line", "statement_line_id", line.statement_line_id)).toBe(true);
    });
  });

  const approvedCount = async (c, { till, user, day }) => insert(c, "cash_count", {
    doc_number: await next(c, "MOD-09"), entity_id: entityId, treasury_account_id: till.treasury_account_id, counted_on: day, counted_total: 0,
    status: "APPROVED_LOCKED", custodian_user_id: user.user_id, attested_at: new Date(),
  });

  test("an approved cash count is kept, and the preview says it no longer agrees when money it counted goes", async () => {
    await inTx(async (c) => {
      const { tr, till } = await transfer(c);
      const user = await paper.staff(c);
      const count = (day) => approvedCount(c, { till, user, day });
      const later = "2099-01-02";
      const first = await count(today);
      await count(later);
      expect(messages(await build(c, "cash_count", first))).toBe(`Cash Count ${first.doc_number} was approved, and an approved one is kept for good. Leave this one out.`);
      const p = await build(c, "treasury_transfer", tr);
      expect(messages(p)).toBe("");
      expect(p.warnings).toEqual([{ code: "counted", message: `${till.label} was checked and approved with this money in it: Cash Count ${first.doc_number} of ${dmy(today)}, and 1 later. They stay as they are and will no longer agree with the accounts.` }]);

      const bankCheck = await insert(c, "reconciliation", { doc_number: await next(c, "MOD-09"), entity_id: entityId, treasury_account_id: till.treasury_account_id, period_start: today, period_end: today, status: "APPROVED_LOCKED", approved_by: user.user_id, approved_at: new Date() });
      expect(messages(await build(c, "reconciliation", bankCheck))).toContain(`Bank Reconciliation ${bankCheck.doc_number} was approved`);
    });
  });

  test("cash that went out and came home before the count changes nothing it says", async () => {
    await inTx(async (c) => {
      const { adv, till } = await advance(c, { back: 1000 });
      await approvedCount(c, { till, user: await paper.staff(c), day: today });
      expect((await build(c, "regie_advance", adv)).warnings).toEqual([]);
    });
  });

  /* ── people ───────────────────────────────────────────────────────────── */

  async function salaryAdvance(c, more = {}) {
    const e = await employee(c);
    const sa = await insert(c, "salary_advance", { employee_id: e.employee_id, amount: 5000, instalment_amount: 5000, first_period_code: month, ...more });
    const rq = await insert(c, "salary_advance_request", {
      doc_number: await next(c, "MOD-17-ADV"), entity_id: entityId, employee_id: e.employee_id, employee_name: "Zoelle Testperson", amount: 5000, instalment_amount: 5000,
      first_period_code: month, status: "APPROVED", signed_at: "2026-12-20T10:00:00Z", salary_advance_id: sa.salary_advance_id,
    });
    const cr = await insert(c, "cash_request", { doc_number: await next(c, "MOD-49"), amount: 5000, status: "SUBMITTED", source_kind: "SALARY_ADVANCE", source_id: sa.salary_advance_id });
    return { e, sa, rq, cr };
  }

  test("a salary advance goes with the payment request it opened, until it is paid or on a payslip", async () => {
    await inTx(async (c) => {
      const { e, sa, rq, cr } = await salaryAdvance(c);
      const p = await build(c, "salary_advance_request", rq);
      expect(messages(p)).toBe("");
      expect(p.warnings.map((w) => w.message)[0]).toBe(`Salary Advance Request ${rq.doc_number} was signed by Zoelle Testperson on 20/12/2026.`);
      expect(p.warnings.map((w) => w.message)[1]).toContain("so the employee may hold an old copy with the same number");
      await c.query("SAVEPOINT s");
      await execute.run(c, p, meta());
      expect(await leftBehind(c, [rq.salary_advance_request_id, sa.salary_advance_id, cr.cash_request_id])).toEqual([]);
      expect(await has(c, "employee", "employee_id", e.employee_id)).toBe(true);
      await c.query("ROLLBACK TO SAVEPOINT s");

      const run = await insert(c, "payroll_run", { period_code: month, entity_id: entityId });
      const back = await insert(c, "salary_advance_repayment", { salary_advance_id: sa.salary_advance_id, period_code: month, payroll_run_id: run.payroll_run_id, amount: 5000 });
      expect(messages(await build(c, "salary_advance_request", rq))).toBe(`Salary Advance Request ${rq.doc_number} is already being taken back on a payslip, so it cannot be removed. Leave this one out.`);
      await c.query("DELETE FROM salary_advance_repayment WHERE repayment_id = $1", [back.repayment_id]);

      await c.query("UPDATE cash_request SET status = 'DISBURSED', disbursed_amount = 5000 WHERE cash_request_id = $1", [cr.cash_request_id]);
      expect(messages(await build(c, "salary_advance_request", rq))).toBe(`Money already left on Payment Request ${cr.doc_number}. Untick it to keep it, or undo the payment in the app first.`);
      expect(messages(await build(c, "salary_advance_request", rq, { exclude: [`cash_request:${cr.cash_request_id}`] }))).toBe(`Money already left on Salary Advance Request ${rq.doc_number}. Undo the payment in the app first.`);
    });
    await inTx(async (c) => {
      const { rq } = await salaryAdvance(c, { paid_outside: true });
      expect(messages(await build(c, "salary_advance_request", rq))).toContain(`Money already left on Salary Advance Request ${rq.doc_number}.`);
    });
  });

  test("a contract goes with its amendments, until a payroll was run while it was in force", async () => {
    await inTx(async (c) => {
      const e = await employee(c);
      const contract = async (more) => insert(c, "hr_contract", { employee_id: e.employee_id, entity_id: entityId, kind: "EMPLOYMENT", status: "SIGNED", doc_number: await next(c, "MOD-12"), ...more });
      const first = await contract({ effective_on: "2026-01-01", end_on: "2026-06-30" });
      const change = await contract({ kind: "AMENDMENT", amends_contract_id: first.hr_contract_id, effective_on: "2026-03-01", end_on: "2026-06-30" });
      const draft = await contract({ status: "DRAFT", effective_on: "2026-01-01" });
      const letter = await contract({ kind: "CONFIRMATION", effective_on: "2026-01-01" });
      const p = await build(c, "hr_contract", first);
      expect(messages(p)).toBe("");
      expect(p.candidates.map((x) => [x.key, x.ticked])).toEqual([[`hr_contract:${change.hr_contract_id}`, true]]);

      const run = await insert(c, "payroll_run", { period_code: "2026-02", entity_id: entityId, status: "DISBURSED" });
      await insert(c, "payroll_run_item", { payroll_run_id: run.payroll_run_id, employee_id: e.employee_id });
      expect(messages(await build(c, "hr_contract", first))).toBe(`The payroll of 02/2026 was run while HR Contract ${first.doc_number} was in force, so it cannot be removed. Leave this one out.`);
      // The amendment came into force the month after; a draft and a letter pay nobody.
      for (const other of [change, draft, letter]) expect(messages(await build(c, "hr_contract", other))).toBe("");
      await c.query("UPDATE payroll_run SET cancelled_at = now() WHERE payroll_run_id = $1", [run.payroll_run_id]);
      expect(messages(await build(c, "hr_contract", first))).toBe("");
    });
  });

  /* ── several kinds, one approval ──────────────────────────────────────── */

  test("in a list, a sentence that names its record does not name it twice", async () => {
    await inTx(async (c) => {
      const signed = await KINDS.hr_contract.make(c, await KINDS.hr_contract.number(c));
      await c.query("UPDATE hr_contract SET status = 'SIGNED', signed_on = '2026-12-20', signed_by_name = 'Zoelle Testperson' WHERE hr_contract_id = $1", [signed.hr_contract_id]);
      const other = await KINDS.cash_request.make(c, await KINDS.cash_request.number(c));
      const p = await batch.build(c, { items: [{ type: "hr_contract", id: signed.hr_contract_id }, { type: "cash_request", id: other.cash_request_id }] });
      expect(p.warnings.map((w) => w.message)).toEqual([
        `HR Contract ${signed.doc_number} was signed by Zoelle Testperson on 20/12/2026.`,
        expect.stringMatching(new RegExp(`^The number ${signed.doc_number} goes to the next one`)),
      ]);
    });
  });

  test("papers of several kinds go in one request, each number counted once", async () => {
    await inTx(async (c) => {
      const rows = [];
      for (const type of ["cash_count", "hr_contract", "transit_order", "purchase_request"]) rows.push([type, await KINDS[type].make(c, await KINDS[type].number(c))]);
      const p = await batch.build(c, { items: rows.map(([type, row]) => ({ type, id: row[types.TYPES[type].pk] })) });
      expect(p.blockers).toEqual([]);
      expect(p.root.what).toBe("1 transit order, 1 purchase request, 1 cash count and 1 HR contract");
      expect(await batch.dryRun(c, p)).toMatchObject({ ok: true });
      const out = await batch.run(c, p, meta());
      expect(out.lines).toHaveLength(4);
      expect(out.numbers.every((n) => n.outcome === "freed")).toBe(true);
    });
  });
});
