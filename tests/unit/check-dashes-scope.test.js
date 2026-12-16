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

/*
 * MBX-06: three dashes a tenant read while the gate reported clean. One sat
 * between a closing tag and an expression on a JSX line, one in a server
 * error's message (the API returns it, the screen shows it as the toast), and
 * one was a bare " — " joining a signature picture's text.
 */
describe("check:dashes reads what it missed (MBX-06)", () => {
  const gate = require("../../scripts/check-dashes.js");

  test("JSX text between a closing tag and an expression", () => {
    expect(gate.literals("  <span aria-hidden>🛠</span> How to fix this — {guide.title}")).toEqual(["How to fix this —"]);
  });

  test("an AppError's message, on the line after the call opens", () => {
    const src = "throw new AppError(\n  \"SMTP_REJECTED\",\n  `It will not be retried — a 5xx refusal`,\n  422,\n);";
    expect(gate.appErrorMessages(src)).toEqual([{ line: 1, text: "It will not be retried — a 5xx refusal" }]);
  });

  test("a comment that names an AppError is not one", () => {
    expect(gate.appErrorMessages("/* scans for `new AppError(\"X\", \"a — b\")` */\nconst x = 1;")).toEqual([]);
  });

  test("a line comment after blank lines keeps the line count, so @dash:keep lands on its line", () => {
    const code = "const a = 1;\n\n\n  // a note\nthrow new AppError(\"X\", \"a — b\");\n";
    expect(gate.appErrorMessages(code)).toEqual([{ line: 5, text: "a — b" }]);
  });

  test("the signature renderers are in scope", () => {
    expect(covered.has("src/modules/mail/signature/signature.html.js")).toBe(true);
  });
});
