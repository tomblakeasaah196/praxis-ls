/**
 * The person in charge of an operations file (owner, 24/12/2026).
 *
 * `dossier.owner_ops_id` was read in five places and written by none, so nobody
 * was ever in charge of anything: whoever had opened a file was refused when they
 * declared a receipt on it, and a client's message reached the CEO alone.
 *
 * Held here: who can be chosen, that somebody nobody could tell is refused, that a
 * file whose person has left still saves, who is told and when, and the two
 * filters of the files list.
 */
"use strict";

jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn() }));
const mockNotify = jest.fn();
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: (...a) => mockNotify(...a) }));
const mockMirror = jest.fn();
jest.mock("../../src/shared/db/sandbox-user-mirror", () => ({ mirrorUserBestEffort: (...a) => mockMirror(...a) }));
const mockPrefix = jest.fn(async () => "");
jest.mock("../../src/shared/db/identity-schema", () => ({
  ...jest.requireActual("../../src/shared/db/identity-schema"),
  identityPrefix: (...a) => mockPrefix(...a),
}));
jest.mock("../../src/modules/operations/milestone/milestone.service", () => ({
  instantiate: jest.fn(), dropUnstartedChain: jest.fn(), recalculate: jest.fn(), moveCommitment: jest.fn(),
}));
jest.mock("../../src/modules/operations/geo_place/geo_place.service", () => ({
  resolveMany: jest.fn(async () => new Map()), resolveVerified: jest.fn(async () => new Map()),
}));
jest.mock("../../src/modules/operations/itinerary/itinerary.service", () => ({ sync: jest.fn() }));
jest.mock("../../src/modules/operations/_shared/file-marks", () => ({ fillMarks: jest.fn(async (_c, { write }) => write) }));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.repo");

const inCharge = require("../../src/modules/operations/operations_file/operations_file.in_charge");
const repo = require("../../src/modules/operations/operations_file/operations_file.repo");
const service = require("../../src/modules/operations/operations_file/operations_file.service");
const { schemas } = require("../../src/modules/operations/operations_file/operations_file.validator");

const AWA = "11111111-1111-4111-8111-111111111111";
const BEN = "22222222-2222-4222-8222-222222222222";

/** A connection that keeps what it was asked and answers by the first match. */
const connection = (answers = []) => ({
  asked: [],
  async query(sql, params) {
    this.asked.push({ sql: String(sql).replace(/\s+/g, " "), params });
    const hit = answers.find(([re]) => re.test(sql));
    return { rows: hit ? (typeof hit[1] === "function" ? hit[1]() : hit[1]) : [] };
  },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockPrefix.mockResolvedValue("");
});

describe("who can be chosen", () => {
  it("the active people who can open operations files, by name or job", async () => {
    const c = connection([[/app_user/, [{ user_id: AWA, name: "Awa" }]]]);
    expect(await inCharge.candidates(c, { q: " awa ", limit: "5" })).toEqual([{ user_id: AWA, name: "Awa" }]);
    const [{ sql, params }] = c.asked;
    expect(params).toEqual(["awa", 5, "MOD-29", null, 0]);
    expect(sql).toMatch(/u\.status = 'ACTIVE'/);
    expect(sql).toMatch(/p\.can_read/);
    expect(sql).toMatch(/r\.code = 'CEO'/);
  });

  it("asks the same of one person before the system names them by itself (OPS-5)", async () => {
    const c = connection([[/app_user/, [{ user_id: AWA }]]]);
    await expect(inCharge.canBe(c, AWA)).resolves.toBe(true);
    expect(c.asked[0].params).toEqual(["", 1, "MOD-29", AWA, 0]);
    await expect(inCharge.canBe(connection(), AWA)).resolves.toBe(false);
  });

  it("never answers with an email address or a login as a column of its own", async () => {
    const c = connection();
    await inCharge.candidates(c);
    expect(c.asked[0].sql.split(" FROM ")[0]).toBe(
      "SELECT u.user_id, COALESCE(NULLIF(e.full_name, ''), NULLIF(u.full_name, ''), u.email) AS name, e.job_title, e.department",
    );
  });

  it("reads the company's people in the live schema when the file is a TEST one", async () => {
    mockPrefix.mockResolvedValue("live.");
    const c = connection();
    await inCharge.candidates(c);
    for (const table of ["app_user", "staff_seen", "user_role", "role", "permission"])
      expect(c.asked[0].sql).toContain(`live.${table} `);
  });

  it("caps what one question can bring back", async () => {
    const c = connection();
    await inCharge.candidates(c, { q: "x".repeat(500), limit: 9999 });
    expect(c.asked[0].params[0]).toHaveLength(80);
    expect(c.asked[0].params[1]).toBe(200);
  });

  it("answers the next names of a long list, in the same order", async () => {
    const c = connection();
    await inCharge.candidates(c, { limit: "51", offset: "50" });
    const [{ sql, params }] = c.asked;
    expect([params[1], params[4]]).toEqual([51, 50]);
    // Two people of the same name must not trade places between two pages.
    expect(sql).toMatch(/ORDER BY 2, 1 LIMIT \$2 OFFSET \$5/);
  });
});

