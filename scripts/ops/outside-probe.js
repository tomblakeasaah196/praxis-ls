#!/usr/bin/env node
"use strict";
/**
 * The GitHub probe (doc/OPS_PLATFORM_PLAN.md PR 2, "Outside watching"), run by
 * .github/workflows/uptime.yaml every 10 minutes from GitHub's own machines.
 *
 * The outside watcher on the ops server checks the main server every minute.
 * Nothing on the ops server can say the ops server is down, so this checks
 * BOTH machines from a third place. It does not see the watcher PROCESS
 * (nothing on the ops server is public yet): Docker's health check marks a
 * stopped watcher unhealthy, and PR 3 adds the outside check of it.
 *
 *   App, Monitoring, Organisation      the main server, by its public names;
 *   Databases, Admin Console,          Monitoring is /api/health/monitor, which
 *   Main Server                        fails when the worker inside stops;
 *                                      Organisation Databases is
 *                                      /api/health/tenants, which fails when any
 *                                      organisation cannot get a connection
 *   Ops Server                         its SSH port answers; the address comes
 *                                      from the OPS_SERVER_HOST secret, so it
 *                                      is not in this public repository and the
 *                                      run log masks it
 *
 * THE REPOSITORY IS PUBLIC, so its issues and run logs are too. They say only
 * what is down, by its public name, and when: no address, no error text, no
 * organisation. Everything else is in the ops server watcher's private email.
 *
 * It tells people through a GitHub issue, labelled
 * `uptime`, one per thing that is down: opening the issue emails the owner,
 * a comment at most once a day says it is still down (owner, 8 Dec 2026:
 * every comment emails the owner, so hourly ones flooded the inbox), and closing it with a
 * comment is the All Clear. A failed check is tried once more after 30 seconds
 * before it counts, so one slow answer does not open an issue.
 *
 *   node scripts/ops/outside-probe.js           check, print, and (with GITHUB_TOKEN) file issues
 *   node scripts/ops/outside-probe.js --dry     check and print only
 */
const { checkHttp, checkTcp } = require("../../ops/monitoring/watcher/watcher");

/** `shown` is the only name that appears in public: a hostname that is public anyway, or a plain word. */
function targets(env = process.env) {
  const list = [
    { key: "app", name: "App", shown: "praxisls.com", kind: "http", url: "https://praxisls.com/api/health/ready" },
    // A 404 is a failure: it was accepted only until the route shipped (03/12/2026).
    { key: "monitor", name: "Monitoring", shown: "praxisls.com monitoring", kind: "http", url: "https://praxisls.com/api/health/monitor" },
    // Every organisation can reach its own database (incident 2026-12-07: one
    // could not for 20 minutes while the app answered ready). The answer is a
    // count, never a name, so nothing private reaches the public issue.
    { key: "tenants", name: "Organisation Databases", shown: "praxisls.com organisations", kind: "http", url: "https://praxisls.com/api/health/tenants" },
    { key: "admin", name: "Admin Console", shown: "admin.praxisls.com", kind: "http", url: "https://admin.praxisls.com/" },
    // The machine itself, by a name that always points straight at it. Since
    // the cutover of 4 Dec 2026, praxisls.com and *.praxisls.com go through
    // Cloudflare's proxy, which carries web traffic only: SSH to praxisls.com
    // never answers, so checking it there opened "Down: Main Server" while
    // the server was fine. main-server.praxisls.com is DNS only (never
    // proxied, never moved by a switch), the same name the backup and
    // standby agents use.
    { key: "server", name: "Main Server", shown: "the main server", kind: "tcp", host: "main-server.praxisls.com", port: 22, expect: "SSH-" },
  ];
  if (env.OPS_SERVER_HOST) {
    list.push({ key: "ops", name: "Ops Server", shown: "the ops server", kind: "tcp", host: env.OPS_SERVER_HOST, port: 22, expect: "SSH-" });
    // The checker's check (PR 3): the ops server's watch service answers 204
    // while its outside watcher is still writing every minute, 503 when the
    // watcher has stopped. Plain HTTP by address on purpose: it needs no
    // certificate and no DNS, so it says the same before and after the move.
    list.push({ key: "ops-watch", name: "Ops Watcher", shown: "the ops server's watcher", kind: "http", url: `http://${env.OPS_SERVER_HOST}/watch/health`, status: 204 });
    // The standby agent itself (audit 08/12, Infra 4): 503 when it has
    // stopped checking in, which it cannot email about. A 200 means it is
    // checking and has found something, which it emails itself.
    list.push({ key: "standby", name: "Standby Agent", shown: "the standby agent on the ops server", kind: "http", url: `http://${env.OPS_SERVER_HOST}/watch/standby`, status: 204, alsoOk: [200] });
  }
  return list;
}

