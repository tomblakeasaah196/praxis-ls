#!/usr/bin/env node
/**
 * The company wall leak check (ACC-10). Invents an organisation with two
 * companies, signs in as people on each side, walks the whole app and fails if
 * anything names, counts or gives away somebody behind the wall, or if the wall
 * takes something from people that is theirs. How and why: doc/COMPANY_WALL_CHECK.md
 *
 *   npm run check:wall                      everything, wall on
 *   npm run check:wall -- --group pages     one of: pages, changes, same (the CI jobs)
 *   npm run check:wall -- --part read-a,ai  some parts
 *   npm run check:wall -- --wall off        what is exposed today; a list, never a failure
 *   npm run check:wall -- --reuse --rebuild build it anew, and keep it
 *   npm run check:wall -- --reuse           keep the invented organisation, and use the one kept last time
 *
 * It makes and drops databases of its own (tenant_wallcheck*), so it runs only
 * against a Postgres on this machine, and empties the Redis databases 1 to 4.
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1] === undefined || args[i + 1].startsWith("--") ? true : args[i + 1];
};
const say = (s = "") => process.stdout.write(`${s}\n`);
const { NOT_OPENED } = require("./exceptions");
const KEPT = process.env.WALL_TMP || path.join(os.tmpdir(), "praxis-wall-check");
const RESULTS = path.join(KEPT, "results");

/** Only a throw-away server: this drops databases and empties Redis. */
function refuseARealServer(env) {
  const here = /^(localhost|127\.0\.0\.1|::1)$/;
  const why = [];
  for (const k of ["DB_HOST", "TENANT_DB_HOST_DEFAULT"]) if (!here.test(env[k] || "")) why.push(`${k} must be this machine (it is "${env[k] || "not set"}")`);
  const redis = /^redis:\/\/(?:[^@/]*@)?([^:/]+)/.exec(env.REDIS_URL || "");
  if (!redis || !here.test(redis[1])) why.push("REDIS_URL must name a Redis on this machine");
  if (env.NODE_ENV === "production") why.push("NODE_ENV must not be production");
  if (why.length) throw new Error(`wall check refuses to run: ${why.join("; ")}.`);
}

/* ------------------------------------------------------------- one part, in its own process -- */

async function child(what) {
  const app = require("./app");
  app.prepare();
  const [kind, name] = what.split(":");
  if (kind === "base") { await require("./databases").ensureBase(); return; }
  if (kind === "build") { await require("./stage").buildWorld(name); return; }
  const { PARTS } = require("./parts");
  const at = Date.now();
  let out;
  try { out = await PARTS[name].run({ wall: option("wall", "on") !== "off" }); } finally { await require("./databases").dropCopies(); }
  fs.writeFileSync(path.join(RESULTS, `${name}.json`), JSON.stringify({ part: name, seconds: Math.round((Date.now() - at) / 1000), ...out }, null, 1));
}

function start(what, slot, extra = []) {
  const url = new URL(process.env.REDIS_URL);
  url.pathname = `/${1 + slot}`;
  const p = spawn(process.execPath, ["--no-deprecation", __filename, "--child", what, ...extra], {
    cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PRAXIS_SKIP_DOTENV: "1", NODE_ENV: "test", LOG_LEVEL: "silent", REDIS_URL: String(url) },
  });
  let said = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { said = (said + d).slice(-4000); });
  return new Promise((resolve) => { p.on("exit", (code) => resolve({ what, code, said })); });
}

/** Run a list, `atOnce` at a time, each with a Redis database of its own. */
async function runAll(list, atOnce, extra, done = () => {}) {
  const waiting = [...list];
  await Promise.all(Array.from({ length: atOnce }, async (_, slot) => {
    while (waiting.length) done(await start(waiting.shift(), slot, extra));
  }));
}

/* ------------------------------------------------------------------------------ the report -- */

