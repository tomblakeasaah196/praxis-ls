/**
 * Platform tenant-control service — the operations the company dashboard drives.
 * All writes land in platform.platform_audit (platform-level Watch-the-Watcher).
 * Feature changes re-project into the tenant DB feature_state.
 */
"use strict";

const { config } = require("../../config/env");
const { logger } = require("../../config/logger");
const m = require("./migrator");
const provisioning = require("./provisioning.service");
const registry = require("../tenant/registry.service");
const companyWall = require("../tenant/company-wall.service");
const publicHead = require("../../shared/http/public-head");
const publicWebPaths = require("../../shared/http/public-web-paths");
const dnsTarget = require("../../shared/net/dns-target");
const dnsPromises = require("dns").promises;
const { AppError } = require("../../utils/errors");

async function withPlatform(fn) {
  const pf = m.client(config.DB_NAME);
  await pf.connect();
  try {
    return await fn(pf);
  } finally {
    await pf.end();
  }
}

async function audit(pf, actorId, tenantId, action, entityRef, payload) {
  await pf.query(
    "INSERT INTO platform.platform_audit (actor_id, tenant_id, action, entity_ref, payload) VALUES ($1,$2,$3,$4,$5)",
    [actorId, tenantId, action, entityRef, payload || {}],
  );
}

async function tenantIdOf(pf, slug) {
  const { rows } = await pf.query(
    "SELECT tenant_id FROM platform.tenant WHERE slug=$1",
    [slug],
  );
  if (rows.length === 0) {
    const e = new Error(`tenant '${slug}' not found`);
    e.status = 404;
    throw e;
  }
  return rows[0].tenant_id;
}

function list() {
  return withPlatform(async (pf) => {
    const { rows } = await pf.query(
      "SELECT t.slug, t.display_name, t.status, t.is_live, t.sandbox_wipe_days, " +
        // Surfaced because the console could not answer "when was this sandbox
        // last rebuilt?" — the column existed and never left the database.
        "t.last_sandbox_wipe_at, " +
        "p.code AS plan, td.db_name, td.capacity_tier, td.region, td.tenant_owned, " +
        "s.host AS subdomain, " +
        "(SELECT count(*) FROM platform.tenant_feature_override o WHERE o.tenant_id=t.tenant_id) AS overrides " +
        "FROM platform.tenant t " +
        "LEFT JOIN platform.plan p ON p.plan_id=t.plan_id " +
        "LEFT JOIN platform.tenant_database td ON td.tenant_id=t.tenant_id " +
        "LEFT JOIN platform.subdomain s ON s.tenant_id=t.tenant_id AND s.is_primary " +
        "ORDER BY t.created_at DESC",
    );
    return rows;
  });
}

function get(slug) {
  return withPlatform(async (pf) => {
    await tenantIdOf(pf, slug);
    const t = await pf.query(
      "SELECT t.*, p.code AS plan_code FROM platform.tenant t " +
        "LEFT JOIN platform.plan p ON p.plan_id=t.plan_id WHERE t.slug=$1",
      [slug],
    );
    const db = await pf.query(
      "SELECT td.* FROM platform.tenant_database td JOIN platform.tenant t ON t.tenant_id=td.tenant_id WHERE t.slug=$1",
      [slug],
    );
    const subs = await pf.query(
      "SELECT s.* FROM platform.subdomain s JOIN platform.tenant t ON t.tenant_id=s.tenant_id WHERE t.slug=$1",
      [slug],
    );
    return { ...t.rows[0], database: db.rows[0] || null, subdomains: subs.rows };
  });
}

/**
 * Has each of this tenant's hosts actually been pointed at us?
 *
 * Registering a domain writes the row that makes it serve the public site; it
 * does NOT make the domain resolve. That half lives at the client's registrar,
 * and it is the step most likely to be half-done — added to the wrong zone,
 * added as a CNAME on an apex that cannot take one, or simply not added yet.
 * Until now the only way to find out was to load the site and interpret a TLS
 * error, which is a bad instrument: it cannot tell "not pointed yet" from
 * "pointed at the old host", and those need different replies.
 *
 * Read-only and computed live. Nothing is stored, so there is no cached verdict
 * to go stale the moment somebody edits a zone — the answer is always as fresh
 * as the lookup, which is the whole point of a Check button.
 *
 * Every host is resolved, not just custom ones: a workspace host that stopped
 * resolving is worth seeing in the same list, and special-casing it would mean
 * the one row you most want explained is the row that is missing.
 */
