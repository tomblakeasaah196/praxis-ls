"use strict";
/**
 * The caller decides if a call is recorded, and nobody refuses (owner,
 * 29/12/2026; G0 of doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md). The old
 * second answer button is named nowhere: not in the app, not on the server, not in
 * a document. A sentence left behind would promise a choice that no longer exists.
 *
 * Not read: the Help Center (doc/manual), which is corrected after its pause of
 * 04/01/2027, and the migrations, which say what was true on their day.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "../..");
const PLACES = ["src", "packages/shared", "client/src", "client/public", "platform-console/src", "public-web/src", "doc", "tests"];
const SKIP = new Set(["node_modules", "dist", "manual", "coverage"]);
const TEXT = /\.(js|mjs|cjs|ts|tsx|json|md|html|css)$/;
const THE_OLD_CHOICE = /answer(ed|s|ing)?[ _-]?without[ _-]?(the[ _-])?recording|r[ée]pondre sans enregistr/i;

function* files(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* files(p); }
    else if (e.isFile() && TEXT.test(e.name) && p !== __filename) yield p;
  }
}

test("nothing names the second answer button any more", () => {
  const read = [];
  const named = [];
  for (const place of PLACES) {
    for (const f of files(path.join(ROOT, place))) {
      read.push(f);
      if (THE_OLD_CHOICE.test(fs.readFileSync(f, "utf8"))) named.push(path.relative(ROOT, f).replace(/\\/g, "/"));
    }
  }
  // The reading itself works: thousands of files, the call screens among them.
  expect(read.some((f) => f.endsWith("incoming-ring.tsx"))).toBe(true);
  expect(THE_OLD_CHOICE.test("Answer Without Recording")).toBe(true);
  expect(named).toEqual([]);
});
