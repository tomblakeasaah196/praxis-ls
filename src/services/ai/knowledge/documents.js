/**
 * The documents of the shared knowledge base → { kind: "doc", ref, title, content }.
 *
 * ── DOCUMENTS ONLY, AND ONLY THESE (owner decisions, 24/12/2026) ────────────
 *
 * This used to walk `src`, `migrations`, `scripts`, `client/src` and all of
 * `doc/`, and add a card per screen and per platform table: some five thousand
 * sources, of which only the `doc` kind was ever read (retrieval.service.js).
 * The source code was stored and never read; the screen sources were refused
 * by the database (a kind its rule does not allow), which made every re-index
 * end in failure; and `doc/` was taken whole, so an operator's answer could be
 * grounded on an engineering audit, a deployment note or a file written about
 * one company.
 *
 * Now the corpus is a list, in three groups:
 *
 *   PRODUCT     what the product does and the rules of its trade: the
 *               OHADA/SYSCOHADA base, the glossary, the guides to a feature;
 *   DEVELOPER   how the product is built: conventions, architecture and the
 *               engineering guide of a feature;
 *   the Help Center's chapters (`doc/manual/*.md`), English and French.
 *
 * LEFT OUT, by the owner's rule: audits, reviews and plans; deployment,
 * operations and security notes; anything written about one company; and what
 * is generated from the code. Left out by judgement as well: a guide marked
 * superseded or out of date, and test data. A new file in `doc/` is OUT until
 * it is added here: the safe default for a text every company's assistant may
 * be handed.
 *
 * ── A DOCUMENT NEVER NAMES A COMPANY ────────────────────────────────────────
 *
 * Several kept documents were written with one company in mind and name it
 * (the accounting base does, dozens of times). Every company's assistant
 * reads this corpus, so `collect` is given the names the Help Center's gate
 * already refuses in a chapter (scripts/check-guide.js `tenantNames`) and
 * writes "the company" in their place. tests/unit/ai-knowledge-documents.test.js
 * holds every collected document to it.
 *
 * WHERE THIS RUNS. Where the documents are. The production image carries the
 * Help chapters (doc/manual) and none of the named documents (.dockerignore),
 * so `collect` finds the chapters alone there; the deploy runs the re-index
 * with the server checkout's `doc/` mounted over the image's (scripts/
 * deploy.sh). A re-index stores what it finds and keeps what is listed.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../../../..");

/** What the product does, and the rules of its trade. */
const PRODUCT = [
  "BRAND_GLOSSARY_FR_EN.md",
  "CALLS_DATA_PROCESSING.md",
  "CONTROL_TOWER.md",
  "DOCUMENT_LIBRARY.md",
  "EMAIL_SETUP_WIZARD.md",
  "EMPOWER_TRAINING_SOPS.md",
  "END_TO_END_OPERATIONS_WALKTHROUGH.md",
  "ERROR_CODES.md",
  "LEGAL_FORM_CATALOGUE.md",
  "MY_WORKSPACE_TASKS_CALENDAR_TODAY_GUIDE.md",
  "OHADA_KB.md",
  "SERVICE_TYPE_FORMS.md",
  "SMTP_ERROR_GUIDE.md",
  "VERIFIED_PLACES.md",
];

/** How the product is built. */
const DEVELOPER = [
  "AI_ARCHITECTURE.md",
  "AI_KNOWLEDGE.md",
  "AI_READINESS.md",
  "BRAND_GUIDELINES.md",
  "BUILD_CONVENTIONS.md",
  "CLOCKIN_REVAMP_ENGINEERING_GUIDE.md",
  "CONFIGURE_REVIEW_ENGINEERING_GUIDE.md",
  "CONVENTIONS.md",
  "DB_ARCHITECTURE.md",
  "EMAIL_NOTIFICATIONS.md",
  "EMAIL_TWO_CONFIGS.md",
  "EMPOWER_ENGAGE_REVIEW_ENGINEERING_GUIDE.md",
  "ERROR_HANDLING.md",
  "FRONTEND_GUIDE.md",
  "HELP_CENTER.md",
  "KPI_BAND_ENGINEERING_GUIDE.md",
  "LAUNCH_REVIEW_ENGINEERING_GUIDE.md",
  "PHASE_MODULE_MAP.md",
  "PUBLIC_WEB_EXPERIENCE_GUIDE.md",
  "PUSH_NOTIFICATIONS.md",
  "RECONCILIATION_ENGINEERING_GUIDE.md",
  "SALES_CRM_LEAN_REVAMP_GUIDE.md",
  "SERVICE_TYPE_WEB_PROFILE_ENGINEERING_GUIDE.md",
  "SIGNATURE_ENGINEERING_GUIDE.md",
  "SMART_COMMS_CALLS_ENGINEERING_GUIDE.md",
  "SMART_COMMS_COMPOSER.md",
  "SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md",
  "SMART_COMMS_LINKS.md",
  "SMART_MAIL_ENGINEERING_GUIDE.md",
  "SYSTEM_CONNECTIVITY_AND_ORCHESTRATION.md",
  "TRAINING_VIDEOS.md",
  "TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md",
  "TYPOGRAPHY.md",
];