function checkDomainDns(slug, { resolveA } = {}) {
  const lookup = resolveA || ((host) => dnsPromises.resolve4(host));
  return withPlatform(async (pf) => {
    const { rows } = await pf.query(
      "SELECT s.host, s.surface, s.is_custom_domain, s.is_primary FROM platform.subdomain s " +
        "JOIN platform.tenant t ON t.tenant_id=s.tenant_id WHERE t.slug=$1 ORDER BY s.host",
      [slug],
    );
    const expected = config.PUBLIC_INGRESS_IP;
    return Promise.all(
      rows.map(async (row) => ({
        ...(await dnsTarget.checkHost(row.host, expected, lookup)),
        surface: row.surface,
        is_custom_domain: row.is_custom_domain,
        is_primary: row.is_primary,
      })),
    );
  });
}

function setStatus(slug, status, action, actorId) {
  return withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    const { rows } = await pf.query(
      "UPDATE platform.tenant SET status=$2 WHERE tenant_id=$1 RETURNING slug, status",
      [id, status],
    );
    await audit(pf, actorId, id, action, slug, { status });
    logger.info({ slug, status }, "tenant status changed");
    return rows[0];
  });
}

const suspend = (slug, actorId) =>
  setStatus(slug, "SUSPENDED", "tenant.suspended", actorId);
const resume = (slug, actorId) =>
  setStatus(slug, "LIVE", "tenant.resumed", actorId);

function goLive(slug, actorId) {
  return withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    const { rows } = await pf.query(
      "UPDATE platform.tenant SET is_live=true, status='LIVE' WHERE tenant_id=$1 RETURNING slug, is_live",
      [id],
    );
    await audit(pf, actorId, id, "tenant.went_live", slug, {});
    return rows[0];
  });
}

/** Change a tenant's plan, then re-project features so the new plan's included
 *  set takes effect immediately in the tenant DB (same re-projection as a
 *  feature override). Per-tenant overrides are preserved (they still win over
 *  the plan). */
async function setPlan(slug, planCode, actorId) {
  await withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    const plan = await pf.query(
      "SELECT plan_id FROM platform.plan WHERE code=$1",
      [planCode],
    );
    if (plan.rows.length === 0) {
      const e = new Error(`unknown plan '${planCode}'`);
      e.status = 400;
      throw e;
    }
    await pf.query("UPDATE platform.tenant SET plan_id=$2 WHERE tenant_id=$1", [
      id,
      plan.rows[0].plan_id,
    ]);
    await audit(pf, actorId, id, "tenant.plan_changed", slug, { plan: planCode });
    logger.info({ slug, plan: planCode }, "tenant plan changed");
  });
  await provisioning.projectFeatures(slug);
  return { slug, plan: planCode };
}

function setCapacity(slug, tier, actorId) {
  return withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    await pf.query(
      "UPDATE platform.tenant_database SET capacity_tier=$2 WHERE tenant_id=$1",
      [id, tier],
    );
    await audit(pf, actorId, id, "tenant.capacity_set", slug, { tier });
    return { slug, capacity_tier: tier };
  });
}

/**
 * Hosts a tenant must never be able to claim.
 *
 * `platform.subdomain.host` is UNIQUE, so one host can only ever mean one
 * tenant — that part was always safe. What was not guarded is that a row could
 * be written for `admin.`, `console.`, `api.` or the apex, which
 * `hostTenantResolver` short-circuits into `req.isPlatform` before it ever looks
 * for a tenant. The row would then sit in the table doing nothing, and the
 * person who added it would be left wondering why their customer's domain
 * resolves to a login screen for the platform. Refusing is a better answer than
 * a silent no-op.
 */
function reservedHosts() {
  const base = String(config.APP_BASE_DOMAIN || "").toLowerCase();
  return new Set([base, `admin.${base}`, `console.${base}`, `api.${base}`, "localhost"]);
}

