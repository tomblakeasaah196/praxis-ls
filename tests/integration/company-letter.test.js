"use strict";

/**
 * A letter to a bank and a reminder to a client have no effect until they are
 * approved, and whoever approves one signs it (SIG-08, owner decisions of
 * 29/12/2026).
 *
 * The bank letter was drawn and filed at once by whoever pressed the button,
 * without a number, and nobody could sign it. The reminder could not be written.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");
const numbering = require("../../src/services/documents/numbering.service");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const BANK = "BANK_AUTHORISATION";
const REMINDER = "DUNNING_LETTER";

d("a company's letters are approved before they count (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, ENTITY, credited } = bench;
  const boss = lastApprover(() => c, bench);
  const { chainOn, waiting } = chains(() => c, () => boss.person);
  const ref = (kind, id) => `${kind.toLowerCase()}:${id}`;
  let c;
  let accounts;
  let receivables;
  let workflow;
  let view;
  let ops;

  const decide = async (kind, id, action, more = {}) => {
    const out = await workflow.actApproval(c, {
      approvalTaskId: (await waiting(ref(kind, id))).approval_task_id, action, actor: { ...boss.person, is_ceo: true }, ...more,
    });
    await boss.passed(ref(kind, id));
    return out;
  };
  const paper = (kind, id) => view.summary(c, { docType: kind, recordId: id });
  const filed = async (accountId) => (await c.query("SELECT * FROM treasury_account_document WHERE treasury_account_id = $1", [accountId])).rows;

  /** An account with one person who signs on it. */
  async function account() {
    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    const acc = await accounts.create(c, { entityId: ENTITY, categoryId, actor: ops, label: `Letters ${bench.tag}`, bank_name: "Example Bank", account_number: "0123456789", currency: "XAF", opening_balance: 0, opening_date: bench.today });
    const signatory = await accounts.addSignatory(c, { accountId: acc.treasury_account_id, full_name: "Ngo Example", role_title: "Manager", rule_type: "SINGLE_SIGNATURE", effective_from: "2026-01-01", actor: ops });
    return { id: acc.treasury_account_id, signatory };
  }
  const bankLetter = (accountId) => accounts.authorisationLetter(c, { accountId, actor: ops });

  /** An invoice posted long ago, and never paid. */
  async function late() {
    const { clientId, dossierId } = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const id = await bench.invoiced({ clientId, dossierId });
    // Counted from the company's own day, as the reminder is: the database is on UTC, a day behind it for an hour each night.
    await c.query("UPDATE invoice SET payment_due_on = $2::date - 42 WHERE invoice_id = $1", [id, await numbering.companyToday(c)]);
    return { invoiceId: id, clientId };
  }
  const write = (clientId, more = {}) => receivables.writeReminder(c, { clientId, entityId: ENTITY, actor: ops, ...more });

  beforeAll(async () => {
    ({ c } = await bench.open());
    const at = (p) => require(`../../src/modules/${p}`);
    accounts = at("master/treasury_account/treasury_account.service");
    receivables = at("finance/smart_receivables/smart_receivables.service");
    workflow = at("workflow/workflow.service");
    view = at("documents/template/template.view");
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    await boss.hired();
    ops = await boss.colleague("ops");
  }, 60000);
  afterAll(bench.close);

  test("a bank letter waits for its approver, is filed and signed when they say yes, and says what it said that day", isolated(async () => {
    await chainOn("bank_authorisation.submitted");
    const { id: accountId, signatory } = await account();
    const { letter_id: id, status } = await bankLetter(accountId);
    expect(status).toBe("SUBMITTED_FOR_APPROVAL");
    expect(await filed(accountId)).toEqual([]);
    expect(await waiting(ref(BANK, id))).toMatchObject({ requested_by: ops.user_id });
    expect(await paper(BANK, id)).toMatchObject({ draft: true, to_sign: false, approval: { state: "WAITING" } });
    const draft = await boss.printed(BANK, id);
    expect(/NOT APPROVED/.test(draft)).toBe(true);
    expect(boss.hasCode(draft)).toBe(false);
    // One at a time: a second letter would be a second list of who may sign.
    await boss.refused(() => bankLetter(accountId), { code: "LETTER_AWAITING_APPROVAL", status: 409 });

    await accounts.updateSignatory(c, { accountId, signatoryId: signatory.signatory_id, patch: { role_title: "Director" }, actor: ops });
    await boss.refused(() => decide(BANK, id, "approve"), { code: "SIGNING_PROOF_REQUIRED", details: { doc_type: BANK, entity_ref: ref(BANK, id) } });
    const out = await decide(BANK, id, "approve", await boss.confirms());
    expect(out.dispatch.result.signed).toBe(true);
    const [mandate, ...others] = await filed(accountId);
    expect(others).toEqual([]);
    expect(mandate).toMatchObject({ document_type: "BANK_MANDATE", letter_id: id, document_number: expect.any(String) });
    const { page, said } = await boss.assertCode(BANK, id);
    expect([page.includes("Manager"), /NOT APPROVED|NON APPROUV|>Director</.test(page)]).toEqual([true, false]);
    expect(said).toMatchObject({ number: mandate.document_number, bank_name: "Example Bank" });
    // The check page is public: no account and no name of a signatory on it.
    expect(JSON.stringify(said)).not.toMatch(/0123456789|Ngo Example/);
  }));

  test("a bank letter refused is not filed and takes no number, and a new one can be written", isolated(async () => {
    await chainOn("bank_authorisation.submitted");
    const { id: accountId } = await account();
    const { letter_id: id } = await bankLetter(accountId);
    await decide(BANK, id, "reject", { note: "The limit is wrong" });
    expect(await filed(accountId)).toEqual([]);
    expect(await one("SELECT status, doc_number FROM company_letter WHERE letter_id = $1", [id])).toEqual({ status: "REJECTED", doc_number: null });
    expect((await paper(BANK, id)).approval).toMatchObject({ state: "REFUSED", final: true, note: "The limit is wrong", by: `Boss ${bench.tag}` });
    const [last] = (await require("../../src/modules/master/treasury-360.service").load(c, { id: accountId })).letters;
    expect(last).toMatchObject({ letter_id: id, status: "REJECTED" });
    expect((await bankLetter(accountId)).letter_id).not.toBe(id);
  }));

  test("with nobody to ask it is issued at once, as before, and whoever can sign signs it on its page", isolated(async () => {
    const { id: accountId } = await account();
    const { letter_id: id, status, doc_number: number } = await bankLetter(accountId);
    expect([status, typeof number]).toEqual(["APPROVED", "string"]);
    expect(await filed(accountId)).toHaveLength(1);
    expect(await paper(BANK, id)).toMatchObject({ draft: false, to_sign: true, approval: null });
  }));

  test("a reminder lists what is late, waits for its approver, and may be sent once approved", isolated(async () => {
    await chainOn("dunning_letter.submitted");
    const { clientId, invoiceId } = await late();
    const plan = (await receivables.reminders(c)).letters.find((l) => l.client_id === clientId);
    const owed = Number((await receivables.reminders(c)).reminders.find((r) => r.invoice_id === invoiceId).outstanding);
    expect(plan).toMatchObject({ entity_id: ENTITY, currency: "XAF", invoices: [{ invoice_id: invoiceId, days_late: 42, amount: owed }], days_late: 42, total: owed, letter: null });

    const { letter_id: id } = await write(clientId);
    expect(await waiting(ref(REMINDER, id))).toMatchObject({ requested_by: ops.user_id });
    expect((await receivables.reminders(c)).letters.find((l) => l.client_id === clientId).letter).toMatchObject({ letter_id: id, status: "SUBMITTED_FOR_APPROVAL" });
    const waitingPage = await paper(REMINDER, id);
    expect(waitingPage).toMatchObject({ draft: true, approval: { state: "WAITING" } });
    expect(waitingPage.unsendable).toBeTruthy();
    await boss.refused(() => write(clientId), { code: "LETTER_AWAITING_APPROVAL" });

    await decide(REMINDER, id, "approve", await boss.confirms());
    const { page, said } = await boss.assertCode(REMINDER, id);
    // The letter's own words, in the language the signed page was made in.
    expect(/not been paid yet|pas encore réglées/.test(page) && page.includes("42")).toBe(true);
    expect(said).toMatchObject({ number: expect.any(String), invoice_count: expect.anything() });
    expect((await paper(REMINDER, id)).unsendable).toBeFalsy();
  }));

  test("one whose client has paid since is not approved, and nothing is asked of a client who owes nothing late", isolated(async () => {
    await chainOn("dunning_letter.submitted");
    const { clientId, invoiceId } = await late();
    const { letter_id: id } = await write(clientId, { message: "Please call us." });
    expect((await boss.printed(REMINDER, id)).includes("Please call us.")).toBe(true);
    await credited(invoiceId, 10000);
    await boss.refused(async () => decide(REMINDER, id, "approve", await boss.confirms()), { code: "REMINDER_OUT_OF_DATE", status: 409 });
    expect(await waiting(ref(REMINDER, id))).toBeTruthy();
    await boss.refused(async () => write(await bench.client()), { code: "NOTHING_LATE" });
  }));
});
