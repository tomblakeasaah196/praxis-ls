"use strict";
/**
 * Send for Approval on the papers of an operations file (owner, 23/12/2026):
 * the transit order and the delivery note go through their chain before they
 * are numbered, exactly as a quotation does (15754).
 *
 *   · Send for Approval starts the paper's own chain and locks the draft.
 *   · Withdraw closes the open task and unlocks it.
 *   · Approved by the chain: a transit order is numbered and issued by it
 *     (26/12/2026); a delivery note may then be issued. Refused: back with the
 *     reason.
 *   · No chain applies: approved as it stands, with the same effect.
 *   · Any change to an approved draft asks for approval again.
 *   · Cancelling a paper that waits leaves nobody deciding on it.
 *   · Nothing more leaves a file that is closed (15758).
 */
jest.mock("../../src/shared/db/tx", () => ({ atomically: async (_c, fn) => fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id),
}));
let mockChain = null;
let mockStart = { autoApproved: false };
jest.mock("../../src/services/workflow/executor", () => ({
  start: jest.fn(async () => mockStart),
  closeForEntity: jest.fn(async () => 1),
  workflowFor: jest.fn(async () => mockChain),
  stepsOf: jest.fn(async () => [{ step_seq: 1, min_amount_xaf: 1000 }]),
  applicableSteps: (steps, amount) => steps.filter((s) => amount === null || amount >= s.min_amount_xaf),
}));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.service", () => ({
  snapshotOnto: jest.fn(), forDossier: jest.fn(async () => ({ facets: {} })),
}));

jest.mock("../../src/services/documents/numbering.service", () => ({ allocate: jest.fn(async () => ({ number: "TRO-2026-0019" })) }));
jest.mock("../../src/services/documents/document.service", () => ({ capture: jest.fn(async () => ({})) }));

const executor = require("../../src/services/workflow/executor");
const numbering = require("../../src/services/documents/numbering.service");
const onApproved = require("../../src/services/workflow/on-approved");
const { audit } = require("../../src/shared/events/emit");
const orders = require("../../src/modules/operations/transit_order/transit_order.service");
const orderRepo = require("../../src/modules/operations/transit_order/transit_order.repo");
const notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
const noteRepo = require("../../src/modules/operations/delivery_note/delivery_note.repo");

const ID = "00000000-0000-4000-8000-000000000042";
const ACTOR = { user_id: "00000000-0000-4000-8000-000000000009" };

const PAPERS = [
  ["transit order", {
    service: orders, repo: orderRepo, lock: "lockTO", prefix: "transit_order", chain: "transit_order.submitted", amount: 30993968,
    change: { instructions: "Call first" }, incomplete: { service_direction: null },
    approved: { status: "ISSUED", ot_number: "TRO-2026-0019", approval_state: "APPROVED" },
    row: { transit_order_id: ID, status: "DRAFT", entity_id: "e1", dossier_id: "d1", customs_regime: "IM4", service_direction: "IMPORT", declared_value: 47250, declared_currency: "EUR", declared_fx_to_xaf: 655.957, submitted_docs: [] },
  }],
  ["delivery note", {
    service: notes, repo: noteRepo, lock: "lockDN", prefix: "delivery_note", chain: "delivery_note.submitted", amount: null,
    change: { phone: "+237 600" }, incomplete: { address: null },
    approved: { status: "DRAFT", approval_state: "APPROVED" },
    row: { delivery_note_id: ID, status: "DRAFT", entity_id: "e1", dossier_id: "d1", consignee: "A client", address: "Zone Bassa, Douala" },
  }],
];

