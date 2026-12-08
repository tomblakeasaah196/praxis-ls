"use strict";
/**
 * The owner's decision 1 (audit 08/12/2026): a database constraint error
 * returned as 400/409 is our code crashing, not a refusal. It is recorded at
 * `notice` with the declared route as its frame, and never with the value
 * Postgres echoes back. Refusals (a business rule, a retry) stay out.
 */
jest.mock("../../src/shared/observability/error-reporter", () => ({
  report: jest.fn(() => Promise.resolve({ reported: false })),
}));
const { report } = require("../../src/shared/observability/error-reporter");
const { errorHandler } = require("../../src/middleware/error-handler");

const req = () => ({
  method: "POST",
  baseUrl: "/api/tenant/invoices",
  route: { path: "/:id/lines" },
  path: "/41f2a3b4-1111-2222-3333-444455556666/lines",
  originalUrl: "/api/tenant/invoices/41f2a3b4-1111-2222-3333-444455556666/lines",
  request_id: "req-1",
});
const res = () => {
  const r = {};
  r.status = jest.fn(() => r);
  r.json = jest.fn(() => r);
  return r;
};
const pgErr = (code, extra = {}) =>
  Object.assign(new Error("null value in column \"amount\" of relation \"invoice_line\" violates not-null constraint"), {
    code,
    table: "invoice_line",
    column: "amount",
    detail: "Failing row contains (secret value)",
    ...extra,
  });

beforeEach(() => report.mockClear());

test.each(["23502", "22P02", "23503", "23505", "23514", "22001", "22003"])("%s is recorded at notice", (code) => {
  const r = res();
  errorHandler(pgErr(code), req(), r, () => {});
  expect(r.status.mock.calls[0][0]).toBeLessThan(500);
  expect(report).toHaveBeenCalledTimes(1);
  const [e, meta] = report.mock.calls[0];
  expect(meta.severity).toBe("notice");
  expect(e.name).toBe("DatabaseConstraint");
  expect(e.message).toContain(code);
  expect(e.message).toContain("invoice_line.amount");
  // The declared route is the frame, so one broken form is one fault.
  expect(e.stack.split("\n")[1]).toMatch(/^ {4}at 4\d\d POST \/api\/tenant\/invoices\/:id\/lines$/);
  // The row's data never leaves.
  expect(JSON.stringify([e.message, e.stack, meta])).not.toContain("secret value");
});

test.each(["40001", "40P01", "P0001"])("%s (a retry or a business rule) is not recorded", (code) => {
  errorHandler(pgErr(code), req(), res(), () => {});
  expect(report).not.toHaveBeenCalled();
});
