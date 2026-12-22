"use strict";
/**
 * Every event name a module writes is one its `<module>.events.js` holds (22/12/2026).
 *
 * `events.NOTE_ADDED` was written in the training service and never defined, so the audit row had no action and
 * the database refused it: "Add" under a training session's notes failed every time. The mocked unit suites could
 * not see it, since a mocked audit accepts `undefined`.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "../../src/modules");

/** Every folder under src/modules that has its own events file. */
function modulesWithEvents(dir = ROOT) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (!e.isDirectory()) return [];
    const full = path.join(dir, e.name);
    const own = fs.readdirSync(full).filter((f) => f.endsWith(".events.js")).map((f) => ({ dir: full, file: path.join(full, f) }));
    return [...own, ...modulesWithEvents(full)];
  });
}

test("a module writes no event name its events file does not hold", () => {
  const found = modulesWithEvents();
  expect(found.length).toBeGreaterThan(20);
  const missing = [];
  for (const { dir, file } of found) {
    const names = require(file);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".js"))) {
      const src = fs.readFileSync(path.join(dir, f), "utf8");
      if (!src.includes(`const events = require("./${path.basename(file, ".js")}")`)) continue;
      for (const [, key] of src.matchAll(/\bevents\.([A-Z][A-Z_]+)\b/g)) {
        if (names[key] === undefined) missing.push(`${path.relative(ROOT, path.join(dir, f))}: events.${key}`);
      }
    }
  }
  expect(missing).toEqual([]);
});
