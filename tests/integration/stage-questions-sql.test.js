"use strict";
/**
 * What a client asked about a stage (MIL-3), read against the real migrated schema:
 * every query of the operations file's Client Queries runs, and a file nobody asked
 * about has none.
 */
const { randomUUID } = require("node:crypto");
const queries = require("../../src/modules/operations/q_ticket/q_ticket.repo");
const chat = require("../../src/modules/portal/portal_chat.repo");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("a client's questions on a stage", () => {
  let pool;
  const [clientId, dossierId, milestoneId] = [randomUUID(), randomUUID(), randomUUID()];
  beforeAll(() => {
    pool = new (require("pg").Pool)({ connectionString: process.env.DATABASE_URL, max: 1 });
  });
  afterAll(() => pool && pool.end());

  test("the list, the queue and the counts", async () => {
    expect(await queries.stageQuestions(pool, { dossierId })).toEqual([]);
    expect(await queries.stageQuestions(pool, { dossierId, milestoneId })).toEqual([]);
    expect(Array.isArray(await queries.stageQuestions(pool, { answered: false }))).toBe(true);
    expect(await queries.list(pool, { dossier_id: dossierId, include_resolved: "true" })).toEqual([]);
    expect(await queries.countOn(pool, dossierId)).toEqual({ count: 0, open: 0 });
  });

  test("one stage's messages, as the team and as the client read them", async () => {
    for (const clientView of [false, true]) {
      expect(await chat.messages(pool, { clientId, dossierId, milestoneId, clientView })).toEqual([]);
    }
    expect(await chat.askedStage(pool, { clientId, dossierId, milestoneId })).toBeNull();
  });
});
