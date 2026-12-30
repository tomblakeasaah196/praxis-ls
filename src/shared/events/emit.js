/**
 * Event + audit helpers for module services. Runs on the tenant connection.
 *   emitEvent  → live.event_log (drives notifications, workflows, compliance)
 *   audit      → live.immutable_ledger (append-only trail; 10-year retention)
 * Both are best-effort-safe: a logging failure must not break the business op,
 * EXCEPT audit of security-critical actions which should bubble up.
 *
 * Watch-the-Watcher (PRD §5.7, WORK_TO_BE_DONE.md Phase 0) is implemented
 * *here*, centrally, so every security-critical event is caught no matter which
 * module emits it — rather than wiring a notifier into each of the three
 * (permission/role/field_visibility) services separately and missing the next
 * one someone adds. The `event_type.is_security_critical` flag (seeded in
 * 9020_seed_rbac_events.sql) is the single source of truth:
 *   - the event_log row's priority is forced to HIGH for those events, and
 *   - a HIGH IN_APP notification is fanned out to every active CEO / MANAGEMENT
 *     user (the "watchers").
 * Both run in the caller's transaction, so the notification is atomic with the
 * change that triggered it. The fan-out is a single INSERT…SELECT guarded by an
 * EXISTS on is_security_critical, so it is a no-op (zero rows) for the ~99% of
 * events that are NORMAL — no branching round-trip in JS.
 */
"use strict";

const { categoryFor } = require("../notifications/categories");
const { criticalFrench } = require("../notifications/critical-words");
const { resolve, describe } = require("../notifications/record-label");
const requestContext = require("../../config/request-context");
const { asSystem } = require("../db/viewer");
const { changeIn, keptWith } = require("../records/change");

// Roles that receive Watch-the-Watcher alerts (role.code, seeded in
// 9020_seed_rbac_events.sql). CEO already sees everything by design; MANAGEMENT
// is the oversight tier per the RBAC journey doc.
const WATCHER_ROLE_CODES = ["CEO", "MANAGEMENT"];

/** "permission.changed" → "Permission changed" (for human-readable notifications). */
function humanizeEventKey(key) {
  const w = String(key || "").replace(/[._]+/g, " ").trim();
  return w ? w.charAt(0).toUpperCase() + w.slice(1) : "Change";
}

/** "permission:f64ba62b-ff25-…" → "f64ba62b". */
function shortId(ref) {
  const s = String(ref);
  const id = s.slice(s.indexOf(":") + 1);
  return id.length > 8 ? id.slice(0, 8) : id;
}

/** "permission:f64ba62b-ff25-…" → "permission f64ba62b" (type + short id, no full UUID). */
function shortRef(ref) {
  if (!ref) return "";
  const s = String(ref);
  const i = s.indexOf(":");
  if (i === -1) return s.replace(/_/g, " ");
  const type = s.slice(0, i).replace(/_/g, " ");
  return `${type} ${shortId(s)}`.trim();
}

/**
 * OBS T1, step 5. The correlation id of the request currently being served, or
 * null when there is not one (a BullMQ worker, a scheduler, a migration).
 *
 * Read from AsyncLocalStorage rather than threaded through every caller: there
 * are hundreds of emit/audit sites and a parameter that 300 call sites have to
 * remember to pass is a parameter that will be missing somewhere. The ambient
 * context is already populated for exactly this purpose by tenantContext.
 */
function currentRequestId() {
  const ctx = requestContext.get();
  return (ctx && ctx.requestId) || null;
}

/**
 * Serialise a value bound for a `jsonb` column.
 *
 * ── WHY THIS IS NOT `pg`'S JOB ─────────────────────────────────────────────
 *
 * node-postgres has ONE rule for a JS object and a DIFFERENT one for a JS
 * ARRAY, and only the first is what a jsonb column wants:
 *
 *   { platform: "x" }    → JSON.stringify  → '{"platform":"x"}'   ✅ jsonb
 *   [{ platform: "x" }]  → array literal   → '{"{\"platform\":\"x\"}"}'  ❌
 *
 * The second is a Postgres ARRAY literal, not JSON, and the column then fails
 * to parse it: SQLSTATE 22P02 `invalid input syntax for type json`, which the
 * error handler surfaces as "One of the values is in the wrong format".
 *
 * That is a real defect this fixed, not a hypothetical. `before`/`after` is a
 * ROW for most callers — hence objects, hence green — but the callers that
 * audit a SET rather than a record hand over a list:
 *
 *   - site settings `saveSocial` — before/after is `listSocial()`, so saving
 *     ANY footer social link 400'd with that message and the whole
 *     transaction rolled back. Nothing about the URL was wrong; every value
 *     the screen could send failed identically, which is why it read as "one
 *     of the values is in the wrong format" about a value nobody could find.
 *   - corporate entity `saveLetterheadLine` — after is `letterheadLines()`.
 *
 * An EMPTY array is the reason this went unnoticed: `[]` serialises to `{}`,
 * which is valid JSON, so the first save on an empty screen passed and only
 * the second — the one with data — failed.
 *
 * Stringifying here rather than at each call site keeps the next caller that
 * audits a list from re-discovering this by shipping it.
 */
