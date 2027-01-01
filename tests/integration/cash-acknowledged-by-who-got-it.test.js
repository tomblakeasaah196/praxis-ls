"use strict";

/**
 * Who may say that the cash of a payment was received, on a real database.
 *
 * Whoever paid could press Acknowledge Receipt in place of the person who got
 * the money: the receipt then said "Received by" the payer, and carried the
 * payer's seal twice. In the app only the person the money was handed to says
 * so: the holder of the advance or, where there is none, whoever asked for it.
 * The signed paper copy stays, for somebody who is away.
 *
 * Everything happens in one transaction, rolled back.
 */

const loanCase = require("./helpers/loan-case");
const { DISBURSE_SEAL, RECEIPT_SEAL } = require("../../src/modules/costing/cash_request/cash_request.rules");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120000);

d("the cash is acknowledged by whoever got it (real Postgres)", () => {
  const t = loanCase();
  const { isolated, one, refused } = t;
  const DAY = "2026-02-15";
  let mine;
  beforeAll(async () => {
    await t.setUp();
    mine = require("../../src/modules/costing/my_payment_request/my_payment_request.service");
  });
  afterAll(() => t.tearDown());

  const nameOf = async (person) => (await one("SELECT full_name FROM app_user WHERE user_id = $1", [person.user_id])).full_name;

  /** An office request of `by`, approved, then paid by `payer` into the hands of `holder`. */
  async function paid({ by = t.clerk, payer = t.payer, holder = null } = {}) {
    const { cash_request_id: id } = await t.requests.createDraft(t.c, {
      category: "OVH", costCenter: "OFFICE", overheadJustification: "Printer paper for the month", beneficiary: "Stationery shop",
      disbursementMethod: "CASH", isCashAdvance: true, lines: [{ label: "Paper", qty: 1, unit_cost: 20000 }], actor: by,
    });
    await t.requests.transition(t.c, { id, to: "SUBMITTED", entityId: t.ENTITY, actor: by });
    await t.approveRequest(id);
    await t.requests.disburse(t.c, { id, entryDate: DAY, treasuryAccountId: t.bank.treasury_account_id, holderUserId: holder && holder.user_id, actor: payer });
    return { id, payment: (await t.requests.get(t.c, id)).payments[0] };
  }
  const acknowledge = ({ id, payment }, actor, more = {}) =>
    t.requests.acknowledgeReceipt(t.c, { id, paymentId: payment.cash_request_payment_id, actor, ...more });
  /** Who sealed the receipt, by what each seal says. */
  const seals = async ({ payment }) => {
    const { rows } = await t.c.query(
      "SELECT sign_reason, signer_user_id FROM document_signature WHERE entity_ref = $1",
      [`cash_payment_receipt:${payment.cash_request_payment_id}`],
    );
    return Object.fromEntries(rows.map((r) => [r.sign_reason, r.signer_user_id]));
  };

  test("whoever paid is refused, and told who got the money; nothing is written", isolated(async () => {
    const cash = await paid();
    const name = await nameOf(t.clerk);
    for (const other of [t.payer, { ...t.boss, is_ceo: true }]) {
      await refused(() => acknowledge(cash, other), { code: "NOT_YOURS_TO_ACKNOWLEDGE", status: 403, message: expect.stringContaining(name) });
    }
    // Naming somebody else does not open it either.
    await refused(() => acknowledge(cash, t.payer, { receivedBy: t.clerk.user_id }), { code: "NOT_YOURS_TO_ACKNOWLEDGE" });
    const [after] = (await t.requests.get(t.c, cash.id)).payments;
    expect(after).toMatchObject({ received_by: null, received_at: null, receiver_user_id: t.clerk.user_id, receiver_name: name });
    expect(await seals(cash)).toEqual({ [DISBURSE_SEAL]: t.payer.user_id });
  }));

  test("the holder says so, and the receipt carries two seals by two people", isolated(async () => {
    const cash = await paid();
    expect(await acknowledge(cash, t.clerk)).toMatchObject({ received_by: t.clerk.user_id, received_ack_kind: "IN_APP" });
    expect(await seals(cash)).toEqual({ [DISBURSE_SEAL]: t.payer.user_id, [RECEIPT_SEAL]: t.clerk.user_id });
    const receipt = await require("../../src/modules/documents/template/template.service").loadRecord(t.c, "CASH_PAYMENT_RECEIPT", cash.payment.cash_request_payment_id);
    expect(receipt.data).toMatchObject({ received_by_name: await nameOf(t.clerk), paid_by_name: await nameOf(t.payer) });
  }));

  test("handed to somebody else than who asked, it is that person's to say", isolated(async () => {
    const cash = await paid({ holder: t.reminded });
    await refused(() => acknowledge(cash, t.clerk), { code: "NOT_YOURS_TO_ACKNOWLEDGE", message: expect.stringContaining(await nameOf(t.reminded)) });
    expect(await acknowledge(cash, t.reminded)).toMatchObject({ received_by: t.reminded.user_id });
  }));

  test("with no advance, it is whoever asked for the money", isolated(async () => {
    const cash = await paid();
    await t.c.query("UPDATE cash_request_payment SET regie_advance_id = NULL WHERE cash_request_payment_id = $1", [cash.payment.cash_request_payment_id]);
    await refused(() => acknowledge(cash, t.payer), { code: "NOT_YOURS_TO_ACKNOWLEDGE", message: expect.stringContaining(await nameOf(t.clerk)) });
    expect(await acknowledge(cash, t.clerk)).toMatchObject({ received_by: t.clerk.user_id });
  }));

  test("whoever pays their own request holds its cash, so they say it", isolated(async () => {
    const cash = await paid({ payer: t.clerk });
    expect(await acknowledge(cash, t.clerk)).toMatchObject({ received_by: t.clerk.user_id, received_ack_kind: "IN_APP" });
  }));

  test("the signed paper copy is recorded by somebody else, in the name of who got it, and seals nothing", isolated(async () => {
    const cash = await paid();
    expect(await acknowledge(cash, t.payer, { ackKind: "WET_SCAN", receivedBy: t.clerk.user_id })).toMatchObject({ received_by: t.clerk.user_id, received_ack_kind: "WET_SCAN" });
    expect(await seals(cash)).toEqual({ [DISBURSE_SEAL]: t.payer.user_id });
  }));

  test("from My Requests, the person says it in their own name", isolated(async () => {
    const cash = await paid();
    expect(await mine.acknowledge(t.c, t.clerk, cash.id, cash.payment.cash_request_payment_id)).toMatchObject({ received_by: t.clerk.user_id });
  }));
});
