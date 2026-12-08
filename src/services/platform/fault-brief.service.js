/**
 * Download Fix Brief (Monitoring › Faults, owner's decision of 8 Dec 2026).
 *
 * The owner ticks one or more faults and gets ONE Markdown file to upload to a
 * Claude Code chat: on his PC, or at claude.ai/code with the repository picked.
 * A chat in the cloud can read the code and use GitHub, but it cannot reach our
 * servers, database or logs. So the file carries every piece of evidence the
 * platform holds about each fault, and the instructions for what to do with it.
 *
 * ── WHAT LEAVES THE BUILDING ────────────────────────────────────────────────
 *
 * This file goes to a third party, like the AI explain prompt, so it is built
 * from the same scrubbed store and redacted again on the way out (`redact`):
 * secrets, tokens, passwords, email addresses, phone numbers, the values a
 * database echoes in "Key (...)=(...)", personal-name fields and the names of
 * the platform's own staff. Organisation names stay: which organisation it
 * happened to is evidence. The brief says it was redacted.
 *
 * ── THE ONE LINE THAT CLOSES A FAULT ────────────────────────────────────────
 *
 * The chat is told to write `Fixes-Fault: <error_id>` in the PR body and a
 * commit. fault-resolve.service.js reads it on the deploy that ships the fix.
 */
"use strict";

const db = require("./db");
const { AppError } = require("../../utils/errors");
const faultResolve = require("./fault-resolve.service");

const REPOSITORY = "tomblakeasaah196/praxis-ls";
/** More than this many, or spread over more areas, and splitting is asked. */
const ONE_PR_MAX = 5;
const MAX_FAULTS = 20;
const MAX_STACK_LINES = 40;
const MAX_HOURS = 72;
/** Routes listed per fault, busiest first (platform.error_route). */
const MAX_ROUTES = 30;

/* ── Redaction ──────────────────────────────────────────────────────────── */

const PERSON_KEYS = [
  "full_name", "first_name", "last_name", "middle_name", "display_name", "employee_name",
  "contact_name", "customer_name", "user_name", "username", "person", "name",
].join("|");
const PERSON_KEY = new RegExp(`^(${PERSON_KEYS})$`, "i");
const PERSON_RE = new RegExp(
  `\\b(${PERSON_KEYS})(["']?\\s*[:=]\\s*)(["']?)([^"',;&})\\]\\n]{1,80})`,
  "gi",
);
/** Postgres echoes the offending values: `Key (email)=(marie@x.cm)`. */
const PG_KEY_RE = /\b(Key \([^)]*\)=)\((?:[^()]|\([^()]*\))*\)/g;
/** Context keys that only ever hold something about a person. */
const DROP_KEYS = /^(ip|ip_address|remote_addr|x_forwarded_for|email|phone|mobile|whatsapp|address|cookie|cookies|headers|body)$/i;

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A redactor for one brief: `people` are names known to the platform (its
 * staff), replaced wherever they appear.
 */
function makeRedactor(people = []) {
  // Loaded here, not at require time: the scrubber reads the logger's key list
  // when it loads, and suites that mock the logger load this file through the
  // errors routes without ever building a brief.
  const { scrub, scrubObject } = require("../../shared/observability/scrub");
  const names = [...new Set(people.map((p) => String(p || "").trim()).filter((p) => p.length >= 4))]
    .sort((a, b) => b.length - a.length);
  const namesRe = names.length ? new RegExp(`\\b(?:${names.map(escapeRe).join("|")})\\b`, "gi") : null;

  function redact(value) {
    if (typeof value !== "string" || !value) return value;
    let out = scrub(value);
    out = out.replace(PG_KEY_RE, "$1(<value>)");
    out = out.replace(PERSON_RE, (m, key, sep, quote, v) => (/^<[a-z-]+>$/i.test(v) ? m : `${key}${sep}${quote}<person>`));
    if (namesRe) out = out.replace(namesRe, "<person>");
    return out;
  }

  function redactObject(obj, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 4) return obj;
    if (Array.isArray(obj)) return obj.map((v) => (typeof v === "string" ? redact(v) : redactObject(v, depth + 1)));
    const out = {};
    for (const [k, v] of Object.entries(scrubObject(obj))) {
      if (DROP_KEYS.test(k)) continue;
      if (PERSON_KEY.test(k) && typeof v === "string" && v) out[k] = "<person>";
      else if (typeof v === "string") out[k] = redact(v);
      else if (v && typeof v === "object") out[k] = redactObject(v, depth + 1);
      else out[k] = v;
    }
    return out;
  }

  return { redact, redactObject };
}

