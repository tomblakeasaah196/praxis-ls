"use strict";

/**
 * Which approval boxes a printed costing carries (CST-08, review of
 * 22/12/2026): "One approver means one box." The sheet drew three fixed boxes
 * whatever the company's chain was, so a company with one approver printed two
 * that nobody would ever sign.
 *
 * The rule is pure (costing.rules `approvalBoxes`); the read that feeds it is
 * `costing.service.signatories`, tested here against a stub client.
 */

jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));

const { approvalBoxes, lastRun } = require("../../src/modules/costing/costing/costing.rules");
const repo = require("../../src/modules/costing/costing/costing.repo");
const { logger } = require("../../src/config/logger");
const service = require("../../src/modules/costing/costing/costing.service");
const templateSvc = require("../../src/modules/documents/template/template.service");

const WF = "wf-1";
const step = (step_seq, role_name, over = {}) => ({ step_seq, step_kind: "APPROVE", approver_kind: "ROLE", role_name, ...over });
const task = (step_seq, status, who, over = {}) => ({
  ...step(step_seq, `Role ${step_seq}`),
  workflow_id: WF,
  status,
  created_at: `2026-12-2${step_seq}T08:00:00Z`,
  acted_at: who ? `2026-12-2${step_seq}T09:00:00Z` : null,
  acted_by_name: who || null,
  acted_by_title: who ? `Title ${step_seq}` : null,
  ...over,
});
const CHAIN = [step(1, "Role 1"), step(2, "Role 2"), step(3, "Role 3")];
const names = (boxes) => boxes.map((b) => b.name || b.role);

describe("one box per approver", () => {
  test("one step prints one box, three steps print three, with the right names", () => {
    const one = approvalBoxes({ status: "APPROVED_LOCKED", tasks: [task(1, "APPROVED", "Ada")], steps: CHAIN.slice(0, 1) });
    expect(one).toEqual([{ kind: "APPROVE", by_line_manager: false, role: "Role 1", name: "Ada", title: "Title 1", at: "2026-12-21T09:00:00Z" }]);

    const three = approvalBoxes({ status: "APPROVED_LOCKED", tasks: [task(1, "APPROVED", "Ada"), task(2, "APPROVED", "Ben"), task(3, "APPROVED", "Cid")], steps: CHAIN });
    expect(names(three)).toEqual(["Ada", "Ben", "Cid"]);
  });

  test("a draft shows the chain as it is set, unsigned", () => {
    const boxes = approvalBoxes({ status: "DRAFT", steps: CHAIN });
    expect(names(boxes)).toEqual(["Role 1", "Role 2", "Role 3"]);
    expect(boxes.every((b) => b.name === null && b.at === null)).toBe(true);
  });

  test("waiting: who has approved, then who is still to", () => {
    const boxes = approvalBoxes({ status: "SUBMITTED_FOR_APPROVAL", tasks: [task(1, "APPROVED", "Ada"), task(2, "PENDING")], steps: CHAIN });
    expect(names(boxes)).toEqual(["Ada", "Role 2", "Role 3"]);
  });

  test("a chain changed after the approval does not redraw the approved paper", () => {
    const tasks = [task(1, "APPROVED", "Ada")];
    expect(names(approvalBoxes({ status: "APPROVED_LOCKED", tasks, steps: CHAIN }))).toEqual(["Ada"]);
    // Asking to reopen it changes nothing until it is granted.
    expect(names(approvalBoxes({ status: "UNLOCK_REQUESTED", tasks, steps: CHAIN }))).toEqual(["Ada"]);
  });

  test("no chain at all: one person approves it on its own screen, one box", () => {
    expect(approvalBoxes({ status: "DRAFT" })).toHaveLength(1);
    const boxes = approvalBoxes({ status: "APPROVED_LOCKED", approver: { name: "Ada", title: "Director", at: "2026-12-21T09:00:00Z" } });
    expect(boxes).toEqual([expect.objectContaining({ name: "Ada", title: "Director", at: "2026-12-21T09:00:00Z" })]);
  });

  test("a step nobody decided (a line manager step with no manager) has no box", () => {
    const tasks = [task(1, "SKIPPED", null, { approver_kind: "LINE_MANAGER" }), task(2, "APPROVED", "Ben")];
    expect(names(approvalBoxes({ status: "APPROVED_LOCKED", tasks, steps: CHAIN.slice(0, 2) }))).toEqual(["Ben"]);
    expect(names(approvalBoxes({ status: "SUBMITTED_FOR_APPROVAL", tasks: [tasks[0], task(2, "PENDING")], steps: CHAIN.slice(0, 2) }))).toEqual(["Role 2"]);
  });

  test("a check step and a line manager's step say what they are", () => {
    const boxes = approvalBoxes({ status: "DRAFT", steps: [step(1, null, { step_kind: "VALIDATE", approver_kind: "LINE_MANAGER" }), step(2, "Role 2")] });
    expect(boxes.map((b) => [b.kind, b.by_line_manager])).toEqual([["VALIDATE", true], ["APPROVE", false]]);
  });
});