const jsonParam = (v) => (v === null || v === undefined ? null : JSON.stringify(v));

/**
 * PERF S6. In-process cache for the `event_type` catalogue.
 *
 * `emitEvent` runs on every create, update and archive across all 93 modules,
 * and its first act was a `SELECT … FROM event_type WHERE key = $1`. That table
 * is a STATIC SEEDED CATALOGUE (migrations/seeds/9020_seed_rbac_events.sql) —
 * it was read on every single write and never cached. A per-write round-trip
 * became a map lookup, with no behaviour change.
 *
 * Keyed by (tenant, event key), because event_type is a TENANT table: caching
 * it globally would let one tenant's catalogue answer another tenant's
 * question. That is the same mistake PERF S9 was about, and it is cheaper to
 * avoid here than to find later.
 *
 * A 5-minute TTL rather than forever. The catalogue only changes when a
 * migration seeds a new event type, and a process that has been running since
 * before that migration should notice within a deploy cycle rather than never.
 * A miss costs exactly what every call used to cost.
 */
const EVENT_TYPE_TTL_MS = 5 * 60 * 1000;
const eventTypeCache = new Map(); // "<tenant>:<key>" -> { row, expires }

function eventTypeCacheKey(key) {
  const ctx = requestContext.get();
  return `${(ctx && ctx.tenant) || "_"}:${key}`;
}

async function lookupEventType(client, key) {
  const cacheKey = eventTypeCacheKey(key);
  const hit = eventTypeCache.get(cacheKey);
  if (hit && hit.expires > Date.now()) return hit.row;

  const { rows } = await client.query(
    `SELECT is_security_critical, is_approvable FROM event_type WHERE key = $1`,
    [key],
  );
  // An unknown key caches as null too — an event type that does not exist is a
  // stable fact, and not caching it would leave the hot path uncached for
  // exactly the keys someone typo'd.
  const row = rows[0] || null;
  eventTypeCache.set(cacheKey, { row, expires: Date.now() + EVENT_TYPE_TTL_MS });
  // Bounded: a tenant count times a catalogue size, but a runaway key space
  // (a caller generating keys) must not grow this without limit.
  if (eventTypeCache.size > 5000) {
    eventTypeCache.delete(eventTypeCache.keys().next().value);
  }
  return row;
}

/** Exposed so a seeding migration or a test can force a re-read. */
function clearEventTypeCache() {
  eventTypeCache.clear();
}

/**
 * Who has to be told, and who has to decide, does not depend on who is acting:
 * the whole of it runs as the system (the company wall, ACC-09). What each
 * person is told is cut to what they may know where it is written.
 */
const emitEvent = (client, e) => asSystem(client, () => emit(client, e));

