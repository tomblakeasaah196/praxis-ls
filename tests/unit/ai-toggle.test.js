"use strict";
/**
 * Guards the per-tenant AI toggle (doc/AI_READINESS.md Rule 4): the assistant
 * is seeded OFF by default, and its runtime route is feature-gated. If someone
 * flips its default to 'on' or drops the gate, this fails.
 *
 * The company memory (`ai.vectorization`) was seeded off too. Since seed 91993
 * (owner decision, 23/12/2026) it FOLLOWS the assistant: on by default, and
 * dependent on the assistant's own switch, which stays off. So a new company
 * still has no AI of any kind until its assistant is switched on, and that one
 * act now brings the memory with it. Both halves are pinned below.
 */
const fs = require("fs");
const path = require("path");

const AI_FLAGS = ["ai.assistant", "ai.assistant.backend", "ai.vectorization"];
const seeds = [
  "migrations/seeds/9100_seed_platform_catalogue.sql",
  "migrations/seeds/9110_seed_platform_features.sql",
];

describe("AI is off by default (per-tenant EMV toggle)", () => {
  for (const seed of seeds) {
    const text = fs.readFileSync(
      path.resolve(__dirname, "../../", seed),
      "utf8",
    );
    for (const flag of AI_FLAGS) {
      it(`${seed}: '${flag}' is seeded 'off'`, () => {
        const line = text.split("\n").find((l) => l.includes(`'${flag}'`));
        expect(line).toBeDefined();
        expect(line).toMatch(/'off'/);
      });
    }
  }
});

describe("assistant runtime route is feature-gated", () => {
  it("declares feature ai.assistant.backend", () => {
    const routes = require("../../src/modules/ai/assistant/assistant.routes");
    expect(routes.feature).toBe("ai.assistant.backend");
  });
});

describe("the company memory follows the assistant (seed 91993)", () => {
  const { enforceDependencies } = require("../../src/services/platform/provisioning.service");
  const seed = fs.readFileSync(
    path.resolve(__dirname, "../../migrations/seeds/91993_ai_memory_follows_assistant.sql"),
    "utf8",
  );
  const up = seed.split(/^-- DOWN/m)[0].split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

  it("sets the memory on by default, dependent on the assistant's switch, and touches no other feature", () => {
    expect(up).toMatch(/UPDATE platform\.feature_catalogue\s+SET default_state = 'on',\s+depends_on\s+= '\{ai\.assistant\.backend\}'\s+WHERE feature_key = 'ai\.vectorization'/);
    expect(up.match(/feature_key = '[^']+'/g)).toEqual(["feature_key = 'ai.vectorization'"]);
    // The assistant's own defaults are not this seed's to change.
    expect(up).not.toMatch(/'ai\.assistant'\s*[,)]/);
  });

  it("is safe to run twice, and says how to undo it", () => {
    expect(up).toMatch(/IS DISTINCT FROM 'on'/);
    expect(seed).toMatch(/^-- DOWN\n-- UPDATE platform\.feature_catalogue\n--\s+SET default_state = 'off', depends_on = '\{ai\.assistant\}'/m);
  });

  it("runs as a platform seed, after the two that write the row", () => {
    // services/platform/migrator.js applies a seed only when its name starts with 91.
    const names = fs.readdirSync(path.resolve(__dirname, "../../migrations/seeds")).filter((n) => /^91/.test(n)).sort();
    expect(names).toContain("91993_ai_memory_follows_assistant.sql");
    expect(names.indexOf("91993_ai_memory_follows_assistant.sql")).toBeGreaterThan(names.indexOf("9110_seed_platform_features.sql"));
  });

  // The catalogue as it stands after 91993, projected the way provisioning does.
  const project = (states) => enforceDependencies([
    { feature_key: "ai.assistant", state: states.assistant, source: "plan", depends_on: [] },
    { feature_key: "ai.assistant.backend", state: states.backend, source: "plan", depends_on: ["ai.assistant"] },
    { feature_key: "ai.vectorization", state: states.memory || "on", source: "plan", depends_on: ["ai.assistant.backend"] },
  ]).find((f) => f.feature_key === "ai.vectorization").state;

  it("a new company: the assistant is off, so the memory is off", () => {
    expect(project({ assistant: "off", backend: "off" })).toBe("off");
  });

  it("the assistant is switched on: the memory comes on with it", () => {
    expect(project({ assistant: "on", backend: "on" })).toBe("on");
  });

  it("the assistant's window alone, with nothing behind it to answer, is not enough", () => {
    expect(project({ assistant: "on", backend: "off" })).toBe("off");
  });

  it("a company can still switch its memory off and keep the assistant", () => {
    expect(project({ assistant: "on", backend: "on", memory: "off" })).toBe("off");
  });
});
