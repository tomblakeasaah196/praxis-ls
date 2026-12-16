#!/usr/bin/env node
/**
 * Dash gate (tenant review, 8 Oct 2026): "No emdashes or double dashes
 * anywhere. It screams AI."
 *
 * He is right, and the reason is worth writing down rather than treating as
 * taste. An em dash in product copy is almost always a sentence doing two
 * jobs: a statement, a dash, and then the caveat, the aside or the second
 * thought that the writer could not bear to drop. That is the exact shape of
 * the over-explaining this whole change set is removing, so the two rules pull
 * in the same direction. Splitting "Nobody yet — messages go to the client
 * inbox team" into a label and an ⓘ is better copy AND less of it.
 *
 * SCOPE: WHAT A TENANT READS, AND NOTHING ELSE.
 *
 * Code comments and doc/ keep their dashes permanently. That was a deliberate
 * call: there are ~24,000 of them, rewriting them would collide with every
 * open branch, and no customer will ever see one. What this gate covers is the
 * product surface:
 *
 *     client/ platform-console/ public-web/   UI strings, labels, placeholders
 *     src/services/documents/templates        invoices, waybills, PDFs
 *     src/services/spreadsheet                xlsx and CSV exports
 *     src/**\/*.copy.js, site copy            marketing and portal text
 *     packages/shared/data/site-copy.generated.js  the website's wording, as
 *                                            the Wording editor lists it
 *     migrations/seeds/*website*.sql         what the website seeds put on a
 *                                            tenant's public pages (WP-03: the
 *                                            Home seed carried em dashes and
 *                                            nothing read it). SQL comments
 *                                            are out of scope like any comment.
 *     doc/manual/*.md, doc/manual/**\/*.json  the Help Center's chapters and
 *                                            its videos' manifests (the
 *                                            writers' README is doc/, and out)
 *     src/modules/mail/signature/signature.{html,card}.js
 *                                            the signature every recipient
 *                                            reads, picture text included
 *     new AppError(...) in src/              an error's message is the toast a
 *                                            tenant reads (MBX-06: "It will not
 *                                            be retried — a 5xx" reached one)
 *
 * WHAT IS NOT A DASH VIOLATION, mechanically exempted because a literal ban on
 * "--" would not survive first contact with this repo:
 *
 *     var(--border), --shadow-l     920 CSS custom properties
 *     --check, --fast, --app        431 CLI flags in our own scripts
 *     -- comment                    SQL comment syntax in migrations
 *     i--, --count                  decrement operators
 *     ---                           Markdown front matter and rules
 *
 * REPLACEMENTS. A colon when the second half explains the first ("Nobody yet:
 * messages go to the inbox team"). A full stop when it is a second thought.
 * A comma when it is an aside. If none of the three fit, the sentence was
 * carrying two ideas and wants to be two sentences, or one of them belongs
 * behind an ⓘ.
 *
 *   node scripts/check-dashes.js [--update-baseline]
 *
 * Exit 0 = nothing a tenant reads contains one. Exit 1 = the list.
 *
 * ESCAPE HATCH: `@dash:keep <reason>` on the line or the line above. The one
 * case seen so far is a value that genuinely is a dash, such as a range
 * rendered from data the tenant supplied.
 */
const { readFileSync, writeFileSync } = require("node:fs");

/** See check-prose.mjs: existsSync-then-readFileSync is a check-then-use the
 *  file can slip through (CodeQL js/file-system-race). Attempt, then handle. */
