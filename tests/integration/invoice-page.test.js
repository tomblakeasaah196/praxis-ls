"use strict";

/**
 * What the page of one invoice, and the list it opens from, need from the
 * server (APP-51). Against REAL Postgres.
 *
 * Before: one invoice read by its address said nothing of its file, of what was
 * paid and credited on it, of whose approval it waits for, or of why it came
 * back: only the list said what it still owes, and the reason stayed in the
 * notification.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");
const { ownerFile } = require("./helpers/owner-file");
const { explained } = require("./helpers/settled-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the page of one invoice (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, today, actor } = bench;
  const owner = ownerFile(bench);
  const boss = lastApprover(() => c, bench);
  const { chainOn, answer } = chains(() => c, () => boss.person);
  let c;
  let svc;
  let page;
  let bills;

  const ref = (id) => `invoice:${id}`;
  const total = async (id) => Number((await one("SELECT total_ttc FROM invoice WHERE invoice_id = $1", [id])).total_ttc);
  const list = (q) => svc.invoices.listPaged(c, q);
  const ids = async (q) => (await list(q)).rows.map((r) => r.invoice_id);

  beforeAll(async () => {
    const on = await bench.open();
    ({ c, svc } = on);
    await owner.open(on);
    page = require("../../src/modules/finance/final_invoice/final_invoice.page");
    bills = require("../../src/modules/finance/invoice_package/invoice_package.service");
    jest.spyOn(require("../../src/modules/notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    await boss.hired();
  }, 60000);
  afterAll(bench.close);

  test("says whose it is, what it is for, and what its lines come to while it is a draft", isolated(async () => {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const id = await bench.draftInvoice(file);
    const read = await page.get(c, id);
    expect(read).toMatchObject({
      invoice_id: id, doc_number: null, status: "DRAFT", dossier_ref: file.ref, client_name: expect.any(String), company_name: expect.any(String),
      owed: null, payments: [], credit_notes: [], refusal: null, needs_approval: false,
    });
    expect(Number(read.lines_ht)).toBe(100000);
    expect(read.lines).toHaveLength(1);
    expect(await page.get(c, "00000000-0000-4000-8000-000000000000")).toBeNull();

    await chainOn("invoice.issued");
    expect((await page.get(c, id)).needs_approval).toBe(true);
  }));

  test("sent back by its approver, it says who refused it and why, until it is submitted again", isolated(async () => {
    await chainOn("invoice.issued");
    const id = await explained(c, await bench.draftInvoice(await bench.newFile("SEA_FREIGHT_IMPORT", {})));
    const submit = () => svc.invoices.submit(c, { invoiceId: id, entryDate: today, actor });
    await submit();
    expect(await page.get(c, id)).toMatchObject({ status: "SUBMITTED_FOR_APPROVAL", refusal: null, needs_approval: null });

    await answer(ref(id), "reject", "The client asked for two invoices");
    const back = await page.get(c, id);
    expect(back).toMatchObject({ status: "DRAFT", refusal: { note: "The client asked for two invoices" } });
    expect(back.refusal.at).toBeTruthy();

    await submit();
    expect((await page.get(c, id)).refusal).toBeNull();
  }));

  test("once posted, it says what was paid on it, by what, and what was credited", isolated(async () => {
    const file = await owner.acceptedFile();
    await owner.pay(file, 1000000);
    const id = await owner.bill(file);
    const ttc = await total(id);
    let read = await page.get(c, id);
    expect(read.payments).toEqual([expect.objectContaining({ kind: "DEPOSIT", number: expect.any(String), amount: 1000000 })]);
    expect([Number(read.paid), Number(read.credited), Number(read.owed)]).toEqual([1000000, 0, ttc - 1000000]);

    // Received, it is used on what the client owes.
    const receipt = await bench.receive(file.clientId, 500000);
    const note = await bench.credited(id);
    const waiting = await svc.credits.createDraft(c, { entityId: bench.ENTITY, reversesInvoiceId: id, lines: [{ label: "Later", amount: 5000 }], actor });
    read = await page.get(c, id);
    expect(read.payments).toEqual([
      expect.objectContaining({ kind: "DEPOSIT", amount: 1000000 }),
      expect.objectContaining({ kind: "RECEIPT", id: receipt, amount: 500000 }),
    ]);
    // One in draft is listed, and takes nothing off yet.
    expect(Object.fromEntries(read.credit_notes.map((n) => [n.invoice_id, n.status]))).toEqual({ [note]: "POSTED_LOCKED", [waiting.invoice_id]: "DRAFT" });
    const credited = await total(note);
    expect([Number(read.paid), Number(read.credited), Number(read.owed)]).toEqual([1500000, credited, ttc - 1500000 - credited]);
    // The page and its list say the same.
    expect(Number((await list({ client_id: file.clientId })).rows[0].owed)).toBe(Number(read.owed));
  }));

  test("a deposit written on the invoice alone, before each was listed, is not lost", isolated(async () => {
    const file = await owner.acceptedFile();
    await owner.pay(file, 1000000);
    const id = await owner.bill(file);
    await c.query("DELETE FROM invoice_advance WHERE invoice_id = $1", [id]);
    expect((await page.get(c, id)).payments).toEqual([{ kind: "DEPOSIT", id: null, number: null, received_on: null, amount: 1000000 }]);
  }));

  test("its supporting bills refused after it was issued say who refused them and why", isolated(async () => {
    const id = await bench.invoiced(await bench.newFile("SEA_FREIGHT_IMPORT", {}));
    // Issued before its bills were checked, as every invoice of before 28/12/2026.
    await c.query("DELETE FROM invoice_package WHERE invoice_id = $1", [id]);
    await chainOn("invoice_package.submitted");
    await bills.submit(c, { invoiceId: id, actor });
    expect(await bills.view(c, { invoiceId: id })).toMatchObject({ stage: "PENDING", refusal: null });
    await answer(`invoice_package:${id}`, "reject", "The carrier's bill is missing");
    expect(await bills.view(c, { invoiceId: id })).toMatchObject({ stage: "REJECTED", refusal: { note: "The carrier's bill is missing" } });
  }));

  test("the totals above the list count every state, whichever is pressed, and each keeps its own", isolated(async () => {
    const clientId = await bench.client();
    const file = () => bench.newFile("SEA_FREIGHT_IMPORT", {}, clientId);
    const posted = [await bench.invoiced(await file()), await bench.invoiced(await file())];
    await chainOn("invoice.issued");
    const waiting = await bench.invoiced(await file());
    const draft = await bench.draftInvoice(await file());
    // The same amount on both: the client pays one of them.
    await bench.receive(clientId, await total(posted[0]));
    const paid = (await owner.owes(posted[0])) === 0 ? posted[0] : posted[1];
    const owing = posted.find((id) => id !== paid);

    const counts = { all: 4, draft: 1, waiting: 1, unpaid: 1, paid: 1 };
    for (const [state, own] of [["DRAFT", draft], ["WAITING", waiting], ["UNPAID", owing], ["PAID", paid]]) {
      const shown = await list({ client_id: clientId, state });
      expect(shown.figures).toMatchObject(counts);
      expect(shown.rows.map((r) => r.invoice_id)).toEqual([own]);
    }
    // What was billed follows the list, as before.
    expect((await list({ client_id: clientId })).figures.billed).toBe((await total(owing)) + (await total(paid)));
    expect((await list({ client_id: clientId, state: "DRAFT" })).figures.billed).toBe(0);
    await expect(list({ state: "NOWHERE" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  }));

  test("found by its number, its client or its file, whatever the accents and the capitals", isolated(async () => {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    await c.query("UPDATE client_master SET name = $2 WHERE client_id = $1", [file.clientId, `Société Générique ${bench.tag}`]);
    const id = await bench.invoiced(file);
    const { doc_number: number } = await one("SELECT doc_number FROM invoice WHERE invoice_id = $1", [id]);
    for (const q of [number.toLowerCase(), `societe generique ${bench.tag}`, file.ref.toLowerCase()]) expect(await ids({ q })).toContain(id);
    expect(await ids({ q: "nothing like this" })).toEqual([]);
  }));
});