/* ── Formatting ─────────────────────────────────────────────────────────── */

const pad = (n) => String(n).padStart(2, "0");

/** dd/mm/yyyy HH:mm UTC: day-first, like everything a person reads here. */
function when(v) {
  if (!v) return "unknown";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "unknown";
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

/** For a `git log --since`, which wants an unambiguous machine date. */
function machineTime(v) {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function short(sha) {
  return sha ? String(sha).slice(0, 12) : "unknown";
}

/** A table cell: one line, pipes escaped. */
function cell(v) {
  return String(v === null || v === undefined || v === "" ? "unknown" : v).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
}

/**
 * The stack as text a reader can follow: identical lines once (with how many
 * times they repeated), Node's own internals folded to one line, capped.
 */
function dedupeStack(row, redact) {
  let lines;
  const frames = Array.isArray(row.stack_trace) ? row.stack_trace : [];
  if (frames.length) {
    lines = frames.map((f) => `at ${f.function || "?"} (${f.file || "?"}:${f.line || "?"}${f.column ? `:${f.column}` : ""})`);
  } else if (row.raw_stack) {
    lines = String(row.raw_stack).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    // The first line of a raw stack is the message, already printed above.
    if (lines.length && !/^at\s/.test(lines[0])) lines.shift();
  } else {
    return null;
  }
  const out = [];
  const seen = new Map();
  let internals = 0;
  const flushInternals = () => {
    if (internals) out.push(`… ${internals} Node internal frame${internals === 1 ? "" : "s"}`);
    internals = 0;
  };
  for (const raw of lines) {
    const line = redact(raw);
    if (/\(node:internal|\(internal\/|node:internal\//.test(line)) {
      internals += 1;
      continue;
    }
    flushInternals();
    if (seen.has(line)) {
      seen.set(line, seen.get(line) + 1);
      continue;
    }
    seen.set(line, 1);
    out.push(line);
  }
  flushInternals();
  const shown = out.slice(0, MAX_STACK_LINES).map((l) => (seen.get(l) > 1 ? `${l}   (×${seen.get(l)})` : l));
  if (out.length > MAX_STACK_LINES) shown.push(`… ${out.length - MAX_STACK_LINES} more line(s)`);
  return shown.join("\n");
}

/** A fence that the content cannot close. */
function fence(text, lang = "") {
  const longest = Math.max(2, ...(String(text).match(/`+/g) || []).map((m) => m.length));
  const f = "`".repeat(longest + 1);
  return `${f}${lang}\n${text}\n${f}`;
}

/* ── Gathering ──────────────────────────────────────────────────────────── */

const FAULT_SQL = `
  SELECT e.error_id AS id, e.signature, e.level, e.origin, e.message, e.name, e.module, e.route,
         e.file_path, e.line_number, e.release, e.first_release, e.env, e.context,
         e.stack_trace, e.raw_stack, e.first_seen, e.last_seen, e.occurrence_count,
         e.resolved_at, e.resolved_via, e.resolved_pr, e.resolved_pr_url, e.resolved_commit,
         u.full_name AS resolved_by_name,
         e.regressions, e.returned_at, e.spiked_at,
         t.slug AS tenant_slug, t.display_name AS tenant_name,
         x.explanation, x.generated_by AS explanation_by, x.created_at AS explanation_at
    FROM platform.error_event e
    LEFT JOIN platform.tenant t        ON t.tenant_id = e.tenant_id
    LEFT JOIN platform.platform_user u ON u.platform_user_id = e.resolved_by
    LEFT JOIN platform.error_explanation x ON x.signature = e.signature
   WHERE e.error_id = ANY($1::uuid[])`;

/** Name|message|top frame: the parts error-reporter's fingerprint joins. */
function signatureParts(sig) {
  const s = String(sig || "");
  const first = s.indexOf("|");
  const last = s.lastIndexOf("|");
  if (first < 0 || last <= first) return { name: s, message: "", frame: "" };
  return { name: s.slice(0, first), message: s.slice(first + 1, last), frame: s.slice(last + 1) };
}

async function gather(ids) {
  const { rows } = await db.query(FAULT_SQL, [ids]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) throw new AppError("NOT_FOUND", `Fault not found: ${missing.join(", ")}`, 404);

  const faults = [];
  for (const id of ids) {
    const row = byId.get(id);
    const parts = signatureParts(row.signature);

    const [hours, orgs, history, related, routes] = await Promise.all([
      db.query(
        `SELECT hour, occurrences FROM platform.error_hour
          WHERE error_id = $1 AND occurrences > 0 ORDER BY hour DESC LIMIT $2`,
        [id, MAX_HOURS],
      ),
      db.query(
        `SELECT COALESCE(t.display_name, t.slug) AS name, e.occurrence_count, e.last_seen
           FROM platform.error_event e JOIN platform.tenant t ON t.tenant_id = e.tenant_id
          WHERE e.signature = $1 ORDER BY e.occurrence_count DESC`,
        [row.signature],
      ),
      db.query(
        `SELECT r.resolved_at, r.resolved_via, r.resolved_pr, r.resolved_pr_url, r.resolved_commit,
                r.resolved_release, r.reopened_at, r.reopened_release, r.reopened_how,
                u.full_name AS resolved_by_name
           FROM platform.error_resolution r
           LEFT JOIN platform.platform_user u ON u.platform_user_id = r.resolved_by
          WHERE r.error_id = $1 ORDER BY r.resolved_at DESC LIMIT 20`,
        [id],
      ),
      // The same signature family: the same error from the same place with a
      // different message, the same message from another place, or the same
      // file and line. The same signature in another organisation is not
      // "related", it is this fault, and is listed under Organisations.
      db.query(
        `SELECT e.error_id AS id, e.level, e.message, e.route, e.file_path, e.line_number,
                e.occurrence_count, e.last_seen, e.resolved_at, t.slug AS tenant_slug
           FROM platform.error_event e
           LEFT JOIN platform.tenant t ON t.tenant_id = e.tenant_id
          WHERE e.signature <> $1
            AND (
              (split_part(e.signature, '|', 1) = $2 AND $4 <> ''
                 AND reverse(split_part(reverse(e.signature), '|', 1)) = $4)
              OR (split_part(e.signature, '|', 1) = $2 AND $3 <> ''
                 AND position($3 in e.signature) > 0)
              OR ($5::text IS NOT NULL AND e.file_path = $5 AND e.line_number IS NOT DISTINCT FROM $6::int)
            )
          ORDER BY e.last_seen DESC
          LIMIT 10`,
        [row.signature, parts.name, parts.message, parts.frame, row.file_path, row.line_number],
      ),
      // Every route it hit and the count on each (0138), so one outage across
      // thirty routes reads as one fault with thirty routes.
      db.query(
        `SELECT route, occurrences, last_seen FROM platform.error_route
          WHERE error_id = $1 ORDER BY occurrences DESC, last_seen DESC LIMIT $2`,
        [id, MAX_ROUTES],
      ),
    ]);

    faults.push({
      ...row,
      hours: hours.rows,
      orgs: orgs.rows,
      history: history.rows,
      related: related.rows,
      routes: routes.rows,
    });
  }
  return faults;
}

async function staffNames() {
  const { rows } = await db.query("SELECT full_name FROM platform.platform_user WHERE full_name IS NOT NULL");
  return rows.map((r) => r.full_name);
}

/* ── Rendering ──────────────────────────────────────────────────────────── */

function historyLines(f, redact) {
  const out = [];
  for (const h of f.history) {
    const how =
      h.resolved_via === "deploy"
        ? `Resolved when ${h.resolved_pr ? `PR #${h.resolved_pr}` : "a fix"} was deployed` +
          `${h.resolved_pr_url || h.resolved_commit ? ` (${[h.resolved_pr_url, h.resolved_commit ? `commit ${short(h.resolved_commit)}` : null].filter(Boolean).join(", ")})` : ""}`
        : faultResolve.resolutionText(h) || "Resolved";
    // resolved_release is the build the fault was LAST SEEN on (the trigger copies
    // error_event.release), not the build that fixed it: a deploy names its commit above.
    const rel = h.resolved_release ? `, last seen on build ${short(h.resolved_release)}` : "";
    const back = h.reopened_at
      ? ` Came back ${when(h.reopened_at)}${h.reopened_release ? ` on build ${short(h.reopened_release)}` : ""}${h.reopened_how === "hand" ? " (reopened by hand)" : ""}.`
      : "";
    out.push(redact(`- ${when(h.resolved_at)}: ${how}${rel}.${back}`));
  }
  return out;
}

function renderFault(f, n, { redact, redactObject }) {
  const firstLine = redact(String(f.message || "").split(/\r?\n/)[0]).slice(0, 140);
  const cameBack = Number(f.regressions || 0) > 0 || Boolean(f.returned_at);
  const status = f.resolved_at
    ? redact(faultResolve.resolutionText(f))
    : cameBack
      ? `Open. CAME BACK ${f.regressions > 1 ? `${f.regressions} times` : "once"} after being resolved, last on ${when(f.returned_at)}`
      : "Open";
  const where = f.file_path ? `${f.file_path}${f.line_number ? `:${f.line_number}` : ""}` : "unknown";

  const lines = [
    `## Fault ${n}: ${firstLine}`,
    "",
    `Close line for the PR: \`Fixes-Fault: ${f.id}\``,
    "",
    "| | |",
    "| --- | --- |",
    `| Fault id | \`${f.id}\` |`,
    `| Level | ${cell(f.level)} (${cell(f.origin)}) |`,
    `| Status | ${cell(status)} |`,
    `| Route | ${f.route ? `\`${cell(redact(f.route))}\`` : "none (not a request)"} |`,
    `| Module | ${cell(f.module)} |`,
    `| Where it threw | \`${cell(where)}\` |`,
    `| Error name | ${cell(f.name)} |`,
    `| First seen | ${when(f.first_seen)} |`,
    `| Last seen | ${when(f.last_seen)} |`,
    `| Occurrences | ${Number(f.occurrence_count || 0).toLocaleString("en-GB")} |`,
    `| Started on build | ${f.first_release ? `\`${short(f.first_release)}\`` : "unknown"} |`,
    `| Last seen on build | ${f.release ? `\`${short(f.release)}\`` : "unknown"} |`,
    `| Environment | ${cell(f.env)} |`,
    `| Signature | \`${cell(redact(f.signature)).slice(0, 300)}\` |`,
    "",
    "### Message",
    "",
    fence(redact(String(f.message || ""))),
    "",
    "### Stack trace (de-duplicated)",
    "",
    fence(dedupeStack(f, redact) || "No stack was recorded."),
    "",
  ];

  lines.push("### Organisations affected", "");
  if (f.orgs.length) {
    for (const o of f.orgs) {
      lines.push(`- ${o.name}: ${Number(o.occurrence_count).toLocaleString("en-GB")} occurrence(s), last ${when(o.last_seen)}`);
    }
  } else {
    lines.push("- None: platform-wide (it happened outside any organisation).");
  }
  lines.push("");

  lines.push("### Routes it happened on", "");
  if (f.routes && f.routes.length) {
    lines.push("| Route | Occurrences | Last seen |", "| --- | --- | --- |");
    for (const r of f.routes) {
      lines.push(`| \`${cell(redact(r.route))}\` | ${Number(r.occurrences).toLocaleString("en-GB")} | ${when(r.last_seen)} |`);
    }
    if (f.routes.length === MAX_ROUTES) lines.push("", `(The ${MAX_ROUTES} busiest routes; others are not listed.)`);
  } else {
    lines.push("No per-route record (recorded before routes were counted): the Route above is the latest one.");
  }
  lines.push("");

  lines.push("### Occurrences by hour (UTC, newest first)", "");
  if (f.hours.length) {
    lines.push(
      f.hours.map((h) => `${when(h.hour).replace(":00 UTC", ":00")}: ${h.occurrences}`).join("  \n"),
    );
    if (f.hours.length === MAX_HOURS) lines.push("", `(The ${MAX_HOURS} most recent hours with an occurrence; older ones are not listed.)`);
  } else {
    lines.push("No hourly record (older than 30 days, or recorded before hourly counts began).");
  }
  lines.push("");

  lines.push("### History: resolved and came back", "");
  const hist = historyLines(f, redact);
  if (hist.length) lines.push(...hist);
  else if (cameBack) lines.push(`- Resolved before the history was kept, and came back ${f.regressions > 1 ? `${f.regressions} times` : "once"} (last ${when(f.returned_at)}). The earlier fix is not recorded: search the git log for this message.`);
  else lines.push("- Never resolved before.");
  lines.push("");

  if (f.related.length) {
    lines.push("### Related faults (same signature family)", "");
    for (const r of f.related) {
      const rWhere = r.file_path ? ` at \`${r.file_path}${r.line_number ? `:${r.line_number}` : ""}\`` : "";
      lines.push(
        `- \`${r.id}\` ${r.level}, ${redact(String(r.message || "").split(/\r?\n/)[0]).slice(0, 120)}${rWhere}` +
          `${r.route ? `, ${redact(r.route)}` : ""}, ${r.occurrence_count}×, last ${when(r.last_seen)}` +
          `${r.tenant_slug ? `, ${r.tenant_slug}` : ""}${r.resolved_at ? ", resolved" : ", open"}`,
      );
    }
    lines.push("", "Fix a related fault only if it is the same cause; then give it its own `Fixes-Fault:` line.", "");
  }

  const ctx = redactObject(f.context && typeof f.context === "object" ? f.context : {});
  if (ctx && Object.keys(ctx).length) {
    lines.push("### Context of the last occurrence", "", fence(JSON.stringify(ctx, null, 2), "json"), "");
  }

  if (f.explanation) {
    lines.push(
      `### Earlier AI explanation (${cell(f.explanation_by)}, ${when(f.explanation_at)})`,
      "",
      "Written by a model from the same evidence. A lead, not a finding: check it against the code.",
      "",
      ...redact(String(f.explanation)).split(/\r?\n/).map((l) => `> ${l}`),
      "",
    );
  }
  return lines.join("\n");
}

/**
 * The whole brief. Pure, so it is tested without a database.
 * @param {object[]} faults  gathered rows
 * @param {{ now?: Date, people?: string[] }} opts
 */
function render(faults, { now = new Date(), people = [] } = {}) {
  const r = makeRedactor(people);
  const n = faults.length;
  const areas = [...new Set(faults.map((f) => f.module || f.route || f.file_path || "unknown"))];
  const split = n > ONE_PR_MAX || areas.length > 3;
  const cameBack = faults.filter((f) => Number(f.regressions || 0) > 0 || f.returned_at);
  const oldestLast = faults.map((f) => machineTime(f.last_seen)).filter(Boolean).sort()[0];

  const groupingStep = split
    ? `5. **Grouping.** The owner's default is ONE pull request for every fault in this brief. These ${n} faults touch ${areas.length} different areas (${areas.slice(0, 6).map((a) => `\`${a}\``).join(", ")}), so ask him in step 4 whether to split them, recommending one PR per cause so a risky change cannot hold back a safe one.`
    : "5. **Grouping.** ONE pull request for every fault in this brief: the owner's choice. If you find while working that two of them are unrelated and one fix is risky, ask before splitting.";

  const out = [
    `# Fix Brief: ${n} fault${n === 1 ? "" : "s"} from Praxis LS`,
    "",
    `Made ${when(now)} by the admin console (Monitoring, Faults) for a Claude Code chat working in the repository \`${REPOSITORY}\`.`,
    "",
    "## What you can and cannot reach",
    "",
    "You can read the code and use GitHub. You may not be able to reach our servers, database or logs: assume you cannot. Everything the platform knows about each fault is in this file, so work from it and from the code, and do not ask the owner for logs.",
    "",
    "**This brief was redacted** before it left the console: secrets, tokens, passwords, email addresses, phone numbers, values a database echoed back, personal names and our staff's names are replaced by `<token>`, `<email>`, `<person>` and the like. Organisation names are kept. A placeholder is not a bug in the error.",
    "",
    "## Who you are working for",
    "",
    "The owner is not technical. He reads plain English, not code. He decides; you do the work and explain it so he can.",
    "",
    "## How to work",
    "",
    "1. **Read `CLAUDE.md` first, all of it.** Its rules are CI's gates, and `doc/FRONTEND_GUIDE.md` if you touch a screen.",
    `2. **Confirm each fault is not already fixed.** Each was last seen at the time in its table. Search main since then (\`git log origin/main --since=${oldestLast || "<last seen>"}\`, adjusted per fault), and read the code at "Where it threw" and every frame of ours in its stack, as it is on main today. If main already contains a fix made after the fault's last occurrence, say so, name the commit, and stop for that fault: it closes itself after 3 days without an occurrence.`,
    cameBack.length
      ? `3. **${cameBack.length === 1 ? "One fault" : `${cameBack.length} faults`} CAME BACK** (${cameBack.map((f) => `Fault ${faults.indexOf(f) + 1}`).join(", ")}). It was fixed once and the fix did not hold. Before writing a new fix, read the earlier one (its PR is under History), find out why it did not hold, and say so. Then add a test that fails on main as it is and would have caught the return.`
      : "3. **A fault that came back** has a History entry: none of these has. If you find one did come back (an earlier fix in git), find out why that fix did not hold before writing a new one, and add a test that would have caught the return.",
    "4. **Ask the owner 2 to 4 questions before you build**, in ONE AskUserQuestion call: plain English, no code words, the recommended option first and marked (Recommended). Ask only what changes what you build: what a person should see or be told, whether a behaviour is wanted, what to do with data a fault already damaged. Then build without stopping.",
    groupingStep,
    "6. **Name what you fix.** In the PR body AND in a commit message, one line per fault you fixed, exactly as given under each fault: `Fixes-Fault: <fault id>`. That line is how a fault closes itself when the deploy that ships the fix goes live; a fault without it stays open. Name only faults you fixed.",
    "7. **Prove it.** A regression test per fault that fails without your change and passes with it (run it both ways). Then `npm run ci` from the repository root and the whole backend jest suite, until green. Never weaken, skip or delete a test, and never add an escape hatch to turn a gate green. The PR title starts with a Conventional Commits prefix.",
    "8. **Open the PR and queue it** with `gh pr merge <n> --auto --squash`: main requires all 11 checks, so GitHub merges it only when every check is green. Fix any check that fails, and never ask anyone to merge a red PR. If your permission check refuses the command, ask the owner: \"May I queue it to merge itself once CI is green?\", and run it on his yes.",
    "9. **Report** as below.",
    "",
    "## Do not touch",
    "",
    "- Anything the faults below do not need: no tidy-ups, renames or upgrades on the side.",
    "- The faults' records: do not resolve them by hand or ask anyone to. The deploy closes them from your `Fixes-Fault:` lines.",
    "- Generated files (`doc/API_REFERENCE.md`, `doc/ERROR_CODES.md`): regenerate with `node scripts/generate-api-docs.js`, never edit by hand.",
    "",
    "## When you finish",
    "",
    "Tell the owner in plain words, fault by fault: what was wrong, what you changed, and how you proved it (the test, and that CI passed). Then the PR link and whether it is merged or queued to merge, any fault you found already fixed (and by which commit), anything you could not do and why, and anything a person will now see differently (a renamed button, a moved control), since the Help Center must name every control exactly as the screen does.",
    "",
    "---",
    "",
    `# The faults (${n})`,
    "",
    "| # | Fault id | Level | Route | Occurrences | Last seen | Status |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...faults.map((f, i) =>
      `| ${i + 1} | \`${f.id}\` | ${cell(f.level)} | ${f.route ? `\`${cell(r.redact(f.route))}\`` : "none"} | ${f.occurrence_count} | ${when(f.last_seen)} | ${f.resolved_at ? "resolved" : Number(f.regressions || 0) > 0 || f.returned_at ? "open, came back" : "open"} |`,
    ),
    "",
    ...faults.map((f, i) => renderFault(f, i + 1, r)),
  ];
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

/**
 * Build the brief for these fault ids, in the order given.
 * @returns {Promise<{ text: string, count: number }>}
 */
async function build(ids, { now = new Date() } = {}) {
  const unique = [...new Set((ids || []).map((s) => String(s).toLowerCase()))];
  if (!unique.length) throw new AppError("VALIDATION_ERROR", "Pick at least one fault", 422);
  if (unique.length > MAX_FAULTS) throw new AppError("VALIDATION_ERROR", `At most ${MAX_FAULTS} faults in one brief`, 422);
  const [faults, people] = await Promise.all([gather(unique), staffNames()]);
  return { text: render(faults, { now, people }), count: faults.length, signatures: faults.map((f) => f.signature) };
}

/** `praxis-fix-brief-<day>-<time>.md`. ISO in a filename, so downloads sort. */
function fileName(now = new Date()) {
  // @date-format:filename an ISO day in a filename, so downloads sort
  const stamp = now.toISOString().slice(0, 16).replace(/[:T]/g, "-");
  return `praxis-fix-brief-${stamp}.md`;
}

module.exports = { build, render, gather, makeRedactor, dedupeStack, signatureParts, fileName, MAX_FAULTS, REPOSITORY };
