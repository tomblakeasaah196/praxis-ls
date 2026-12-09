/**
 * A feature that is off answers in words a person can read (Smart Comms audit
 * C15). The message reaches a screen as it is: a call link opened with calls
 * off used to show "Feature 'calls' is off for this tenant". The code stays
 * FEATURE_DISABLED, which is what callers branch on.
 */
"use strict";

const { requireFeature, offMessage } = require("../../src/middleware/feature-gate");

function run(featureKey, state) {
  const req = {
    tenantDb: async (fn) => fn({ query: async () => ({ rows: state ? [{ state }] : [] }) }),
  };
  return new Promise((resolve) => {
    requireFeature(featureKey)(req, {}, (err) => resolve(err));
  });
}

describe("requireFeature", () => {
  test("calls off reads for a person, with the code unchanged", async () => {
    const err = await run("calls", "off");
    expect(err.code).toBe("FEATURE_DISABLED");
    expect(err.status).toBe(403);
    expect(err.message).toBe("Calls are switched off for your company.");
    // Which gate refused is still said, out of the reader's way.
    expect(err.details).toEqual({ feature: "calls" });
  });

  test("any other feature gets a plain sentence, never its key or 'tenant'", async () => {
    const err = await run("website_package", null);
    expect(err.code).toBe("FEATURE_DISABLED");
    expect(err.message).toBe("This is switched off for your company.");
    expect(err.message).not.toMatch(/tenant|website_package/);
  });

  test("call recording names itself", () => {
    expect(offMessage("call_recording")).toBe("Call recording is switched off for your company.");
  });

  test("a feature that is on passes", async () => {
    expect(await run("calls", "on")).toBeUndefined();
  });
});