function readIfPresent(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");

const repoRoot = join(__dirname, "..");
const BASELINE = join(__dirname, "dash-baseline.json");
const UPDATE = process.argv.includes("--update-baseline");

/** Where a tenant-readable string can live. */
const GLOBS = [
  "client/src/**/*.tsx",
  "client/src/**/*.ts",
  "platform-console/src/**/*.tsx",
  "platform-console/src/**/*.ts",
  "public-web/**/*.tsx",
  "public-web/**/*.ts",
  // Both forms, for each. A git pathspec "dir/**" + "/*.js" needs a "/" after
  // "dir/", so it matched no file directly in the folder: every template
  // (registry.js, kit.js) and every export was outside this gate while the
  // header said they were in it (DT-12).
  "src/services/documents/templates/*.js",
  "src/services/documents/templates/**/*.js",
  "src/services/spreadsheet/*.js",
  "src/services/spreadsheet/**/*.js",
  // The Help Center (doc/HELP_CENTER.md): what a tenant reads in Help is the
  // guide's chapters and the words of its videos.
  "doc/manual/*.md",
  "doc/manual/**/*.json",
  // The website's wording and the seeds that write onto its pages (WP-03).
  "packages/shared/data/site-copy.generated.js",
  "migrations/seeds/*website*.sql",
  // The signature a recipient reads, and the text of its picture (MBX-06).
  "src/modules/mail/signature/signature.html.js",
  "src/modules/mail/signature/signature.card.js",
];

/* Server code is not copy, but an error's message is: the API returns it and
   the screen shows it as the toast (MBX-06). Only what an AppError is built
   with is read; everything else in src/ stays out of scope like a comment. */
const SERVER = ["src/*.js", "src/**/*.js"];

/** A website seed is SQL: every line outside a `--` comment is data. */
const SEED = /^migrations\/seeds\/.*\.sql$/;

/** A Help Center chapter is prose, not code: every line outside a fence is copy. */
const CHAPTER = /^doc\/manual\/[^/]+\.md$/;
const MANUAL_README = "doc/manual/README.md";

/* The `$` binds to the LAST alternative only, which is what is wanted: a
   declaration file ends in .d.ts, while the other four are substrings that
   can appear anywhere in a path. Grouped explicitly so the precedence is
   stated rather than relied upon (CodeQL js/regex/missing-regexp-anchor). */
const SKIP = /\.(?:test|spec)\.|\.stories\.|__tests__|node_modules|(?:\.d\.ts)$/;

/* The dashes themselves: em, en, horizontal bar, and "--" used as punctuation
   (surrounded by whitespace, or sitting between two word characters). */
const EM = /[—–―]/;
const DOUBLE = /(?:\s--\s|\w--\w)/;

/* A line is exempt wholesale when the dash cannot be copy. */
function mechanical(line) {
  return (
    /var\(\s*--/.test(line) ||          // CSS custom property read
    /^\s*--[\w-]+\s*:/.test(line) ||    // CSS custom property declaration
    /--[\w-]+\s*(?:=|,|\)|\]|$)/.test(line) && /argv|process\.argv|exec|spawn|npm |node |script/.test(line) ||
    /^\s*(?:\/\/|\*|\/\*)/.test(line) || // a comment line: out of scope by design
    /^\s*#/.test(line) ||
    /^\s*---+\s*$/.test(line) ||         // markdown rule / front matter
    /\w--|--\w/.test(line) && /\+\+|--;|--\)/.test(line) // decrement
  );
}

function exempt(lines, i) {
  const re = /@dash:keep\s+\S+/;
  return re.test(lines[i] || "") || re.test(lines[i - 1] || "");
}

/**
 * Pull the readable text out of a line: string literals, plus JSX TEXT NODES.
 *
 * The second half was a real miss. `<option value="">—</option>` renders an em
 * dash to the user and contains no string literal at all, so a literal-only
 * scan called the file clean while the dash was on screen. JSX text between
 * two tags is copy as surely as anything in quotes, and that is where the
 * empty-value dashes live.
 */
