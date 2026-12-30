"use strict";
/**
 * The company wall (ACC-09): work done for nobody says that it is the system.
 *
 * With the wall on, a connection nobody was named on finds no person at all.
 * A page that forgets breaks where somebody sees it (company-wall-viewers). A
 * job that forgets finds nobody, says it is done, and the alert or the email is
 * simply never sent. So the runner names the system for every job, and whatever
 * opens a tenant's data outside it is listed here.
 */
const fs = require("fs");
const path = require("path");
const { parse } = require("@babel/parser");

const mockRuns = new Map();
jest.mock("bullmq", () => ({
  ...jest.requireActual("bullmq"),
  Worker: jest.fn(function worker(name, run) { mockRuns.set(name, run); this.on = () => this; this.close = async () => {}; }),
}));
jest.mock("../../src/config/redis", () => ({
  ...jest.requireActual("../../src/config/redis"),
  createConnection: () => ({ on() { return this; } }),
}));

const requestContext = require("../../src/config/request-context");
const { SYSTEM, ambientViewer } = require("../../src/shared/db/viewer");
const { PROCESSORS, startWorkers } = require("../../src/jobs/workers");
const { runHere } = require("../../src/jobs/run-here");

const SRC = path.join(__dirname, "..", "..", "src");
const SOMEBODY = "11111111-1111-4111-8111-111111111111";

describe("a job in the runner", () => {
  beforeAll(() => startWorkers());

  test("every queue has its runner", () => {
    expect(PROCESSORS.length).toBeGreaterThan(80);
    expect([...mockRuns.keys()].sort()).toEqual(PROCESSORS.map((p) => p.name).sort());
  });

  test.each(PROCESSORS.map((p) => [p.name, p]))("%s reads as the system, whoever set it off", async (name, entry) => {
    const seen = [];
    const own = entry.handler;
    entry.handler = async () => { seen.push(ambientViewer()); };
    try {
      const run = mockRuns.get(name);
      const job = (data) => ({ id: "1", name: "wall", data, opts: {} });
      await run(job({}));
      await run(job({ tenantMeta: { slug: "demo" } }));
      await run(job({ __ctx: { tenant: "demo", user_id: SOMEBODY, viewer: SOMEBODY } }));
    } finally {
      entry.handler = own;
    }
    expect(seen).toEqual([SYSTEM, SYSTEM, SYSTEM]);
  });
});

describe("a job run in a request because the queue is down", () => {
  test("reads as the system, keeps the rest of the request, and gives the reader back", async () => {
    await requestContext.run({ viewer: SOMEBODY, tenant: "demo" }, async () => {
      const told = await runHere(async ({ data }) => [ambientViewer(), requestContext.getTenant(), data], { a: 1 });
      expect(told).toEqual([SYSTEM, "demo", { a: 1 }]);
      expect(ambientViewer()).toBe(SOMEBODY);
    });
  });

  test("a job that throws at once is a refusal its caller can catch", async () => {
    await expect(runHere(() => { throw new Error("no"); }, {})).rejects.toThrow("no");
  });
});

describe("outside the runner", () => {
  const files = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".js")) files.push(p);
  });
  walk(SRC);

  /** Every call in a file, with the calls it sits in. */
  function calls(file) {
    const out = [];
    const visit = (n, inside) => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) { n.forEach((x) => visit(x, inside)); return; }
      const next = n.type === "CallExpression" ? [n, ...inside] : inside;
      if (n.type === "CallExpression") out.push({ call: n, inside });
      for (const k of Object.keys(n)) visit(n[k], next);
    };
    visit(parse(fs.readFileSync(file, "utf8"), { sourceType: "script" }).program, []);
    return out;
  }
  const nameOf = (call) => (call.callee.type === "Identifier" ? call.callee.name : (call.callee.property || {}).name);
  const rel = (f) => path.relative(SRC, f).split(path.sep).join("/");
  const holding = (word) => files.filter((f) => fs.readFileSync(f, "utf8").includes(word));

  test("whatever opens a tenant's data says who reads", () => {
    // If a new place fails here: say `{ viewer: SYSTEM }` for work done for nobody,
    // `{ viewer: userId }` for one person. Only then, if it must read as whoever
    // is asking on this request, list it with the reason.
    const AS_THE_REQUEST = {
      "modules/master/client_application/client_application.service.js": "writes on the application it has just saved, for the same reader",
      "modules/vault/document_signature/signed_paper.service.js": "files the paper that this reader has just signed",
    };
    const unnamed = new Set();
    for (const f of holding("withTenantConnection")) {
      if (rel(f).startsWith("jobs/handlers/")) continue; // the runner has named the system
      for (const { call } of calls(f)) {
        if (nameOf(call) !== "withTenantConnection") continue;
        const said = call.arguments[3];
        const names = said && (said.type !== "ObjectExpression" || said.properties.some((p) => p.key && p.key.name === "viewer"));
        if (!names) unnamed.add(rel(f));
      }
    }
    expect([...unnamed].sort()).toEqual(Object.keys(AS_THE_REQUEST).sort());
  });

  test("a job called without the runner goes through runHere", () => {
    const direct = [];
    let through = 0;
    for (const f of holding("jobs/handlers/")) {
      if (rel(f).startsWith("jobs/")) continue;
      for (const { call, inside } of calls(f)) {
        const what = call.arguments[0] && call.arguments[0].value;
        if (nameOf(call) !== "require" || !/jobs\/handlers\//.test(String(what))) continue;
        // Borrows its `spreadDelay`, a sum on a clock; it runs nothing.
        if (rel(f).endsWith("smartcomm.diagnostics.service.js") && /comms-call-record-sweep-scheduler$/.test(what)) continue;
        if (inside[0] && nameOf(inside[0]) === "runHere") through += 1;
        else direct.push(`${rel(f)}: ${what}`);
      }
    }
    expect(direct).toEqual([]);
    expect(through).toBe(4);
  });
});
