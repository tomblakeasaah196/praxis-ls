"use strict";

/**
 * My Workspace › My Requests (Transact restructure §8, TRX-70 to TRX-73).
 *
 * The endpoints behind the tab take NO module grant: raising a payment or a
 * purchase request is asking, and the approval chain is the control. That makes
 * the scoping the only thing between a person and everyone else's requests and
 * cash advances, so this file pins it in three places:
 *
 *   1. THE ROUTES. No `requirePermission` on any `/mine` route, every `/mine`
 *      route registered before `/:id`, and every other route still gated.
 *   2. THE CONTROLLERS. The owner comes from `req.user`, never from a body or a
 *      query string.
 *   3. THE SERVICES. Another person's record answers 404 (never 403, so ids
 *      cannot be probed), the requester is forced to the session's user, an
 *      operations request needs a file the person works on, and a requester
 *      cannot validate, approve, write off or pick the cash advance flag.
 *
 * DB-free: the services run against mocks of what they call.
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..", "src", "modules");
/** Source with comments removed, so prose that merely mentions a rule never satisfies it. */
const code = (...p) =>
  fs.readFileSync(path.join(ROOT, ...p), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
const routeLines = (src) => src.split("\n").filter((l) => /^router\.(get|post|patch|put|delete)\(/.test(l.trim()));

const ME = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const CR_ID = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const FILE = "dddddddd-dddd-dddd-dddd-dddddddddddd";

jest.mock("../../src/modules/costing/cash_request/cash_request.service", () => ({
  get: jest.fn(async (_c, id) => ({ cash_request_id: id })),
  createDraft: jest.fn(async (_c, opts) => ({ cash_request_id: "new", ...opts })),
  updateDraft: jest.fn(async (_c, opts) => opts),
  importCostingLines: jest.fn(async () => ({})),
  transition: jest.fn(async (_c, opts) => opts),
  acknowledgeReceipt: jest.fn(async (_c, opts) => opts),
  justify: jest.fn(async (_c, opts) => opts),
  submitJustification: jest.fn(async (_c, opts) => opts),
  attachReceipt: jest.fn(async (_c, opts) => opts),
}));
jest.mock("../../src/modules/costing/cash_request/cash_request.repo", () => ({
  getCR: jest.fn(),
  list: jest.fn(async () => []),
  kpis: jest.fn(async () => ({})),
}));
jest.mock("../../src/modules/costing/costing/costing.service", () => ({
  gate: jest.fn(async () => ({ costing: { costing_id: "cost-1" } })),
  budget: jest.fn(async () => ({ lines: [] })),
}));
jest.mock("../../src/modules/costing/my_payment_request/my_payment_request.repo", () => ({
  worksOn: jest.fn(),
  filesFor: jest.fn(async () => []),
}));

const crService = require("../../src/modules/costing/cash_request/cash_request.service");
const crRepo = require("../../src/modules/costing/cash_request/cash_request.repo");
const myRepo = require("../../src/modules/costing/my_payment_request/my_payment_request.repo");
const mine = require("../../src/modules/costing/my_payment_request/my_payment_request.service");

beforeEach(() => jest.clearAllMocks());

/* ── 1 and 2: the routes and controllers ─────────────────────────────────── */

describe("the /mine routes carry no grant, and read the owner from the session", () => {
  test("/payment-requests/mine: no route takes a permission", () => {
    const routes = code("costing", "my_payment_request", "my_payment_request.routes.js");
    expect(routeLines(routes).length).toBeGreaterThan(8);
    expect(routes).not.toMatch(/requirePermission|requireCapability/);
    expect(routes).toMatch(/basePath: "\/payment-requests\/mine"/);
  });

  test("/payment-requests/mine: literal segments are registered before /:id", () => {
    const routes = code("costing", "my_payment_request", "my_payment_request.routes.js");
    const firstId = routes.indexOf('"/:id"');
    for (const lit of ['"/kpis"', '"/files"']) expect(routes.indexOf(lit)).toBeLessThan(firstId);
  });

  test("/payment-requests/mine: the controller never takes the owner from the request body or query", () => {
    const ctl = code("costing", "my_payment_request", "my_payment_request.controller.js");
    expect(ctl).toMatch(/req\.user/);
    expect(ctl).not.toMatch(/requested_by|holder_user_id|req\.query\.user|req\.body\.user/);
  });

  test("/regie/mine: the holder's routes are ungated, come before /:id, and the rest stay gated", () => {
    const routes = code("costing", "regie", "regie.routes.js");
    const lines = routeLines(routes);
    const mineLines = lines.filter((l) => l.includes('"/mine'));
    // GET /mine, /mine/cash-boxes, /mine/:id, the receipt upload and the
    // declaration (15570), plus the two pre-15570 aliases. Nothing here
    // retires: the holder only declares.
    expect(mineLines.length).toBe(7);
    // The old /retire and /return-cash survive one window as aliases that
    // DECLARE through the same validator and controller as /claims, never
    // through Finance's retire or returnCash.
    for (const l of mineLines.filter((x) => /"\/mine\/:id\/(retire|return-cash)"/.test(x))) {
      expect(l).toMatch(/claimsSunset, legacyClaim\("(RECEIPT|CASH_RETURN)"\), validator\.mineClaim, controller\.mineClaim\)/);
    }
    expect(mineLines.filter((x) => /"\/mine\/:id\/(retire|return-cash)"/.test(x))).toHaveLength(2);
    for (const l of mineLines) expect(l).not.toMatch(/requirePermission/);
    expect(routes.indexOf('"/mine/:id"')).toBeLessThan(routes.indexOf('"/:id"'));
    for (const l of lines.filter((x) => !x.includes('"/mine'))) expect(l).toMatch(/requirePermission\(MODULE/);
  });

  test("/regie/mine: every holder action passes the session's user", () => {
    const ctl = code("costing", "regie", "regie.controller.js");
    for (const fn of ["mineGet", "mineClaim", "mineProof"]) {
      const at = ctl.indexOf(fn + ":");
      expect(at).toBeGreaterThan(-1);
      expect(ctl.slice(at, at + 220)).toMatch(/holder\(req\)/);
    }
    expect(ctl).toMatch(/const holder = \(req\) => \(req\.user && req\.user\.user_id\)/);
  });

  test("/purchase-requests/mine: ungated, before /:id, and the rest stay gated", () => {
    const routes = code("procurement", "purchase_request", "purchase_request.routes.js");
    const lines = routeLines(routes);
    const mineLines = lines.filter((l) => l.includes('"/mine'));
    expect(mineLines.length).toBe(4);
    for (const l of mineLines) expect(l).not.toMatch(/requirePermission/);
    expect(routes.indexOf('"/mine/:id"')).toBeLessThan(routes.indexOf('"/:id"'));
    for (const l of lines.filter((x) => !x.includes('"/mine'))) expect(l).toMatch(/requir\w*Permission\(MODULE/);
  });
});

/* ── 3: the payment request service ──────────────────────────────────────── */

describe("my payment requests", () => {
  test("another person's request is not found, and nothing is read for it", async () => {
    crRepo.getCR.mockResolvedValue({ cash_request_id: CR_ID, requested_by: OTHER });
    await expect(mine.get({}, ME, CR_ID)).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect(crService.get).not.toHaveBeenCalled();
  });

  test("no session, no request: the same 404", async () => {
    await expect(mine.get({}, null, CR_ID)).rejects.toMatchObject({ status: 404 });
    expect(crRepo.getCR).not.toHaveBeenCalled();
  });

  test("my own request opens, whatever the case of the id", async () => {
    crRepo.getCR.mockResolvedValue({ cash_request_id: CR_ID, requested_by: ME.toUpperCase() });
    await expect(mine.get({}, ME, CR_ID)).resolves.toEqual({ cash_request_id: CR_ID });
  });

  test("the list is filtered by the session's user, never by a query parameter", async () => {
    await mine.list({}, ME, { status: "DRAFT", requested_by: OTHER, dossier_id: FILE });
    const q = crRepo.list.mock.calls[0][1];
    expect(q.requested_by).toBe(ME);
    expect(q.status).toBe("DRAFT");
    expect(q.dossier_id).toBeUndefined();
  });

  test("an operations request on a file I do not work on is refused", async () => {
    myRepo.worksOn.mockResolvedValue(false);
    await expect(
      mine.create({}, { user_id: ME }, { category: "OPS", dossier_id: FILE, disbursement_method: "CASH" }),
    ).rejects.toMatchObject({ status: 403, code: "NOT_YOUR_FILE" });
    expect(crService.createDraft).not.toHaveBeenCalled();
  });

  test("an operations request on my file is raised as mine, on the file's costing, with Finance's default flag", async () => {
    myRepo.worksOn.mockResolvedValue(true);
    await mine.create({}, { user_id: ME }, { category: "OPS", dossier_id: FILE, beneficiary: "Me" });
    const opts = crService.createDraft.mock.calls[0][1];
    expect(myRepo.worksOn).toHaveBeenCalledWith({}, ME, FILE);
    expect(opts.requestedBy).toBe(ME);
    expect(opts.dossierId).toBe(FILE);
    expect(opts.costingId).toBe("cost-1");
    expect(opts.isCashAdvance).toBeUndefined();
    expect(opts.sourceKind).toBeUndefined();
  });

  test("an overhead request needs no file and carries none", async () => {
    await mine.create({}, { user_id: ME }, { category: "OVH", dossier_id: FILE, cost_center: "Admin", overhead_justification: "Stationery" });
    expect(myRepo.worksOn).not.toHaveBeenCalled();
    const opts = crService.createDraft.mock.calls[0][1];
    expect(opts.category).toBe("OVH");
    expect(opts.dossierId).toBeNull();
    expect(opts.costingId).toBeNull();
  });

  test("editing my draft cannot move it to another file or costing", async () => {
    crRepo.getCR.mockResolvedValue({ cash_request_id: CR_ID, requested_by: ME });
    await mine.update({}, { user_id: ME }, CR_ID, { dossier_id: FILE, costing_id: "x", remarks: "r", lines: [] });
    const { patch } = crService.updateDraft.mock.calls[0][1];
    expect(patch).toEqual({ remarks: "r" });
  });

  test("a requester submits and reopens; every decision is refused", async () => {
    crRepo.getCR.mockResolvedValue({ cash_request_id: CR_ID, requested_by: ME });
    for (const to of ["VALIDATED", "APPROVED", "REJECTED"]) {
      await expect(mine.transition({}, { user_id: ME }, CR_ID, { to })).rejects.toMatchObject({ status: 403 });
    }
    expect(crService.transition).not.toHaveBeenCalled();
    await mine.transition({}, { user_id: ME }, CR_ID, { to: "SUBMITTED" });
    await mine.transition({}, { user_id: ME }, CR_ID, { to: "DRAFT" });
    expect(crService.transition.mock.calls.map((c) => c[1].to)).toEqual(["SUBMITTED", "DRAFT"]);
  });

  test("I acknowledge only my own instalment, in my own name", async () => {
    crRepo.getCR.mockResolvedValue({ cash_request_id: CR_ID, requested_by: OTHER });
    await expect(mine.acknowledge({}, { user_id: ME }, CR_ID, "p1")).rejects.toMatchObject({ status: 404 });
    crRepo.getCR.mockResolvedValue({ cash_request_id: CR_ID, requested_by: ME });
    await mine.acknowledge({}, { user_id: ME }, CR_ID, "p1");
    const opts = crService.acknowledgeReceipt.mock.calls[0][1];
    expect(opts.ackKind).toBe("IN_APP");
    expect(opts.receivedBy).toBeUndefined();
  });
});

/* ── The validators ──────────────────────────────────────────────────────── */

describe("the self-service bodies", () => {
  const { schemas } = jest.requireActual("../../src/modules/costing/cash_request/cash_request.validator");

  test("who asks and whether it is a cash advance are never read from the body", () => {
    const p = schemas.mineCreate.parse({
      category: "OVH", cost_center: "Admin", overhead_justification: "x",
      requested_by: OTHER, is_cash_advance: false, costing_id: CR_ID,
    });
    expect(p).not.toHaveProperty("requested_by");
    expect(p).not.toHaveProperty("is_cash_advance");
    expect(p).not.toHaveProperty("costing_id");
  });

  test("a requester's transition is SUBMITTED or DRAFT", () => {
    expect(schemas.mineTransition.safeParse({ to: "SUBMITTED" }).success).toBe(true);
    expect(schemas.mineTransition.safeParse({ to: "DRAFT" }).success).toBe(true);
    expect(schemas.mineTransition.safeParse({ to: "APPROVED" }).success).toBe(false);
  });

  test("a purchase request's requester is never read from the body", () => {
    const pv = require("../../src/modules/procurement/purchase_request/purchase_request.validator");
    expect(pv.schemas.mineCreate.parse({ requested_by: OTHER, justification: "x" })).toEqual({ justification: "x" });
  });
});

/* ── 15570: justifying from My Requests submits, it never posts ───────────── */

describe("my justification goes to Finance", () => {
  test("justifying my own request SUBMITS it: the posting path is never called, and no date or entity of mine reaches it", async () => {
    crRepo.getCR.mockResolvedValue({ cash_request_id: CR_ID, requested_by: ME });
    await mine.justify({}, { user_id: ME }, CR_ID, {
      lines: [{ cash_request_line_id: FILE, spent_amount: 10 }], entry_date: "2020-01-01", entity_id: FILE,
    });
    expect(crService.justify).not.toHaveBeenCalled();
    const opts = crService.submitJustification.mock.calls[0][1];
    expect(opts).toMatchObject({ id: CR_ID, actor: { user_id: ME } });
    expect(opts).not.toHaveProperty("entryDate");
    expect(opts).not.toHaveProperty("entityId");
  });

  test("someone else's request cannot be justified or given a receipt", async () => {
    crRepo.getCR.mockResolvedValue({ cash_request_id: CR_ID, requested_by: OTHER });
    await expect(mine.justify({}, { user_id: ME }, CR_ID, { lines: [] })).rejects.toMatchObject({ status: 404 });
    await expect(mine.receipt({}, { user_id: ME }, CR_ID, { file: {} })).rejects.toMatchObject({ status: 404 });
    expect(crService.submitJustification).not.toHaveBeenCalled();
    expect(crService.attachReceipt).not.toHaveBeenCalled();
  });

  test("the requester's justify body takes no date, no entity and no new lines", () => {
    const { schemas } = require("../../src/modules/costing/cash_request/cash_request.validator");
    const line = { cash_request_line_id: FILE, spent_amount: 5 };
    expect(schemas.mineJustify.safeParse({ lines: [line] }).success).toBe(true);
    expect(schemas.mineJustify.safeParse({ lines: [line], entry_date: "2020-01-01" }).success).toBe(false);
    expect(schemas.mineJustify.safeParse({ lines: [{ label: "New", spent_amount: 5 }] }).success).toBe(false);
  });
});
