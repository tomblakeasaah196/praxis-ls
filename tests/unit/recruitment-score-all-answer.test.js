/**
 * POST /vacancies/:id/score-all, both ways of asking (HIR-28).
 *
 * The board that says `background` gets the run at once and the worker does the
 * reading. A caller that does not say it still waits and reads the counts, so a
 * page opened before the change is not told "0 scored" about a run that has
 * only just begun.
 */
"use strict";

const mockService = { startScoreAll: jest.fn(), runScoreAll: jest.fn() };
const mockEnqueue = jest.fn().mockResolvedValue({});
jest.mock("../../src/modules/hr/vacancy/vacancy.service", () => mockService);
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: (...a) => mockEnqueue(...a) }));

const controller = require("../../src/modules/hr/vacancy/vacancy.controller");

const RUN = { vacancy_score_run_id: "run-1", vacancy_id: "v-1", status: "RUNNING", total: 5, scored: 0, failed: 0 };

function call(body) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); } };
    controller.startScoreAll({
      params: { id: "v-1" }, body, tenant: { slug: "demo" }, env: "live", user: { user_id: "u-1" },
      tenantDb: (fn) => fn({}),
    }, res, reject);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockService.startScoreAll.mockResolvedValue({ run: RUN, started: true });
  mockService.runScoreAll.mockResolvedValue({ ...RUN, status: "DONE", scored: 4, failed: 1 });
});

test("asked for in the background, it answers with the run and hands it to the worker", async () => {
  const out = await call({ background: true });
  expect(out.status).toBe(202);
  expect(out.body.data).toMatchObject({ status: "RUNNING", total: 5 });
  expect(mockEnqueue).toHaveBeenCalledTimes(1);
  expect(mockService.runScoreAll).not.toHaveBeenCalled();
});

test("asked the old way, it answers with the finished counts", async () => {
  const out = await call({});
  expect(out.status).toBe(200);
  expect(out.body.data).toMatchObject({ scored: 4, failed: 1, total: 5, skipped: 0 });
  expect(mockEnqueue).not.toHaveBeenCalled();
});

test("a run that is already going is reported, not started twice", async () => {
  mockService.startScoreAll.mockResolvedValue({ run: { ...RUN, scored: 2 }, started: false });
  const out = await call({});
  expect(out.body.data).toMatchObject({ scored: 2, skipped: 3 });
  expect(mockService.runScoreAll).not.toHaveBeenCalled();
});
