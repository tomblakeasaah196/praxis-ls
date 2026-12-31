"use strict";
/**
 * Access levels: the five plain words an administrator picks from instead of
 * nine ticks (owner decision, 4 Dec 2026; SmartLS tracker I-01).
 *
 * ── THE LEVELS ARE A WAY OF WRITING THE TICKS, NOT A NEW STORE ─────────────
 *
 * The server still reads `permission.can_*` on every request through
 * `requirePermission` (1,300-odd routes), and nothing here changes that. A
 * level is a named set of those booleans. Choosing one writes the set; reading
 * a grant back names the level whose set it equals exactly, or `custom` when
 * it equals none of them. So a grant an administrator never touches keeps its
 * ticks to the bit, and "nobody gains or loses access on deploy" holds by
 * construction rather than by migration.
 *
 * ── WHY EXPORT IS IN VIEW ──────────────────────────────────────────────────
 *
 * 12771 gave Export its own column and backfilled it from Read, so today every
 * person who can read a module can also export it. Putting Export only in Full
 * would have shown nearly every existing grant as Custom on the first day, and
 * choosing View would quietly have taken Export away from everyone it was
 * re-applied to. Validate (the finance visa) sits with Approve, where 12771
 * found it. Disburse (handing over cash), Delete and Test are Full only.
 *
 * ── THE ORDER IS A LADDER ──────────────────────────────────────────────────
 *
 * Each level holds everything the one below it holds, so "at least Work" is a
 * meaningful question and a family summary can say which level a person has
 * reached. `custom` is outside the ladder.
 */

const { z } = require("zod");

/** The nine rights, in `permission` column order. */
const FLAGS = [
  "can_read",
  "can_create",
  "can_update",
  "can_delete",
  "can_approve",
  "can_validate",
  "can_disburse",
  "can_export",
  "can_test",
];

const LEVELS = ["none", "view", "work", "approve", "full"];

/**
 * PAY IS BESIDE THE LADDER, NOT ON IT (owner, 31/12/2026). Whoever pays a
 * request must not be the only one to approve it, and paying was only in Full,
 * which also approves and deletes. So a cashier has a level of their own: Work,
 * plus handing over the money, without Approve. It is offered only where money
 * leaves (PAY_MODULES), and `rank` does not place it.
 */
const CHOICES = ["none", "view", "work", "pay", "approve", "full"];

/** Where paying out is an action: payment requests, and treasury transfers. */
const PAY_MODULES = ["MOD-49", "MOD-82"];
const canPayOn = (modules) =>
  Array.isArray(modules) && modules.length > 0 && modules.every((m) => PAY_MODULES.includes(String(m).toUpperCase()));

const VIEW = ["can_read", "can_export"];
const WORK = [...VIEW, "can_create", "can_update"];
const PAY = [...WORK, "can_disburse"];
const APPROVE = [...WORK, "can_approve", "can_validate"];
const FULL = FLAGS.slice();

const LEVEL_FLAGS = {
  none: [],
  view: VIEW,
  work: WORK,
  pay: PAY,
  approve: APPROVE,
  full: FULL,
};

/** English labels. The client translates them through tr(). */
const LEVEL_LABEL = {
  none: "No Access",
  view: "View",
  work: "Work",
  pay: "Pay",
  approve: "Approve",
  full: "Full",
  custom: "Custom",
};

/** One line each, for the ⓘ beside the level picker. */
const LEVEL_ABOUT = {
  none: "Cannot open it.",
  view: "Open, read and export.",
  work: "View, plus add and change.",
  pay: "Work, plus paying out cash. Does not approve.",
  approve: "Work, plus approve and the finance visa.",
  full: "Everything, including delete, paying out cash and live tests.",
};

/** The full flag object a level writes. */
function flagsFor(level) {
  const on = LEVEL_FLAGS[level];
  if (!on) throw new Error(`unknown access level "${level}"`);
  const out = {};
  for (const f of FLAGS) out[f] = on.includes(f);
  return out;
}

/**
 * The level a grant row equals, or "custom". A missing row is "none".
 * Compared on all nine flags, strictly `=== true`, the way rbac.js reads them.
 */
