/**
 * Rate providers (a list of Operating Standards, MOD-84) — named shipping lines, airlines, and rate-setting
 * authorities (port/customs) an expense rate can be scoped to. Seeded-but-
 * editable, same shape as dictionary_ref: a manager extends the list from the
 * admin panel or inline from the Expense Rates grid, never a release.
 */
"use strict";
const repo = require("./rate_provider.repo");
const events = require("./rate_provider.events");
const { audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { carrier } = require("@praxis/shared");

const ref = (id) => "rate_provider:" + id;

async function create(client, { data, actor = {} }) {
  await client.query("BEGIN");
  try {
    const row = await repo.insert(client, { ...data, code: String(data.code).toUpperCase() });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(row.rate_provider_id), after: row });
    await client.query("COMMIT");
    return row;
  } catch (e) {
    await client.query("ROLLBACK");
    if (e.code === "23505") throw new AppError("EXISTS", `The code ${String(data.code).toUpperCase()} is already used by another carrier or authority of this kind.`, 409);
    throw e;
  }
}

/**
 * A carrier named on a file and not in the register yet: its name and its kind.
 *
 * One already there is said in words somebody opening a file can act on. A
 * switched-off one is the case that matters: no list shows it, so "already used"
 * alone would leave them looking for it.
 */
async function createFromFile(client, { data: { name, kind }, actor = {} }) {
  const code = carrier.codeFromName(name);
  const known = await repo.findSame(client, { kind, code, name });
  if (known) {
    throw new AppError(
      "EXISTS",
      known.is_active
        ? "This carrier is already in the list. Search for it and choose it."
        : "This carrier is in the list, but it was switched off. Whoever manages Operating Standards can switch it on again.",
      409,
    );
  }
  return create(client, { data: { kind, code, name }, actor });
}

async function update(client, { id, patch, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Rate provider not found", 404);
  if (before.is_system && patch.code) throw new AppError("SYSTEM_TYPE", "The code of a carrier or authority Praxis ships cannot be changed. Deactivate it and add a new one instead.", 422);
  const row = await repo.update(client, id, patch);
  await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  return row;
}

const get = (client, id) => repo.get(client, id);
const list = (client, q) => repo.list(client, q);

module.exports = { create, createFromFile, update, get, list };
