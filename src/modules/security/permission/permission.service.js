/**
 * The grant matrix editor: role x module_key -> can_create/read/update/
 * delete/approve. Every write here changes what `requirePermission()` allows,
 * so it must invalidate the identity cache immediately (grants are cached for
 * 30s in identity-cache.js — see rbac.js). It's also a Watch-the-Watcher trigger
 * point: writes emit `permission.changed` (seeded security-critical), which
 * shared/events/emit.js fans out as a HIGH notification to CEO/Management.
 *
 * Self-grant maker-checker (DB_ARCHITECTURE §108 — "a Super Admin cannot
 * self-grant Issuer/Validator/Approver") is enforced where authority is actually
 * assignable: capability.service.setForUser blocks a user adding a restricted
 * capability to themselves. It lives there, not here, because the documented rule
 * is about the ISSUER/VALIDATOR/APPROVER authority overlay, not this role×module
 * grant matrix. The identity tables are pinned to the live schema, so the block is
 * unconditional — that pinning is what the old "needs req.env" note predated.
 */
"use strict";

const repo = require("./permission.repo");
const crypto = require("crypto");
const catalogueRepo = require("../../catalogue/catalogue.repo");
const featureModules = require("../../../shared/http/feature-modules");
const { AppError } = require("../../../utils/errors");

/**
 * What the navigation shell may render for the CALLER.
 *
 * WHY THE SHELL NEEDS AN ENDPOINT AT ALL. Until now the client knew nothing
 * about permissions — `/auth/me` returns a name, a role label and two feature
 * flags — so every user saw every destination and found out what they could not
 * do by clicking it and getting a 403. A ribbon whose tabs differ per role
 * cannot be built on that.
 *
 * SHAPE. `{ modules, actions, groups, byGroup, isCeo, decides, version, off }`:
 *   modules  the MOD-xx keys this caller can read
 *   actions  MOD-xx -> what this caller may do on it beyond reading
 *            (`create`, `edit`, `delete`, `approve`, `export`, `validate`,
 *            `disburse`, `test`), in `requirePermission`'s own words. A module
 *            the caller can only read has no entry. See WHY `actions` below.
 *   groups   the six workflow verbs those keys fall into, in catalogue order —
 *            resolved here rather than in the browser so the taxonomy has one
 *            definition (platform.module_catalogue.group_key) and the client
 *            has no second mapping to drift from it
 *   byGroup  the same partition, spelled out: verb → its visible module keys
 *   isCeo    the CEO bypass rbac.js already applies, surfaced so the shell
 *            agrees with the enforcement path instead of showing a CEO an empty
 *            ribbon
 *   off      modules switched off for the company (shared/http/feature-modules.js),
 *            already left out of everything above, the CEO's answer included
 *   decides  whether anything comes to this caller to be approved, whatever
 *            module it belongs to: it opens Control, Approvals to somebody who
 *            holds nothing in Security & Access (workflow.repo `decides`)
 *   version  a short digest of the resolved set
 *
 * WHY `byGroup` AND NOT JUST `groups`. `groups` says which tabs exist; it does
 * not say what belongs under one. The ribbon's second row has to place a
 * destination under a verb, and the only two ways to do that are to ship the
 * membership with the response or to write the taxonomy a second time in the
 * browser. The second is the thing this endpoint exists to prevent — a client
 * map would be a copy of `module_catalogue.group_key` that nothing keeps honest,
 * and it would go stale silently the first time a module is regrouped. So the
 * partition travels with the answer. The client still owns which ICON and which
 * ROUTE a key gets, because those are drawings and URLs, not taxonomy.
 *
 * WHY `actions`. `modules` lets the shell stop offering a SCREEN that would be
 * refused. It said nothing about the buttons on a screen the caller may open:
 * someone who can read invoices and not create them still saw "New draft",
 * filled the form in, and was refused on Save. An access audit (17 Nov 2026)
 * counted about seventy such buttons, and the tenant's instruction was to hide
 * them. The client cannot work the answer out, so it travels with this one.
 * It is the same disjunction across roles rbac.js applies, and the CEO holds
 * every action on every module because rbac.js says so. This is a courtesy to
 * the reader, never the control: every route still checks its own grant.
 *
 * WHAT `version` IS FOR. The client renders its LAST KNOWN ribbon immediately
 * from cache and revalidates in the background, so switching pages never
 * flashes an empty header. Comparing versions is how it learns the cache is
 * stale — and, because the digest covers the exact key set AND the verb each
 * key sits under, a REVOCATION is distinguishable from a GRANT by comparing the
 * sets themselves. That distinction is the point: losing access has to take
 * effect at once, whereas forcing a reload to tell someone they have gained a
 * module would throw away whatever they were typing to deliver news that cannot
 * expose anything.
 */
