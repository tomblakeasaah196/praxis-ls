"use strict";
/**
 * Which tools one person is handed, and what the model is told about the rest
 * (services/ai/tool-access.js, and the orchestrator's use of it).
 *
 * Until 24/12/2026 every tool of every module that was on was OFFERED to
 * everyone; the right was only checked when a tool ran. A person with no right
 * on Payroll was offered the payroll tools, and the refusal came at the end.
 *
 * Pinned here:
 *   · the offer is cut by the rule the run checks (grants, the CEO, a module
 *     switched off, an action that declares no permission);
 *   · the model is told, by the area's own name, what the role does not reach,
 *     and what it may look at but not change;
 *   · the grants of a module are read once for a whole catalogue;
 *   · rights that cannot be read offer nothing, and never everything.
 */

const mockGetGrants = jest.fn();
const mockOffModuleKeys = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getGrants: (...a) => mockGetGrants(...a),
}));
jest.mock("../../src/shared/http/feature-modules", () => ({
  offModuleKeys: (...a) => mockOffModuleKeys(...a),
}));
jest.mock("../../src/config/logger", () => ({
  logger: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));

const fs = require("fs");
const path = require("path");
const { moduleNames } = require("@praxis/shared");
const toolAccess = require("../../src/services/ai/tool-access");
const actionAuthz = require("../../src/services/ai/action-authz");

const CEO = { user_id: "u-ceo", role_ids: ["r-ceo"], is_ceo: true };
const STAFF = { user_id: "u-1", role_ids: ["r-1"], is_ceo: false };

// Three areas: delivery notes (reads and a write), payroll (reads and a write), invoices (reads only).
const DN = "MOD-32";
const PAY = "MOD-17";
const INV = "MOD-51";
const tool = (action_key, required_permission, is_write = false) => ({
  action_key,
  title: action_key.replace(/_/g, " "),
  required_permission,
  is_write,
});
const CATALOGUE = [
  tool("list_delivery_notes", `${DN}:view`),
  tool("get_delivery_note", `${DN}:view`),
  tool("create_delivery_note", `${DN}:create`, true),
  tool("list_payroll_runs", `${PAY}:view`),
  tool("create_payroll_run", `${PAY}:create`, true),
  tool("list_final_invoices", `${INV}:view`),
  tool("search_help", actionAuthz.SIGNED_IN),
  tool("forgotten", null),
];
const nameOf = (m) => moduleNames.moduleText(m).name;
const keys = (list) => list.map((t) => t.action_key);

/** A role with these rights: { "MOD-32": ["can_read"], ... }. */
const grants =
  (byModule) =>
  async (_client, { module }) =>
    byModule[module]
      ? [Object.fromEntries(byModule[module].map((c) => [c, true]))]
      : [];

beforeEach(() => {
  mockGetGrants.mockReset();
  mockGetGrants.mockResolvedValue([]);
  mockOffModuleKeys.mockReset();
  mockOffModuleKeys.mockResolvedValue([]);
});

describe("forPerson: the offer follows the rule the run follows", () => {
  it("the CEO is handed everything that is on, and told nothing is closed", async () => {
    const out = await toolAccess.forPerson({}, CEO, CATALOGUE);
    expect(out.mine).toBe(CATALOGUE);
    expect(out.closed).toEqual([]);
    expect(out.viewOnly).toEqual([]);
    expect(mockGetGrants).not.toHaveBeenCalled();
  });

  it("a person is handed the tools their grants reach, and no other", async () => {
    mockGetGrants.mockImplementation(
      grants({ [DN]: ["can_read"], [INV]: ["can_read"] }),
    );
    const out = await toolAccess.forPerson({}, STAFF, CATALOGUE);
    expect(keys(out.mine)).toEqual([
      "list_delivery_notes",
      "get_delivery_note",
      "list_final_invoices",
      "search_help",
    ]);
  });

  it("what is offered is exactly what a run would allow", async () => {
    mockGetGrants.mockImplementation(
      grants({ [DN]: ["can_read", "can_create"], [PAY]: ["can_read"] }),
    );
    const out = await toolAccess.forPerson({}, STAFF, CATALOGUE);
    for (const t of CATALOGUE) {
      const runs = await actionAuthz.allows({}, STAFF, t);
      expect(out.mine.includes(t)).toBe(runs);
    }
  });

  it("an action that declares no permission is not offered (it would not run)", async () => {
    mockGetGrants.mockImplementation(grants({ [DN]: ["can_read"] }));
    expect(
      keys((await toolAccess.forPerson({}, STAFF, CATALOGUE)).mine),
    ).not.toContain("forgotten");
  });

  it("a module switched off for the company is offered to nobody, whatever their grants", async () => {
    mockOffModuleKeys.mockResolvedValue([PAY]);
    mockGetGrants.mockImplementation(
      grants({
        [PAY]: ["can_read", "can_create"],
        [DN]: ["can_read"],
        [INV]: ["can_read"],
      }),
    );
    const out = await toolAccess.forPerson({}, STAFF, CATALOGUE);
    expect(keys(out.mine).some((k) => /payroll/.test(k))).toBe(false);
    // Off is not "your role": the catalogue the orchestrator loads leaves an off
    // module out before this is asked, so it is never in `closed` there. Asked
    // with it still in, it reads as closed, which is the safe way to be wrong.
    expect(out.closed).toEqual([nameOf(PAY)]);
  });

  it("nobody signed in is handed nothing", async () => {
    const out = await toolAccess.forPerson({}, null, CATALOGUE);
    expect(out.mine).toEqual([]);
  });

  it("reads the grants of a module once, however many tools it has", async () => {
    mockGetGrants.mockImplementation(grants({ [DN]: ["can_read"] }));
    const many = Array.from({ length: 300 }, (_, i) =>
      tool(`dn_read_${i}`, `${DN}:view`),
    );
    await toolAccess.forPerson({}, STAFF, [...many, ...CATALOGUE]);
    const asked = mockGetGrants.mock.calls.map((c) => c[1].module);
    expect(asked.sort()).toEqual([DN, INV, PAY].sort());
  });
});

describe("forPerson: what the role does not reach, by name", () => {
  it("an area with no right at all is closed", async () => {
    mockGetGrants.mockImplementation(
      grants({ [DN]: ["can_read", "can_create"], [INV]: ["can_read"] }),
    );
    const out = await toolAccess.forPerson({}, STAFF, CATALOGUE);
    expect(out.closed).toEqual([nameOf(PAY)]);
    expect(out.viewOnly).toEqual([]);
  });

  it("an area they may read, where a change exists and is not theirs, is view only", async () => {
    mockGetGrants.mockImplementation(
      grants({
        [DN]: ["can_read"],
        [PAY]: ["can_read", "can_create"],
        [INV]: ["can_read"],
      }),
    );
    const out = await toolAccess.forPerson({}, STAFF, CATALOGUE);
    expect(out.closed).toEqual([]);
    expect(out.viewOnly).toEqual([nameOf(DN)]); // invoices have no change to make, so they are not listed
  });

  it("a right to create without a right to read is not 'closed': they are in the area", async () => {
    mockGetGrants.mockImplementation(grants({ [PAY]: ["can_create"] }));
    const out = await toolAccess.forPerson({}, STAFF, CATALOGUE);
    expect(out.closed).not.toContain(nameOf(PAY));
    expect(out.closed).toEqual([nameOf(INV), nameOf(DN)].sort());
  });

  it("uses the names the menu uses, never a module code", async () => {
    const out = await toolAccess.forPerson({}, STAFF, CATALOGUE);
    expect(out.closed).toHaveLength(3);
    for (const name of out.closed) expect(name).not.toMatch(/MOD-\d/);
  });
});

describe("directive: what the model is told", () => {
  it("nothing, for someone who reaches everything", () => {
    expect(toolAccess.directive({ mine: [], closed: [], viewOnly: [] })).toBe(
      "",
    );
    expect(toolAccess.directive(null)).toBe("");
  });

  it("names the closed areas and says how to answer about them", () => {
    const text = toolAccess.directive({
      closed: ["People & HR: Payroll", "Treasury"],
      viewOnly: [],
    });
    expect(text).toContain("People & HR: Payroll; Treasury");
    expect(text).toMatch(/their role does not give them access/);
    expect(text).toMatch(/do not guess/i);
    expect(text).toMatch(/do not say the feature does not exist/);
    expect(text).not.toMatch(/MAY LOOK/);
  });

  it("names the view-only areas, unless the role may not have the assistant change anything at all", () => {
    const access = { closed: [], viewOnly: ["Operations: Delivery Notes"] };
    expect(toolAccess.directive(access)).toMatch(
      /MAY LOOK BUT NOT CHANGE ANYTHING in: Operations: Delivery Notes/,
    );
    expect(toolAccess.directive(access, { allowWrites: false })).toBe("");
  });

  it("carries no dash a tenant would read and no module code", () => {
    const text = toolAccess.directive({
      closed: ["Treasury"],
      viewOnly: ["Billing: Invoices"],
    });
    expect(text).not.toMatch(/—|--|MOD-/);
  });
});

describe("the orchestrator offers a turn only what the person may run", () => {
  const SRC = fs.readFileSync(
    path.join(__dirname, "../../src/services/ai/orchestrator.service.js"),
    "utf8",
  );

  it("both kinds of turn cut the catalogue to the person and choose from that", () => {
    expect(
      SRC.split("await toolsForPerson(client, user, { allowWrites })").length -
        1,
    ).toBe(2);
    expect(
      SRC.split(
        "await offerTools(mine, contextText, { vector: questionVector, message })",
      ).length - 1,
    ).toBe(2);
    // The whole catalogue is never what a turn chooses from.
    expect(SRC).not.toMatch(/selectTools\(tools,/);
  });

  it("rights that cannot be read offer no catalogue tool, and say so in the log", async () => {
    jest.resetModules();
    const errors = [];
    jest.doMock("../../src/config/logger", () => ({
      logger: {
        error: (...a) => errors.push(a),
        warn: jest.fn(),
        info: jest.fn(),
        debug: jest.fn(),
      },
    }));
    jest.doMock("../../src/shared/http/feature-modules", () => ({
      offModuleKeys: async () => [],
    }));
    jest.doMock("../../src/shared/cache/identity-cache", () => ({
      getGrants: async () => {
        throw new Error("identity store unreachable");
      },
    }));
    const orch = require("../../src/services/ai/orchestrator.service");
    const client = {
      query: async (sql) =>
        /ai_action_catalogue/.test(sql)
          ? { rows: CATALOGUE.filter((t) => t.required_permission) }
          : { rows: [] },
    };
    const out = await orch.toolsForPerson(client, STAFF);
    expect(out.all.length).toBeGreaterThan(0); // still resolvable, so a named tool is refused properly
    expect(out.mine).toEqual([]);
    expect(out.accessBlock).toBe("");
    expect(
      errors.some((a) => /rights could not be read/.test(String(a[1]))),
    ).toBe(true);
  });
});
