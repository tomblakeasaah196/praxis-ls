"use strict";
/**
 * The note a client reads under a stage on the portal (POR-12, 15921). A stage
 * holds one note, in one of two columns: the client's answer carries the first
 * and does not even ask the database for the second.
 */
const repo = require("../../src/modules/portal/portal.repo");
const client360 = require("../../src/modules/portal/portal_client.service");
const portalRepo = require("../../src/modules/portal/portal_client.repo");

const NOTE = "Terminal closed until Monday.\nWe go back on Tuesday.";
const stage = (code, status, notes = {}) => ({
  code, label: code, label_en: code, planned_due: null, status, completed_at: null, stage_seq: "1.0000",
  public_progress_note: null, team_note: null, ...notes,
});

/** Answers a SELECT with the columns it names, and no other, as Postgres does. */
const answering = (rows) => ({
  asked: [],
  async query(sql) {
    if (!/FROM milestone_instance/.test(sql)) return { rows: [{ dossier_id: "d-1", ref: "F1", status: "OPEN", service_type_id: null }] };
    this.asked.push(sql);
    const columns = /SELECT ([\s\S]+?)\s+FROM/.exec(sql)[1].split(",").map((part) => part.trim().split(/\s+AS\s+/));
    return { rows: rows.map((row) => Object.fromEntries(columns.map(([from, as]) => [as || from, row[from]]))) };
  },
});
const read = async (rows) => {
  const c = answering(rows);
  const { milestones } = await repo.clientDossierChain(c, { clientId: "c-1", dossierId: "d-1" });
  return { milestones, asked: c.asked.join("\n") };
};

test.each(["PENDING", "IN_PROGRESS", "BLOCKED", "DONE"])("a note shown to the client is in the answer while the stage is %s", async (status) => {
  const { milestones, asked } = await read([stage("DISCHARGED", status, { public_progress_note: NOTE })]);
  expect(milestones[0].progress_note).toBe(NOTE);
  expect(asked).toMatch(/is_client_visible/);
});

test("a note kept for the team is not in the answer, nor asked of the database", async () => {
  const { milestones, asked } = await read([stage("DISCHARGED", "IN_PROGRESS", { team_note: "Agent not answering." })]);
  expect(milestones[0].progress_note).toBeNull();
  expect(JSON.stringify(milestones)).not.toMatch(/team_note|Agent not answering/);
  expect(asked).not.toMatch(/team_note/);
});

test("the shipment page's answer carries it to the client", async () => {
  const none = async () => [];
  const spies = [
    jest.spyOn(portalRepo, "shipmentCard").mockResolvedValue({ dossier_id: "d-1", total: 1, done: 0 }),
    ...["stageIds", "clientRequests"].map((name) => jest.spyOn(portalRepo, name).mockImplementation(none)),
    jest.spyOn(portalRepo, "syncRuleRequests").mockResolvedValue(undefined),
    jest.spyOn(require("../../src/modules/portal/portal.service"), "clientDocuments").mockImplementation(none),
    jest.spyOn(require("../../src/modules/operations/milestone/milestone.service"), "resolvePolicy").mockResolvedValue({ showForecastToClient: false }),
  ];
  const c = answering([stage("DISCHARGED", "IN_PROGRESS", { public_progress_note: NOTE, team_note: null })]);
  const { milestones } = await client360.shipment(c, { clientId: "c-1", dossierId: "d-1", scope: "OPERATIONS", lang: "en" });
  expect(milestones).toEqual([expect.objectContaining({ label: "DISCHARGED", progress_note: NOTE })]);
  expect(milestones[0]).not.toHaveProperty("team_note");
  spies.forEach((spy) => spy.mockRestore());
});