/** Modules every signed-in person may open, whatever their role: see permission.repo.js. */
const { OPEN_TO_EVERYONE } = repo;

/**
 * @param {object} client  the identity connection: grants are LIVE data
 * @param {object} user
 * @param {object} [o]
 * @param {(read: (client) => Promise<any>) => Promise<any>} [o.inTenant]  where the
 *        approvals are, when the caller reads another mode than the identity (TEST)
 */
async function navAccess(client, user, { inTenant = (read) => read(client) } = {}) {
  const catalogue = await catalogueRepo.listModules();

  // The CEO bypass is not a shortcut here — rbac.js grants the CEO every module
  // regardless of the permission table, so resolving from grants alone would
  // hand a CEO with no explicit rows an empty ribbon over an app that lets them
  // do everything.
  const modules = user.is_ceo
    ? catalogue.map((m) => m.module_key)
    : await repo.visibleModuleKeys(client, user.role_ids || []);

  const visible = new Set(modules.map((k) => String(k).toUpperCase()));
  // A module every signed-in person holds, whatever their role, because its
  // API is ungated and the way to it must never be behind a grant (see
  // OPEN_TO_EVERYONE). Only when the catalogue knows it, so it is placed under
  // its verb like any other key.
  for (const m of catalogue) {
    const key = String(m.module_key).toUpperCase();
    if (OPEN_TO_EVERYONE.includes(key)) visible.add(key);
  }

  // Switched off for the company (decision D3): no role reads it, the CEO's
  // included, and `off` tells the shell why it is gone, so its address shows a
  // switched-off page rather than a request for access.
  const off = await offModules(client);
  for (const key of off) visible.delete(key);

  // The CEO branch mirrors the one above: rbac.js lets the CEO through every
  // action whatever the permission table holds, so reading grant rows would tell
  // a CEO with none that every button on every screen is not theirs.
  const everyAction = Object.keys(repo.WRITE_ACTIONS);
  const actions = user.is_ceo
    ? Object.fromEntries([...visible].sort().map((k) => [k, everyAction]))
    : withoutOff(await repo.grantedActions(client, user.role_ids || []), off);
  const decides = await decidesSomething(client, user, actions, inTenant);
  const groups = [];
  const byGroup = {};
  for (const m of catalogue) {
    if (!visible.has(String(m.module_key).toUpperCase())) continue;
    if (!byGroup[m.group_key]) {
      byGroup[m.group_key] = [];
      groups.push(m.group_key);
    }
    // Uppercased like `modules`, so the client can compare the two sets without
    // knowing that one came from a grant row and the other from the catalogue.
    byGroup[m.group_key].push(String(m.module_key).toUpperCase());
  }

  /*
   * THE DIGEST COVERS THE PARTITION, NOT JUST THE KEYS.
   *
   * It used to hash the module set alone, which was right when the set was the
   * whole answer. `byGroup` changed that: moving a module from one workflow verb
   * to another leaves every key exactly where it was and rearranges the ribbon
   * completely — a tab gains a section, another loses one, and an area can
   * change which tab it lives under entirely. Hashing keys alone reports that as
   * "nothing changed", so the client's revalidation never fires on the one edit
   * whose effect is most visible on screen.
   *
   * Pairs, not a nested structure, because the digest must describe a SET: sort
   * `verb:MOD-xx` and the same partition always hashes the same however the
   * database ordered its rows.
   *
   * A key with no catalogue row — a stale grant against a retired module —
   * hashes as `:MOD-xx`. It has no verb to record, but it is still a real grant
   * whose coming and going has to move the digest.
   */
  const verbOf = new Map(catalogue.map((m) => [String(m.module_key).toUpperCase(), m.group_key]));
  /*
   * AND THE ACTIONS. A role that loses `create` on a module it can still read has
   * the same key set under the same tabs, and a different set of buttons. The
   * digest is the "did anything move" hint, so it has to move for that too.
   * Appended after the partition and only when there is something to append,
   * so a caller with read-only grants hashes exactly as it did before.
   */
  const held = Object.keys(actions)
    .sort()
    .map((key) => `${key}=${[...actions[key]].sort().join("+")}`)
    .join(",");
  const version = crypto
    .createHash("sha1")
    .update(
      [...visible]
        .map((key) => `${verbOf.get(key) ?? ""}:${key}`)
        .sort()
        .join(",") + (held ? `|${held}` : "") + (off.length ? `|off:${off.join(",")}` : "") + (decides ? "|decides" : ""),
    )
    .digest("hex")
    .slice(0, 12);

  return { modules: [...visible].sort(), actions, groups, byGroup, isCeo: Boolean(user.is_ceo), decides, version, off };
}

