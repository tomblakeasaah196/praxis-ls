"use strict";
/**
 * Test Calls measures what a call does only while it calls the shared code the
 * way a call does. CALL-01 (11/12/2026): LIVE run fbcec780 failed three steps
 * because the test had drifted from the call path while every unit test stayed
 * green, each one against a mock that accepted any arguments:
 *
 *   step 7  `iceConfigFor` without the relay and secret #696 made inputs (500)
 *   step 8  `storage.put(key, buffer, type)` for `put(buffer, { key, contentType })` (400)
 *   step 3  the signal to a room the call's worker events do not use, and a
 *           screen that dropped it (race)
 *
 * These read the SOURCE, so a future drift fails here whatever a mock accepts.
 */

const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "..", "src");
const read = (rel) => fs.readFileSync(path.join(SRC, rel), "utf8");
const DIAG = read("modules/smartcomm/smartcomm.diagnostics.service.js");
const CALLS = read("modules/smartcomm/smartcomm.call.service.js");
const PIPELINE = read("modules/smartcomm/smartcomm.call.pipeline.service.js");

const re0 = /\b(?:storage|store)\.put\(\s*([^,()]+(?:\([^()]*\))?)\s*,\s*([^\s])[\s\S]*/;

function sourceFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules") sourceFiles(p, out);
    } else if (e.name.endsWith(".js")) {
      out.push(p);
    }
  }
  return out;
}

describe("the storage contract: put(buffer, { key, contentType })", () => {
  test("every storage put in the backend passes the bytes first and an options object second", () => {
    const bad = [];
    let seen = 0;
    for (const file of sourceFiles(SRC)) {
      if (file.endsWith(path.join("services", "storage.service.js"))) continue;
      const text = fs.readFileSync(file, "utf8");
      if (!/require\([^)]*storage\.service["']\)/.test(text)) continue;
      // `storage.put(` / `store.put(`: the argument list up to its first comma,
      // then what follows must open the options object.
      const re = /\b(?:storage|store)\.put\(\s*([^,()]+(?:\([^()]*\))?)\s*,\s*([^\s])/g;
      let m;
      while ((m = re.exec(text))) {
        const first = m[1].trim();
        seen += 1;
        if (m[2] !== "{") {
          const line = text.slice(0, m.index).split("\n").length;
          bad.push(`${path.relative(SRC, file)}:${line} put(${first}, ${m[2]}…`);
        }
      }
    }
    expect(bad).toEqual([]);
    // The scan is reading real calls (support, mail, vault, pipeline…).
    expect(seen).toBeGreaterThan(15);
    // And it would have caught CALL-01's step 8.
    expect("storage.put(key, file.buffer, sniff.mediaType)".replace(re0, "$2")).toBe("f");
  });

  test("Test Calls stores a part exactly as a call's part is stored", () => {
    expect(PIPELINE).toMatch(/storage\.put\(file\.buffer, \{ key, contentType: sniffed\.mediaType \}\)/);
    expect(DIAG).toMatch(/storage\.put\(file\.buffer, \{ key, contentType: sniff\.mediaType \}\)/);
  });
});

describe("the relay: one function mints every credential", () => {
  test("Test Calls never builds an ICE config itself; it uses the calls' iceForToken", () => {
    expect(DIAG).not.toMatch(/iceConfigFor\(/);
    expect(DIAG).toMatch(/smartcomm\.call\.service"\)\.iceForToken\(/);
  });

  test("a call's credential goes through the same iceForToken, which alone resolves the relay and its secret", () => {
    expect(CALLS).toMatch(/return iceForToken\(\{ token, ttlSeconds: credentialTtl\(call\), relayOnly \}\)/);
    const calls = CALLS.match(/iceConfigFor\(/g) || [];
    expect(calls).toHaveLength(1);
    const body = CALLS.slice(CALLS.indexOf("async function iceForToken("));
    expect(body.slice(0, body.indexOf("\n}\n"))).toMatch(/runtime-config\.service"\)\.turn\(\)[\s\S]*activeSecret\(\)[\s\S]*iceConfigFor\(\{ token, ttlSeconds, relayOnly, relay, secret \}\)/);
  });
});

describe("live signals: the worker reaches the screen the way a call's worker events do", () => {
  test("step 3 publishes to the comms room, like the pipeline worker's call events", () => {
    expect(PIPELINE).toMatch(/realtime\.publishToCommsUser\(/);
    const job = DIAG.slice(DIAG.indexOf("async function roundtripJob("));
    expect(job.slice(0, job.indexOf("\n}\n"))).toMatch(/realtime\.publishToCommsUser\(meta\.slug, userId, EVENT,/);
  });

  test("the screen holds an early signal until it knows its run", () => {
    const screen = fs.readFileSync(path.join(__dirname, "..", "..", "client", "src", "features", "comms", "call", "test-calls.tsx"), "utf8");
    // expect() before the start request, bind() once its answer is in.
    expect(screen.indexOf("inbox.expect()")).toBeGreaterThan(-1);
    expect(screen.indexOf("inbox.expect()")).toBeLessThan(screen.indexOf("await startDiagRun("));
    expect(screen.indexOf("inbox.bind(started.run_id)")).toBeGreaterThan(screen.indexOf("await startDiagRun("));
  });
});