describe.each(PAPERS)("%s", (name, paper) => {
  let row;
  const client = (rows = []) => ({ query: jest.fn(async () => ({ rows })) });
  const { service } = paper;

  beforeEach(() => {
    jest.clearAllMocks();
    mockStart = { autoApproved: false };
    row = { ...paper.row, approval_state: null };
    jest.spyOn(paper.repo, paper.lock).mockImplementation(async () => (row ? { ...row } : null));
    jest.spyOn(paper.repo, "getFull").mockImplementation(async () => (row ? { ...row } : null));
    jest.spyOn(paper.repo, "listLines").mockResolvedValue([{ label: "Cartons", qty: 24 }]);
    if (paper.repo.listContainers) jest.spyOn(paper.repo, "listContainers").mockResolvedValue([]);
    jest.spyOn(paper.repo, "update").mockImplementation(async (_c, _id, patch) => { row = { ...row, ...patch }; return { ...row }; });
  });
  afterEach(() => jest.restoreAllMocks());

  test("a draft of a closed file is not changed, approved or issued", async () => {
    const closed = () => client([{ status: "COMPLETED" }]);
    const refused = { code: "LOCKED", status: 422 };
    await expect(service.submitForApproval(closed(), { id: ID, actor: ACTOR })).rejects.toMatchObject(refused);
    row.approval_state = "APPROVED";
    await expect(service.update(closed(), { id: ID, patch: paper.change, actor: ACTOR })).rejects.toMatchObject(refused);
    await expect(service.issue(closed(), { id: ID, actor: ACTOR })).rejects.toMatchObject(refused);
    expect(executor.start).not.toHaveBeenCalled();
    expect(paper.repo.update).not.toHaveBeenCalled();
    row.file_closed = true;
    expect((await service.get(client(), ID)).allowed_transitions).toEqual(["CANCELLED"]);
  });

  test("starts its own chain and waits", async () => {
    const out = await service.submitForApproval(client(), { id: ID, actor: ACTOR });
    expect(executor.start).toHaveBeenCalledWith(expect.anything(), { eventTypeKey: paper.chain, entityRef: `${paper.prefix}:${ID}`, amountXaf: paper.amount, actorUserId: ACTOR.user_id });
    expect(out).toMatchObject({ status: "DRAFT", approval_state: "PENDING" });
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: `${paper.prefix}.submitted`, after: { approval_state: "PENDING" } }));
  });

  test("is approved as it stands when no chain applies", async () => {
    mockStart = { autoApproved: true, alreadyPending: false };
    expect(await service.submitForApproval(client(), { id: ID, actor: ACTOR })).toMatchObject(paper.approved);
  });

  test("an incomplete draft is not sent to an approver", async () => {
    row = { ...row, ...paper.incomplete };
    await expect(service.submitForApproval(client(), { id: ID, actor: ACTOR })).rejects.toMatchObject({ code: "INCOMPLETE" });
    expect(executor.start).not.toHaveBeenCalled();
  });

  test("cannot change while it waits, and says how to", async () => {
    row.approval_state = "PENDING";
    await expect(service.update(client(), { id: ID, patch: paper.change, actor: ACTOR })).rejects.toMatchObject({
      code: "PAPER_AWAITING_APPROVAL", message: `This ${name} is waiting for approval. Withdraw it from approval to change it.`,
    });
  });

  test("is not sent for approval twice", async () => {
    row.approval_state = "PENDING";
    await expect(service.submitForApproval(client(), { id: ID, actor: ACTOR })).rejects.toMatchObject({ code: "PAPER_AWAITING_APPROVAL", status: 409 });
    row.approval_state = "APPROVED";
    await expect(service.submitForApproval(client(), { id: ID, actor: ACTOR })).rejects.toMatchObject({ code: "PAPER_ALREADY_APPROVED", status: 409 });
    row = { ...row, status: "ISSUED", approval_state: null };
    await expect(service.submitForApproval(client(), { id: ID, actor: ACTOR })).rejects.toMatchObject({ code: "BAD_STATE" });
  });

  test("Withdraw closes the approver's task and unlocks the draft", async () => {
    row.approval_state = "PENDING";
    const out = await service.withdrawApproval(client(), { id: ID, actor: ACTOR });
    expect(executor.closeForEntity).toHaveBeenCalledWith(expect.anything(), `${paper.prefix}:${ID}`, expect.anything());
    expect(out.approval_state).toBeNull();
    await expect(service.withdrawApproval(client(), { id: ID, actor: ACTOR })).rejects.toMatchObject({ code: "PAPER_NOT_AWAITING" });
  });

  // A transit order is locked once approved (26/12/2026) and opened again with a
  // reason: transit-order-unlock.test.js. A delivery note still changes freely.
  test("a change after approval asks for approval again, or is refused", async () => {
    row.approval_state = "APPROVED";
    const change = service.update(client(), { id: ID, patch: paper.change, actor: ACTOR });
    if (service.unlock) {
      await expect(change).rejects.toMatchObject({ code: "LOCKED" });
      expect(row.approval_state).toBe("APPROVED");
      return;
    }
    await change;
    expect(row.approval_state).toBeNull();
  });

  test("saving nothing keeps the approval", async () => {
    row.approval_state = "APPROVED";
    await service.update(client(), { id: ID, patch: {}, actor: ACTOR }).catch((e) => expect(e.code).toBe("LOCKED"));
    expect(row.approval_state).toBe("APPROVED");
  });

  test("the chain's answer reaches the paper, with the reason of a refusal", async () => {
    row.approval_state = "PENDING";
    expect(onApproved.isAtomic(`${paper.prefix}:${ID}`)).toBe(true);
    await onApproved.dispatch(client(), `${paper.prefix}:${ID}`, ACTOR);
    expect(row).toMatchObject(paper.approved);
    expect(numbering.allocate).toHaveBeenCalledTimes(paper.approved.status === "ISSUED" ? 1 : 0);
    row = { ...row, status: "DRAFT", approval_state: "PENDING" };
    await onApproved.dispatchReject(client([{ note: "The consignee is wrong." }]), `${paper.prefix}:${ID}`, ACTOR);
    expect(row).toMatchObject({ status: "DRAFT", approval_state: "REJECTED", approval_note: "The consignee is wrong." });
  });

  test("cancelling it while it waits leaves nobody deciding on it", async () => {
    row.approval_state = "PENDING";
    await service.cancel(client(), { id: ID, reason: "Raised twice", actor: ACTOR });
    expect(executor.closeForEntity).toHaveBeenCalledWith(expect.anything(), `${paper.prefix}:${ID}`, expect.anything());
    expect(row.status).toBe("CANCELLED");
  });
});

