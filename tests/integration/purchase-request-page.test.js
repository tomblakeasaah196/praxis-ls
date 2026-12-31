"use strict";

/**
 * What the page of one purchase request, and the list it opens from, need from
 * the server (APP-51). Against REAL Postgres.
 *
 * Before: one read by its address said neither who asked nor what it comes to;
 * a request was refused on its own screen with no reason kept; the list could
 * not be searched; and a reader held to one department read any request whose
 * address they had.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the page of one purchase request (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, ENTITY, today } = bench;
  const boss = lastApprover(() => c, bench);
  const { refused } = boss;
  const { chainOn, waiting, answer } = chains(() => c, () => boss.person);
  let c;
  let asks;
  let page;
  let clerk;
  let item;

  const ref = (id) => `purchase_request:${id}`;
  const read = (id, reader) => page.get(c, id, reader);
  const move = (id, to, more = {}) => asks.transition(c, { id, to, entityId: ENTITY, date: today, actor: clerk, ...more });
  async function draft(more = {}) {
    const pr = await asks.createDraft(c, {
      justification: `Paper ${tag}`, department: `Office ${tag}`, actor: clerk,
      lines: [{ dictionary_item_id: item, label: "Reams", qty: 10, unit_price: 3500 }], ...more,
    });
    return pr.pr_id;
  }
  async function submitted(more) {
    const id = await draft(more);
    await move(id, "SUBMITTED");
    return id;
  }

  beforeAll(async () => {
    ({ c } = await bench.open());
    const at = (p) => require(`../../src/modules/${p}`);
    asks = at("procurement/purchase_request/purchase_request.service");
    page = at("procurement/purchase_request/purchase_request.page");
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    // Approving is signing; that check has its own suite (approver-signs).
    jest.spyOn(at("vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await c.query("UPDATE workflow SET is_active = false");
    await boss.hired();
    clerk = await boss.colleague("clerk");
    item = (await one("SELECT dictionary_item_id FROM dictionary_item LIMIT 1")).dictionary_item_id;
  }, 60000);
  afterAll(bench.close);

  test("says who asked, what it comes to and what of it is ordered", isolated(async () => {
    const id = await draft();
    expect(await read(id)).toMatchObject({
      pr_id: id, status: "DRAFT", ref: null, asked_by: `clerk ${tag}`, justification: `Paper ${tag}`, refusal: null, order_state: "NONE", orders: [],
      total: 35000, lines: [{ label: "Reams", qty: 10, unit_price: 3500, ordered: 0, to_order: 10 }],
    });
    expect(await read("00000000-0000-4000-8000-000000000000")).toBeNull();
  }));

  test("with no chain it is refused on its own page, with a reason it keeps", isolated(async () => {
    const id = await submitted();
    await refused(() => move(id, "REJECTED", { actor: boss.person }), { code: "REASON_REQUIRED", status: 422 });
    await refused(() => move(id, "REJECTED", { actor: boss.person, reason: "  " }), { code: "REASON_REQUIRED" });
    await move(id, "REJECTED", { actor: boss.person, reason: "There is paper left" });
    expect(await waiting(ref(id))).toBeUndefined();
    const back = await read(id);
    expect(back).toMatchObject({ status: "REJECTED", refusal: { by: `Boss ${tag}`, note: "There is paper left" } });
    expect(back.refusal.at).toBeTruthy();
    const trail = await one("SELECT after_json FROM immutable_ledger WHERE entity_ref = $1 AND action = 'purchase_request.rejected'", [ref(id)]);
    expect(trail.after_json).toMatchObject({ status: "REJECTED", reason: "There is paper left" });
  }));

  test("a chain that decides it is not gone round, and its reason is on the page", isolated(async () => {
    await chainOn("pr.submitted");
    const id = await submitted();
    await refused(() => move(id, "REJECTED", { actor: boss.person, reason: "No" }), { code: "APPROVAL_PENDING" });
    await answer(ref(id), "reject", "Not this month");
    expect(await read(id)).toMatchObject({ status: "REJECTED", refusal: { by: `Boss ${tag}`, note: "Not this month" } });
  }));

  test("held to a department, a reader opens its requests, their own, and those they decide", isolated(async () => {
    const scope = async (name) => (await one("INSERT INTO scope (code, name) VALUES ($1::text, $1::text) RETURNING scope_id", [`${name} ${tag}`])).scope_id;
    const [mine, theirs] = [await scope("Mine"), await scope("Theirs")];
    const other = await boss.colleague("other");
    const as = (user, may = false) => ({ scopeIds: [mine], userId: user.user_id, decides: may });
    const [inside, outside, nowhere] = [await submitted({ scopeId: mine }), await submitted({ scopeId: theirs }), await submitted()];

    expect(await read(inside, as(other))).toMatchObject({ pr_id: inside });
    // Older than the organisation chart: everybody's, as on the list.
    expect(await read(nowhere, as(other))).toMatchObject({ pr_id: nowhere });
    expect(await read(outside, as(other))).toBeNull();
    // Whoever has no limit reads everything.
    expect(await read(outside, { scopeIds: null, userId: other.user_id })).toMatchObject({ pr_id: outside });
    // It is theirs, or it waits for them, or they answered it.
    expect(await read(outside, as(clerk))).toMatchObject({ pr_id: outside });
    expect(await read(outside, as(other, true))).toMatchObject({ pr_id: outside });
    expect(await read(outside, as(boss.person))).toBeNull();
    await move(outside, "REJECTED", { actor: boss.person, reason: "No" });
    expect(await read(outside, as(boss.person))).toMatchObject({ pr_id: outside });
  }));

  test("the list is found by its number, its reason, who asked and what they asked for, and its totals filter it", isolated(async () => {
    const drafted = await draft({ justification: `Été ${tag}` });
    const sent = await submitted();
    const approved = await submitted();
    await move(approved, "APPROVED", { actor: boss.person });
    const no = await submitted();
    await move(no, "REJECTED", { actor: boss.person, reason: "No" });
    const { doc_number: number } = await one("SELECT doc_number FROM purchase_request WHERE pr_id = $1", [sent]);
    const found = async (q) => (await asks.list(c, q)).map((r) => r.pr_id).sort();

    expect(await found({ q: `ete ${tag}` })).toEqual([drafted]);
    expect(await found({ q: number })).toEqual([sent]);
    expect(await found({ q: `clerk ${tag}` })).toEqual([drafted, sent, approved, no].sort());
    expect(await found({ q: `clerk ${tag}`, status: "APPROVED" })).toEqual([approved]);
    expect(await found({ q: "nothing is called this" })).toEqual([]);

    const all = await asks.list(c, { q: `clerk ${tag}` });
    // Pressed or not, the totals say the same: they are of what is searched, not of the tile that is on.
    for (const list of [all, await asks.list(c, { q: `clerk ${tag}`, status: "ORDERED" })]) {
      expect(list._figures).toMatchObject({ all: 4, draft: 1, submitted: 1, approved: 1, ordered: 0, rejected: 1 });
    }
    expect(all[0]).toMatchObject({ asked_by: `clerk ${tag}` });
    expect(Number(all[0].total)).toBe(35000);
  }));
});