/** A hostname, not a URL: no scheme, no path, no port, no trailing dot. */
function normaliseHost(input) {
  const host = String(input || "").trim().toLowerCase().replace(/\.$/, "");
  if (!host) throw new AppError("BAD_HOST", "A hostname is required.", 400);
  if (/[/\\:?#\s]/.test(host)) {
    throw new AppError("BAD_HOST", "Enter a hostname on its own: no scheme, port or path.", 400);
  }
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) {
    throw new AppError("BAD_HOST", `'${host}' is not a valid hostname.`, 400);
  }
  if (reservedHosts().has(host)) {
    throw new AppError("RESERVED_HOST", `'${host}' is a platform host and cannot be given to a tenant.`, 409);
  }
  return host;
}

/**
 * Register another host for a tenant, and say what it serves.
 *
 * `surface` is the whole point: 'public' means this host serves the marketing
 * site and external portal at its ROOT and never the staff workspace, which is
 * what a tenant wants for a domain their own clients visit. See
 * migrations/platform/0103_subdomain_surface.sql.
 *
 * Not primary. `is_primary` drives the uptime probe and the console's tenant
 * list, and both mean "where this tenant's workspace lives" — a marketing domain
 * is a second address, not a replacement for the first.
 */
function addDomain(slug, { host, surface }, actorId) {
  const h = normaliseHost(host);
  const sf = surface === "public" ? "public" : "erp";
  return withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    const { rows } = await pf.query(
      `INSERT INTO platform.subdomain (tenant_id, host, is_primary, is_custom_domain, surface)
       VALUES ($1, $2, false, true, $3)
       ON CONFLICT (host) DO NOTHING
       RETURNING host, surface, public_base, is_primary, is_custom_domain`,
      [id, h, sf],
    );
    if (!rows[0]) {
      // UNIQUE on host, so a conflict means some tenant already has it — and
      // which tenant is not this caller's business to learn.
      throw new AppError("HOST_TAKEN", `'${h}' is already registered.`, 409);
    }
    await audit(pf, actorId, id, "tenant.domain_added", slug, { host: h, surface: sf });
    registry.invalidateHost(h);
    // The head cache keys off the host too: without this a domain that just
    // changed what it serves keeps describing itself the old way for 5 minutes.
    publicHead.invalidateHost(h);
    return rows[0];
  });
}

/**
 * Flip what an existing host serves.
 *
 * The registry caches a resolved host for a minute, so without the
 * invalidation below this would appear not to have worked for up to 60 seconds —
 * long enough for someone to press it again and assume it is broken.
 */
/**
 * Where this host serves the marketing site.
 *
 * The word ends up in every URL the tenant prints, emails or gives to a search
 * engine, so it is theirs to choose — but not from an unbounded set. The refusal
 * list lives in `shared/http/public-web-paths.js` next to the route table it has
 * to agree with: a tenant mounted at `/settings` would shadow the staff screen of
 * the same name on the same origin, and whoever typed it would have no idea that
 * was what they had done.
 *
 * `/portal` is refused too, and is not settable anywhere: invitation emails
 * already in circulation point at it.
 */
function setDomainBase(slug, { host, base }, actorId) {
  const h = String(host || "").trim().toLowerCase();
  const problem = publicWebPaths.baseProblem(base);
  if (problem) throw new AppError("BAD_BASE", problem, 400);
  const b = publicWebPaths.normaliseBase(base);
  return withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    const { rows } = await pf.query(
      `UPDATE platform.subdomain SET public_base=$3
        WHERE tenant_id=$1 AND host=$2
        RETURNING host, surface, public_base, is_primary, is_custom_domain`,
      [id, h, b],
    );
    if (!rows[0]) throw new AppError("NOT_FOUND", `'${h}' is not a host of this tenant.`, 404);
    await audit(pf, actorId, id, "tenant.domain_base_set", slug, { host: h, base: b });
    registry.invalidateHost(h);
    publicHead.invalidateHost(h);
    return rows[0];
  });
}

/**
 * Take a host away from a tenant.
 *
 * The console could add a domain and never remove one, so a rehearsal host
 * (staging.smartls.cm) stayed registered and served the site after the tenant
 * moved to its real domain.
 *
 * Two refusals, both 409:
 *   · the PRIMARY host is where the tenant's staff sign in and what the uptime
 *     probe watches; removing it would leave the workspace with no address.
 *   · the LAST host, for the same reason, whatever its flags say.
 *
 * Read and delete under one lock on the tenant's rows, so two removals racing
 * cannot each see "one other host left" and together remove both.
 */