/** The company's off modules; none when the switch cannot be read (the routes still refuse). */
async function offModules(client) {
  try {
    return await featureModules.offModuleKeys(client);
  } catch (err) {
    // taxonomy: degraded-optional — the shell then offers what `requireFeature`
    // still refuses, which is the state before D3; the refusal is the control.
    logger.warn({ err }, "[permissions] company feature switch unreadable: nothing hidden for it");
    return [];
  }
}

/**
 * Does anything come to this person to be approved? Whoever holds `approve` on a
 * register answers from the grants already read; only the others are looked up.
 */
async function decidesSomething(client, user, actions, inTenant) {
  const approves = Object.keys(actions).filter((key) => actions[key].includes("approve"));
  if (user.is_ceo || approves.length) return true;
  try {
    const roleIds = user.role_ids || [];
    const grants = await require("../../../shared/cache/identity-cache").getDecisionGrants(client, roleIds);
    return await inTenant((c) => require("../../workflow/workflow.repo").decides(c, { userId: user.user_id, roleIds, moduleKeys: approves, grants }));
  } catch (err) {
    // taxonomy: degraded-optional — the page is then not offered, which is how it
    // was before; what waits is still in Awaiting Me and in the notification.
    logger.warn({ err }, "[permissions] what this person decides could not be read: Approvals is not offered for it");
    return false;
  }
}

const withoutOff = (actions, off) =>
  off.length ? Object.fromEntries(Object.entries(actions || {}).filter(([k]) => !off.includes(String(k).toUpperCase()))) : actions;

const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");
const identityCache = require("../../../shared/cache/identity-cache");
const roleKpi = require("../role_kpi/role_kpi.service");
const events = require("./permission.events");
const guard = require("./grant-guard");

const base = makeService({ repo, moduleKey: events.MODULE, entity: "permission", events, deleteMode: "hard"});

/**
 * Grant-loss housekeeping for the Control Tower band (KPI guide §7.2): a
 * module losing `can_read` retires its tiles from that role's scope/default/
 * lock rows, so re-granting the module means a DEFAULT band, not a resurrected
 * one. Deliberately not part of the grant transaction: the revocation is the
 * security act and is already committed; a display-config tidy-up failing on
 * top of it must never roll a revocation back. A logged skip is the whole
 * failure mode — and the read-time eligibility filter (§4) makes even a
 * skipped prune inert for what users see.
 */
