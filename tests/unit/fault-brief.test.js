"use strict";

/**
 * Download Fix Brief (owner, 8 Dec 2026). The file leaves the building for a
 * Claude Code chat that cannot reach our servers, so it must carry the
 * evidence, say what to do with it, and leak nothing personal.
 */

jest.mock("../../src/services/platform/db", () => ({ query: jest.fn(), opsQuery: jest.fn() }));

const brief = require("../../src/services/platform/fault-brief.service");

const ID = "52402d8a-7cfe-44a3-872d-1eb010342034";

function fault(over = {}) {
  return {
    id: ID,
    signature: "error|SAVEPOINT can only be used in transaction blocks|at async search (/app/src/services/search/search.service.js)",
    level: "error",
    origin: "server",
    message: "SAVEPOINT can only be used in transaction blocks for marie@client.cm, Key (full_name)=(Marie Ngono)",
    name: "error",
    module: "search",
    route: "GET /api/tenant/search",
    file_path: "src/services/search/search.service.js",
    line_number: 131,
    release: "e9854c01762d3d75d02415c8444df5f5287f5dbd",
    first_release: "a98f2b66aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    env: "production",
    context: { user_id: "c2d39ee8", request_id: "r1", full_name: "Paul Biya", ip: "10.0.0.1", phone: "+237 677 12 34 56" },
    stack_trace: [],
    raw_stack: [
      "error: SAVEPOINT can only be used in transaction blocks",
      "    at /app/node_modules/pg/lib/client.js:652:17",
      "    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)",
      "    at async /app/src/services/search/search.service.js:131:7",
      "    at async atomically (/app/src/shared/db/tx.js:89:14)",
      "    at async atomically (/app/src/shared/db/tx.js:89:14)",
      "    at async /app/src/modules/search/search.controller.js:20:18",
    ].join("\n"),
    first_seen: "2026-12-07T22:46:45.807Z",
    last_seen: "2026-12-07T22:53:26.416Z",
    occurrence_count: 33,
    resolved_at: null,
    regressions: 0,
    returned_at: null,
    tenant_slug: "smartls",
    tenant_name: "SmartLS",
    explanation: "Likely a SAVEPOINT outside BEGIN. Ask Jean Kamga.",
    explanation_by: "claude",
    explanation_at: "2026-12-08T09:00:00Z",
    hours: [{ hour: "2026-12-07T22:00:00Z", occurrences: 33 }],
    orgs: [{ name: "SmartLS", occurrence_count: 33, last_seen: "2026-12-07T22:53:26.416Z" }],
    history: [],
    related: [],
    ...over,
  };
}

const NOW = new Date("2026-12-08T15:04:00Z");