function removeDomain(slug, { host }, actorId) {
  const h = String(host || "").trim().toLowerCase().replace(/\.$/, "");
  if (!h) throw new AppError("BAD_HOST", "A hostname is required.", 400);
  return withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    await pf.query("BEGIN");
    let removed;
    try {
      const { rows } = await pf.query(
        "SELECT lower(host::text) AS host, is_primary, surface FROM platform.subdomain WHERE tenant_id=$1 FOR UPDATE",
        [id],
      );
      removed = rows.find((r) => r.host === h);
      if (!removed) throw new AppError("NOT_FOUND", `'${h}' is not a host of this tenant.`, 404);
      if (removed.is_primary) {
        throw new AppError("PRIMARY_HOST", `'${h}' is where this tenant's staff sign in, so it cannot be removed.`, 409);
      }
      if (rows.length <= 1) {
        throw new AppError("LAST_HOST", `'${h}' is this tenant's only host, so it cannot be removed.`, 409);
      }
      await pf.query("DELETE FROM platform.subdomain WHERE tenant_id=$1 AND host=$2", [id, h]);
      await audit(pf, actorId, id, "tenant.domain_removed", slug, { host: h, surface: removed.surface });
      await pf.query("COMMIT");
    } catch (err) {
      await pf.query("ROLLBACK").catch(() => { /* @silent:teardown: the rollback IS the cleanup */ });
      throw err;
    }
    // Both caches key off the host: without these the removed domain keeps
    // resolving to the tenant for up to a minute, and its head for five.
    registry.invalidateHost(h);
    publicHead.invalidateHost(h);
    return { host: h, removed: true };
  });
}

function setDomainSurface(slug, { host, surface }, actorId) {
  const h = String(host || "").trim().toLowerCase();
  const sf = surface === "public" ? "public" : "erp";
  return withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    const { rows } = await pf.query(
      `UPDATE platform.subdomain SET surface=$3
        WHERE tenant_id=$1 AND host=$2
        RETURNING host, surface, public_base, is_primary, is_custom_domain`,
      [id, h, sf],
    );
    if (!rows[0]) throw new AppError("NOT_FOUND", `'${h}' is not a host of this tenant.`, 404);
    await audit(pf, actorId, id, "tenant.domain_surface_set", slug, { host: h, surface: sf });
    registry.invalidateHost(h);
    // The head cache keys off the host too: without this a domain that just
    // changed what it serves keeps describing itself the old way for 5 minutes.
    publicHead.invalidateHost(h);
    return rows[0];
  });
}

function setSandboxInterval(slug, days, actorId) {
  return withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    await pf.query(
      "UPDATE platform.tenant SET sandbox_wipe_days=$2 WHERE tenant_id=$1",
      [id, days],
    );
    // 0 = never auto-wipe (0102). The scheduler already handled it; the CHECK
    // constraint made it unstorable, so the documented opt-out did not exist.
    await audit(pf, actorId, id, "tenant.sandbox_interval_set", slug, {
      days,
      auto_wipe: days > 0,
    });
    return { slug, sandbox_wipe_days: days };
  });
}

/** Give the tenant its switches, and make the app forget who saw whom when the company wall is one of them. */
async function projectSwitch(slug, featureKey) {
  await provisioning.projectFeatures(slug);
  if (featureKey === companyWall.FEATURE_KEY) await companyWall.forget(slug);
}

async function setFeature(slug, featureKey, state, actorId) {
  if (featureKey === companyWall.FEATURE_KEY && state === "on") {
    await require("./company-wall-switch.service").assertMayTurnOn(slug);
  }
  await withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    const exists = await pf.query(
      "SELECT 1 FROM platform.feature_catalogue WHERE feature_key=$1",
      [featureKey],
    );
    if (exists.rows.length === 0) {
      const e = new Error(`unknown feature '${featureKey}'`);
      e.status = 400;
      throw e;
    }
    await pf.query(
      "INSERT INTO platform.tenant_feature_override (tenant_id, feature_key, state, changed_by) " +
        "VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, feature_key) DO UPDATE " +
        "SET state=EXCLUDED.state, changed_by=EXCLUDED.changed_by, changed_at=now()",
      [id, featureKey, state, actorId],
    );
    await audit(pf, actorId, id, "feature.toggled", `${slug}:${featureKey}`, {
      state,
    });
  });
  await projectSwitch(slug, featureKey);
  return { slug, feature_key: featureKey, state };
}

