/**
 * Which tools one person is handed, and what the model is told about the rest.
 *
 * ── WHAT THIS CLOSES (24/12/2026) ───────────────────────────────────────────
 *
 * Every tool of every module that is on used to be OFFERED to everyone. The
 * right was only checked when a tool ran (action-authz.js), so a person with no
 * right on Payroll could ask about it, watch the assistant reach for a payroll
 * tool, and be refused at the end; or, worse for the answer, the model was told
 * the read failed and filled the gap from whatever else it had been handed.
 *
 * Now the offer is cut to the person first, by the same rule the run checks
 * (`action-authz.allowedOf`: the module switch, the CEO, the grant). And the
 * model is told, in the person's words, which areas their role does not reach,
 * so "show me this month's payroll" is answered "your role does not give you
 * access to Payroll" and not with a guess or "there is no such thing".
 *
 * The run-time check stays exactly as it was. This is the offer; that is the
 * lock, and the caller controls what it sends back.
 */
"use strict";

const { moduleNames } = require("@praxis/shared");
const actionAuthz = require("./action-authz");
const { moduleOf } = require("./tool-selection");

/** The view right of a module, asked as a tool would ask it. */
const viewOf = (moduleKey) => ({ action_key: `view:${moduleKey}`, required_permission: `${moduleKey}:view`, is_write: false });

/**
 * @param {object}   client
 * @param {object}   user    { user_id, role_ids, is_ceo }
 * @param {object[]} tools   the catalogue for this company (orchestrator.loadTools)
 * @returns {Promise<{ mine: object[], closed: string[], viewOnly: string[] }>}
 *   `mine`: the tools this person may run. `closed`: the names of the areas
 *   they have no right in at all. `viewOnly`: areas they may read, where the
 *   assistant could change something for someone else but not for them.
 */
async function forPerson(client, user, tools) {
  const list = Array.isArray(tools) ? tools : [];
  // The CEO is refused nothing that is on (rbac.js, action-authz.js), and what is off is not in `tools`.
  if (user && user.is_ceo) return { mine: list, closed: [], viewOnly: [] };

  const modules = [...new Set(list.map(moduleOf).filter(Boolean))];
  const probes = new Map(modules.map((m) => [m, viewOf(m)]));
  const allowed = new Set(await actionAuthz.allowedOf(client, user, [...list, ...probes.values()]));
  const mine = list.filter((t) => allowed.has(t));

  const closed = [];
  const viewOnly = [];
  for (const m of modules) {
    const text = moduleNames.moduleText(m);
    if (!text || !text.name) continue; // an area with no name a person knows is not named to them
    const all = list.filter((t) => moduleOf(t) === m);
    const have = mine.filter((t) => moduleOf(t) === m);
    const mayView = have.length > 0 || allowed.has(probes.get(m));
    if (!mayView) closed.push(text.name);
    else if (all.some((t) => t.is_write) && !have.some((t) => t.is_write)) viewOnly.push(text.name);
  }
  return { mine, closed: closed.sort(), viewOnly: viewOnly.sort() };
}

/**
 * The lines of the system prompt that say what this person's role does not
 * reach. Empty for someone who reaches everything, so their prompt is the one
 * it always was.
 *
 * `allowWrites` false means the role may not have the assistant prepare any
 * change at all (no Create or Edit on Praxis AI): the write tools are already
 * withheld for that, so the "may look but not change" list would only repeat it.
 */
function directive(access, { allowWrites = true } = {}) {
  if (!access) return "";
  const lines = [];
  if (access.closed.length) {
    lines.push(
      "\n\nWHAT THIS PERSON'S ROLE DOES NOT REACH. You have no tool for these areas, because their role gives them no right there:\n" +
        `  ${access.closed.join("; ")}\n` +
        "If they ask about one of them, say plainly that their role does not give them access to it and that their administrator can change that. " +
        "Do not answer it from the CONTEXT, from an earlier turn or from what you know, do not guess, and do not say the feature does not exist.",
    );
  }
  if (allowWrites && access.viewOnly.length) {
    lines.push(
      `\n\nTHIS PERSON MAY LOOK BUT NOT CHANGE ANYTHING in: ${access.viewOnly.join("; ")}. ` +
        "If they ask you to create or change something there, say their role does not allow it and that their administrator can change that.",
    );
  }
  return lines.join("");
}

module.exports = { forPerson, directive };