async function emit(client, e) {
  const key = e.eventTypeKey;

  /**
   * A missing key is a CALLER bug, and it must say so here.
   *
   * `event_log.event_type_key` is `citext NOT NULL` (migration 0120), so an
   * undefined key does not emit an event without a name — it raises SQLSTATE
   * 23502, which `error-handler.js` maps to a 400 `MISSING_VALUE`, "A required
   * value was missing". That message is about the caller's OWN body, so the
   * screen blames the field the user was filling in and the user re-tries the
   * upload that was never the problem.
   *
   * That is not hypothetical. `insight.setCover` passed `event:` instead of
   * `eventTypeKey:`, and the symptom was an article cover upload that failed
   * with "A required value was missing" under a file-drop that had a file in
   * it — while the gallery upload beside it, byte-for-byte the same call
   * without an `emitEvent`, worked. The transaction rolled back after the
   * document had been written to the vault, so every attempt also left the
   * bytes behind.
   *
   * Throwing here costs nothing a working call site can notice (a key-less
   * call could only ever have hit the constraint) and turns a misleading 400
   * into a named 500 with the module in the message.
   */
  if (!key) {
    throw new Error(
      `emitEvent: eventTypeKey is required (module ${e.moduleKey || "?"}, entity ${e.entityRef || "?"})`,
    );
  }

  // Is this event type flagged security-critical? Cached — see lookupEventType.
  // Resolving it in JS (rather than an in-SQL subquery on the same INSERT)
  // keeps every statement below using each parameter in exactly one place —
  // reusing a placeholder across an INSERT value AND a subquery made Postgres
  // fail to deduce a single type for it (SQLSTATE 42P08).
  const critRow = await lookupEventType(client, key);
  const isCritical = critRow ? critRow.is_security_critical === true : false;
  const isApprovable = critRow ? critRow.is_approvable === true : false;

  // priority: caller override wins; else HIGH for security-critical, else NORMAL.
  const priority = e.priority || (isCritical ? "HIGH" : "NORMAL");

  // actor_user_id is guarded for the same reason as in audit() below: it is
  // `REFERENCES app_user(user_id)` in the schema being written to, and under TEST
  // that's the SANDBOX schema while the user's row lives in LIVE (identity was
  // pinned there in session 3). A freshly wiped sandbox has no users at all, so
  // the raw value raised 23503 and took the whole business operation with it.
  // Degrade to a NULL actor rather than lose the event.
  await client.query(
    `INSERT INTO event_log (event_type_key, module_key, entity_ref, actor_user_id, priority, payload, request_id)
     SELECT $1,$2,$3,(SELECT user_id FROM app_user WHERE user_id = $4),$5,$6,$7`,
    [key, e.moduleKey || null, e.entityRef || null, e.actorUserId || null, priority,
     jsonParam(e.payload || {}), e.requestId || currentRequestId()],
  );

  // Universal approval retrofit: if this event type is approvable, open the first
  // approval task (idempotent). No-op when no active workflow is bound, so the
  // record follows its own flow (auto-approve default). Runs in the caller's
  // transaction so the task is atomic with the change. `require` is lazy to keep
  // the module load order (executor → query-helpers only, no cycle back to emit).
  if (isApprovable && e.entityRef) {
     
    const executor = require("../../services/workflow/executor");
    // The limits are in francs: an amount in another currency is unknown to them, and every step applies.
    const { amount_xaf: francs, amount, total_ttc: total, currency } = e.payload || {};
    const amountXaf = francs ?? ((currency || "XAF") === "XAF" ? amount ?? total : null);
    await executor.start(client, { eventTypeKey: key, entityRef: e.entityRef, amountXaf: amountXaf ?? null, actorUserId: e.actorUserId || null });
  }

  // Watch-the-Watcher fan-out — only for security-critical events. A HIGH in-app
  // notification to every active CEO/MANAGEMENT user (the "watchers"), in the
  // caller's transaction so it's atomic with the change that triggered it.
  //
  // NOTE (1.2): this fan-out intentionally IGNORES notification_preference —
  // security-critical alerts to the watchers cannot be silenced. Any FUTURE
  // non-security notification path must instead consult
  // notification.repo.isChannelEnabled(client, userId, channel, category)
  // before inserting, so per-user opt-outs are honored (settings-are-enforced).
  if (isCritical) {
    // Human-readable title/body: humanize the dotted event key, resolve the actor
    // UUID to a name, and shorten the entity ref (type + short id) — otherwise the
    // inbox shows raw keys and full UUIDs. Baked at write time since the reader
    // (notification row) has no join back to app_user.
    let actorName = null;
    if (e.actorUserId) {
      const a = await client.query(
        "SELECT full_name, email FROM app_user WHERE user_id = $1",
        [e.actorUserId],
      );
      actorName = a.rows[0] ? a.rows[0].full_name || a.rows[0].email : null;
    }
    const label = humanizeEventKey(key);
    // The record by its name where it has one: "Permission changed on Operations
    // Officer", not "on role f64ba62b" (PPL-14).
    const named = describe(await resolve(client, e.entityRef));
    const refPart = e.entityRef ? ` on ${named || shortRef(e.entityRef)}` : "";
    const byPart = actorName ? ` by ${actorName}` : "";
    const title = `Security-critical change: ${label}`;
    const body = `${label}${refPart}${byPart}`;
    const fr = criticalFrench(key, { ref: e.entityRef ? shortId(e.entityRef) : null, name: named, by: actorName });
    // Tag with the notification category so the inbox can filter it. These are
    // security-critical events, but categoryFor keeps the value accurate to the
    // event's domain (they resolve to 'security' for RBAC/auth keys).
    const category = categoryFor(key);
    await client.query(
      `INSERT INTO notification (user_id, channel, event_type_key, title, body, entity_ref, priority, category, title_fr, body_fr)
       SELECT DISTINCT u.user_id, 'IN_APP', $1, $2, $3, $4, 'HIGH', $6, $7::text, $8::text
         FROM app_user u
         JOIN user_role ur ON ur.user_id = u.user_id
         JOIN role r       ON r.role_id  = ur.role_id
        WHERE r.code = ANY($5::text[])
          AND u.status = 'ACTIVE'`,
      [key, title, body, e.entityRef || null, WATCHER_ROLE_CODES, category, fr.title_fr, fr.body_fr],
    );
  }

  // Curated domain-event notifications to the module's permission-holders
  // (finance to start). Allowlisted + best-effort inside — a no-op for the ~99%
  // of events not on the list, and never throws into the business op.
  await require("../notifications/notify-events").onEvent(client, {
    eventTypeKey: key,
    moduleKey: e.moduleKey || null,
    entityRef: e.entityRef || null,
    actorUserId: e.actorUserId || null,
    payload: e.payload || {},
  });

  // Somebody joined, left or changed company: who may see whom is asked again.
  await require("../../services/tenant/company-wall.service").afterEvent(client, key, requestContext.getTenant());

  // The CLIENT side of the same idea (14180): the few events that mean
  // "something is waiting for a client in their portal" become an outbox row
  // in this transaction and a delayed email/push. A lookup and a return for
  // everything else; best-effort, and guarded so it cannot abort the caller.
  await require("../notifications/notify-portal").onEvent(client, {
    eventTypeKey: key,
    entityRef: e.entityRef || null,
    payload: e.payload || {},
  });
}