describe("only the last round speaks for the sheet", () => {
  test("reopened and submitted again: the first approval is not printed beside the second", () => {
    const tasks = [task(1, "APPROVED", "Ada"), task(1, "APPROVED", "Zoe", { created_at: "2026-12-24T08:00:00Z" })];
    expect(names(approvalBoxes({ status: "APPROVED_LOCKED", unlocked_at: "2026-12-23T08:00:00Z", tasks }))).toEqual(["Zoe"]);
    // Reopened and not submitted yet: the chain again, unsigned.
    expect(names(approvalBoxes({ status: "DRAFT", unlocked_at: "2026-12-23T08:00:00Z", tasks: tasks.slice(0, 1), steps: CHAIN.slice(0, 1) }))).toEqual(["Role 1"]);
  });

  test("refused or cancelled, then taken up again", () => {
    expect(lastRun([task(1, "APPROVED", "Ada"), task(2, "REJECTED", "Ben"), task(1, "PENDING")]).map((t) => t.status)).toEqual(["PENDING"]);
    expect(lastRun([task(1, "CANCELLED"), task(1, "APPROVED", "Ada")]).map((t) => t.acted_by_name)).toEqual(["Ada"]);
  });

  test("a refused sheet names no one as its approver", () => {
    const boxes = approvalBoxes({ status: "REJECTED", tasks: [task(1, "REJECTED", "Ada")], steps: CHAIN.slice(0, 1) });
    expect(boxes).toHaveLength(1);
    expect(boxes[0].name).toBeNull();
  });

  test("a decision outside the chain (an unlock request) is not a step", () => {
    expect(lastRun([task(1, "APPROVED", "Ada"), task(1, "APPROVED", "Ben", { workflow_id: null })])).toHaveLength(1);
  });
});

describe("the read behind it", () => {
  const ROW = { costing_id: "c-1", status: "SUBMITTED_FOR_APPROVAL", unlocked_at: null, total_ttc_xaf: "500000" };
  afterEach(() => jest.restoreAllMocks());

  test("reads the chain bound to a costing's submission, routed by the amount", async () => {
    const client = {
      query: jest.fn(async (sql) => {
        if (/FROM\s+workflow_step/i.test(sql)) {
          return { rows: [
            { workflow_step_id: "s1", step_seq: 1, step_kind: "APPROVE", approver_kind: "ROLE", role_id: "r1", min_amount_xaf: null, max_amount_xaf: null },
            { workflow_step_id: "s2", step_seq: 2, step_kind: "APPROVE", approver_kind: "ROLE", role_id: "r2", min_amount_xaf: "1000000", max_amount_xaf: null },
          ] };
        }
        if (/FROM\s+workflow\b/i.test(sql)) return { rows: [{ workflow_id: WF }] };
        return { rows: [] };
      }),
    };
    jest.spyOn(repo, "roleNames").mockResolvedValue(new Map([["r1", "Operations Manager"], ["r2", "Director"]]));
    jest.spyOn(repo, "approvalTrail").mockResolvedValue([task(1, "PENDING", null, { role_name: "Operations Manager" })]);
    jest.spyOn(repo, "preparedBy").mockResolvedValue("Awa");
    const out = await service.signatories(client, ROW);
    expect(out.prepared_by).toBe("Awa");
    // 500 000 is below the second step's floor, so it is no approver of this one.
    expect(names(out.approvals)).toEqual(["Operations Manager"]);
    expect(repo.roleNames).toHaveBeenCalledWith(client, ["r1"]);
  });

  test("a chain that cannot be read prints one box, and says so in the log", async () => {
    const client = { query: jest.fn(async () => { throw new Error("down"); }) };
    const out = await service.signatories(client, { ...ROW, status: "APPROVED_LOCKED", approved_at: "2026-12-21T09:00:00Z", approver_name: "Ada", approver_title: "Director" });
    expect(names(out.approvals)).toEqual(["Ada"]);
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe("the printed record", () => {
  afterEach(() => jest.restoreAllMocks());

  test("carries the preparer and the boxes, each moment in both languages and the company's time", async () => {
    jest.spyOn(service, "signatories").mockResolvedValue({
      prepared_by: "Awa",
      approvals: approvalBoxes({ status: "APPROVED_LOCKED", tasks: [task(1, "APPROVED", "Ada", { acted_at: "2026-12-21T23:30:00Z" })] }),
    });
    const client = {
      query: jest.fn(async (sql) => (/FROM costing c\b/.test(String(sql))
        ? { rows: [{ costing_id: "c-1", doc_number: "CST-1", status: "APPROVED_LOCKED", currency: "XAF", total_ht: 0, total_vat: 0, total_ttc: 0 }] }
        : { rows: [] })),
    };
    const { data } = await templateSvc.loadRecord(client, "COSTING", "c-1");
    expect(data.prepared_by).toBe("Awa");
    expect(data.approvals).toHaveLength(1);
    expect(data.approvals[0]).toMatchObject({ name: "Ada", title: "Title 1" });
    // 23:30 UTC is half past midnight the next day in Douala.
    expect(data.approvals[0].at.en).toMatch(/^22 Dec 2026, 00:30/);
    expect(data.approvals[0].at.fr).toMatch(/^22 déc\. 2026/);
  });
});