describe("somebody nobody could tell is refused", () => {
  const refused = { code: "IN_CHARGE_INACTIVE", status: 422 };

  it("an active login passes, and naming nobody is always allowed", async () => {
    await expect(inCharge.assertCanBe(connection([[/app_user/, [{ status: "ACTIVE" }]]]), AWA)).resolves.toBeUndefined();
    const c = connection();
    await expect(inCharge.assertCanBe(c, null)).resolves.toBeUndefined();
    expect(c.asked).toEqual([]);
  });

  it.each(["SUSPENDED", "INVITED", "DEACTIVATED"])("a login that is %s does not", async (status) => {
    await expect(inCharge.assertCanBe(connection([[/app_user/, [{ status }]]]), AWA)).rejects.toMatchObject(refused);
  });

  it("nor somebody who does not exist", async () => {
    await expect(inCharge.assertCanBe(connection(), AWA)).rejects.toMatchObject(refused);
    expect(mockMirror).not.toHaveBeenCalled();
  });

  it("TEST copies somebody it does not know yet, then accepts them", async () => {
    mockPrefix.mockResolvedValue("live.");
    let known = [];
    mockMirror.mockImplementation(async () => { known = [{ status: "ACTIVE" }]; });
    await expect(inCharge.assertCanBe(connection([[/app_user/, () => known]]), AWA)).resolves.toBeUndefined();
    expect(mockMirror).toHaveBeenCalledWith(expect.anything(), AWA);
  });
});

describe("telling them", () => {
  const file = { dossier_id: "d-1", ref: "SL-1", owner_ops_id: AWA };

  it("the bell opens the file, and the email knows who named them", async () => {
    await inCharge.tell({}, { file, actor: { user_id: BEN } });
    expect(mockNotify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      userId: AWA, eventTypeKey: "dossier.in_charge", category: "files", entityRef: "dossier:d-1",
      title: "You are in charge of file SL-1", about: { file: "SL-1", actorUserId: BEN },
    }));
  });

  it("nobody is told of what they did themselves, nor of a file that is nobody's", async () => {
    await inCharge.tell({}, { file, actor: { user_id: AWA } });
    await inCharge.tell({}, { file: { ...file, owner_ops_id: null }, actor: { user_id: BEN } });
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it("a bell that cannot be written never undoes the file", async () => {
    mockNotify.mockRejectedValueOnce(new Error("down"));
    await expect(inCharge.tell({}, { file, actor: {} })).resolves.toBeUndefined();
  });
});

describe("changing a file", () => {
  const FILE = { dossier_id: "d-1", ref: "SL-1", status: "OPEN", entity_id: "e-1", owner_ops_id: AWA, details_json: {} };
  const save = async (data, { before = FILE, person = "ACTIVE" } = {}) => {
    jest.spyOn(repo, "getForUpdate").mockResolvedValue({ ...before });
    jest.spyOn(repo, "update").mockImplementation(async (_c, _id, write) => ({ ...before, ...write }));
    return service.update(connection([[/FROM app_user/, [{ status: person }]]]), { id: "d-1", patch: data, actor: { user_id: "u-boss" } });
  };
  afterEach(() => jest.restoreAllMocks());

  it("a file given to a colleague tells the colleague", async () => {
    expect(await save({ owner_ops_id: BEN })).toMatchObject({ owner_ops_id: BEN });
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(mockNotify.mock.calls[0][1]).toMatchObject({ userId: BEN });
  });

  it("a save that leaves the person alone tells nobody", async () => {
    await save({ owner_ops_id: AWA, commodity: "Coffee" });
    await save({ commodity: "Coffee" });
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it("a file whose person has left still saves, and cannot be given to somebody else who has", async () => {
    await expect(save({ owner_ops_id: AWA, commodity: "Tea" }, { person: "SUSPENDED" })).resolves.toMatchObject({ commodity: "Tea" });
    await expect(save({ owner_ops_id: BEN }, { person: "SUSPENDED" })).rejects.toMatchObject({ code: "IN_CHARGE_INACTIVE" });
  });

  it("the person can be taken off again", async () => {
    expect(await save({ owner_ops_id: null })).toMatchObject({ owner_ops_id: null });
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it("a draft tells nobody yet", async () => {
    await save({ owner_ops_id: BEN }, { before: { ...FILE, status: "DRAFT", owner_ops_id: null } });
    expect(mockNotify).not.toHaveBeenCalled();
  });
});

describe("the two filters of the files list", () => {
  const asked = async (q) => {
    const c = connection([[/count/i, [{ total: 0, n: 0 }]]]);
    await repo.listPaged(c, q);
    return c.asked;
  };

  it("the files one person is in charge of", async () => {
    const all = await asked({ in_charge: AWA });
    expect(all.some((a) => /d\.owner_ops_id = \$\d+::uuid/.test(a.sql) && a.params.includes(AWA))).toBe(true);
  });

  it("a mangled id matches nobody instead of everybody", async () => {
    const all = await asked({ in_charge: "all" });
    expect(all.some((a) => /d\.owner_ops_id = \$\d+::uuid/.test(a.sql) && a.params.includes(null))).toBe(true);
    expect(all.some((a) => (a.params || []).includes("all"))).toBe(false);
  });

  it("the open files with late work, as the alert counts them", async () => {
    const all = await asked({ late: "true" });
    expect(all.some((a) => /ml\.health IN \('DELAYED','BREACH_FORECAST'\)/.test(a.sql) && /NOT IN \('COMPLETED','CANCELLED'\)/.test(a.sql))).toBe(true);
    for (const off of [{}, { late: "false" }]) expect((await asked(off)).some((a) => /milestone_instance ml/.test(a.sql))).toBe(false);
  });
});

describe("what the API takes", () => {
  it("nobody, or an id; never a name", () => {
    const takes = (owner_ops_id) => schemas.update.safeParse({ owner_ops_id }).success;
    expect([takes(null), takes(AWA), takes("Awa"), takes("")]).toEqual([true, true, false, false]);
  });
});
