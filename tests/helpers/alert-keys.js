"use strict";

/**
 * Every event key the server may turn into an alert, read from the source.
 *
 * An alert is a call that ends in notify() or notifyMany(), directly or through
 * a module's own `tell...` helper. Emitting an event is not one: `emitEvent`
 * writes the log, and the log becomes an alert only through the NOTIFIABLE list.
 * So each `eventTypeKey:` in src is taken with the call it sits in, and the ones
 * inside emitEvent (or a query) are left out.
 *
 * What it cannot resolve it returns too (`unresolved`), so the test that uses it
 * fails on a new spelling instead of silently covering less.
 */

const fs = require("node:fs");
const path = require("node:path");

const SRC = path.join(__dirname, "../../src");

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.name.endsWith(".js")) out.push(full);
  }
  return out;
}

/** Comments out, lengths kept, so an index still points at the same place. */
const blank = (s) => s.replace(/[^\n]/g, " ");
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p) => p + blank(m.slice(p.length)));

/** The name in front of the bracket this position sits in: "emitEvent", "notify", "tell". */
function callAt(src, at) {
  let depth = 0;
  for (let i = at; i >= 0; i -= 1) {
    const c = src[i];
    if (c === ")") depth += 1;
    else if (c === "(") {
      if (depth) { depth -= 1; continue; }
      const m = /([\w$.]+)\s*$/.exec(src.slice(Math.max(0, i - 80), i));
      return m ? m[1].split(".").pop() : "";
    }
  }
  return "";
}

/** `events` and `EVENTS` in this file, as the values they hold. */
function constants(file, src) {
  const held = {};
  for (const m of src.matchAll(/const (\w*[eE][vV][eE][nN][tT][sS]?) = require\("(\.[^"]+)"\)/g)) held[m[1]] = require(path.resolve(path.dirname(file), m[2]));
  for (const m of src.matchAll(/const (\w*EVENTS?\w*) = (\{[^}]*\}|"[^"]*")/g)) {
    try { held[m[1]] = new Function(`return (${m[2]})`)(); } catch { /* not a plain literal */ }
  }
  return held;
}

/**
 * Calls that carry an event key and never write to a person: the event log and
 * the audit, the approval chains (`start`, and `recordSteps`, which reads who
 * signed), a row that is bell only (`insertForUser`), and
 * the alerts Praxis's own operators get (`raise`, src/services/platform).
 */
const NOT_AN_ALERT = new Set([
  "emitEvent", "emit", "audit", "query", "insertOne", "onEvent", "enqueue", "start", "recordSteps", "insertForUser", "insertForUsers", "push", "raise", "track",
]);

/** @returns {{ keys: Map<string, Set<string>>, unresolved: string[] }} */
function alertKeys() {
  const keys = new Map();
  const unresolved = [];
  const add = (key, where) => { if (!keys.has(key)) keys.set(key, new Set()); keys.get(key).add(where); };
  for (const file of walk(SRC)) {
    const raw = fs.readFileSync(file, "utf8");
    if (!/notif|linked-events|tell/i.test(raw)) continue;
    // Praxis's own operators read those; a tenant's people read the rest.
    if (/services[\\/]platform[\\/]/.test(file) && !/notification\.service/.test(raw)) continue;
    const src = strip(raw);
    // Forward slashes on Windows too: the test names files the way git does.
    const where = path.relative(path.join(SRC, ".."), file).split(path.sep).join("/");
    const held = constants(file, src);
    for (const m of src.matchAll(/\b(?:eventTypeKey|event):\s*([^,}\n]+)/g)) {
      const call = callAt(src, m.index);
      if (NOT_AN_ALERT.has(call)) continue;
      for (const part of m[1].split(/[?:]/).map((s) => s.trim()).filter(Boolean)) {
        const literal = /^"([a-z0-9_]+(?:\.[a-z0-9_]+)+)"$/.exec(part);
        if (literal) { add(literal[1], where); continue; }
        const ref = /^([A-Za-z_]\w*)(?:\.(\w+))?$/.exec(part);
        if (ref && held[ref[1]] !== undefined) {
          const v = ref[2] ? held[ref[1]][ref[2]] : held[ref[1]];
          if (typeof v === "string") { add(v, where); continue; }
        }
        unresolved.push(`${where}: ${part}`);
      }
    }
  }
  return { keys, unresolved };
}

module.exports = { alertKeys, walk, SRC };
