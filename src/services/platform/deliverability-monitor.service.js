/**
 * Email Deliverability, the admin console's monitor of every tenant's sending
 * domains (SET-04, owner decision 10/12/2026).
 *
 * WHAT MOVED. Deliverability used to be a tenant screen (Settings, then
 * Deliverability) and a tenant notification to the CEOs when a record went
 * from PASS to FAIL. The owner's answer was "Praxis only; the tenant no longer
 * receives any deliverability alert or notification". The checks themselves
 * did not change: `modules/mail/deliverability/deliverability.service.js`
 * still writes one `domain_health_check` row per record per check in each
 * tenant's LIVE schema, from the daily job. What changed is who reads them and
 * who is told: this file, and Praxis's morning summary.
 *
 * WHY THE PAGE READS EACH TENANT ON OPEN. There is no platform copy of the
 * rows, so the overview visits every LIVE tenant once, one after another
 * (never in parallel: a page load must not open a connection to every tenant
 * at once, which is the query shape that once took the fleet down), and asks
 * for the latest row per domain and record, an indexed read
 * (ix_domain_health_latest). A tenant that cannot be read is listed with its
 * error rather than dropped, so a dead database reads as a problem and not as
 * an organisation with nothing to send.
 *
 * WHY CHECK NOW RUNS IN THE REQUEST. It is one tenant's DNS and blocklist
 * lookups, seconds and not minutes, and its whole value is the operator seeing
 * the answer after fixing a record. The daily job still runs on its own clock.
 *
 * Every dependency is injectable for the tests; the defaults are the real
 * registry and the real alert routing.
 */
"use strict";

const { logger } = require("../../config/logger");
const { AppError } = require("../../utils/errors");
const deliverability = require("../../modules/mail/deliverability/deliverability.service");
const repo = require("../../modules/mail/deliverability/deliverability.repo");
const { SYSTEM } = require("../../shared/db/viewer");

/** The records the checks write, in the order the console shows them. */
const RECORDS = ["SPF", "DKIM", "DMARC", "MX", "PTR", "RBL"];

/** The morning summary's event for a PASS to FAIL transition. */
const EVENT = "mail.deliverability.regressed";

/** Worst first: one failing record makes the domain fail. */
const RANK = { FAIL: 3, UNKNOWN: 2, PASS: 1 };

const registry = () => require("../tenant/registry.service");
const defaultList = () => registry().listActiveTenants();
const defaultWith = (meta, env, fn) => registry().withTenantConnection(meta, env, fn, { viewer: SYSTEM });
const defaultResolve = (slug) => registry().resolveBySlug(slug);
const defaultRaise = (a) => require("./alert-routing.service").raise(a);

const errText = (err) => String((err && (err.message || err.code)) || err || "unknown error").slice(0, 200);
const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);

/** A verdict older than this is not shown as the domain's current state. The
 *  daily job checks every domain, so a domain this old has stopped being checked. */
const STALE_MS = 3 * 24 * 60 * 60 * 1000;
/** Rows written by one run of the checks land within seconds of each other. A
 *  record older than its domain's newest run by more than this is left over
 *  from an earlier run (a PTR row from before the check stopped writing one
 *  for a provider's server), and is not part of the current answer. */
const RUN_MS = 60 * 60 * 1000;

/**
 * The latest rows of one tenant, one entry per domain it sends from TODAY.
 *
 * Only `sending` decides which domains are listed: a domain checked once and
 * no longer used (its rows stay, they are history) is not listed, and a domain
 * in use that has never been checked is listed with no records, so "never
 * checked" is visible rather than indistinguishable from "fine".
 *
 *   stale   the newest check is older than STALE_MS: the verdict is shown as
 *           what was found then, and is not counted as failing now.
 *   hosted  no reverse DNS or blocklist row in the current run: the mail
 *           leaves through a provider's servers, whose reputation is theirs.
 */
function shape(latest, sending = [], now = Date.now()) {
  const byDomain = new Map();
  for (const d of sending) {
    if (!d) continue;
    const key = String(d).toLowerCase();
    byDomain.set(key, { domain: key, verdict: null, last_checked_at: null, stale: false, hosted: true, records: {} });
  }
  const rows = latest.filter((r) => byDomain.has(String(r.domain).toLowerCase()));
  const newest = new Map();
  for (const r of rows) {
    const d = String(r.domain).toLowerCase();
    const at = iso(r.checked_at);
    if (at && (!newest.get(d) || at > newest.get(d))) newest.set(d, at);
  }
  for (const r of rows) {
    const d = String(r.domain).toLowerCase();
    const e = byDomain.get(d);
    const at = iso(r.checked_at);
    const top = newest.get(d);
    if (at && top && Date.parse(top) - Date.parse(at) > RUN_MS) continue;
    e.records[r.record] = {
      verdict: r.verdict,
      value: r.value || null,
      suggestion: r.suggestion || null,
      selector: r.selector || null,
      checked_at: at,
    };
    if (r.record === "PTR" || r.record === "RBL") e.hosted = false;
    if (at && (!e.last_checked_at || at > e.last_checked_at)) e.last_checked_at = at;
    if (!e.verdict || (RANK[r.verdict] || 0) > (RANK[e.verdict] || 0)) e.verdict = r.verdict;
  }
  for (const e of byDomain.values()) {
    e.stale = !!e.last_checked_at && now - Date.parse(e.last_checked_at) > STALE_MS;
  }
  return [...byDomain.values()].sort((a, b) => a.domain.localeCompare(b.domain));
}