function literals(line) {
  const out = [];
  const re = /(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g;
  let m;
  while ((m = re.exec(line))) out.push(m[2]);
  const jsx = /> *([^<>{}"'`]*[\u2013\u2014\u2015][^<>{}"'`]*?) *</g;
  while ((m = jsx.exec(line))) out.push(m[1]);

  /* A CONTINUATION LINE of wrapped JSX text.
   *
   * The two patterns above both need the text between a ">" and a "<" on one
   * line. The formatter does not oblige: a long paragraph is wrapped, and its
   * middle lines carry neither tag. That is how five printed lines of KYC
   * guidance, em dash and all, passed this gate while being the longest piece
   * of copy on the screen. A line that is bare prose (no tag, no brace, no
   * quote) and holds a dash is copy by elimination. */
  if (
    /[\u2013\u2014\u2015]/.test(line) &&
    !/[<>{}"'`]/.test(line) &&
    !line.includes("//") &&   // a trailing line comment, still out of scope
    /[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(line)
  ) {
    out.push(line.trim());
  }

  /* ...and the same line when it ends or starts with an expression.
   *
   * `Display heading —{" "}` followed by `{fontName}` on the next line is
   * wrapped JSX text too, but the `{" "}` spacer the formatter adds put a brace
   * and a quote on the line, so the test above skipped it and the Appearance
   * preview printed "Display heading — Plus Jakarta Sans" to every tenant
   * (lead check of #841, 10/12/2026). Take the text BETWEEN the expressions
   * and read each piece the same way. */
  else if (/[\u2013\u2014\u2015]/.test(line) && /\{[^{}]*\}/.test(line) && !line.includes("//")) {
    /* Tags split the text too: `<span>🛠</span> How to fix this — {title}`
       holds its dash between a closing tag and an expression, and read whole
       the piece carried the tag and was skipped (MBX-06). */
    for (const piece of line.split(/\{[^{}]*\}|<[^<>]*>/)) {
      if (
        /[\u2013\u2014\u2015]/.test(piece) &&
        !/[<>{}"'`=]/.test(piece) &&
        /[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(piece)
      ) {
        out.push(piece.trim());
      }
    }
  }
  return out;
}

function files() {
  const out = execFileSync("git", ["ls-files", ...GLOBS], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  /* An unmerged path is printed once per stage, so a conflicted merge
     counts every dash in it three times. Dedupe. */
  return [...new Set(out.split("\n").filter(Boolean))].filter((f) => !SKIP.test(f) && f !== MANUAL_README);
}

/**
 * THE EMPTY-VALUE GLYPH IS NOT COPY.
 *
 * A string that is ONLY a dash, or a word wrapped in them ("— none —"), is the
 * "no value here" marker in a table cell, a stat tile or a select. It is
 * typography, not writing: it has no voice, it cannot be rephrased, and it is
 * not what reads as machine-written. Banning it would mean 196 edits in master
 * data alone, every one of them replacing a conventional marker with a blank
 * cell or a word that is longer than the column.
 *
 * This is a DECISION, not an oversight, and it is a one-line decision to
 * reverse: delete this function and the gate will list every one of them.
 * `lib/format.ts` is where most are minted (`money()` and friends return it),
 * so changing the marker product-wide is a change in one file.
 */
function emptyValueGlyph(text) {
  return (
    /^\s*[\u2013\u2014\u2015]\s*$/.test(text) ||
    /^\s*[\u2013\u2014\u2015][^\u2013\u2014\u2015]{0,24}[\u2013\u2014\u2015]\s*$/.test(text)
  );
}

/**
 * The messages AppErrors are built with, as [line, text] pairs. The call is
 * followed to its closing bracket, strings and template holes included, so a
 * message on the line after `new AppError(` is read too.
 */
function appErrorMessages(raw) {
  /* Comments blanked first, newlines kept so line numbers hold: a comment
     that names `new AppError("X"` is not a call. */
  const src = raw
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
    .replace(/^[ \t]*\/\/.*$/gm, (c) => " ".repeat(c.length));
  const out = [];
  const re = /new AppError\(/g;
  let m;
  while ((m = re.exec(src))) {
    let depth = 1;
    let quote = null;
    let j = m.index + m[0].length;
    for (; j < src.length && depth > 0; j++) {
      const c = src[j];
      if (quote) {
        if (c === "\\") j++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
    }
    const call = src.slice(m.index, j);
    const line = src.slice(0, m.index).split("\n").length;
    const lit = /(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g;
    let l;
    while ((l = lit.exec(call))) {
      if (!emptyValueGlyph(l[2]) && (EM.test(l[2]) || DOUBLE.test(l[2]))) {
        out.push({ line, text: l[2].slice(0, 90) });
        break;
      }
    }
  }
  return out;
}

function main() {
  const hits = {};
  for (const f of files()) {
    /* A tracked file deleted in the working tree (a PR mid-way through removing
       a screen) has no copy left to read; `git ls-files` still names it. */
    const src = readIfPresent(join(repoRoot, f));
    if (src === null) continue;
    const lines = src.split("\n");
    if (SEED.test(f)) {
      lines.forEach((line, i) => {
        if (/^\s*--/.test(line) || exempt(lines, i)) return;
        const data = line.replace(/\s--\s.*$/, "");
        if (EM.test(data)) (hits[f] ||= []).push({ line: i + 1, text: data.trim().slice(0, 90) });
      });
      continue;
    }
    if (CHAPTER.test(f)) {
      let fence = false;
      lines.forEach((line, i) => {
        if (/^\s*```/.test(line)) fence = !fence;
        if (fence || exempt(lines, i) || /^\s*---+\s*$/.test(line)) return;
        if (EM.test(line) || DOUBLE.test(line)) (hits[f] ||= []).push({ line: i + 1, text: line.trim().slice(0, 90) });
      });
      continue;
    }
    /* Whether this line is inside a /* ... *\/ block.
     *
     * Comments are out of scope by decision, and the old test for one was
     * "the line starts with //, * or /*". The comments in this repository are
     * prose paragraphs that do not re-prefix every line, so their middle lines
     * looked exactly like wrapped JSX text and the widened reader below started
     * reporting them. Tracking the state is the only way to tell a sentence in a
     * comment from a sentence on the screen. */
    let inBlockComment = false;
    lines.forEach((line, i) => {
      const wasInComment = inBlockComment;
      const opens = (line.match(/\/\*/g) || []).length;
      const closes = (line.match(/\*\//g) || []).length;
      if (opens > closes) inBlockComment = true;
      else if (closes > opens) inBlockComment = false;
      if (wasInComment || inBlockComment) return;
      if (exempt(lines, i) || mechanical(line)) return;
      for (const lit of literals(line)) {
        /* A bare dash JOINING parts is not the empty-value glyph: it writes a
           sentence ("Name — Role — Company" was a signature picture's text,
           MBX-06). */
        if (emptyValueGlyph(lit) && !/\.join\(\s*(["'`])\s*[\u2013\u2014\u2015]\s*\1\s*\)/.test(line)) continue;
        if (EM.test(lit) || DOUBLE.test(lit)) {
          (hits[f] ||= []).push({ line: i + 1, text: lit.slice(0, 90) });
          break;
        }
      }
    });
  }


  {
    const copy = new Set(files());
    const server = execFileSync("git", ["ls-files", ...SERVER], { cwd: repoRoot, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    for (const f of new Set(server.split("\n").filter(Boolean))) {
      if (SKIP.test(f) || copy.has(f)) continue;
      const src = readIfPresent(join(repoRoot, f));
      if (src === null || !src.includes("new AppError(")) continue;
      const lines = src.split("\n");
      for (const h of appErrorMessages(src)) {
        if (exempt(lines, h.line - 1)) continue;
        (hits[f] ||= []).push(h);
      }
    }
  }

  const counts = Object.fromEntries(
    Object.entries(hits).map(([f, v]) => [f, v.length]),
  );

  if (UPDATE) {
    writeFileSync(BASELINE, `${JSON.stringify(counts, null, 2)}\n`);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    console.error(`dash-baseline.json written: ${total} dashes in tenant-readable copy across ${Object.keys(counts).length} files.`);
    process.exit(0);
  }

  const baselineSrc = readIfPresent(BASELINE);
  const baseline = baselineSrc === null ? {} : JSON.parse(baselineSrc);

  /* The ratchet: a file may always lose dashes and may never gain them. A file
     with none today may never acquire one. */
  const fails = [];
  for (const [f, n] of Object.entries(counts)) {
    const allowed = baseline[f] ?? 0;
    if (n > allowed) fails.push({ f, n, allowed });
  }

  if (fails.length) {
    console.error(`\nEm dashes (or " -- ") in copy a tenant reads:\n`);
    for (const { f, n, allowed } of fails) {
      console.error(`  ${f}: ${n} (allowed ${allowed})`);
      for (const h of hits[f].slice(0, 3)) {
        console.error(`      L${h.line}  ${h.text}`);
      }
    }
    console.error(`\nUse a colon, a full stop or a comma. If none fits, the sentence is two sentences.`);
    console.error(`Exempt a genuine data dash with @dash:keep <reason>.\n`);
    process.exit(1);
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.error(`check:dashes clean: ${total} remaining in tenant-readable copy, none added.`);
}

module.exports = { literals, appErrorMessages, emptyValueGlyph };
if (require.main === module) main();
