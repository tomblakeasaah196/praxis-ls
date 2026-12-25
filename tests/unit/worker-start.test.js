"use strict";
/**
 * Fault 0e40f52c (25/12/2026 06:07): the worker took its first jobs, and one of
 * them, help-index, then read the whole Help Center's guide on the thread the
 * others were waiting on. Their database connections timed out.
 *
 * So the guide is read before the first job can be taken. What is held here is
 * the order of a real start: nothing is listening for jobs until it is ready.
 */
const mockOrder = [];
jest.mock("bullmq", () => ({
  ...jest.requireActual("bullmq"),
  Worker: class {
    constructor(name) { mockOrder.push(`takes ${name}`); }
    on() { return this; }
  },
}));
jest.mock("../../src/config/redis", () => ({ createConnection: () => ({}), initRedis: async () => {}, closeRedis: async () => {} }));
jest.mock("../../src/shared/observability/alive-file", () => ({ start: () => {} }));
jest.mock("../../src/shared/observability/process-beat", () => ({ start: () => {} }));
jest.mock("../../src/shared/observability/error-store", () => ({
  ...jest.requireActual("../../src/shared/observability/error-store"), replaySpill: () => {},
}));
jest.mock("../../src/services/platform/standby/role-guard", () => ({
  ...jest.requireActual("../../src/services/platform/standby/role-guard"), gate: async () => {},
}));
// The start ends here: what is scheduled afterwards is not this test's.
jest.mock("../../src/jobs/queue-producer", () => ({
  ...jest.requireActual("../../src/jobs/queue-producer"),
  enqueue: async () => { throw new Error("nothing more to see"); },
}));

test("the Help Center's guide is ready before the worker takes any job", async () => {
  const on = jest.spyOn(process, "on").mockReturnValue(process);
  const shared = require("@praxis/shared/guide");
  const build = shared.buildGuide;
  jest.spyOn(shared, "buildGuide").mockImplementation((...a) => {
    mockOrder.push("reads the guide");
    return build(...a);
  });
  const { main, PROCESSORS } = require("../../src/jobs/workers");
  await expect(main()).rejects.toThrow("nothing more to see");
  on.mockRestore();

  expect(PROCESSORS.map((p) => p.name)).toContain("help-index");
  expect(mockOrder.filter((o) => o.startsWith("takes"))).toHaveLength(PROCESSORS.length);
  expect(mockOrder[0]).toBe("reads the guide");
  // And the job itself finds it ready: nothing is read again.
  const reads = mockOrder.filter((o) => o === "reads the guide").length;
  require("../../src/modules/help/help.service").units();
  expect(mockOrder.filter((o) => o === "reads the guide")).toHaveLength(reads);
});
