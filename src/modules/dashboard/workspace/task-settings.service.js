/**
 * My Workspace › Task Settings (LED-09, owner decision 23/12/2026): whose name
 * the tasks Praxis gives out by itself carry. Setting `workspace.auto_tasks`,
 * read with MOD-00A `view`, changed with MOD-00A `approve`.
 *
 * Nobody chosen means the active accounts with the CEO role, both when there are
 * two: it is the head of the company who is asking. A company with nobody in
 * that role chooses here. A person chosen who can no longer sign in is skipped.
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

async function read(client) {
  const chosen = (await stored(client)).senders || [];
  const standard = await defaults(client);
  const known = await repo.people(client, [...chosen, ...standard]);
  const card = (u) => {
    const p = known.get(u);
    return { user_id: u, name: p ? p.name : null, active: Boolean(p && p.active) };
  };
  return { senders: chosen.map(card), default_senders: standard.map(card) };
}

async function save(client, { data, actor = {} }) {
  const known = await repo.people(client, data.senders);
  const cannot = data.senders.find((u) => !known.get(u) || !known.get(u).active);
  if (cannot) {
    throw new AppError(
      "SENDER_NOT_ACTIVE",
      "One of these people cannot sign in, so tasks cannot come from them. Choose people with an active login.",
      422, { senders: ["not an active login"] },
    );
  }
  const settingService = require("../../security/setting/setting.service");
  const value = { ...(await stored(client)), senders: data.senders };
  await settingService.put(client, { section: SECTION, key: KEY, value, actor });
  return read(client);
}

module.exports = { SECTION, KEY, senders, read, save };