const RETRY_MS = 30_000;
/** What it did, for the run log. A command line tool, so stdout is its output. */
const say = (line) => process.stdout.write(`${line}\n`);
// One "still down" comment a day at most; five minutes short so a run that
// starts a little early does not slip it a whole run.
const REPEAT_MS = 24 * 60 * 60_000 - 5 * 60_000;
const LABEL = "uptime";

const titleOf = (t) => `Down: ${t.name}`;
const check = (t) => (t.kind === "tcp" ? checkTcp(t) : checkHttp(t));

async function probe(list = targets(), { retryMs = RETRY_MS } = {}) {
  const first = await Promise.all(list.map(check));
  const failed = list.filter((_, i) => !first[i].ok);
  if (failed.length && retryMs) await new Promise((r) => setTimeout(r, retryMs));
  return Promise.all(
    list.map(async (t, i) => {
      if (first[i].ok) return { target: t, ...first[i] };
      const again = await check(t);
      return { target: t, ...again, first: first[i].detail };
    }),
  );
}

/**
 * What to do with one target's issue. Pure, for the tests.
 * @param {{ok: boolean}} result
 * @param {null|{created_at: string, last_comment_at?: string|null}} issue  the open issue, if any
 * @returns {"open"|"comment"|"close"|null}
 */
function decide(result, issue, now = Date.now()) {
  if (!result.ok && !issue) return "open";
  if (!result.ok && issue) {
    const last = new Date(issue.last_comment_at || issue.created_at).getTime();
    return now - last >= REPEAT_MS ? "comment" : null;
  }
  if (result.ok && issue) return "close";
  return null;
}

/** A UTC minute, the only time format that reads the same to everyone. */
const stamp = (now = Date.now()) => `${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** The public words for each step. Pure, for the tests: no detail can leak in. */
function publicText(t, what, { now = Date.now(), downSince = null, notify = "" } = {}) {
  const tail = notify ? `\n\n${notify}` : "";
  if (what === "open") return `${t.name} (${t.shown}) was not answering at ${stamp(now)}, checked from GitHub.${tail}`;
  if (what === "comment") return `Still not answering at ${stamp(now)}.`;
  const mins = downSince ? Math.max(1, Math.round((now - new Date(downSince).getTime()) / 60_000)) : null;
  return `All clear: answering again at ${stamp(now)}${mins ? `, about ${mins} minutes after this issue opened` : ""}.${tail}`;
}

async function gh(path, { method = "GET", body } = {}) {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "praxis-outside-probe",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`GitHub said ${res.status} to ${method} ${path}`);
  return res.status === 204 ? null : res.json();
}

async function fileIssues(results) {
  const open = await gh(`/issues?state=open&labels=${LABEL}&per_page=100`);
  const notify = process.env.PROBE_NOTIFY || "";
  for (const r of results) {
    const t = r.target;
    const issue = open.find((i) => i.title === titleOf(t)) || null;
    let lastComment = null;
    if (issue && issue.comments) {
      const comments = await gh(`/issues/${issue.number}/comments?per_page=100`);
      lastComment = comments.length ? comments[comments.length - 1].created_at : null;
    }
    const what = decide(r, issue && { created_at: issue.created_at, last_comment_at: lastComment });
    if (what === "open") {
      await gh("/issues", {
        method: "POST",
        body: {
          title: titleOf(t),
          labels: [LABEL],
          body: publicText(t, "open", { notify }),
        },
      });
      say(`opened: ${titleOf(t)}`);
    } else if (what === "comment") {
      await gh(`/issues/${issue.number}/comments`, { method: "POST", body: { body: publicText(t, "comment") } });
      say(`still down: ${titleOf(t)}`);
    } else if (what === "close") {
      await gh(`/issues/${issue.number}/comments`, { method: "POST", body: { body: publicText(t, "close", { downSince: issue.created_at, notify }) } });
      await gh(`/issues/${issue.number}`, { method: "PATCH", body: { state: "closed", state_reason: "completed" } });
      say(`all clear: ${titleOf(t)}`);
    }
  }
}

async function main() {
  const results = await probe();
  for (const r of results) say(`${r.ok ? "UP  " : "DOWN"} ${r.target.name}`);
  if (!process.env.OPS_SERVER_HOST) say("(the ops server is not checked: no OPS_SERVER_HOST secret)");
  if (process.argv.includes("--dry") || !process.env.GITHUB_TOKEN) return;
  await fileIssues(results);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { targets, decide, probe, titleOf, publicText };
