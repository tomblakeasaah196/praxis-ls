"use strict";
const {
  estimateCostNative,
  capState,
  canUse,
} = require("../../src/modules/ai/governance/governance.rules");

describe("AI governance rules", () => {
  test("estimateCostNative from tokens + audio × vendor rate", () => {
    const vendor = {
      cost_per_1k_input_tokens: 2,
      cost_per_1k_output_tokens: 4,
      cost_per_audio_minute: 10,
    };
    // 2000 in => 2*2=4; 1000 out => 1*4=4; 120s=2min => 2*10=20; total 28
    expect(
      estimateCostNative({
        inputTokens: 2000,
        outputTokens: 1000,
        audioSeconds: 120,
        vendor,
      }),
    ).toBe(28);
  });
  test("capState: WARN from 80% of the one cap, BLOCK at 100%", () => {
    const caps = { hard_cap_xaf: 200 };
    expect(capState(50, caps)).toBe("OK");
    expect(capState(159.99, caps)).toBe("OK");
    expect(capState(160, caps)).toBe("WARN");
    expect(capState(199, caps)).toBe("WARN");
    expect(capState(200, caps)).toBe("BLOCK");
    expect(capState(9999, {})).toBe("OK"); // no cap set
  });
  test("a stored soft cap is ignored: the warning always follows the cap", () => {
    expect(capState(100, { soft_cap_xaf: 50, hard_cap_xaf: 200 })).toBe("OK");
    expect(capState(170, { soft_cap_xaf: 190, hard_cap_xaf: 200 })).toBe("WARN");
  });
  test("a cap of zero means no AI at all", () => {
    expect(capState(0, { hard_cap_xaf: 0 })).toBe("BLOCK");
  });
  test("canUse composes the tenant switch and the budget, and no grant", () => {
    const flag = { is_enabled: true };
    expect(canUse({ flag, budgetState: "OK" }).allowed).toBe(true);
    expect(canUse({ flag, budgetState: "WARN" }).allowed).toBe(true);
    expect(canUse({ flag, budgetState: "BLOCK" }).allowed).toBe(false);
    expect(canUse({ flag: { is_enabled: false }, budgetState: "OK" }).allowed).toBe(false);
  });
});
