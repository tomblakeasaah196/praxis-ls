"use strict";
/**
 * Audit of 08/12/2026, backend gaps 1, 4, 5, 6, 9 and 10: catches that turned
 * a failure of OUR code into a log line, a FAILED row or an `{error}` handed to
 * someone else, so the Faults list never heard of it. Each test below fails on
 * main, where nothing was reported.
 */
jest.mock("../../src/shared/observability/error-reporter", () => ({
  report: jest.fn(() => Promise.resolve({ reported: false })),
}));
const { report } = require("../../src/shared/observability/error-reporter");
const { isCodeFault, captureIfOurs, capture } = require("../../src/shared/observability/capture");

beforeEach(() => report.mockClear());

describe("what counts as our code's failure", () => {
  const pg = (code) => Object.assign(new Error("pg"), { code, severity: "ERROR" });
  test.each([
    ["a TypeError", new TypeError("cannot read x of undefined"), true],
    ["a SQL error about our statement", pg("42703"), true],
    ["a 5xx AppError", Object.assign(new Error("x"), { name: "AppError", status: 500, code: "X" }), true],
    ["the database being unwell", pg("57P01"), false],
    ["a connection refused", Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }), false],
    ["an SMTP refusal", Object.assign(new Error("550 mailbox unavailable"), { responseCode: 550 }), false],
    ["a refusal (AppError 4xx)", Object.assign(new Error("x"), { name: "AppError", status: 404, code: "NOT_FOUND" }), false],
    ["a paused service", Object.assign(new Error("x"), { name: "AppError", status: 503, code: "SERVICE_PAUSED" }), false],
  ])("%s", (_label, err, ours) => {
    expect(isCodeFault(err)).toBe(ours);
  });

  test("captureIfOurs reports only ours; capture always reports", async () => {
    await captureIfOurs(Object.assign(new Error("x"), { code: "ETIMEDOUT" }), { route: "r" });
    expect(report).not.toHaveBeenCalled();
    await captureIfOurs(new TypeError("boom"), { route: "r" });
    await capture(new Error("anything"), { route: "r" });
    expect(report).toHaveBeenCalledTimes(2);
    expect(report.mock.calls[0][1]).toMatchObject({ origin: "server", severity: "error", route: "r" });
  });
});

describe("gap 1: the AI assistant stream", () => {
  const controller = require("../../src/modules/ai/assistant/assistant.controller");
  const service = require("../../src/modules/ai/assistant/assistant.service");

  function sse(fail) {
    jest.spyOn(service, "askStream").mockImplementation(() => {
      throw fail;
    });
    const written = [];
    const req = {
      method: "POST", baseUrl: "/api/tenant/ai/assistant", route: { path: "/ask/stream" },
      body: { message: "hi" }, request_id: "req-9", user: { user_id: "u" }, aiAllowed: ["normal"],
      on: () => {}, tenantDb: (fn) => fn({}), headers: {},
    };
    const res = {
      setHeader: () => {}, flushHeaders: () => {}, status: () => res, end: () => {},
      write: (chunk) => written.push(chunk),
    };
    return { req, res, written };
  }

  test("an exception is reported, and the person reads a plain sentence with a reference", async () => {
    const { req, res, written } = sse(new TypeError("Cannot read properties of undefined (reading 'rows')"));
    await controller.askStream(req, res, () => {});
    expect(report).toHaveBeenCalledWith(expect.any(TypeError), expect.objectContaining({ request_id: "req-9", route: "POST /api/tenant/ai/assistant/ask/stream" }));
    const event = JSON.parse(written.join("").match(/data: (.*)\n/)[1]);
    expect(event).toMatchObject({ type: "error", reference: "req-9" });
    expect(event.message).not.toMatch(/undefined|rows/);
  });

  test("a refusal keeps its own words and is not a fault", async () => {
    const refusal = Object.assign(new Error("You have reached this month's AI limit."), { name: "AppError", status: 429, code: "AI_CAP" });
    const { req, res, written } = sse(refusal);
    await controller.askStream(req, res, () => {});
    expect(report).not.toHaveBeenCalled();
    expect(written.join("")).toContain("this month's AI limit");
  });
});

describe("gap 5: payslips", () => {
  const mail = require("../../src/modules/hr/payroll/payslip.mail");
  const client = {
    query: async (sql) =>
      /^\s*SELECT/i.test(sql)
        ? { rows: [{ payroll_run_item_id: "i-1", email: "a@x.test", period_code: "2026-07", full_name: "A", legal_name: "S" }] }
        : { rows: [], rowCount: 1 },
  };

  test("a render that fails is a fault", async () => {
    const out = await mail.deliverRun(client, { runId: "r" }, {
      templateSvc: { generate: async () => { throw new Error("Failed to launch the browser process"); }, loadRecord: async () => null },
      vault: { fetchBytes: async () => ({ buffer: Buffer.from("x") }) },
      email: { send: async () => ({}) },
    });
    expect(out.failed).toBe(1);
    expect(report).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ route: "payroll/payslip/render" }));
  });

  test("a send the mail server refuses is not", async () => {
    await mail.deliverRun(client, { runId: "r" }, {
      templateSvc: { generate: async () => ({ doc_id: "d" }), loadRecord: async () => null },
      vault: { fetchBytes: async () => ({ buffer: Buffer.from("x") }) },
      email: { send: async () => { throw Object.assign(new Error("550 no such user"), { responseCode: 550 }); } },
    });
    expect(report).not.toHaveBeenCalled();
  });
});

describe("gap 6: jobs that never throw", () => {
  test("a failed monitoring sample and a failed alert evaluation are faults", async () => {
    jest.doMock("../../src/services/platform/monitoring-performance.service", () => ({
      sample: async () => { throw new Error("sample broke"); },
    }));
    jest.doMock("../../src/services/platform/monitoring-alerts.service", () => ({
      evaluate: async () => { throw new Error("alerts broke"); },
    }));
    let monitoring;
    jest.isolateModules(() => {
      monitoring = require("../../src/jobs/handlers/monitoring");
    });
    await monitoring({ name: "sample" });
    const routes = report.mock.calls.map((c) => c[1].route);
    expect(routes).toEqual(expect.arrayContaining(["job/monitoring/sample", "job/monitoring/alerts"]));
  });
});
