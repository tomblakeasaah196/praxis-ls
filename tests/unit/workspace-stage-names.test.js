/**
 * A task's stage carries its English name beside the French one (live QA-3,
 * 08/12/2026).
 *
 * `milestone_instance.label` is the chain's French name and `label_en` its
 * English one. Every My Workspace read selected `label` alone, so the English
 * app showed "Pré-alerte et ordre de travail" on the board card, the panel,
 * the Analytics milestone chart and the Operations Files list, while the New
 * Task dialog (which reads the chain itself) said "Pre-alert & work order".
 *
 * The French field is unchanged on every read: other readers use it, and the
 * client picks between the two by the reader's language (`stageName`).
 */

const repo = require("../../src/modules/dashboard/workspace/tasks.repo");
const service = require("../../src/modules/dashboard/workspace/tasks.service");
const filesRepo = require("../../src/modules/operations/operations_file/operations_file.repo");

function mockClient(rowsFor = () => []) {
  const calls = [];
  return {
    calls,
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      const rows = rowsFor(sql, params) || [];
      return { rows, rowCount: rows.length };
    },
  };
}

const VIS = { audience: "mine", userId: "u1" };
const CTX = { user: { user_id: "u1" }, permission_scope: "all", scope_ids: null, audience: "mine" };

const STAGES = [
  { milestone_instance_id: "m1", label: "Pré-alerte et ordre de travail", label_en: "Pre-alert & work order", stage_seq: 1, status: "DONE" },
  { milestone_instance_id: "m7", label: "Déclaration en douane déposée", label_en: "Customs declaration filed", stage_seq: 7, status: "PENDING" },
];

/** The two places a task read names a stage: the first-stage column and the set. */
function expectBothNames(sql) {
  expect(sql).toMatch(/mi\.label\s+AS milestone_label\b/);
  expect(sql).toMatch(/mi\.label_en\s+AS milestone_label_en\b/);
  expect(sql).toContain("'label', tmi.label");
  expect(sql).toContain("'label_en', tmi.label_en");
}

describe("tasks.repo — every task read names the stage in both languages", () => {
  it("the list", async () => {
    const c = mockClient();
    await repo.listTasks(c, { ...VIS, limit: 50, offset: 0 });
    expectBothNames(c.calls[0].sql);
  });

  it("the board", async () => {
    const c = mockClient();
    await repo.boardTasks(c, { ...VIS });
    expectBothNames(c.calls[0].sql);
  });

  it("one task (the panel)", async () => {
    const c = mockClient();
    await repo.findTask(c, "t1");
    expectBothNames(c.calls[0].sql);
  });

  it("the calendar's deadlines", async () => {
    const c = mockClient();
    await repo.tasksInRange(c, { from: "2026-01-01T00:00:00Z", to: "2026-02-01T00:00:00Z", visibility: VIS });
    expectBothNames(c.calls[0].sql);
  });

  it("the analytics grouping by stage selects and groups by the English name too", async () => {
    const c = mockClient();
    await repo.analyticsByMilestone(c, {
      visibility: VIS,
      filters: { dossierId: "d1", from: "2026-01-01T00:00:00Z", to: "2026-02-01T00:00:00Z" },
      nowIso: "2026-01-15T00:00:00Z",
    });
    const { sql } = c.calls[0];
    expect(sql).toMatch(/mi\.label\s+AS milestone_label\b/);
    expect(sql).toMatch(/mi\.label_en\s+AS milestone_label_en\b/);
    // Selected and not grouped is a 42803 on a real Postgres.
    expect(sql).toMatch(/GROUP BY[^\n]*mi\.label_en/);
  });
});

