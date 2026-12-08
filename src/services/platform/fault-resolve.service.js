/**
 * Faults close themselves (owner's decision, 8 Dec 2026): on the deploy that
 * ships their fix, or after 3 quiet days. A new occurrence reopens either as
 * Came Back, exactly as a fault closed by hand (error-store.js's upsert).
 *
 * ── ON DEPLOY ───────────────────────────────────────────────────────────────
 *
 * A pull request that fixes a fault says so with one line per fault, in its
 * body and in a commit message:
 *
 *     Fixes-Fault: 3f2c9a64-1d0e-4c55-9a8b-2b7e01f4c0aa
 *
 * scripts/deploy.sh, once the new build is live, hands scripts/ops/
 * faults-deployed.js every commit between the build it replaced and the new
 * one (`git log` on the server, whose squash commits carry the PR's commit
 * messages) and, where it can reach GitHub, the body of each PR those commits
 * name. Every fault named is marked Resolved by that PR. So is the same fault
 * in another organisation (same signature): the fix is in the code, not in one
 * organisation's data.
 *
 * Only a deploy resolves. A merge does not: the fix is not running until the
 * build that contains it is.
 *
 * ── QUIET ───────────────────────────────────────────────────────────────────
 *
 * Any open fault with no occurrence for 3 days closes as "Resolved: no new
 * occurrence for 3 days" (error-maintenance's "quiet" job, hourly). If it
 * fires again it comes back, counted, so closing it costs nothing true.
 */
"use strict";

const _db = require("./db");

const write = (t, p) => (_db.opsQuery || _db.query)(t, p);

/** Days without an occurrence after which an open fault closes itself. */
const QUIET_DAYS = 3;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * The fault ids a text says it fixes. One `Fixes-Fault:` per line, at the
 * start of the line after any list bullet or quote, case-insensitive; several
 * ids on one line (comma or space separated) are all taken. Anything else is
 * ignored, so a sentence that MENTIONS the marker in passing (`the
 * Fixes-Fault: line`) names nothing.
 * @param {string} text
 * @returns {string[]} lower-case ids, de-duplicated, in order of appearance
 */
function parseMarkers(text) {
  const out = [];
  const line = new RegExp(`^[\\s>*+-]*(?:\`)?fixes-fault(?:\`)?\\s*:\\s*(.+)$`, "i");
  const id = new RegExp(UUID, "gi");
  for (const raw of String(text || "").split(/\r?\n/)) {
    const m = line.exec(raw);
    if (!m) continue;
    for (const found of m[1].match(id) || []) {
      const v = found.toLowerCase();
      if (!out.includes(v)) out.push(v);
    }
  }
  return out;
}

/** Separators of the `git log` format deploy.sh asks for: unit and record. */
const US = "\x1f";
const RS = "\x1e";
/** The `--format` deploy.sh passes, kept here so the two cannot drift. */
const GIT_LOG_FORMAT = "%H%x1f%s%x1f%b%x1e";

/**
 * Parse `git log --format=%H%x1f%s%x1f%b%x1e`. A squash merge's subject ends
 * in `(#123)`, which names its PR.
 * @returns {Array<{sha: string, subject: string, body: string, pr: number|null}>}
 */
