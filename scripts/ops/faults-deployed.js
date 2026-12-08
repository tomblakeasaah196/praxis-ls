#!/usr/bin/env node
/**
 * Close the faults a deploy fixed (owner, 8 Dec 2026).
 *
 * scripts/deploy.sh runs this once the new build is live, inside the api
 * container, and pipes it every commit between the build it replaced and the
 * new one:
 *
 *   git log --format='%H%x1f%s%x1f%b%x1e' PREVIOUS..NEW \
 *     | docker compose exec -T -e FAULTS_GITHUB_TOKEN api \
 *         node scripts/ops/faults-deployed.js --repo=owner/name
 *
 * Every `Fixes-Fault: <error_id>` line in those commits, or in the body of a
 * PR they name (`(#123)` at the end of a squash commit's subject), marks that
 * fault Resolved by the PR. See src/services/platform/fault-resolve.service.js.
 *
 * The PR bodies are read from GitHub when it answers (the token is optional
 * while the repository is public). When it does not, the commit messages are
 * still read, which is why a fixing PR carries the line in a commit too.
 *
 * Best effort: deploy.sh carries on whatever this exits with. Exit 0 when it
 * ran, 1 when the database could not be reached.
 */
"use strict";

const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

// The deploy log reads this script's lines; stdout, not console.log (no-console).
const say = (line) => process.stdout.write(`${line}\n`);

const GITHUB_TIMEOUT_MS = 10_000;

function arg(name) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

function readStdin() {
  return new Promise((resolve, reject) => {
    if (process.stdin.isTTY) return resolve("");
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

/** The body of each PR, where GitHub answers. Never throws. */
async function prBodies(repo, numbers, token) {
  const out = {};
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return out;
  for (const n of numbers) {
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/pulls/${n}`, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "praxis-ls-deploy",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
      });
      if (!res.ok) {
        say(`   PR #${n}: GitHub answered ${res.status}; its commit messages are still read`);
        continue;
      }
      const pr = await res.json();
      out[n] = typeof pr.body === "string" ? pr.body : "";
    } catch (err) {
      say(`   PR #${n}: GitHub did not answer (${err.name}); its commit messages are still read`);
    }
  }
  return out;
}

async function main() {
  const faults = require("../../src/services/platform/fault-resolve.service");
  const repo = arg("repo");
  const commits = faults.parseGitLog(await readStdin());
  const prs = [...new Set(commits.map((c) => c.pr).filter(Boolean))];
  say(`   ${commits.length} commit(s), ${prs.length} pull request(s) in this deploy`);
  if (!commits.length) return 0;

  const bodies = await prBodies(repo, prs, process.env.FAULTS_GITHUB_TOKEN || "");
  const fixes = faults.fixesIn(commits, bodies, { repo });
  if (!fixes.length) {
    say("   no Fixes-Fault lines: nothing to close");
    return 0;
  }

  const db = require("../../src/services/platform/db");
  try {
    for (const f of fixes) {
      say(`   ${f.error_id} is named by ${f.pr ? `PR #${f.pr}` : `commit ${f.commit.slice(0, 8)}`}`);
    }
    const closed = await faults.resolveByDeploy(fixes);
    for (const c of closed) say(`   resolved ${c.id} (${c.tenant_slug || "platform"}) by PR #${c.pr || "?"}`);
    say(`   ${closed.length} fault(s) resolved; an id not listed was not found or a deploy had already resolved it`);
    return 0;
  } catch (err) {
    say(`   ! could not close the faults: ${err.message}`);
    return 1;
  } finally {
    if (typeof db.close === "function") {
      await db.close().catch((err) => say(`   (closing the database pool: ${err.message})`));
    }
  }
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      say(`   ! ${err.message}`);
      process.exit(1);
    });
}

module.exports = { prBodies, main };