describe("the Fix Brief", () => {
  const text = brief.render([fault()], { now: NOW, people: ["Jean Kamga"] });

  it("tells the chat how to work: CLAUDE.md, already fixed, questions, one PR, the marker, CI, merge, report", () => {
    expect(text).toMatch(/Read `CLAUDE\.md` first/);
    expect(text).toMatch(/Confirm each fault is not already fixed/);
    expect(text).toMatch(/git log origin\/main --since=2026-12-07T22:53:26\.416Z/);
    expect(text).toMatch(/Ask the owner 2 to 4 questions before you build/);
    expect(text).toMatch(/\(Recommended\)/);
    expect(text).toMatch(/ONE pull request for every fault/);
    expect(text).toMatch(/In the PR body AND in a commit message/);
    expect(text).toMatch(/`npm run ci`/);
    expect(text).toMatch(/Never weaken, skip or delete a test/);
    expect(text).toMatch(/`gh pr merge <n> --auto --squash`: main requires all 11 checks/);
    expect(text).toMatch(/never ask anyone to merge a red PR/);
    expect(text).not.toMatch(/drive CI|Merge when CI is green/);
    expect(text).toMatch(/## Do not touch/);
    expect(text).toMatch(/## When you finish/);
    expect(text).toMatch(/cannot reach our servers|assume you cannot/);
  });

  it("carries the evidence a chat with no server access needs", () => {
    expect(text).toContain(`Fixes-Fault: ${ID}`);
    expect(text).toContain("`GET /api/tenant/search`");
    expect(text).toContain("`src/services/search/search.service.js:131`");
    expect(text).toContain("First seen | 07/12/2026 22:46 UTC");
    expect(text).toContain("Last seen | 07/12/2026 22:53 UTC");
    expect(text).toContain("Occurrences | 33");
    expect(text).toContain("07/12/2026 22:00: 33");
    expect(text).toContain("Started on build | `a98f2b66aaaa`");
    expect(text).toContain("- SmartLS: 33 occurrence(s)");
    expect(text).toContain("Earlier AI explanation");
    expect(text).toContain("Never resolved before.");
  });

  it("de-duplicates the stack and folds Node's internals", () => {
    expect(text).toContain("at async atomically (/app/src/shared/db/tx.js:89:14)   (×2)");
    expect(text).toContain("… 1 Node internal frame");
    expect(text).not.toContain("processTicksAndRejections");
  });

  it("is redacted, says so, and keeps the organisation's name", () => {
    for (const leak of ["marie@client.cm", "Marie Ngono", "Paul Biya", "Jean Kamga", "10.0.0.1", "677 12 34 56"]) {
      expect(text).not.toContain(leak);
    }
    expect(text).toMatch(/This brief was redacted/);
    expect(text).toContain("SmartLS");
  });

  it("dates are day-first and nothing a person reads has an em dash", () => {
    expect(text).toMatch(/Made 08\/12\/2026 15:04 UTC/);
    expect(text).not.toMatch(/—/);
  });
});

describe("a fault that came back", () => {
  it("asks why the earlier fix did not hold, and names that fix", () => {
    const text = brief.render(
      [
        fault({
          regressions: 1,
          returned_at: "2026-12-07T22:46:45Z",
          history: [
            {
              resolved_at: "2026-12-05T10:00:00Z",
              resolved_via: "deploy",
              resolved_pr: 721,
              resolved_pr_url: "https://github.com/o/r/pull/721",
              resolved_commit: "abcdef0123456789",
              resolved_release: "25c421d03ec9aaaa",
              reopened_at: "2026-12-07T22:46:45Z",
              reopened_release: "e9854c01762d",
              reopened_how: "occurrence",
            },
          ],
        }),
      ],
      { now: NOW },
    );
    expect(text).toMatch(/One fault CAME BACK/);
    expect(text).toMatch(/find out why it did not hold/);
    expect(text).toMatch(/add a test that fails on main as it is and would have caught the return/);
    expect(text).toContain("Resolved when PR #721 was deployed (https://github.com/o/r/pull/721, commit abcdef012345)");
    expect(text).toContain("Came back 07/12/2026 22:46 UTC on build e9854c01762d");
    // The history's release is the build the fault was last seen on, never the fix's
    // build: the live brief of 08/12 called it "running", which read as the deployed fix.
    expect(text).toContain("commit abcdef012345), last seen on build 25c421d03ec9.");
    expect(text).not.toMatch(/running/);
  });
});

describe("routes (audit 08/12: one outage across thirty routes is one fault with thirty routes)", () => {
  it("lists every route it hit with the count on each, busiest first", () => {
    const text = brief.render(
      [
        fault({
          routes: [
            { route: "GET /api/tenant/invoices/:id", occurrences: 21, last_seen: "2026-12-07T22:53:00Z" },
            { route: "GET /api/tenant/public/site/social", occurrences: 12, last_seen: "2026-12-07T22:50:00Z" },
          ],
        }),
      ],
      { now: NOW },
    );
    expect(text).toMatch(/### Routes it happened on/);
    expect(text).toMatch(/\| `GET \/api\/tenant\/invoices\/:id` \| 21 \| 07\/12\/2026 22:53 UTC \|/);
    expect(text).toMatch(/\| `GET \/api\/tenant\/public\/site\/social` \| 12 \|/);
  });

  it("says so when a fault predates route counting", () => {
    expect(brief.render([fault()], { now: NOW })).toMatch(/No per-route record/);
  });
});

describe("grouping", () => {
  it("asks whether to split many faults across unrelated areas", () => {
    const many = ["a", "b", "c", "d", "e", "f"].map((m, i) =>
      fault({ id: `00000000-0000-4000-8000-00000000000${i}`, module: m }),
    );
    const text = brief.render(many, { now: NOW });
    expect(text).toMatch(/ask him in step 4 whether to split them/);
    expect(text).toMatch(/# Fix Brief: 6 faults/);
    expect(text.match(/Fixes-Fault: 00000000/g)).toHaveLength(6);
  });
});

describe("the download", () => {
  it("names the file so downloads sort", () => {
    expect(brief.fileName(NOW)).toBe("praxis-fix-brief-2026-12-08-15-04.md");
  });

  it("refuses an empty or oversized selection", async () => {
    await expect(brief.build([])).rejects.toMatchObject({ status: 422 });
    const many = Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await expect(brief.build(many)).rejects.toMatchObject({ status: 422 });
  });
});