describe("tasks.service — the English name reaches the reader", () => {
  it("a list row carries milestone_label_en and each stage's label_en, the French untouched", async () => {
    const row = {
      task_id: "t1", title: "Chase the BL", status: "TO_DO", priority: "HIGH",
      dossier_id: "d1", dossier_ref: "SL3213",
      milestone_instance_id: "m1",
      milestone_label: "Pré-alerte et ordre de travail",
      milestone_label_en: "Pre-alert & work order",
      milestones: STAGES,
      _total: 1,
    };
    const c = mockClient((sql) => (/FROM task t/.test(sql) && /AS milestones/.test(sql) ? [row] : []));
    const out = await service.listTasks(c, CTX, {});
    const task = out.rows.find((t) => t.task_id === "t1");
    expect(task).toMatchObject({
      milestone_label: "Pré-alerte et ordre de travail",
      milestone_label_en: "Pre-alert & work order",
    });
    expect(task.milestones.map((m) => m.label_en)).toEqual(["Pre-alert & work order", "Customs declaration filed"]);
    expect(task.milestones.map((m) => m.label)).toEqual(["Pré-alerte et ordre de travail", "Déclaration en douane déposée"]);
  });

  it("a deadline carries milestone_labels_en, index for index with milestone_labels", async () => {
    const taskRow = {
      task_id: "t1", title: "Chase the BL", status: "TO_DO", priority: "HIGH", due_at: "2026-01-10T09:00:00Z",
      dossier_id: "d1", dossier_ref: "SL3213",
      milestones: [...STAGES, { milestone_instance_id: "m9", label: "Étape maison", label_en: null, stage_seq: 9, status: "PENDING" }],
    };
    const stepRow = {
      task_subtask_id: "s1", task_id: "t1", title: "Send the draft", due_at: "2026-01-09T09:00:00Z", is_done: false,
      task_title: "Chase the BL", task_status: "TO_DO", task_priority: "HIGH",
    };
    const c = mockClient((sql) => {
      if (/SELECT s\.task_subtask_id/.test(sql)) return [stepRow];
      if (/FROM task t/.test(sql)) return [taskRow];
      return [];
    });
    const out = await service.deadlinesInRange(c, CTX, { from: "2026-01-01T00:00:00Z", to: "2026-02-01T00:00:00Z" });
    const task = out.items.find((i) => i.kind === "task");
    expect(task.milestone_labels).toEqual(["Pré-alerte et ordre de travail", "Déclaration en douane déposée", "Étape maison"]);
    // A stage nobody named in English is null in its slot, never dropped:
    // dropping it would shift every later name onto the wrong stage.
    expect(task.milestone_labels_en).toEqual(["Pre-alert & work order", "Customs declaration filed", null]);
    const step = out.items.find((i) => i.kind === "subtask");
    expect(step.milestone_labels_en).toEqual([]);
  });

  it("Open Work by Milestone carries label_en beside label, and none on the No milestone row", async () => {
    const c = mockClient((sql) => {
      if (/AS milestone_label_en/.test(sql) && /GROUP BY tm\.milestone_instance_id/.test(sql)) {
        return [
          { milestone_instance_id: "m1", milestone_label: "Pré-alerte et ordre de travail", milestone_label_en: "Pre-alert & work order", milestone_status: "DONE", stage_seq: 1, open_tasks: 3, overdue_tasks: 1, total_tasks: 4 },
          { milestone_instance_id: null, milestone_label: null, milestone_label_en: null, milestone_status: null, stage_seq: null, open_tasks: 1, overdue_tasks: 0, total_tasks: 1 },
        ];
      }
      // The headline counts: a summary row must exist for the response to build.
      if (/open_count/.test(sql)) return [{ open_count: 0 }];
      return [];
    });
    const out = await service.analytics(c, CTX, { dossier_id: "d1" });
    expect(out.by_milestone).toEqual([
      expect.objectContaining({ label: "Pré-alerte et ordre de travail", label_en: "Pre-alert & work order" }),
      expect.objectContaining({ label: "No milestone", label_en: null }),
    ]);
  });
});

describe("operations_file.repo — the Files list's current stage in both languages", () => {
  it("the list selects current_milestone_en beside current_milestone", async () => {
    const c = mockClient();
    await filesRepo.listPaged(c, {});
    const sql = c.calls.map((x) => x.sql).find((s) => /AS current_milestone\b/.test(s));
    expect(sql).toBeDefined();
    expect(sql).toMatch(/SELECT mi\.label FROM milestone_instance mi[^"]*AS current_milestone,/);
    expect(sql).toMatch(/SELECT mi\.label_en FROM milestone_instance mi[^"]*AS current_milestone_en\b/);
  });
});
