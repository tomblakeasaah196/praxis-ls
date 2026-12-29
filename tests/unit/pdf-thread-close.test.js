/**
 * Closing a PDF thread must never take the process with it (pdf-thread.js). A
 * crash of that kind cannot be caught, so each case is a process of its own,
 * and what is asserted is that it lived to say so.
 */
"use strict";

const path = require("path");
const { spawnSync } = require("child_process");
const PDFDocument = require("pdfkit");

const SERVICES = path.join(__dirname, "../../src/services").replace(/\\/g, "/");

/** Runs `use` on a PDF, lets the idle thread close (a minute, made short), and says it is still alive. */
const script = (use) => `
  const real = setTimeout;
  global.setTimeout = (f, ms, ...a) => real(f, ms === 60000 ? 100 : ms, ...a);
  let pdf = Buffer.alloc(0);
  process.stdin.on("data", (d) => { pdf = Buffer.concat([pdf, d]); }).on("end", async () => {
    for (let i = 0; i < 3; i += 1) { ${use}; await new Promise((r) => real(r, 600)); }
    console.log("ALIVE");
    process.exit(0);
  });`;

const pdf = () => new Promise((resolve) => {
  const doc = new PDFDocument();
  const parts = [];
  doc.on("data", (d) => parts.push(d)).on("end", () => resolve(Buffer.concat(parts)));
  doc.text("Article 1").addPage().text("Article 2");
  doc.end();
});

it.each([
  ["the words", `await require("${SERVICES}/pdf-work").wordsIn(pdf)`],
  ["the pictures", `await require("${SERVICES}/pdf-pictures").picturesOf(pdf)`],
])("the process outlives the thread that read %s", async (_what, use) => {
  const out = spawnSync(process.execPath, ["-e", script(use)], { input: await pdf(), encoding: "utf8", timeout: 40000 });
  expect({ said: out.stdout.trim().split("\n").pop(), code: out.status, signal: out.signal }).toEqual({ said: "ALIVE", code: 0, signal: null });
}, 45000);