const LEDGER_LINE = `INSERT INTO immutable_ledger (
       actor_user_id, actor_role, actor_name_snapshot, actor_email_snapshot,
       action, module_key, entity_ref,
       before_json, after_json, ip, request_id,
       is_sensitive, metadata
     )
     SELECT (SELECT user_id FROM app_user WHERE user_id = $1),
            $2, $3, $4,
            $5, $6, $7,
            $8, $9, $10, $11,
            COALESCE($12, false), COALESCE($13, '{}'::jsonb)`;

/** The same line, and the day the record it is about was last changed by a person. */
const LEDGER_LINE_OF_A_CHANGE = keptWith(LEDGER_LINE, "$14", "$15");

/**
 * Append to the immutable ledger.
 *
 * `actor_user_id` is written via a guarded sub-select rather than the raw value
 * (fix 2026-08-01). It is `uuid REFERENCES app_user(user_id)` in whichever schema
 * is being written to — and since session 3 pinned identity to the LIVE schema,
 * those two are not the same place under TEST:
 *
 *   - the user's row lives in `live.app_user` (auth, RBAC, sessions),
 *   - but business writes go through `req.tenantDb` → the SANDBOX schema,
 *   - so the audit row lands in `sandbox.immutable_ledger` carrying a user id
 *     that `sandbox.app_user` has never heard of → 23503.
 *
 * That surfaced as "Referenced record not found" on the FIRST create in a freshly
 * wiped sandbox (no `90*` seed creates users), AFTER the business row had already
 * committed — so the record existed but the request 409'd, and a retry then hit a
 * duplicate-key error. It affected every module on the shared CRUD kit, not one.
 *
 * `WHERE EXISTS` degrades that to a NULL actor: the audit row is still written —
 * which matters, because the ledger's job is to record that the action happened —
 * and the attribution is simply absent where it cannot be validated. Losing an
 * actor id on a sandbox row is a far smaller harm than losing the row, or than
 * dropping the FK and letting a real ledger reference a user who never existed.
 */