/** The Help Center's chapters. Its README is how a chapter is written, not a chapter. */
const HELP_DIR = "doc/manual";
const NOT_A_CHAPTER = new Set(["README.md"]);

/**
 * What a stored source must be to be READ (retrieval.service.js): one of the
 * documents listed by name, or a Help chapter. The lists are the rule on both
 * sides, so a corpus filled before they existed (every file of doc/, audits
 * and deployment notes included) stops being handed out the day this ships,
 * without waiting for the re-index that removes it. Told by its path, because
 * the server that reads has no doc/ to look in.
 */
const namedRefs = () => [...PRODUCT, ...DEVELOPER].map((name) => `doc/${name}`);
const CHAPTER_REF = `^${HELP_DIR}/[^/]+\\.md$`;
const notChapterRefs = () => [...NOT_A_CHAPTER].map((name) => `${HELP_DIR}/${name}`);
/** The same rule, for one ref (the tests hold the SQL to it). */
const isListed = (ref) => namedRefs().includes(ref) || (new RegExp(CHAPTER_REF).test(ref) && !notChapterRefs().includes(ref));

/** The largest document taken. The longest kept guide is about 210 KB; past this something else was saved under its name. */
const MAX_BYTES = 400 * 1024;

/** What stands where a company's name stood. */
const UNNAMED = "the company";
/** An address written into a guide as an example is still somebody's shape of address: it is not stored. */
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

/**
 * `text` with every company name replaced, and every email address with it.
 * `names` are regular expressions (check-guide's `tenantNames`).
 */
function unnamed(text, names = []) {
  let out = String(text).replace(ADDRESS, "[address]");
  for (const re of names) {
    const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
    out = out.replace(new RegExp(re.source, flags), UNNAMED);
  }
  return out;
}

/**
 * The Help chapters found here. `read` is false where their folder is not
 * there or holds none: then nothing is known about which chapters exist, and
 * a caller must not take "none found" for "none left".
 */
function chapters() {
  let names = [];
  try {
    names = fs.readdirSync(path.join(ROOT, HELP_DIR)).filter((n) => n.endsWith(".md") && !NOT_A_CHAPTER.has(n)).sort();
  } catch {
    /* @silent:storage no doc/manual here: reported as `read: false`, and the caller keeps every stored chapter */
  }
  return { read: names.length > 0, refs: names.map((n) => `${HELP_DIR}/${n}`) };
}

/**
 * The files the knowledge base is made of, as repository paths: the two lists
 * (every name on them, whether or not its file is here) and the Help chapters
 * found. The production image holds the chapters and none of the named
 * documents, so "listed" and "found here" are different things: a re-index
 * stores what it finds and keeps what is listed.
 */
function listed() {
  return namedRefs().concat(chapters().refs);
}

/**
 * @param {{ names?: RegExp[] }} [opts]  company names to write out of every document
 * @returns {{ items: Array<{kind, ref, title, content}>, missing: string[], skipped: Array<{ref, reason}> }}
 *   `missing`: a listed file that is not there. `skipped`: one that is there and was not taken, with why.
 */
function collect({ names = [] } = {}) {
  const items = [];
  const missing = [];
  const skipped = [];
  for (const ref of listed()) {
    const file = path.join(ROOT, ref);
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      /* @silent:storage a listed file that is not there is reported as missing, by name, by the caller */
      missing.push(ref);
      continue;
    }
    if (stat.size > MAX_BYTES) {
      skipped.push({ ref, reason: `larger than ${MAX_BYTES / 1024} KB` });
      continue;
    }
    const content = unnamed(fs.readFileSync(file, "utf8"), names);
    if (!content.trim()) {
      skipped.push({ ref, reason: "empty" });
      continue;
    }
    items.push({ kind: "doc", ref, title: ref, content });
  }
  return { items, missing, skipped };
}

module.exports = { collect, listed, chapters, unnamed, isListed, namedRefs, notChapterRefs, CHAPTER_REF, PRODUCT, DEVELOPER, HELP_DIR, MAX_BYTES, ROOT };