async function clearFeatureOverride(slug, featureKey, actorId) {
  await withPlatform(async (pf) => {
    const id = await tenantIdOf(pf, slug);
    await pf.query(
      "DELETE FROM platform.tenant_feature_override WHERE tenant_id=$1 AND feature_key=$2",
      [id, featureKey],
    );
    await audit(
      pf,
      actorId,
      id,
      "feature.override_cleared",
      `${slug}:${featureKey}`,
      {},
    );
  });
  await projectSwitch(slug, featureKey);
  return { slug, feature_key: featureKey };
}

function resolvedFeatures(slug) {
  return withPlatform(async (pf) => {
    await tenantIdOf(pf, slug);
    const { rows } = await pf.query(
      "SELECT fc.feature_key, fc.name, fc.module_key, " +
        "CASE WHEN ov.state IS NOT NULL THEN ov.state WHEN pf.included THEN fc.default_state ELSE 'off' END AS state, " +
        "CASE WHEN ov.state IS NOT NULL THEN 'override' WHEN pf.included THEN 'plan' ELSE 'default' END AS source " +
        "FROM platform.tenant t JOIN platform.feature_catalogue fc ON true " +
        "LEFT JOIN platform.plan_feature pf ON pf.feature_key=fc.feature_key AND pf.plan_id=t.plan_id " +
        "LEFT JOIN platform.tenant_feature_override ov ON ov.feature_key=fc.feature_key AND ov.tenant_id=t.tenant_id " +
        "WHERE t.slug=$1 ORDER BY fc.feature_key",
      [slug],
    );
    return rows;
  });
}

/**
 * Recent platform audit trail (Watch-the-Watcher). Read-only, joins actor +
 * tenant for human-readable names. Optional `slug` scopes to one tenant.
 */
function recentAudit({ slug, limit } = {}) {
  return withPlatform(async (pf) => {
    const lim = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
    const params = [];
    let where = "";
    if (slug) {
      await tenantIdOf(pf, slug); // 404s on unknown slug
      params.push(slug);
      where = "WHERE t.slug = $1";
    }
    const { rows } = await pf.query(
      "SELECT a.audit_id, a.action, a.entity_ref, a.payload, a.ip, a.created_at, " +
        "u.full_name AS actor_name, u.email AS actor_email, " +
        "t.slug AS tenant_slug, t.display_name AS tenant_name " +
        "FROM platform.platform_audit a " +
        "LEFT JOIN platform.platform_user u ON u.platform_user_id = a.actor_id " +
        "LEFT JOIN platform.tenant t ON t.tenant_id = a.tenant_id " +
        where +
        " ORDER BY a.created_at DESC LIMIT " +
        lim,
      params,
    );
    return rows;
  });
}

const listModules = () =>
  withPlatform((pf) =>
    pf
      .query("SELECT * FROM platform.module_catalogue ORDER BY sort_order")
      // The screen names in @praxis/shared, the same ones the tenant's access
      // editor shows (catalogue.repo.js `named`).
      .then((r) => r.rows.map(require("../../modules/catalogue/catalogue.repo").named)),
  );
const listFeatures = () =>
  withPlatform((pf) =>
    pf
      .query("SELECT * FROM platform.feature_catalogue ORDER BY feature_key")
      .then((r) => r.rows),
  );
const listPlans = () =>
  withPlatform((pf) =>
    pf.query("SELECT * FROM platform.plan ORDER BY code").then((r) => r.rows),
  );

module.exports = {
  withPlatform,
  audit,
  tenantIdOf,
  checkDomainDns,
  addDomain,
  removeDomain,
  setDomainSurface,
  setDomainBase,
  list,
  get,
  suspend,
  resume,
  goLive,
  setPlan,
  setCapacity,
  setSandboxInterval,
  setFeature,
  clearFeatureOverride,
  resolvedFeatures,
  recentAudit,
  listModules,
  listFeatures,
  listPlans,
};