/** Whether a domain counts among the failing: a current FAIL, never a stale one. */
const failingNow = (d) => d.verdict === "FAIL" && !d.stale;

/** One tenant's latest state, read from its LIVE schema. */
async function readTenant(client) {
  const latest = await deliverability.dashboard(client);
  const sending = await repo.sendingDomains(client);
  return shape(latest, sending);
}

/**
 * Every LIVE tenant, each with its sending domains' latest verdicts. Never
 * throws for one tenant: its row carries `ok: false` and the reason.
 */
async function overview({ listTenants = defaultList, withTenant = defaultWith } = {}) {
  const tenants = [];
  for (const t of await listTenants()) {
    const base = { slug: t.slug, display_name: t.display_name || t.slug, tenant_id: t.tenant_id };
    try {
      const domains = await withTenant(t, "live", readTenant);
      tenants.push({ ...base, ok: true, error: null, domains });
    } catch (err) {
      logger.warn({ err: errText(err), tenant: t.slug }, "deliverability monitor: tenant not readable");
      tenants.push({ ...base, ok: false, error: errText(err), domains: [] });
    }
  }
  const domains = tenants.flatMap((t) => t.domains);
  return {
    tenants,
    totals: {
      tenants: tenants.length,
      unreadable: tenants.filter((t) => !t.ok).length,
      domains: domains.length,
      failing: domains.filter(failingNow).length,
      stale: domains.filter((d) => d.stale).length,
      never_checked: domains.filter((d) => !d.last_checked_at).length,
    },
    read_at: new Date().toISOString(),
  };
}

async function liveTenant(slug, resolve) {
  const meta = await resolve(slug);
  if (!meta) throw new AppError("NOT_FOUND", `No organisation "${slug}"`, 404);
  if (meta.status && meta.status !== "LIVE") {
    throw new AppError("TENANT_NOT_LIVE", `"${slug}" is not active and its mail is not checked`, 409);
  }
  return meta;
}

/** One domain's check history, newest first. */
async function history({ slug, domain, limit = 50 }, { resolve = defaultResolve, withTenant = defaultWith } = {}) {
  const meta = await liveTenant(slug, resolve);
  const d = String(domain || "").trim().toLowerCase();
  const rows = await withTenant(meta, "live", (c) => deliverability.history(c, d, { limit }));
  return {
    slug: meta.slug,
    domain: d,
    rows: rows.map((r) => ({
      record: r.record,
      verdict: r.verdict,
      value: r.value || null,
      suggestion: r.suggestion || null,
      selector: r.selector || null,
      checked_at: iso(r.checked_at),
    })),
  };
}

/**
 * Tell Praxis about PASS to FAIL transitions: a notice for the 8am summary,
 * never the tenant. One notice per tenant per run, listing every record that
 * fell. Never throws: the stored FAIL rows are the record either way.
 */
async function reportRegressions(meta, result, { raise = defaultRaise } = {}) {
  const fell = ((result && result.results) || []).flatMap((r) => r.regressions || []);
  if (!fell.length) return { reported: 0 };
  const domains = [...new Set(fell.map((g) => g.domain))];
  const detail = fell
    .map((g) => `${g.domain} ${g.record}: ${g.from} to ${g.to}${g.suggestion ? `. ${g.suggestion}` : ""}`)
    .join("\n");
  try {
    await raise({
      event: EVENT,
      severity: "notify",
      tenant: meta.slug,
      subject: `Email deliverability fell for ${domains.join(", ")}`,
      detail,
    });
  } catch (err) {
    logger.warn({ err: errText(err), tenant: meta.slug }, "deliverability monitor: the summary notice failed");
  }
  return { reported: fell.length };
}

/**
 * Check Now: run every sending domain of one LIVE tenant, report any fall to
 * Praxis, and answer with the tenant's fresh state for the page to redraw.
 */
async function checkTenant(
  { slug },
  { resolve = defaultResolve, withTenant = defaultWith, raise = defaultRaise } = {},
) {
  const meta = await liveTenant(slug, resolve);
  const { result, domains } = await withTenant(meta, "live", async (c) => {
    const out = await deliverability.checkAll(c);
    return { result: out, domains: await readTenant(c) };
  });
  const { reported } = await reportRegressions(meta, result, { raise });
  return {
    slug: meta.slug,
    checked: result.domains,
    regressions: reported,
    domains,
    checked_at: new Date().toISOString(),
  };
}

module.exports = { overview, history, checkTenant, reportRegressions, shape, failingNow, RECORDS, EVENT, STALE_MS };
