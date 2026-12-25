/**
 * My Workspace › Task Settings (LED-09, owner decision 23/12/2026): the tasks
 * Praxis gives out by itself (team-task.service.js): whose name they carry, and
 * for each one whether it is given, to whom, and how urgent it starts. Setting
 * `workspace.auto_tasks`, read with MOD-00A `view`, changed with `approve`.
 *
 * SENDERS. Nobody chosen means the active accounts with the CEO role, both when there are
 * two: it is the head of the company who is asking. A company with nobody in
 * that role chooses here. A person chosen who can no longer sign in is skipped.
 *
 * RECEIVERS. Everyone whose role lets them do the work, or people chosen by
 * name. When none of those can sign in any more it is the team again: a task
 * must reach somebody.
 */
"use strict";

const { workspaceTask } = require("@praxis/shared");
const { getSetting } = require("../../../shared/config/settings");
const repo = require("./task-notice.repo");
const { AppError } = require("../../../utils/errors");

const SECTION = "workspace";
const KEY = "auto_tasks";

const stored = async (client) => (await getSetting(client, SECTION, KEY, null)) || {};

/** The people used when nobody is chosen: whoever holds the CEO role today. */
async function defaults(client) {
  const { roleCodeRecipients } = require("../../notification/notification.repo");
  return (await roleCodeRecipients(client, ["CEO"])).slice(0, workspaceTask.SENDERS_MAX);
}

/** Who an automatic task comes from now, in order: the first is the one whose bell rings. */
async function senders(client) {
  const chosen = (await stored(client)).senders || [];
  if (chosen.length) {
    const known = await repo.people(client, chosen);
    const active = chosen.filter((u) => known.get(u) && known.get(u).active);
    if (active.length) return active;
  }
  return defaults(client);
}

/** One automatic task as it stands: what was saved, over what it starts as. */
function kindIn(saved, kind) {
  const own = (saved.kinds && saved.kinds[kind]) || {};
  const out = { ...workspaceTask.autoDefault(kind), ...own };
  return { ...out, on: workspaceTask.ALWAYS_ON.includes(kind) || out.on !== false };
}
const kindOf = async (client, kind) => kindIn(await stored(client), kind);

async function read(client) {
  const saved = await stored(client);
  const chosen = saved.senders || [];
  const standard = await defaults(client);
  const kinds = Object.fromEntries(workspaceTask.AUTO_KINDS.map((k) => [k, kindIn(saved, k)]));
  const known = await repo.people(client, [...chosen, ...standard, ...Object.values(kinds).flatMap((k) => k.user_ids)]);
  const card = (u) => {
    const p = known.get(u);
    return { user_id: u, name: p ? p.name : null, active: Boolean(p && p.active) };
  };
  return {
    senders: chosen.map(card),
    default_senders: standard.map(card),
    kinds: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, {
      on: v.on, receivers: v.receivers, people: v.user_ids.map(card), priority: v.priority,
    }])),
  };
}

async function save(client, { data, actor = {} }) {
  const before = await stored(client);
  const kinds = data.kinds || {};
  // Somebody already chosen who has since lost their login may stay in the list:
  // only a NEW name has to be able to sign in.
  const had = new Set(Object.values(before.kinds || {}).flatMap((k) => k.user_ids || []));
  const named = Object.entries(kinds).flatMap(([kind, k]) => k.user_ids.map((u) => ({ kind, u })));
  const known = await repo.people(client, [...data.senders, ...named.map((n) => n.u)]);
  const active = (u) => Boolean(known.get(u) && known.get(u).active);
  const cannotGet = named.find((n) => !active(n.u) && !had.has(n.u));
  if (cannotGet) {
    throw new AppError(
      "RECEIVER_NOT_ACTIVE",
      "One of these people cannot sign in, so tasks cannot go to them. Choose people with an active login.",
      422, { [`kinds.${cannotGet.kind}.user_ids`]: ["not an active login"] },
    );
  }
  const cannot = data.senders.find((u) => !active(u));
  if (cannot) {
    throw new AppError(
      "SENDER_NOT_ACTIVE",
      "One of these people cannot sign in, so tasks cannot come from them. Choose people with an active login.",
      422, { senders: ["not an active login"] },
    );
  }
  const settingService = require("../../security/setting/setting.service");
  const value = { ...before, senders: data.senders, kinds: { ...(before.kinds || {}), ...kinds } };
  await settingService.put(client, { section: SECTION, key: KEY, value, actor });
  return read(client);
}

module.exports = { SECTION, KEY, senders, kindOf, read, save };