function levelOf(grant) {
  if (!grant) return "none";
  for (const level of CHOICES) {
    const want = LEVEL_FLAGS[level];
    if (FLAGS.every((f) => (grant[f] === true) === want.includes(f))) return level;
  }
  return "custom";
}

/** Position on the ladder; -1 for pay and custom, which are not on it. */
function rank(level) {
  return LEVELS.indexOf(level);
}

/** OR of several grant rows, the way rbac.js combines a person's roles. */
function union(grants) {
  const out = {};
  for (const f of FLAGS) out[f] = (grants || []).some((g) => g && g[f] === true);
  return out;
}

/**
 * A role's code, made from its name (owner decision, tracker I-03: the code is
 * hidden and locked). Upper case, ASCII, words joined by "_", at most 40
 * characters. `taken` are the codes already in use; a clash, and the two codes
 * the product gives meaning to (CEO is the access bypass, SUPER_ADMIN is
 * named by costing), get a numeric suffix, so naming a role "CEO" can never
 * make it the bypass.
 */
const RESERVED_CODES = ["CEO", "SUPER_ADMIN"];
function roleCodeFromName(name, taken = []) {
  const base =
    String(name || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 36) || "ROLE";
  const used = new Set([...taken, ...RESERVED_CODES].map((c) => String(c).toUpperCase()));
  if (!used.has(base)) return base;
  for (let i = 2; ; i += 1) {
    const next = `${base}_${i}`;
    if (!used.has(next)) return next;
  }
}

const uuid = z.string().guid();
const level = z.enum(CHOICES);
const moduleKey = z
  .string()
  .trim()
  .regex(/^MOD-\d{1,4}[A-Z]?(?:-[A-Z]{2,20})?$/i, "expected a module key like MOD-67");
const family = z.enum(["monitor", "engage", "fulfill", "transact", "empower", "configure"]);

/**
 * WHICH modules a level write covers: exactly one of a list, a family, or
 * everything. "Give All" is `{ all: true, level: "full" }` and "Withdraw All"
 * is `{ all: true, level: "none" }`.
 */
const targetShape = {
  level,
  modules: z.array(moduleKey).min(1).max(200).optional(),
  family: family.optional(),
  all: z.literal(true).optional(),
};
const oneTarget = [
  (t) => [t.modules, t.family, t.all].filter((v) => v !== undefined).length === 1,
  { message: "give exactly one of modules, family or all" },
];
const payWhereMoneyLeaves = [
  (t) => t.level !== "pay" || canPayOn(t.modules),
  { message: "Pay is for payment requests and treasury transfers only.", path: ["level"] },
];

/** PUT /permissions/level: set one role's level on a set of modules. */
const roleLevel = z.object({ role_id: uuid, ...targetShape }).strict().refine(...oneTarget).refine(...payWhereMoneyLeaves);

/** PUT /users/:id/extras: the same write, on one person's own extras. */
const personLevel = z.object(targetShape).strict().refine(...oneTarget).refine(...payWhereMoneyLeaves);

/** POST /permissions/copy: replace one role's access with another's. */
const copyRole = z.object({ from_role_id: uuid, to_role_id: uuid }).strict();

/** POST /users/:id/copy-access: this person gets another person's roles and extras. */
const copyPerson = z.object({ from_user_id: uuid }).strict();

/**
 * Roles. No `code` on either side: it is made from the name on create and
 * never changes (I-03). `from_role_id` starts the new role as a copy of an
 * existing one (the starter roles are the templates).
 */
const roleCreate = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).optional().nullable(),
    is_line_manager: z.boolean().optional(),
    from_role_id: uuid.optional().nullable(),
  })
  .strict();

const roleUpdate = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).optional().nullable(),
    is_line_manager: z.boolean().optional(),
  })
  .strict();

module.exports = {
  FLAGS,
  LEVELS,
  CHOICES,
  PAY_MODULES,
  canPayOn,
  LEVEL_FLAGS,
  LEVEL_LABEL,
  LEVEL_ABOUT,
  RESERVED_CODES,
  flagsFor,
  levelOf,
  rank,
  union,
  roleCodeFromName,
  roleLevel,
  personLevel,
  copyRole,
  copyPerson,
  roleCreate,
  roleUpdate,
};
