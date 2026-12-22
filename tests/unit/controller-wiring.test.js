"use strict";
/**
 * Every function a controller calls on a module it requires exists there.
 *
 * `GET /hr/queries/deadline` was written, documented and tested on its own
 * parts, and answered 500: the controller called `service.deadline`, and the
 * service never exported it (22/12/2026). A screen test mocks the address and a
 * service test calls the function by another door, so neither can see it.
 */
const fs = require("fs");
const path = require("path");

const MODULES = path.resolve(__dirname, "../../src/modules");

function controllers(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return controllers(full);
    return e.name.endsWith(".controller.js") ? [full] : [];
  });
}

/** `name.fn(` calls in the source, for each `const name = require("./…")`. */
function callsOf(file) {
  const source = fs
    .readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  return [...source.matchAll(/const (\w+) = require\("(\.[^"]+)"\);/g)].map(([, name, target]) => ({
    name,
    target: path.resolve(path.dirname(file), target),
    fns: new Set([...source.matchAll(new RegExp(`(?<![\\w.])${name}\\.(\\w+)\\(`, "g"))].map((m) => m[1])),
  }));
}

describe("controllers call functions that exist", () => {
  const files = controllers(MODULES);

  test("the scan sees the controllers", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  test("no controller calls a function its module does not export", () => {
    const missing = [];
    for (const file of files) {
      for (const { name, target, fns } of callsOf(file)) {
        const mod = require(target);
        for (const fn of fns) {
          if (typeof mod[fn] !== "function") missing.push(`${path.relative(MODULES, file)}: ${name}.${fn}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
