"use strict";
/**
 * `needs="MOD-55 create, MOD-51 view or MOD-52 view"` (doc/manual/README.md §4.4).
 *
 * Commas join requirements that are ALL needed; ` or ` joins alternatives of
 * which ONE is enough. Read as an AND of ORs, which is all a step ever needs and
 * leaves no precedence to remember: `A, B or C` is A and (B or C).
 *
 * The action is `view` or a grant action, in requirePermission's own words.
 * RBAC says `edit`, never `update` (CLAUDE.md), so `update` is refused here.
 */

const ACTIONS = Object.freeze(["view", "create", "edit", "delete", "approve", "export", "validate", "disburse", "test"]);
const MODULE_RE = /^MOD-[0-9A-Z]+$/;

/**
 * @returns {{ok: true, all: {module: string, action: string}[][]} | {ok: false, error: string}}
 */
function parseNeeds(text) {
  const raw = String(text || "").trim();
  if (!raw) return { ok: false, error: "needs is empty" };
  const all = [];
  for (const part of raw.split(",")) {
    const any = [];
    for (const alt of part.split(/\s+or\s+/i)) {
      const words = alt.trim().split(/\s+/);
      if (words.length !== 2) return { ok: false, error: `"${alt.trim()}" is not "MOD-xx action"` };
      const module = words[0].toUpperCase();
      const action = words[1].toLowerCase();
      if (!MODULE_RE.test(module)) return { ok: false, error: `"${words[0]}" is not a MOD-xx key` };
      if (!ACTIONS.includes(action)) {
        return { ok: false, error: action === "update" ? 'the action is "edit", never "update"' : `"${words[1]}" is not an action (${ACTIONS.join(", ")})` };
      }
      any.push({ module, action });
    }
    all.push(any);
  }
  return { ok: true, all };
}

/** Does `canDo(module, action)` satisfy every group of these needs? */
function holds(all, canDo) {
  if (!all || !all.length) return true;
  return all.every((any) => any.some((n) => canDo(n.module, n.action)));
}

exports.ACTIONS = ACTIONS;
exports.MODULE_RE = MODULE_RE;
exports.parseNeeds = parseNeeds;
exports.holds = holds;
