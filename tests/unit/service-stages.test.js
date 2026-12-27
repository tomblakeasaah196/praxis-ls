"use strict";
/**
 * The stages a service opens its files with, changed directly (owner, 26/12/2026:
 * "we just go and edit and it edits"): no version to publish, shares that always
 * total 100, what shipped still there to go back to, and open files left alone.
 */
const mockAudit = jest.fn();
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(),
  audit: (...a) => mockAudit(...a),
  resolveActorId: jest.fn().mockResolvedValue("user-1"),
}));

const { stageShares } = require("@praxis/shared");
const repo = require("../../src/modules/operations/milestone/milestone.repo");
const service = require("../../src/modules/operations/milestone/milestone.service");
const { schemas } = require("../../src/modules/operations/milestone/milestone.validator");
const ai = require("../../src/modules/operations/milestone/milestone.ai");
const { shippedStages } = require("../helpers/shipped-milestones");

const SVC = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const stage = (code, weight, more = {}) => ({ code, label_fr: `${code} fr`, label_en: `${code} en`, weight, ...more });
const shares = (list) => list.map((s) => s.weight);
const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };

let lists; // every list of the service, the shipped one first
let written;
beforeEach(() => {
  jest.restoreAllMocks();
  mockAudit.mockReset();
  written = 0;
  const kept = (stages) => stages.map((s, i) => ({ stage_id: `save-${written}-${i}`, stage_seq: i + 1, ...s }));
  lists = [{ milestone_template_id: "shipped", is_system: true, is_active: true, version: 1, stages: kept([stage("OPEN", 20), stage("HAUL", 50), stage("DELIVERY", 30, { is_target_lock: true })]) }];
  const find = (id) => lists.find((l) => l.milestone_template_id === id);
  jest.spyOn(repo, "lockService").mockResolvedValue(true);
  jest.spyOn(repo, "activeTemplate").mockImplementation(async () => lists.find((l) => l.is_active) || null);
  jest.spyOn(repo, "stages").mockImplementation(async (_c, id) => find(id).stages);
  jest.spyOn(repo, "usualDuration").mockResolvedValue({ count: 10, basis: "WORKING_DAYS" });
  jest.spyOn(repo, "nextVersion").mockImplementation(async () => lists.length + 1);
  jest.spyOn(repo, "insertTemplate").mockImplementation(async (_c, row) => {
    lists.push({ milestone_template_id: `own-${lists.length}`, is_system: false, stages: [], ...row });
    return lists.at(-1);
  });
  jest.spyOn(repo, "updateTemplate").mockImplementation(async (_c, id, patch) => Object.assign(find(id), patch));
  jest.spyOn(repo, "deactivateOthers").mockImplementation(async (_c, _s, keep) => lists.forEach((l) => { l.is_active = l.milestone_template_id === keep; }));
  jest.spyOn(repo, "replaceStages").mockImplementation(async (_c, id, rows) => { written += 1; find(id).stages = kept(rows); });
  jest.spyOn(repo, "renameOpenInstances").mockResolvedValue(3);
});
const save = (stages, more = {}) => service.saveStages(client, { serviceTypeId: SVC, stages, actor: { user_id: "user-1" }, ...more });