function parseGitLog(text) {
  const out = [];
  for (const record of String(text || "").split(RS)) {
    const parts = record.replace(/^\s+/, "").split(US);
    if (parts.length < 2 || !/^[0-9a-f]{7,40}$/i.test(parts[0])) continue;
    const [sha, subject, ...rest] = parts;
    const pr = /\(#(\d+)\)\s*$/.exec(subject);
    out.push({ sha, subject, body: rest.join(US), pr: pr ? Number(pr[1]) : null });
  }
  return out;
}

/**
 * Which fault each commit and PR fixes. A fault named twice (in the PR body
 * and its commit) is one fix; the first commit that names it wins, which in
 * `git log` order is the newest, so the PR that last touched it is the one
 * shown.
 * @param {Array<{sha: string, subject: string, body: string, pr: number|null}>} commits
 * @param {Record<number, string>} prBodies  PR number → body, where GitHub answered
 * @param {{ repo?: string }} opts  "owner/name", to build the PR link
 * @returns {Array<{error_id: string, pr: number|null, pr_url: string|null, commit: string}>}
 */
function fixesIn(commits, prBodies = {}, { repo } = {}) {
  const seen = new Map();
  for (const c of commits) {
    const ids = parseMarkers(`${c.body}\n${c.pr && prBodies[c.pr] ? prBodies[c.pr] : ""}`);
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.set(id, {
        error_id: id,
        pr: c.pr,
        pr_url: c.pr && repo ? `https://github.com/${repo}/pull/${c.pr}` : null,
        commit: c.sha,
      });
    }
  }
  return [...seen.values()];
}

/**
 * Mark the faults a deploy fixed as Resolved by their PR. A fault already
 * closed (quiet, or by hand) takes the PR too, since that is the fix; one an
 * earlier deploy closed keeps its first PR. Faults with the same
 * signature in other organisations close with it.
 * @param {Array<{error_id: string, pr: number|null, pr_url: string|null, commit: string}>} fixes
 * @returns {Promise<Array<{id: string, signature: string, tenant_slug: string|null, pr: number|null}>>}
 */
async function resolveByDeploy(fixes) {
  const closed = [];
  for (const f of fixes) {
    const { rows } = await write(
      `WITH named AS (
         SELECT signature FROM platform.error_event WHERE error_id = $1::uuid
       )
       UPDATE platform.error_event e
          SET resolved_at     = COALESCE(e.resolved_at, now()),
              resolved_via    = 'deploy',
              resolved_by     = NULL,
              resolved_pr     = $2::int,
              resolved_pr_url = $3,
              resolved_commit = $4
         FROM named
        WHERE e.signature = named.signature
          AND (e.resolved_at IS NULL OR e.resolved_via IS DISTINCT FROM 'deploy')
       RETURNING e.error_id AS id, e.signature,
                 (SELECT slug FROM platform.tenant t WHERE t.tenant_id = e.tenant_id) AS tenant_slug,
                 e.resolved_pr AS pr`,
      [f.error_id, f.pr, f.pr_url, f.commit],
    );
    closed.push(...rows);
  }
  return closed;
}

/**
 * Close every open fault that has not happened for `days` days.
 * @returns {Promise<{closed: number}>}
 */
async function sweepQuiet({ days = QUIET_DAYS } = {}) {
  const { rowCount } = await write(
    `UPDATE platform.error_event
        SET resolved_at = now(),
            resolved_via = 'quiet',
            resolved_by = NULL,
            resolved_pr = NULL,
            resolved_pr_url = NULL,
            resolved_commit = NULL
      WHERE resolved_at IS NULL
        AND last_seen < now() - make_interval(days => $1::int)`,
    [days],
  );
  return { closed: rowCount || 0 };
}

/** How a person reads the way a fault was closed (console, brief). */
function resolutionText(r) {
  if (!r || !r.resolved_at) return null;
  if (r.resolved_via === "quiet") return `Resolved: no new occurrence for ${QUIET_DAYS} days`;
  if (r.resolved_via === "service") return "Resolved: the service answered again (service-health)";
  if (r.resolved_via === "deploy") {
    const pr = r.resolved_pr ? `PR #${r.resolved_pr}` : "a fix";
    const commit = r.resolved_commit ? ` (commit ${String(r.resolved_commit).slice(0, 8)})` : "";
    return `Resolved by ${pr}${commit} when it was deployed`;
  }
  return r.resolved_by_name ? `Resolved by hand by ${r.resolved_by_name}` : "Resolved by hand";
}

module.exports = {
  QUIET_DAYS,
  GIT_LOG_FORMAT,
  parseMarkers,
  parseGitLog,
  fixesIn,
  resolveByDeploy,
  sweepQuiet,
  resolutionText,
};
