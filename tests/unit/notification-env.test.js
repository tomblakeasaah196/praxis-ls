/**
 * WORK DONE IN TEST NEVER REACHES A PHONE OR AN INBOX.
 *
 * The queued half of a notification reopens a connection in the environment
 * the job names. Until 22/12/2026 that was whatever the caller remembered to
 * pass, "live" by default, and about thirty callers passed nothing: a colleague
 * mentioned on a TEST candidate got a real email and a real push. It is read
 * from the connection the alert was written on now.
 */
"use strict";

const mockEnqueue = jest.fn().mockResolvedValue(undefined);
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: (...a) => mockEnqueue(...a) }));

const CONN_ENV = Symbol.for("praxis.conn.env");
const { envOf } = require("../../src/modules/notification/notification.service");

test("the connection decides, whatever the caller said", () => {
  expect(envOf({ [CONN_ENV]: "sandbox" }, {})).toBe("sandbox");
  expect(envOf({ [CONN_ENV]: "sandbox" }, { env: "live" })).toBe("sandbox");
  expect(envOf({ [CONN_ENV]: "live" }, { env: "sandbox" })).toBe("live");
});

test("a connection without the stamp falls back to the caller, then to live", () => {
  expect(envOf({}, { env: "sandbox" })).toBe("sandbox");
  expect(envOf(null, null)).toBe("live");
});