async function audit(client, a) {
  // Denormalised actor + attribution columns (0510). They are ADDITIVE and all
  // NULL-safe:
  //   - actorName/actorEmail: captured at write time so a self-scoped feed
  //     ("/audit/my-feed" on the Control Tower) can render a card without a
  //     cross-schema join. Historical rows carry NULL until the back-fill in
  //     0510 completes; callers that don't pass them keep working.
  //   - isSensitive: emitter judgement, drives the "Sensitive" badge in the
  //     reader. Defaults to false at the column level so an omitted flag is
  //     the same as "ordinary".
  //   - metadata: free-form jsonb (channel_name for a comms.message_posted,
  //     count for a bulk op) so the humaniser has facts to compose from
  //     without piling more columns on. Defaults to {} at the column level.
  const line = [
    a.actorUserId || null,
    a.actorRole || null,
    a.actorName || null,
    a.actorEmail || null,
    a.action,
    a.moduleKey || null,
    a.entityRef || null,
    jsonParam(a.before ?? null),
    jsonParam(a.after ?? null),
    a.ip || null,
    // OBS T1: which request wrote this row. An explicit value wins so a
    // background job that DOES know its originating request (a queued job
    // carrying the id in its payload) can say so.
    a.requestId || currentRequestId(),
    a.isSensitive === true ? true : null,
    jsonParam(a.metadata ?? null),
  ];
  // Two more things a caller may say, for the registers and the 360s
  // (shared/records/change.js, which has the rules):
  //   - partOf: the record this one sits inside, `dossier:<id>`, or a list of
  //     them, where neither `after` nor `before` carries its id.
  //   - outsider: true when somebody without an account here did it, from a link
  //     or their portal. With no actor, the system did it.
  const change = changeIn(a);
  await (change
    ? client.query(LEDGER_LINE_OF_A_CHANGE, [...line, change.refs, change.by])
    : client.query(LEDGER_LINE, line));
}

/**
 * Pull the attribution fields a modern `audit()` write wants out of `req`.
 *
 * Existing callers pass `actorUserId` from `actor.user_id` and nothing else;
 * that keeps working because every new column defaults NULL/false/'{}'. New
 * (auth/RBAC) callers should do:
 *
 *     await audit(client, {
 *       ...withActor(req),
 *       action: events.LOGIN_SUCCEEDED,
 *       moduleKey: events.MODULE,
 *       entityRef: `app_user:${user.user_id}`,
 *     });
 *
 * which fills in actor name, email and ip in one shape. A follow-up PR can
 * propagate this across the ~200 remaining call sites — none of them regress
 * in the meantime because the columns tolerate NULL.
 *
 * `req.user` is the shape `middleware/auth.js:81` attaches: user_id, email,
 * display_name (used as the actor name), role_ids. `req.ip` is Express's
 * trust-proxy-aware client ip.
 */
function withActor(req) {
  const u = (req && req.user) || {};
  return {
    actorUserId: u.user_id || null,
    actorName: u.display_name || u.email || null,
    actorEmail: u.email || null,
    ip: (req && req.ip) || null,
    // Not filled by req.user today (no `role.code` on the auth projection);
    // left null so callers that DO know their acting role (a service invoked
    // via impersonation, say) can pass it in the spread instead.
    actorRole: null,
  };
}

/**
 * Resolve an actor id to one that actually exists in the schema being written to,
 * or null.
 *
 * Any column typed `REFERENCES app_user(user_id)` is a landmine under TEST:
 * identity is pinned to the LIVE schema (session 3), but business writes go
 * through `req.tenantDb` → the SANDBOX schema, and a freshly wiped sandbox has no
 * users at all (no `90*` seed creates them). So a perfectly valid live user id
 * raises 23503 the moment it's stored beside sandbox business data.
 *
 * `emitEvent`/`audit`/`soft_delete` inline this guard. Use THIS helper for the
 * per-module columns that have the same FK — `milestone_instance.completed_by`,
 * and anything similar added later — rather than writing the sub-select again.
 *
 * Returns null rather than throwing: losing an attribution is a much smaller harm
 * than failing the business operation it describes.
 */
async function resolveActorId(client, userId) {
  if (!userId) return null;
  const { rows } = await client.query("SELECT user_id FROM app_user WHERE user_id = $1", [userId]);
  return rows[0] ? rows[0].user_id : null;
}

module.exports = {
  clearEventTypeCache, emitEvent, audit, withActor, resolveActorId, WATCHER_ROLE_CODES };
