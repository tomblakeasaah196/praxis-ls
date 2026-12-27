/**
 * Per-user preferences — the personal layer over tenant-wide `setting`.
 *
 * FOUR SECTIONS, all personal, all scoped to the caller:
 *
 *   appearance  the three typography tokens
 *   shell       how this user has arranged the application chrome — whether the
 *               ribbon is pinned open, what they pinned to the icon rail, and
 *               whether a quotation opens on them by family or by line
 *   calls       the per-user half of the noise-filter switch (PR-3, guide
 *               §4.4/§7.2): the tenant sets the default for the yard, the person
 *               standing in the yard decides whether their own mic is filtered
 *   language    the language they picked in the app, so what is written to them
 *               when they are NOT in it (every alert email) is in it too
 *
 * SCOPE, AND WHY `appearance` IS THIS NARROW. Only the three typography tokens
 * are user-overridable. Colour, logo and favicon are the COMPANY's identity, not
 * the operator's: letting a user restyle the brand would mean two people
 * looking at the same screen on a call and disagreeing about what the product
 * looks like, and it would make every support screenshot unreliable. Type is
 * different — it is an ergonomics setting, like density or zoom, and the person
 * reading nine hours of waybills is the one who should choose it. So the
 * allow-list below is a deliberate boundary, not a first instalment.
 *
 * WHY `shell` IS ON THE SERVER AND DENSITY IS NOT. Density lives in
 * localStorage because it is a property of the SCREEN you are sitting at — a
 * 27" monitor and a warehouse tablet want different answers from the same
 * person. Which shortcuts you pinned is the opposite: it is a property of how
 * you work, and rebuilding it on every device you sign in from is the reason
 * nobody customises anything.
 *
 * ABSENT ≠ NULL. A key the user has not overridden has no row, and the API
 * returns null for it, meaning "inherit the tenant value". PUT-ing null for a
 * key deletes the row — that is the reset. There is no third state.
 *
 * NOT AUDITED, ON PURPOSE. Every other write in this codebase emits an audit
 * event; a personal font choice is not a governance event, and writing one
 * ledger row per user per fiddle with a dropdown would bury the entries that
 * matter. The row's own updated_at is the whole history anyone needs.
 */
"use strict";

const { AppError } = require("../../utils/errors");
const { known, readOrganisationLanguage } = require("../../shared/notifications/mail/language");
const { guarded } = require("../../shared/notifications/record-label");
const repo = require("./preference.repo");

const SECTION = "appearance";

/** API field (camelCase) → the `user_preference` key it persists under. These
 *  intentionally match branding.service.js's KEYS, so the client can overlay
 *  one object on the other without a translation table. */
const KEYS = {
  fontDisplay: "font_display",
  fontBody: "font_body",
  fontMono: "font_mono",
  // Meeting 5 (21 Sep 2026): the text was too small to read on a laptop. A
  // personal scale for the whole interface, not a tenant setting — one reader's
  // eyesight is not the company's brand.
  textSize: "text_size",
};

/** The interface scales a person may choose. "md" is the designed density. */
const TEXT_SIZES = ["sm", "md", "lg", "xl"];

/**
 * A stored value is a raw CSS font-family string written into a style
 * attribute, so it is bounded and screened here rather than trusted. The
 * characters barred below (`;{}<>` and url/@import/expression) are the ones
 * that would let a stored value escape the declaration it lands in — this is
 * the value's only server-side gate, since the client writes it straight into a
 * CSS custom property.
 */