/** One line per page and kind, however many readers met it. */
function gather(results, accepted) {
  const found = new Map();
  for (const r of results) {
    for (const f of r.findings) {
      const kind = String(f.kind);
      const key = `${f.route}\n${kind.replace(/[\d.]+/g, "#")}`;
      const e = found.get(key) || { route: f.route, kind, readers: new Set(), parts: new Set(), near: f.near, times: 0 };
      e.readers.add(f.reader); e.parts.add(r.part); e.times += 1;
      found.set(key, e);
    }
  }
  const all = [...found.values()].map((e) => ({ ...e, readers: [...e.readers], parts: [...e.parts] }));
  const reason = (e) => accepted.find((a) => a.route.test(e.route) && (!a.kind || a.kind.test(e.kind)) && (!a.near || a.near.test(e.near || "")));
  return { failures: all.filter((e) => !reason(e)), accepted: all.filter(reason).map((e) => ({ ...e, why: reason(e).why })), unused: accepted.filter((a) => !all.some((e) => reason(e) === a)) };
}

function report({ results, crashed, off, accepted, notTried, seconds }) {
  const g = gather(results, off ? [] : accepted);
  say();
  say(off ? "THE COMPANY WALL IS OFF: this is what is exposed" : "COMPANY WALL LEAK CHECK");
  for (const r of results) {
    say(`  ${r.part.padEnd(18)} ${String(r.seconds).padStart(4)} s   ${Object.entries(r.counted).map(([k, v]) => `${v} ${k}`).join(", ")}${r.findings.length ? `   FOUND ${r.findings.length}` : ""}`);
  }
  if (g.failures.length) {
    say();
    say(`${g.failures.length} ${off ? "places name, count or give away people of the other company" : "FAILURES"}`);
    for (const f of g.failures) say(`  ${f.route}\n      ${f.kind}\n      seen by ${f.readers.join(", ")} (${f.parts.join(", ")})${f.near ? `\n      ${String(f.near).replace(/\s+/g, " ").slice(0, 220)}` : ""}`);
  }
  if (g.accepted.length) {
    say();
    say(`${g.accepted.length} accepted, each with its reason (scripts/wall/exceptions.js)`);
    for (const f of g.accepted) say(`  ${f.route}: ${f.kind}\n      ${f.why}`);
  }
  say();
  say("Not tried, and why");
  for (const list of Object.values(notTried)) for (const x of list) say(`  ${String(x.count)} ${x.of}: ${x.what}\n      ${x.why}`);
  const shut = [...new Map(results.flatMap((r) => r.unopened || []).map((u) => [u.route, u])).values()];
  if (shut.length) {
    const why = (u) => NOT_OPENED.find((x) => x.path.test(u.route)).why;
    say();
    say(`${shut.length} addresses no invented record opens, so only their refusal was judged`);
    for (const reason of new Set(shut.map(why))) {
      const list = shut.filter((u) => why(u) === reason);
      say(`  ${list.length}: ${reason}`);
      for (const u of list) say(`      ${u.route}  (${u.status}${u.said ? `: ${u.said}` : ""})`);
    }
  }
  const notes = results.flatMap((r) => r.notes.map((n) => `${r.part}: ${n}`));
  if (notes.length) { say(); say("Worth knowing"); for (const n of notes) say(`  ${n}`); }
  for (const c of crashed) { say(); say(`PART ${c.what} DID NOT FINISH, so it proved nothing:\n${c.said}`); }
  say();
  say(`${results.length} parts in ${seconds} s. ${crashed.length} did not finish, ${g.failures.length} ${off ? "exposed" : "failures"}, ${g.accepted.length} accepted.`);
  return g;
}

