"use strict";
/**
 * The purge takes everything a paper leaves behind, and hands its number back
 * (the owner's brief of 26/12/2026, parts A and 10), on the real tenant schema:
 *
 *   - an operation file goes with its transit orders, delivery notes, orders,
 *     supplier invoices and payment requests; each is ticked, and can be kept;
 *   - nothing names the paper any more, in any table, but the ones that refuse
 *     deletion: approvals, signatures, codes, windows, prints, bells, tasks,
 *     unsent emails, links and older PDFs all go;
 *   - the numbers of the last papers are free again, and the next ones get them;
 *   - emails are kept unless asked, with the files the client sent;
 *   - money that left, or a lodged declaration, refuses and names the paper.
 *
 * Every test rolls back. Needs DATABASE_URL and TEST_ENTITY_ID (the CI fixture).
 */
const paper = require("../helpers/purge-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("purge of papers and their traces (real Postgres)", () => {
  let pool;
  let plan;
  let execute;
  let batch;
  let numbering;
  const entityId = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const { insert, one, uniq } = paper;

  beforeAll(() => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    plan = require("../../src/services/platform/purge/plan");
    execute = require("../../src/services/platform/purge/execute");
    batch = require("../../src/services/platform/purge/batch");
    numbering = require("../../src/services/documents/numbering.service");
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

  async function file(c, more = {}) {
    return insert(c, "dossier", { ref: `PAPER-${uniq()}`, entity_id: entityId, status: "OPEN", ...more });
  }
  async function transitOrder(c, f, more = {}) {
    return insert(c, "transit_order", { dossier_id: f.dossier_id, entity_id: entityId, ot_number: await next(c, "MOD-30"), status: "ISSUED", ...more });
  }
  async function deliveryNote(c, f, more = {}) {
    return insert(c, "delivery_note", { dossier_id: f.dossier_id, entity_id: entityId, doc_number: await next(c, "MOD-32"), status: "ISSUED", ...more });
  }
  async function paymentRequest(c, f, more = {}) {
    return insert(c, "cash_request", { dossier_id: f.dossier_id, doc_number: await next(c, "MOD-49"), amount: 5000, status: "SUBMITTED", ...more });
  }

  /** What still names these texts, but in tables that refuse deletion and the log of the purge itself. */
  async function leftBehind(c, texts) {
    const kept = await paper.keptForGood(c);
    const out = [];
    for (const t of texts) for (const table of await paper.tablesHolding(c, t)) if (!kept.has(table)) out.push(`${table}: ${t}`);
    return out;
  }

  test("an operation file goes with its finished papers, and nothing names them any more", async () => {
    await inTx(async (c) => {
      const user = await paper.staff(c);
      const connection = await paper.mailbox(c);
      const f = await file(c);
      const to = await transitOrder(c, f, { status: "SIGNED", signed_at: "2026-12-20T10:00:00Z", signed_by_name: "Ada Testperson", sent_at: "2026-12-18T09:00:00Z", sent_to: "ada@example.test" });
      const dn = await deliveryNote(c, f);
      const orders = await paper.leaveTraces(c, { ref: `transit_order:${to.transit_order_id}`, dossierId: f.dossier_id, user, connection });
      const notes = await paper.leaveTraces(c, { ref: `delivery_note:${dn.delivery_note_id}`, dossierId: f.dossier_id, user, connection, docType: "DELIVERY_NOTE" });
      await c.query("UPDATE transit_order SET signature_request_id = $2, signature_vault_id = $3 WHERE transit_order_id = $1", [to.transit_order_id, orders.request.request_id, orders.scan.doc_id]);

      const p = await plan.build(c, { type: "dossier", id: f.dossier_id });
      expect(p.blockers).toEqual([]);
      expect(p.candidates.map((x) => [x.key, x.ticked])).toEqual(expect.arrayContaining([
        [`transit_order:${to.transit_order_id}`, true], [`delivery_note:${dn.delivery_note_id}`, true],
      ]));
      expect(outcome(p, to.ot_number)).toBe("freed");
      expect(outcome(p, dn.doc_number)).toBe("freed");
      // The client holds a copy: said once each, with who and when, and that the number is used again.
      const said = p.warnings.map((w) => w.message).join("\n");
      expect(said).toContain(`Transit Order ${to.ot_number} was signed by Ada Testperson on 20/12/2026.`);
      expect(said).toContain(`Transit Order ${to.ot_number} was sent to the client (ada@example.test) on 18/12/2026.`);
      expect(said).toContain(`The number ${to.ot_number} goes to the next one, so the client may hold an old copy with the same number.`);
      // The older PDF is destroyed with the rest, from its path in the audit trail.
      expect(p.files.map((x) => x.storage_path)).toEqual(expect.arrayContaining([orders.oldPath, notes.oldPath]));
      expect(new Set(p.files.map((x) => x.doc_id)).size).toBe(p.files.length);
      expect(p.mail).toMatchObject({ choice: "unlink", threads: 2, messages: 4 });

      // The search finds what is there before it is trusted to find nothing.
      expect((await paper.tablesHolding(c, to.transit_order_id)).length).toBeGreaterThan(15);
      await execute.run(c, p, meta());

      const ids = [f.dossier_id, f.ref, to.transit_order_id, to.ot_number, dn.delivery_note_id, dn.doc_number,
        orders.request.request_id, orders.ours.signature_id, orders.theirs.signature_id, orders.window.window_id,
        orders.ourCode.otp_id, orders.theirCode.otp_id, orders.print.print_job_id, orders.pdf.doc_id, orders.certificate.doc_id,
        orders.scan.doc_id, orders.task.approval_task_id, orders.link.secure_link_id, orders.draft.email_draft_id, orders.card.ai_document_id];
      expect(await leftBehind(c, ids)).toEqual([]);

      // The emails stay, with what the client sent; our own PDF is gone from ours.
      expect(await has(c, "email_message", "email_message_id", orders.received.email_message_id)).toBe(true);
      expect(await one(c, "SELECT entity_ref FROM email_thread WHERE email_thread_id = $1", [orders.thread.email_thread_id])).toEqual({ entity_ref: null });
      expect(await one(c, "SELECT vault_id FROM email_attachment WHERE email_attachment_id = $1", [orders.incoming.email_attachment_id])).toEqual({ vault_id: orders.theirFile.doc_id });
      expect(await one(c, "SELECT vault_id, filename FROM email_attachment WHERE email_attachment_id = $1", [orders.outgoing.email_attachment_id])).toEqual({ vault_id: null, filename: "paper.pdf" });

      // The next papers take the numbers.
      expect(await next(c, "MOD-30")).toBe(to.ot_number);
      expect(await next(c, "MOD-32")).toBe(dn.doc_number);
    });
  });

  test("the sealed record keeps the rows, never a code or a key", async () => {
    await inTx(async (c) => {
      const user = await paper.staff(c);
      const connection = await paper.mailbox(c);
      const f = await file(c);
      const to = await transitOrder(c, f);
      await paper.leaveTraces(c, { ref: `transit_order:${to.transit_order_id}`, user, connection });
      const p = await plan.build(c, { type: "dossier", id: f.dossier_id });
      const { snapshot } = await execute.run(c, p, meta());
      const code = snapshot.rows.find((r) => r.table === "signature_otp").row;
      expect(code.sent_to).toMatch(/example\.test$/);
      expect(code).not.toHaveProperty("code_hash");
      expect(snapshot.rows.find((r) => r.table === "secure_link").row).not.toHaveProperty("token_hash");
      expect(snapshot.rows.find((r) => r.table === "approval_token").row).not.toHaveProperty("token_hash");
    });
  });

  test("asked to delete the emails too, the conversations about the papers go", async () => {
    await inTx(async (c) => {
      const user = await paper.staff(c);
      const connection = await paper.mailbox(c);
      const f = await file(c);
      const to = await transitOrder(c, f);
      const t = await paper.leaveTraces(c, { ref: `transit_order:${to.transit_order_id}`, user, connection });
      const p = await plan.build(c, { type: "dossier", id: f.dossier_id, mail: "delete" });
      expect(p.mail).toMatchObject({ choice: "delete", threads: 1, messages: 2, attachments: 2 });
      await execute.run(c, p, meta());
      expect(await has(c, "email_thread", "email_thread_id", t.thread.email_thread_id)).toBe(false);
      expect(await has(c, "document_vault", "doc_id", t.theirFile.doc_id)).toBe(false);
      expect(await leftBehind(c, [to.transit_order_id, t.line.email_send_id])).toEqual([]);
    });
  });

  test("an unticked paper stays, unlinked, with its number and its traces", async () => {
    await inTx(async (c) => {
      const user = await paper.staff(c);
      const connection = await paper.mailbox(c);
      const f = await file(c);
      const to = await transitOrder(c, f);
      const t = await paper.leaveTraces(c, { ref: `transit_order:${to.transit_order_id}`, user, connection });
      const p = await plan.build(c, { type: "dossier", id: f.dossier_id, exclude: [`transit_order:${to.transit_order_id}`] });
      expect(p.blockers).toEqual([]);
      expect(outcome(p, to.ot_number)).toBeUndefined();
      await execute.run(c, p, meta());
      expect(await one(c, "SELECT dossier_id, ot_number FROM transit_order WHERE transit_order_id = $1", [to.transit_order_id])).toEqual({ dossier_id: null, ot_number: to.ot_number });
      expect(await has(c, "document_signature", "signature_id", t.theirs.signature_id)).toBe(true);
      expect(await has(c, "document_vault", "doc_id", t.pdf.doc_id)).toBe(true);
      expect(await has(c, "notification", "notification_id", t.bell.notification_id)).toBe(true);
    });
  });

  test("a paper's number that is not the last one stays a gap", async () => {
    await inTx(async (c) => {
      const f = await file(c);
      const first = await transitOrder(c, f);
      const other = await transitOrder(c, await file(c));
      const p = await plan.build(c, { type: "dossier", id: f.dossier_id });
      expect(outcome(p, first.ot_number)).toBe("gap");
      await execute.run(c, p, meta());
      expect(await next(c, "MOD-30")).not.toBe(first.ot_number);
      expect(await has(c, "transit_order", "transit_order_id", other.transit_order_id)).toBe(true);
    });
  });

  test("the last two numbers, ticked as two files, are both free again", async () => {
    await inTx(async (c) => {
      const a = await file(c);
      const b = await file(c);
      const first = await transitOrder(c, a);
      const second = await transitOrder(c, b);
      const p = await batch.build(c, { items: [{ type: "dossier", id: a.dossier_id }, { type: "dossier", id: b.dossier_id }] });
      expect(p.blockers).toEqual([]);
      expect(p.mail.choice).toBe("unlink");
      expect(p.numbers.map((n) => [n.number, n.outcome])).toEqual([[first.ot_number, "freed"], [second.ot_number, "freed"]]);
      expect((await batch.dryRun(c, p)).ok).toBe(true);
      const out = await batch.run(c, p, meta());
      expect(out.lines.map((l) => l.numbers.map((n) => n.number))).toEqual([[first.ot_number], [second.ot_number]]);
      expect(await next(c, "MOD-30")).toBe(first.ot_number);
    });
  });

  test("a signature given in the same five minutes on a paper that stays keeps its proof", async () => {
    await inTx(async (c) => {
      const user = await paper.staff(c);
      const connection = await paper.mailbox(c);
      const f = await file(c);
      const to = await transitOrder(c, f);
      const stays = await transitOrder(c, await file(c));
      const t = await paper.leaveTraces(c, { ref: `transit_order:${to.transit_order_id}`, user, connection });
      const other = await insert(c, "document_signature", {
        entity_ref: `transit_order:${stays.transit_order_id}`, content_hash: "b".repeat(64), doc_type: "TRANSIT_ORDER", content_payload: {}, visual_mark: "STAMP",
        signer_user_id: user.user_id, signer_name: user.full_name, assurance_level: "SES", party: "INTERNAL", identity_source: "SESSION",
        verify_code: `V${uniq()}C`, signing_window_id: t.window.window_id,
      });
      const p = await plan.build(c, { type: "dossier", id: f.dossier_id });
      await execute.run(c, p, meta());
      expect(await has(c, "document_signature", "signature_id", other.signature_id)).toBe(true);
      expect(await one(c, "SELECT opened_for_entity_ref, otp_challenge_id FROM signing_window WHERE window_id = $1", [t.window.window_id]))
        .toEqual({ opened_for_entity_ref: null, otp_challenge_id: t.ourCode.otp_id });
      expect(await one(c, "SELECT entity_ref FROM signature_otp WHERE otp_id = $1", [t.ourCode.otp_id])).toEqual({ entity_ref: `transit_order:${stays.transit_order_id}` });
      expect(await leftBehind(c, [to.transit_order_id])).toEqual([]);
    });
  });

  describe("what refuses", () => {
    test("money that left on a payment request names it; unticked, the rest can go", async () => {
      await inTx(async (c) => {
        const f = await file(c);
        const paid = await paymentRequest(c, f, { status: "DISBURSED", disbursed_amount: 5000 });
        const open = await paymentRequest(c, f);
        const p = await plan.build(c, { type: "dossier", id: f.dossier_id });
        expect(messages(p)).toBe(`Money already left on Payment Request ${paid.doc_number}. Untick it to keep it, or undo the payment in the app first.`);
        await expect(execute.run(c, p, meta())).rejects.toThrow(/Money already left/);

        const without = await plan.build(c, { type: "dossier", id: f.dossier_id, exclude: [`cash_request:${paid.cash_request_id}`] });
        expect(without.blockers).toEqual([]);
        await execute.run(c, without, meta());
        expect(await has(c, "cash_request", "cash_request_id", paid.cash_request_id)).toBe(true);
        expect(await has(c, "cash_request", "cash_request_id", open.cash_request_id)).toBe(false);
        expect(await next(c, "MOD-49")).toBe(open.doc_number);
      });
    });

    test("a transit order lodged with customs", async () => {
      await inTx(async (c) => {
        const f = await file(c);
        const to = await transitOrder(c, f, { status: "LODGED", lodged_at: new Date() });
        const p = await plan.build(c, { type: "dossier", id: f.dossier_id });
        expect(messages(p)).toBe(`Transit Order ${to.ot_number} was lodged with customs, so it cannot be removed. Untick it to keep it.`);
      });
    });

    test("a delivery note whose invoice was issued and stays", async () => {
      await inTx(async (c) => {
        const f = await file(c);
        const dn = await deliveryNote(c, f);
        const inv = await insert(c, "invoice", { entity_id: entityId, dossier_id: f.dossier_id, type: "FINAL", doc_number: await next(c, "MOD-51"), status: "POSTED_LOCKED", total_ttc: 1000 });
        const both = await plan.build(c, { type: "dossier", id: f.dossier_id });
        expect(both.blockers).toEqual([]);
        const p = await plan.build(c, { type: "dossier", id: f.dossier_id, exclude: [`invoice:${inv.invoice_id}`] });
        expect(messages(p)).toContain(`Delivery Note ${dn.doc_number} backs invoice ${inv.doc_number}`);
      });
    });

    test("an order whose supplier invoice stays", async () => {
      await inTx(async (c) => {
        const f = await file(c);
        const po = await insert(c, "purchase_order", { dossier_id: f.dossier_id, entity_id: entityId, doc_number: await next(c, "MOD-60") });
        const si = await insert(c, "supplier_invoice", { po_id: po.po_id, entity_id: entityId, doc_number: await next(c, "MOD-61") });
        const both = await plan.build(c, { type: "dossier", id: f.dossier_id });
        expect(both.blockers).toEqual([]);
        expect(both.candidates.find((x) => x.key === `supplier_invoice:${si.supplier_invoice_id}`)).toMatchObject({ ticked: true, parent: `purchase_order:${po.po_id}` });
        const p = await plan.build(c, { type: "dossier", id: f.dossier_id, exclude: [`supplier_invoice:${si.supplier_invoice_id}`] });
        expect(messages(p)).toContain(`On Purchase Order ${po.doc_number}, a supplier invoice was entered (${si.doc_number}) and that paper stays.`);
      });
    });
  });

  test("goods received: the warehouse entry goes with the note, until stock moved", async () => {
    await inTx(async (c) => {
      const f = await file(c);
      const order = await insert(c, "purchase_order", { dossier_id: f.dossier_id, entity_id: entityId, doc_number: await next(c, "MOD-60") });
      const note = await insert(c, "goods_received_note", { po_id: order.po_id, entity_id: entityId, doc_number: await next(c, "MOD-33") });
      const entry = await insert(c, "grn_inbound", { dossier_id: f.dossier_id, po_id: order.po_id, source_grn_id: note.grn_id });
      await c.query("UPDATE goods_received_note SET wms_inbound_id = $2 WHERE grn_id = $1", [note.grn_id, entry.grn_inbound_id]);
      const item = await insert(c, "inventory_item", { description: "Test pallets", dossier_id: f.dossier_id });
      await insert(c, "grn_line", { grn_inbound_id: entry.grn_inbound_id, item: "Test pallets", inventory_item_id: item.inventory_item_id });

      await c.query("SAVEPOINT before_stock");
      await insert(c, "stock_movement", { inventory_item_id: item.inventory_item_id, movement_kind: "INBOUND", qty: 4 });
      const refused = await plan.build(c, { type: "dossier", id: f.dossier_id });
      expect(messages(refused)).toContain(`Goods of Goods Received Note ${note.doc_number} already moved in the warehouse`);
      await c.query("ROLLBACK TO SAVEPOINT before_stock");

      const p = await plan.build(c, { type: "dossier", id: f.dossier_id });
      expect(messages(p)).toBe("");
      expect(outcome(p, note.doc_number)).toBe("freed");
      await execute.run(c, p, meta());
      expect(await has(c, "grn_inbound", "grn_inbound_id", entry.grn_inbound_id)).toBe(false);
      expect(await leftBehind(c, [note.grn_id, order.po_id, f.dossier_id])).toEqual([]);
      // What is on the shelf stays; it only stops naming the file.
      expect(await has(c, "inventory_item", "inventory_item_id", item.inventory_item_id)).toBe(true);
    });
  });

  test("a quotation or an invoice asked for alone takes its traces too", async () => {
    await inTx(async (c) => {
      const user = await paper.staff(c);
      const connection = await paper.mailbox(c);
      const f = await file(c);
      const quote = await insert(c, "quotation", { doc_number: await next(c, "MOD-27"), entity_id: entityId, dossier_id: f.dossier_id, status: "SENT" });
      const inv = await insert(c, "invoice", { entity_id: entityId, dossier_id: f.dossier_id, type: "PROFORMA", doc_number: await next(c, "MOD-50"), status: "DRAFT", total_ttc: 10 });
      // An invoice is named three ways: "invoice", "final_invoice" and by its approval.
      await paper.leaveTraces(c, { ref: `quotation:${quote.quotation_id}`, dossierId: f.dossier_id, user, connection, docType: "QUOTATION" });
      await paper.leaveTraces(c, { ref: `final_invoice:${inv.invoice_id}`, dossierId: f.dossier_id, user, connection, docType: "FINAL_INVOICE" });
      for (const [type, id, number] of [["quotation", quote.quotation_id, quote.doc_number], ["invoice", inv.invoice_id, inv.doc_number]]) {
        const p = await plan.build(c, { type, id });
        expect(p.blockers).toEqual([]);
        expect(outcome(p, number)).toBe("freed");
        await execute.run(c, p, meta());
        expect(await leftBehind(c, [id, number])).toEqual([]);
      }
      expect(await has(c, "dossier", "dossier_id", f.dossier_id)).toBe(true);
    });
  });

  test("a paper dated next year is in next year's series", async () => {
    await inTx(async (c) => {
      const f = await file(c);
      const later = `${Number(today.slice(0, 4)) + 1}-01-05`;
      const given = (await numbering.allocate(c, { moduleKey: "MOD-32", entityId, date: later })).number;
      await deliveryNote(c, f, { doc_number: given, delivery_date: later });
      const p = await plan.build(c, { type: "dossier", id: f.dossier_id });
      expect(outcome(p, given)).toBe("freed");
      await execute.run(c, p, meta());
      expect((await numbering.allocate(c, { moduleKey: "MOD-32", entityId, date: later })).number).toBe(given);
    });
  });

  test("a draft contract's number comes back with the employee who never started", async () => {
    await inTx(async (c) => {
      const person = require("../../src/services/platform/purge/person");
      const someone = await insert(c, "employee", { full_name: "Zoelle Testperson", entity_id: entityId });
      const contract = await insert(c, "hr_contract", { employee_id: someone.employee_id, kind: "CDI", entity_id: entityId, doc_number: await next(c, "MOD-12"), status: "DRAFT" });
      const p = await person.build(c, { id: someone.employee_id });
      expect(p.employee.mode).toBe("delete");
      expect(outcome(p, contract.doc_number)).toBe("freed");
      await person.run(c, p, { ...meta(), kind: "person" }, { dryRun: false });
      expect(await next(c, "MOD-12")).toBe(contract.doc_number);
    });
  });

  test("a client's code and a supplier's code are handed back, whatever company gave them", async () => {
    await inTx(async (c) => {
      for (const [type, table, pk, moduleKey] of [["client", "client_master", "client_id", "MOD-03"], ["supplier", "supplier_master", "supplier_id", "MOD-04"]]) {
        const code = await next(c, moduleKey);
        const party = await insert(c, table, { name: `Testing Freight ${uniq()} SARL`, ref: code });
        const p = await plan.build(c, { type, id: party[pk] });
        expect(p.blockers).toEqual([]);
        expect(outcome(p, code)).toBe("freed");
        await execute.run(c, p, meta());
        expect(await next(c, moduleKey)).toBe(code);
      }
    });
  });

  test("a number another record also carries is not handed out again", async () => {
    await inTx(async (c) => {
      const f = await file(c);
      const mine = await paymentRequest(c, f);
      await insert(c, "regie_advance", { entity_id: entityId, holder_user_id: (await paper.staff(c)).user_id, amount: 100, doc_number: mine.doc_number });
      const p = await plan.build(c, { type: "dossier", id: f.dossier_id });
      expect(outcome(p, mine.doc_number)).toBe("gap");
    });
  });

  test("a client's paper is counted where it was given its number", async () => {
    await inTx(async (c) => {
      const cl = await insert(c, "client_master", { name: `Testing Freight ${uniq()} SARL` });
      const given = await numbering.allocatePartyDocument(c, { moduleKey: "MOD-03-DOC", partyKind: "client", date: today });
      await insert(c, "client_document", { client_id: cl.client_id, document_number: given.number });
      const p = await plan.build(c, { type: "client", id: cl.client_id });
      expect(outcome(p, given.number)).toBe("freed");
      await execute.run(c, p, meta());
      expect((await numbering.allocatePartyDocument(c, { moduleKey: "MOD-03-DOC", partyKind: "client", date: today })).number).toBe(given.number);
    });
  });

  test("a bell rung after the CEO said yes does not send the request back; a new paper does", async () => {
    await inTx(async (c) => {
      const f = await file(c);
      const to = await transitOrder(c, f);
      const approved = await plan.build(c, { type: "dossier", id: f.dossier_id });
      await insert(c, "notification", { title: "Late", entity_ref: `transit_order:${to.transit_order_id}` });
      expect((await plan.build(c, { type: "dossier", id: f.dossier_id })).hash).toBe(approved.hash);
      await deliveryNote(c, f);
      expect((await plan.build(c, { type: "dossier", id: f.dossier_id })).hash).not.toBe(approved.hash);
    });
  });

  test("a costing's next version, waiting for its approval, goes with the costing's file; so do the file's extra charges", async () => {
    await inTx(async (c) => {
      const f = await file(c);
      const kept = await file(c);
      const costingOf = async (on) => {
        const costing = await insert(c, "costing", { dossier_id: on.dossier_id, status: "APPROVED_LOCKED" });
        const version = await insert(c, "costing_version", { costing_id: costing.costing_id, reason: "The containers leave later", lines: "[]" });
        await insert(c, "approval_task", { entity_ref: `costing:${costing.costing_id}`, status: "PENDING" });
        await insert(c, "dossier_extra_charge", { dossier_id: on.dossier_id });
        return { costing, version };
      };
      const gone = await costingOf(f);
      const stays = await costingOf(kept);
      const simulationOf = (on) => insert(c, "extra_charge_simulation", { dossier_id: on.dossier_id, containers: "[]", computed_charges: "{}", total_ht: 0, total_amount: 0, currency: "XAF" });
      const simulation = await simulationOf(f);
      const saved = await simulationOf(kept);
      const charges = (await one(c, "SELECT count(*)::int AS n FROM extra_charge_item")).n;

      const p = await plan.build(c, { type: "dossier", id: f.dossier_id });
      expect(p.blockers).toEqual([]);
      await execute.run(c, p, meta());

      expect(await has(c, "costing_version", "costing_version_id", gone.version.costing_version_id)).toBe(false);
      expect(await leftBehind(c, [f.dossier_id, gone.costing.costing_id, simulation.extra_charge_simulation_id])).toEqual([]);
      // A costing removed by itself takes its waiting version too.
      const alone = await costingOf(await file(c));
      await execute.run(c, await plan.build(c, { type: "costing", id: alone.costing.costing_id }), meta());
      expect(await leftBehind(c, [alone.costing.costing_id, alone.version.costing_version_id])).toEqual([]);
      // The other file's are not touched, nor is the dictionary.
      expect(await has(c, "costing_version", "costing_version_id", stays.version.costing_version_id)).toBe(true);
      expect(await has(c, "dossier_extra_charge", "dossier_id", kept.dossier_id)).toBe(true);
      expect((await one(c, "SELECT count(*)::int AS n FROM extra_charge_item")).n).toBe(charges);
      expect(await one(c, "SELECT dossier_id FROM extra_charge_simulation WHERE extra_charge_simulation_id = $1", [saved.extra_charge_simulation_id])).toEqual({ dossier_id: kept.dossier_id });
    });
  });

  /**
   * The guard for next year's tables: one a purge can remove needs its plain
   * name in labels.js, or the CEO reads "signature otp" in the approval email.
   */
  test("every table a purge can remove has a plain name", async () => {
    const catalogue = require("../../src/services/platform/purge/catalogue");
    const links = require("../../src/services/platform/purge/links");
    const { TYPES } = require("../../src/services/platform/purge/types");
    const { WORDS } = require("../../src/services/platform/purge/labels");
    await inTx(async (c) => {
      const cat = await catalogue.load(c);
      const goes = new Set(Object.values(TYPES).map((t) => t.table));
      for (const [table, cols] of cat.undeclared()) {
        // A reference written as text can only be about a record.
        if (cols.some((l) => l.kind === "text" && links.ruleFor(table, l) === "goes")) goes.add(table);
      }
      for (const table of goes) {
        for (const fk of cat.referencing(table)) {
          const owned = links.OWNED.includes(`${fk.child_table}.${fk.child_col}`);
          if (fk.on_delete === "c" || !fk.nullable || owned) goes.add(fk.child_table);
        }
      }
      expect(goes.size).toBeGreaterThan(80);
      expect([...goes].filter((t) => !WORDS[t] && !cat.isAppendOnly(t)).sort()).toEqual([]);
    });
  });
});