/** The question before Send for Approval says what will happen (review, 26/12/2026). */
test("a draft order says whether sending it for approval asks anybody", async () => {
  const says = async (over = {}, chain = { workflow_id: "w1" }) => {
    mockChain = chain;
    jest.spyOn(orderRepo, "getFull").mockResolvedValue({ ...PAPERS[0][1].row, declared_currency: "XAF", declared_fx_to_xaf: 1, declared_value: 5000, approval_state: null, ...over });
    jest.spyOn(orderRepo, "listLines").mockResolvedValue([]);
    return (await orders.get({ query: jest.fn(async () => ({ rows: [] })) }, ID)).approval_chain;
  };
  expect(await says()).toBe(true);
  expect(await says({ declared_value: 10 })).toBe(false);
  expect(await says({}, null)).toBe(false);
  expect(await says({ approval_state: "PENDING" })).toBeNull();
  expect(await says({ status: "ISSUED" })).toBeNull();
  jest.restoreAllMocks();
});

test("a value in a currency with no rate on file has no amount, so every step of the chain applies", async () => {
  jest.spyOn(orderRepo, "lockTO").mockResolvedValue({ ...PAPERS[0][1].row, declared_currency: "USD", declared_fx_to_xaf: 1 });
  jest.spyOn(orderRepo, "getFull").mockResolvedValue({ ...PAPERS[0][1].row });
  jest.spyOn(orderRepo, "listLines").mockResolvedValue([{ label: "Pump parts", packages: 1 }]);
  jest.spyOn(orderRepo, "update").mockResolvedValue({});
  await orders.submitForApproval({ query: jest.fn(async () => ({ rows: [] })) }, { id: ID, actor: ACTOR });
  expect(executor.start).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ amountXaf: null }));
  jest.restoreAllMocks();
});