/** The exceptions with how many addresses or jobs each one covers, so none is silent. */
function countNotTried() {
  const { NOT_TRIED } = require("./parts");
  const { listRoutes, tenantRoutes } = require("./routes");
  const all = tenantRoutes(listRoutes());
  const count = (list, of, routes) => list.map((x) => ({ of, count: x.path ? routes.filter((r) => x.path.test(r.path)).length : "", what: String(x.path || x.name).replace(/^\/\^?|\$?\/$/g, "").replace(/\\\//g, "/"), why: x.why }));
  return {
    pages: count(NOT_TRIED.NOT_A_COLLEAGUE, "pages asked but not judged", all.filter((r) => r.method === "GET")),
    changes: count(NOT_TRIED.NOT_WRITTEN, "changes not tried", all.filter((r) => r.method !== "GET")),
    jobs: count(NOT_TRIED.JOBS_NOT_RUN, "background jobs not run", []),
  };
}

async function main() {
  const at = Date.now();
  refuseARealServer(process.env);
  const { PARTS } = require("./parts");
  const { ACCEPTED } = require("./exceptions");
  const off = option("wall", "on") === "off";
  const wanted = String(option("part", "") || "").split(",").filter(Boolean);
  const group = option("group", null);
  for (const w of wanted) if (!PARTS[w]) throw new Error(`no part "${w}": ${Object.keys(PARTS).join(", ")}`);
  if (group && !Object.values(PARTS).some((p) => p.group === group)) throw new Error(`no group "${group}"`);
  const names = Object.keys(PARTS).filter((n) => (!wanted.length || wanted.includes(n)) && (!group || PARTS[n].group === group) && !(off && PARTS[n].needsWall));
  const atOnce = Math.max(1, Math.min(4, Number(option("at-once", process.env.WALL_PARTS_AT_ONCE || 1))));
  fs.rmSync(RESULTS, { recursive: true, force: true });
  fs.mkdirSync(RESULTS, { recursive: true });

  const crashed = [];
  const done = (r) => { if (r.code !== 0) crashed.push(r); say(`  ${r.what} ${r.code === 0 ? "done" : "FAILED"} (${Math.round((Date.now() - at) / 1000)} s)`); };
  const worlds = [...new Set(names.map((n) => PARTS[n].world || "both"))].filter((w) => option("rebuild", false) || !(option("reuse", false) && fs.existsSync(path.join(KEPT, "worlds", `${w === "both" ? "both" : `plus-${w}`}.v8`))));
  say(`Inventing the organisation (${worlds.join(", ") || "kept from last time"}), then ${names.length} parts, ${atOnce} at once`);
  if (worlds.length) {
    await runAll(["base"], 1, [], done);
    if (!crashed.length) await runAll(worlds.map((w) => `build:${w}`), atOnce, [], done);
  }
  if (!crashed.length) await runAll(names.map((n) => `part:${n}`), atOnce, ["--wall", off ? "off" : "on"], done);

  const results = names.map((n) => path.join(RESULTS, `${n}.json`)).filter((f) => fs.existsSync(f)).map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  const g = report({ results, crashed, off, accepted: ACCEPTED, notTried: countNotTried(), seconds: Math.round((Date.now() - at) / 1000) });
  fs.writeFileSync(path.join(KEPT, off ? "report-wall-off.json" : "report.json"), JSON.stringify({ failures: g.failures, accepted: g.accepted, results: results.map(({ findings, ...r }) => ({ ...r, found: findings.length })) }, null, 1));
  if (!option("reuse", false)) {
    require("./app").prepare();
    const { dropCopies, dbNameOf } = require("./databases");
    const { BASE_SLUG } = require("./settings");
    await dropCopies(["both", "only-a", "plus-a", "only-b", "plus-b"].map((w) => ({ slug: `${BASE_SLUG}-${w}`, dbName: dbNameOf(`${BASE_SLUG}-${w}`) })));
  }
  return crashed.length || (!off && g.failures.length) ? 1 : 0;
}

if (require.main === module) {
  const what = option("child", null);
  (what ? child(what).then(() => 0) : main()).then((code) => process.exit(code), (err) => { process.stderr.write(`${err.stack || err}\n`); process.exit(1); });
}

module.exports = { gather, refuseARealServer, runAll };