const MAX_FONT_LEN = 200;
const FORBIDDEN = /[;{}<>]|url\s*\(|@import|expression\s*\(|javascript:/i;

function validateFont(field, value) {
  if (typeof value !== "string") {
    throw new AppError("BAD_FONT", `${field} must be a string or null`, 422);
  }
  const v = value.trim();
  if (v.length > MAX_FONT_LEN) {
    throw new AppError("BAD_FONT", `${field} must be ${MAX_FONT_LEN} characters or fewer`, 422);
  }
  if (FORBIDDEN.test(v)) {
    throw new AppError("BAD_FONT", `${field} contains characters not allowed in a font-family`, 422);
  }
  return v;
}

/** This user's appearance overrides. Every key present; null = inherit. */
async function getAppearance(client, userId) {
  const rows = await repo.getSection(client, userId, SECTION);
  const map = {};
  for (const r of rows) map[r.key] = r.value;

  const out = {};
  for (const [field, key] of Object.entries(KEYS)) out[field] = map[key] ?? null;
  return out;
}

/**
 * Upsert the provided fields; a field set to null/"" deletes its row and falls
 * back to the tenant value. Fields not present in the body are left untouched,
 * so a caller can PATCH one token without resending the others.
 */
async function setAppearance(client, { userId, ...fields }) {
  const touched = Object.keys(KEYS).filter((f) => fields[f] !== undefined);
  if (touched.length === 0) return getAppearance(client, userId);

  for (const field of touched) {
    const raw = fields[field];
    const key = KEYS[field];
    if (raw === null || (typeof raw === "string" && raw.trim() === "")) {
      await repo.remove(client, userId, SECTION, key);
      continue;
    }
    if (field === "textSize") {
      if (!TEXT_SIZES.includes(raw)) {
        throw new AppError("BAD_TEXT_SIZE", `textSize must be one of: ${TEXT_SIZES.join(", ")}`, 422);
      }
      await repo.upsert(client, userId, SECTION, key, raw);
      continue;
    }
    await repo.upsert(client, userId, SECTION, key, validateFont(field, raw));
  }
  return getAppearance(client, userId);
}

/** Drop every appearance override — back to exactly what the tenant set. */
async function resetAppearance(client, userId) {
  await repo.removeSection(client, userId, SECTION);
  return getAppearance(client, userId);
}

/* ── shell ─────────────────────────────────────────────────────────────────── */

const SHELL_SECTION = "shell";

/** API field → stored key, same convention as KEYS above. */
const SHELL_KEYS = {
  ribbonPinned: "ribbon_pinned",
  railPins: "rail_pins",
  towerPins: "tower_pins",
  kpiPins: "kpi_pins",
  railHintSeen: "rail_hint_seen",
  quotationView: "quotation_view",
  dismissedNotices: "dismissed_notices",
};

/**
 * This user's shell arrangement. Every key present; null = "no choice made".
 *
 * NULL IS NOT A DEFAULT, AND THE DIFFERENCE IS LOAD-BEARING. `railPins: null`
 * means the user has never touched the rail, so the client fills it with its
 * starter set — a rail that arrives empty on first login teaches nobody that it
 * can be customised. `railPins: []` means they deliberately cleared it. If this
 * endpoint substituted a default for null, the two would be indistinguishable
 * and clearing the rail would be impossible.
 */
async function getShell(client, userId) {
  const rows = await repo.getSection(client, userId, SHELL_SECTION);
  const map = {};
  for (const r of rows) map[r.key] = r.value;

  const out = {};
  for (const [field, key] of Object.entries(SHELL_KEYS)) out[field] = map[key] ?? null;
  return out;
}

/**
 * Upsert the provided fields. Absent = untouched, null = deleted (back to "no
 * choice made"). Same partial-PUT contract as setAppearance, so the client has
 * one rule for both sections rather than one per endpoint.
 */
async function setShell(client, { userId, ...fields }) {
  const touched = Object.keys(SHELL_KEYS).filter((f) => fields[f] !== undefined);
  if (touched.length === 0) return getShell(client, userId);

  for (const field of touched) {
    const raw = fields[field];
    if (raw === null) {
      await repo.remove(client, userId, SHELL_SECTION, SHELL_KEYS[field]);
      continue;
    }
    await repo.upsert(client, userId, SHELL_SECTION, SHELL_KEYS[field], raw);
  }
  return getShell(client, userId);
}

/* ── calls ─────────────────────────────────────────────────────────────────── */

const CALLS_SECTION = "calls";

/**
 * API field → stored key.
 *
 * ONE KEY, and it is a tri-state on purpose: null means "inherit the tenant's
 * default" (which is what an absent row is), true and false are the user's own
 * decision. The same absent-≠-null contract as the two sections above, because
 * a person who has never opened the screen and a person who deliberately turned
 * the filter ON must not look identical to the caller — the first should follow
 * the tenant if the tenant changes its mind, the second should not.
 */
const CALLS_KEYS = {
  noiseSuppression: "noise_suppression",
  // PR-6 (calls audit C6, A11, G4). The call service reads these from
  // live.user_preference: see smartcomm.call.repo callPrefsFor.
  doNotDisturb: "do_not_disturb",
  quietHours: "quiet_hours",
  hideLastSeen: "hide_last_seen",
};
/** The one call preference that is not a boolean. */
const CALLS_OBJECT_KEYS = new Set(["quietHours"]);

/** This user's call preferences. Every key present; null = inherit. */
async function getCalls(client, userId) {
  const rows = await repo.getSection(client, userId, CALLS_SECTION);
  const map = {};
  for (const r of rows) map[r.key] = r.value;

  const out = {};
  for (const [field, key] of Object.entries(CALLS_KEYS)) out[field] = map[key] ?? null;
  return out;
}

/**
 * Partial update, same contract as the other two sections: absent = untouched,
 * null = back to the tenant default. Values are coerced to a real boolean
 * rather than stored as given — this one is read by the call engine while a mic
 * is open, and a stored "false"-the-string would make `if (pref)` true and
 * silently invert a privacy-adjacent switch.
 */
async function setCalls(client, { userId, ...fields }) {
  const touched = Object.keys(CALLS_KEYS).filter((f) => fields[f] !== undefined);
  if (touched.length === 0) return getCalls(client, userId);

  for (const field of touched) {
    const raw = fields[field];
    if (raw === null) {
      await repo.remove(client, userId, CALLS_SECTION, CALLS_KEYS[field]);
      continue;
    }
    const value = CALLS_OBJECT_KEYS.has(field)
      ? { from: String(raw.from), to: String(raw.to) }
      : raw === true || raw === "true";
    await repo.upsert(client, userId, CALLS_SECTION, CALLS_KEYS[field], value);
  }
  return getCalls(client, userId);
}

/* ── language ──────────────────────────────────────────────────────────────── */

const LANGUAGE_SECTION = "language";
const LANGUAGE_KEY = "code";
/** Written once, by migration 15765, for whoever used Praxis before it. Nothing else writes it. */
const LANGUAGE_BEFORE_KEY = "before";

/**
 * `language`: the one this person picked, or null when they never have.
 *
 * Read by the alert emails with the address itself (notification.repo.js
 * `activeEmailsFor`), which is why it is on the server at all: the choice used
 * to live only in the browser it was made in, and an email is written by a
 * worker that has no browser. Null means "write to them in the company's
 * default language" (shared/notifications/mail/language.js).
 *
 * `start`: what the app is in for somebody who never picked. The company's
 * Default Language (owner, 24/12/2026), except for whoever was already using
 * Praxis that day: the app was in English for them and stays so, until they
 * press FR. Their emails were in the company's language, and stay so too.
 * Null when the company's language could not be read.
 */
async function getLanguage(client, userId) {
  const rows = await repo.getSection(client, userId, LANGUAGE_SECTION);
  const saved = (key) => known(rows.find((r) => r.key === key)?.value);
  return {
    language: saved(LANGUAGE_KEY),
    start: saved(LANGUAGE_BEFORE_KEY) || (await readOrganisationLanguage(client)),
  };
}

/**
 * The same, as the sign-in and /auth/me answer it, so the first page a person
 * sees is already in their language (client/src/lib/language-sync.ts). Nothing
 * when it cannot be read: nobody is kept out over the language of a page.
 */
async function languageForSignIn(client, userId) {
  const found = await guarded(client, () => getLanguage(client, userId));
  return found ? { language: found.language, language_start: found.start } : {};
}

/** Absent = untouched, null = back to the company's default. The validator holds the list. */
async function setLanguage(client, { userId, language }) {
  if (language === null) await repo.remove(client, userId, LANGUAGE_SECTION, LANGUAGE_KEY);
  else if (language !== undefined) await repo.upsert(client, userId, LANGUAGE_SECTION, LANGUAGE_KEY, language);
  return getLanguage(client, userId);
}

const MAIL_SECTION = "mail";

/**
 * The mail screen's choices:
 *   arrange  { INBOX: { sort, dir }, … } | null, the order of each folder;
 *   folded   { <mailbox id>: true | false } | null, which mailboxes this person
 *            folded or opened in the left column (MLB-03). One they never touched
 *            is not in it: the screen opens their own and folds the others.
 */
const MAIL_KEYS = ["arrange", "folded"];

async function getMail(client, userId) {
  const rows = await repo.getSection(client, userId, MAIL_SECTION);
  const saved = (key) => rows.find((r) => r.key === key)?.value || null;
  return Object.fromEntries(MAIL_KEYS.map((key) => [key, saved(key)]));
}

/** Entries are merged, so arranging Sent never forgets how the Inbox was. Null clears them all. */
async function setMail(client, { userId, ...change }) {
  const now = await getMail(client, userId);
  for (const key of MAIL_KEYS) {
    if (change[key] === null) await repo.remove(client, userId, MAIL_SECTION, key);
    else if (change[key]) await repo.upsert(client, userId, MAIL_SECTION, key, { ...(now[key] || {}), ...change[key] });
  }
  return getMail(client, userId);
}

module.exports = {
  MAIL_SECTION,
  getMail,
  setMail,
  SECTION,
  KEYS,
  TEXT_SIZES,
  getAppearance,
  setAppearance,
  resetAppearance,
  SHELL_SECTION,
  SHELL_KEYS,
  getShell,
  setShell,
  CALLS_SECTION,
  CALLS_KEYS,
  getCalls,
  setCalls,
  LANGUAGE_SECTION,
  LANGUAGE_KEY,
  LANGUAGE_BEFORE_KEY,
  getLanguage,
  languageForSignIn,
  setLanguage,
};
