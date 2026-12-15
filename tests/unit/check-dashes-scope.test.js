"use strict";

/**
 * DT-12: the dash gate's own scope. Its globs for the document templates and
 * the spreadsheet exports were written `dir/**` + `/*.js`, which a git
 * pathspec reads as "at least one folder below dir", so registry.js and kit.js
 * were never read and em dashes printed on invoices and covering emails while
 * the gate reported clean. This pins that the files the header names are the
 * files it reads.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "../..");
const src = fs.readFileSync(path.join(ROOT, "scripts/check-dashes.js"), "utf8");
const block = /const GLOBS = \[([\s\S]*?)\];/.exec(src)[1];
const GLOBS = [...block.matchAll(/^\s*"([^"]+)",/gm)].map((m) => m[1]);
const covered = new Set(
  execFileSync("git", ["ls-files", ...GLOBS], { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
    .split("\n").filter(Boolean),
);

describe("check:dashes reads what a tenant reads", () => {
  test.each([
    "src/services/documents/templates/registry.js",
    "src/services/documents/templates/kit.js",
    "src/services/documents/templates/letterhead-blocks.js",
    "src/services/spreadsheet/build.js",
  ])("%s is in scope", (file) => {
    expect(covered.has(file)).toBe(true);
  });
});