async function pruneRoleKpiBestEffort(client, roleId, why) {
  if (!roleId) return;
  try {
    await roleKpi.pruneUnreadable(client, roleId);
  } catch (err) {
    logger.warn({ err, roleId, why }, "[permissions] role KPI config prune skipped");
  }
}

const isUnreadable = (row) => !row || row.can_read !== true;

module.exports = {
  navAccess,
  ...base,
  // Unpaginated read for the matrix editor — see permission.repo.listAll for
  // why the paginated list() is unsafe there.
  listAll: (client) => repo.listAll(client),
  async create(client, args) {
    await guard.assertMayGrant(client, args.actor, { roleId: args.data && args.data.role_id, rows: [args.data || {}] });
    const row = await base.create(client, args);
    await identityCache.invalidateGrants();
    if (isUnreadable(row)) await pruneRoleKpiBestEffort(client, row && row.role_id, "create");
    return row;
  },
  async update(client, args) {
    const current = await repo.findById(client, args.id);
    if (current) {
      await guard.assertMayGrant(client, args.actor, { roleId: current.role_id, rows: [{ ...current, ...(args.patch || {}) }] });
    }
    const row = await base.update(client, args);
    await identityCache.invalidateGrants();
    if (isUnreadable(row)) await pruneRoleKpiBestEffort(client, row && row.role_id, "update");
    return row;
  },
  async archive(client, args) {
    // Read the grant BEFORE the hard delete: the row is the only place that
    // says which role's band this revocation touches, and `base.archive`
    // answers without the payload. A `null` here just means the row was
    // already gone — there is nothing to prune and nothing to report.
    const before = await repo.findById(client, args.id);
    if (before) await guard.assertMayGrant(client, args.actor, { roleId: before.role_id });
    const row = await base.archive(client, args);
    await identityCache.invalidateGrants();
    if (before) await pruneRoleKpiBestEffort(client, before.role_id, "archive");
    return row;
  },

  // Upsert by (role_id, module_key) — what the grant-matrix uses. Emits the
  // security-critical permission.changed event (→ Watch-the-Watcher) and
  // invalidates the grant cache, same as create/update above.
  async upsertGrant(client, { data, actor }) {
    // A person's own extras (14950) are written through PUT /users/:id/extras,
    // which refuses your own. This door would otherwise skip that check.
    const { rows: owner } = await client.query(
      "SELECT personal_user_id FROM role WHERE role_id = $1", [data.role_id]);
    if (owner[0] && owner[0].personal_user_id) {
      throw new AppError("PERSONAL_ROLE", "This is one person's own access. Change it on that person.", 409);
    }
    await guard.assertMayGrant(client, actor, { roleId: data.role_id, rows: [data] });
    const row = await repo.upsertGrant(client, data);
    await identityCache.invalidateGrants();
    if (isUnreadable(row)) await pruneRoleKpiBestEffort(client, row && row.role_id, "upsertGrant");
    await emitEvent(client, {
      eventTypeKey: events.UPDATED, // "permission.changed"
      moduleKey: events.MODULE,
      entityRef: `permission:${row.permission_id}`,
      actorUserId: actor.user_id,
    });
    // Snapshot actor identity (0510) — a role×module grant change is a
    // security-critical event (see Watch-the-Watcher fan-out in emit.js) and
    // deserves the "Sensitive" badge in the Control Tower reader too.
    await audit(client, {
      actorUserId: actor.user_id,
      actorName: actor.display_name || actor.email || null,
      actorEmail: actor.email || null,
      action: events.UPDATED,
      moduleKey: events.MODULE,
      entityRef: `permission:${row.permission_id}`,
      after: row,
      isSensitive: true,
    });
    return row;
  },
};