describe("saving a service's stages", () => {
  it("the first change gives the service its own list and leaves what shipped; the next ones change that list", async () => {
    const first = await save([stage("OPEN", 20), stage("DELIVERY", 80, { is_target_lock: true })]);
    expect(lists.map((l) => [l.milestone_template_id, l.is_active, l.stages.length])).toEqual([["shipped", false, 3], ["own-1", true, 2]]);
    const second = await save([stage("DELIVERY", 100, { is_target_lock: true })]);
    expect(second.milestone_template_id).toBe(first.milestone_template_id);
    expect(lists).toHaveLength(2);
    expect(lists[1].stages.map((s) => s.code)).toEqual(["DELIVERY"]);
  });

  it("shares always total 100, whatever was sent, and each stage gets its day", async () => {
    const saved = await save([stage("OPEN", 20), stage("CHECK", 20), stage("HAUL", 50), stage("DELIVERY", 30)]);
    expect(shares(saved.stages)).toEqual([17, 17, 41, 25]);
    expect(saved.stages.map((s) => s.default_offset_days)).toEqual([2, 4, 8, 10]);
    expect(saved.stages.map((s) => s.stage_seq)).toEqual([1, 2, 3, 4]);
  });

  it("the first stage of a service that has none has all the time", async () => {
    lists = [];
    expect(shares((await save([stage("DELIVERY", 0)])).stages)).toEqual([100]);
  });

  it("a corrected name reaches the open files; a new share or a new stage does not", async () => {
    const saved = await save([stage("OPEN", 40), stage("HAUL", 30, { label_en: "Road haul" }), stage("NEW", 10), stage("DELIVERY", 20)]);
    expect(repo.renameOpenInstances).toHaveBeenCalledTimes(1);
    expect(repo.renameOpenInstances.mock.calls[0][1]).toMatchObject({ serviceTypeId: SVC, code: "HAUL", was: { label_en: "HAUL en" }, now: { label_en: "Road haul" } });
    expect(saved.open_files_renamed).toBe(3);
  });

  it("the history keeps the list as it was and as it is", async () => {
    await save([stage("DELIVERY", 100)]);
    const entry = mockAudit.mock.calls[0][1];
    expect(entry).toMatchObject({ action: "milestone.service_stages_saved", entityRef: `service_type:${SVC}`, actorUserId: "user-1" });
    expect(entry.before.stages.map((s) => [s.code, s.weight])).toEqual([["OPEN", 20], ["HAUL", 50], ["DELIVERY", 30]]);
    expect(entry.after.stages.map((s) => [s.code, s.weight])).toEqual([["DELIVERY", 100]]);
  });

  it("somebody who looks at an older list is told, and nothing is overwritten", async () => {
    const seen = lists[0].stages[0].stage_id;
    const mine = await save([stage("OPEN", 50), stage("DELIVERY", 50)], { seen });
    await expect(save([stage("DELIVERY", 100)], { seen })).rejects.toMatchObject({ code: "STAGES_CHANGED", status: 409 });
    expect(lists[1].stages).toEqual(mine.stages);
    await save([stage("DELIVERY", 100)], { seen: mine.stages[0].stage_id });
    expect(lists[1].stages).toHaveLength(1);
  });

  it("refuses no stage at all, more than fifteen, and a service that is not there", async () => {
    await expect(save([])).rejects.toMatchObject({ code: "NO_STAGES" });
    await expect(save(Array.from({ length: 16 }, (_, i) => stage(`S${i}`, 1)))).rejects.toMatchObject({ code: "TOO_MANY_STAGES" });
    repo.lockService.mockResolvedValue(false);
    await expect(save([stage("A", 100)])).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("what a correction writes on open files", () => {
  it("only stages still under the name they were given, and not done", async () => {
    repo.renameOpenInstances.mockRestore();
    const c = { query: jest.fn().mockResolvedValue({ rowCount: 2 }) };
    expect(await repo.renameOpenInstances(c, { serviceTypeId: SVC, code: "HAUL", was: { label_fr: "Tajet", label_en: null }, now: { label_fr: "Trajet", label_en: "Haul" } })).toBe(2);
    const [sql, params] = c.query.mock.calls[0];
    expect(sql).toMatch(/status <> 'DONE'[\s\S]*mi\.label = \$5/);
    expect(sql).toContain("dossier_visible");
    expect(params).toEqual([SVC, "HAUL", "Trajet", "Haul", "Tajet", null]);
  });
});

describe("the shares", () => {
  const { balance, mostFor } = stageShares;
  const chain = [stage("A", 20), stage("B", 50), stage("C", 30)];

  it("a stage given a share keeps it, and the others give it up in proportion", () => {
    const wanted = { ...chain[0], weight: 40 };
    expect(shares(balance([wanted, chain[1], chain[2]], wanted))).toEqual([40, 38, 22]);
    const added = stage("NEW", 10);
    expect(shares(balance([...chain, added], added))).toEqual([18, 45, 27, 10]);
  });

  it("never takes the last point of another stage, and one alone has it all", () => {
    const greedy = { ...chain[1], weight: 100 };
    expect(mostFor(chain, chain[1])).toBe(98);
    expect(shares(balance([chain[0], greedy, chain[2]], greedy))).toEqual([1, 98, 1]);
    const alone = stage("A", 5);
    expect(shares(balance([alone], alone))).toEqual([100]);
  });

  it("each part of the work is a whole of its own, and work that repeats has no share", () => {
    const parts = [stage("IN", 30, { chain_segment: "INBOUND" }), stage("IN2", 30, { chain_segment: "INBOUND" }), stage("COUNT", 12, { chain_segment: "STEADY" }), stage("OUT", 7, { chain_segment: "OUTBOUND" })];
    expect(shares(balance(parts))).toEqual([50, 50, 0, 100]);
    expect(shares(balance([stage("A", 0), stage("B", 0), stage("C", 0)]))).toEqual([34, 33, 33]);
  });

  it("every service that ships is already whole, so saving one changes no share", () => {
    const all = shippedStages();
    for (const svc of new Set(all.map((s) => s.svc))) {
      const mine = all.filter((s) => s.svc === svc).map((s) => ({ code: s.code, weight: s.weight, chain_segment: s.segment }));
      expect({ svc, shares: shares(balance(mine)) }).toEqual({ svc, shares: shares(mine) });
    }
  });
});

describe("what the server accepts", () => {
  const ok = (stages, more) => schemas.serviceStages.safeParse({ stages, ...more }).success;

  it("one stage to fifteen, each with its own code", () => {
    expect(ok([stage("A", 100)])).toBe(true);
    expect(ok([])).toBe(false);
    expect(ok(Array.from({ length: 16 }, (_, i) => stage(`S${i}`, 1)))).toBe(false);
    expect(ok([stage("A", 50), stage("A", 50)])).toBe(false);
    expect(ok([stage("A", 101)])).toBe(false);
    expect(ok([stage("A", 100)], { seen: null })).toBe(true);
  });

  it("Praxis AI changes them with the same right and a confirmation", () => {
    const write = ai.writes.find((w) => w.key === "save_service_stages");
    expect(write).toMatchObject({ confirm: true, permission: { module: "MOD-31", action: "create" } });
    expect(write.schema.safeParse({ service_type_id: SVC, stages: [stage("A", 100)] }).success).toBe(true);
  });
});
