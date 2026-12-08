/**
 * Zod validators for the Kaizen ops API (INFRASTRUCTURE_PLAN §3).
 *
 * The window parameters here (`days`, `hours`, `limit`) all end up in interval
 * arithmetic and LIMIT clauses, so they are coerced and bounded at the edge
 * rather than trusted: an unbounded `days` on the uptime series is a full-table
 * scan any authenticated operator could trigger by editing a URL, and an
 * unbounded `limit` is the same thing with a bigger response body.
 *
 * The ceilings are deliberately generous — 365 days of uptime is a legitimate
 * annual availability report — but finite.
 */
"use strict";

const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const uuid = z.string().guid();
/** Metric keys are storage keys and SQL parameters, so they are constrained. */
const METRIC = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, "invalid metric key");
/** Same shape the provisioning validator enforces; a slug is a DB name here. */
const slug = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,62}$/, "invalid tenant slug");
const isoDateTime = z.string().datetime({ offset: true });

const QUERY_SCHEMAS = {
  healthHistory: z.object({
    hours: z.coerce.number().int().positive().max(24 * 90).optional(),
  }),
  backupStatus: z.object({
    // Defaults match D4 (RPO ≤ 24h) plus the grace window a late-running nightly
    // job needs before it is called stale.
    rpo_hours: z.coerce.number().int().positive().max(24 * 30).optional(),
    grace_hours: z.coerce.number().int().min(0).max(72).optional(),
  }),
  backupRuns: z.object({
    limit: z.coerce.number().int().positive().max(500).optional(),
    kind: z.enum(["PG_DUMP", "WAL", "OBJECT_SYNC", "SNAPSHOT_SCAN"]).optional(),
    status: z.enum(["OK", "FAILED"]).optional(),
    slug: slug.optional(),
  }),
  drills: z.object({
    limit: z.coerce.number().int().positive().max(500).optional(),
  }),
  usage: z.object({
    // Monthly bucket, always the first of a month. Free-form dates would let a
    // caller ask for a period that cannot exist in the table and get an empty
    // answer that looks like "no usage" rather than "wrong question".
    period: z.string().regex(/^\d{4}-\d{2}-01$/, "period must be the first of a month, e.g. 2026-08-01").optional(),
  }),
  uptime: z.object({
    days: z.coerce.number().int().positive().max(365).optional(),
  }),
  // Smart Comms call metrics (§7.2). Capped at the metric table's own retention
  // (400 days, migrations/platform/0107): a window the table cannot answer would
  // read as "no calls", which is the one answer an ops screen must never give
  // for a question it was not asked.
  commsCalls: z.object({
    days: z.coerce.number().int().positive().max(400).optional(),
  }),
  // The ops server asking for one encrypted backup file. The service checks
  // the path against the rows; this only bounds it.
  // The live copy's switch (doc/STANDBY_RUNBOOK.md): which way, nothing else.
  standbyToken: z
    .object({ action: z.enum(["switch-now", "switch-back-now"]) })
    .strict(),
  agentFile: z.object({
    path: z.string().min(1).max(300),
  }),
  maintenance: z.object({
    // Coerced from the string "true"/"false" a query string actually carries.
    include_past: z
      .union([z.boolean(), z.enum(["true", "false"]).transform((s) => s === "true")])
      .optional(),
  }),
};

const SET_ID = z.string().regex(/^\d{8}T\d{4}Z$/, "invalid set id");
const CHUNK_ID = z.string().regex(/^docs-\d{8}T\d{4}Z(-legacy)?$/, "invalid document chunk id");
/** What one place holds. Capped well above the ladder's ~150 sets. */
const PLACE_HOLDING = z.object({
  // null = the place could not list this (a failed read is not an empty
  // list; see backup-agent.service syncPlace).
  sets: z.array(SET_ID).max(5000).nullable(),
  documents: z.array(CHUNK_ID).max(50000).nullable(),
  bytes_held: z.number().int().min(0).nullish(),
  free_bytes: z.number().int().min(0).nullish(),
  error: z.string().max(2000).nullish(),
});

const BODY_SCHEMAS = {
  /**
   * The ops server's report (OPS_PLATFORM_PLAN decision 5 and 6): what it and
   * Google Drive hold, and the latest restore test. Sent by a machine, so every
   * field is bounded: a buggy agent must not be able to write a megabyte of
   * text into the platform database.
   */
  agentReport: z.object({
    agent_version: z.string().max(40).nullish(),
    ops: PLACE_HOLDING,
    drive: PLACE_HOLDING.extend({
      configured: z.boolean(),
      // The last daily retention on Drive (owner, 4 Dec 2026), for the morning summary.
      retention: z
        .object({
          at: z.string().max(40),
          kept: z.number().int().min(0),
          removed: z.array(SET_ID).max(5000),
          chunks_removed: z.array(CHUNK_ID).max(50000),
          stopped: z.string().max(500).nullish(),
          errors: z.array(z.string().max(500)).max(20).nullish(),
        })
        .nullish(),
    }).nullish(),
    test: z
      .object({
        set_id: SET_ID,
        ok: z.boolean(),
        started_at: isoDateTime,
        finished_at: isoDateTime,
        databases: z.number().int().min(0).max(100000),
        tables: z.number().int().min(0).max(10000000),
        rows_checked: z.number().int().min(0),
        mismatches: z
          .array(
            z.object({
              database: z.string().max(100),
              table: z.string().max(200),
              expected: z.number().int().nullable(),
              actual: z.number().int().nullable(),
            }),
          )
          .max(200),
        error: z.string().max(4000).nullish(),
        detail: z.record(z.string(), z.unknown()).nullish(),
      })
      .nullish(),
    // Problems on the ops server that ended before anyone was told (a Drive
    // that refused uploads, then took them): listed in the 8am summary only.
    recovered: z
      .array(
        z.object({
          what: z.string().min(1).max(300),
          from: isoDateTime,
          to: isoDateTime,
        }),
      )
      .max(20)
      .nullish(),
  }),

  maintenanceCreate: z
    .object({
      // Slug, not tenant_id: an operator picks a tenant by the name they see
      // everywhere else in the console, and the tenant LIST endpoint does not
      // return tenant_id to pick from. Resolved server-side.
      //
      // null / absent = a fleet-wide window. Explicitly nullable rather than
      // merely optional, so "every tenant" is something the caller states.
      tenant_slug: slug.nullish(),
      starts_at: isoDateTime,
      ends_at: isoDateTime,
      title: z.string().min(1).max(200),
      message: z.string().max(2000).nullish(),
      mode: z.enum(["ANNOUNCE", "READ_ONLY"]).default("ANNOUNCE"),
      // How many hours BEFORE starts_at the banner appears. 0 = no advance
      // notice, which is the honest option for an emergency window and better
      // than pretending there was warning. Capped at 30 days to match the DB
      // constraint: a banner shown for longer than a month is wallpaper, and
      // people stop reading it — the failure this feature exists to avoid.
      notice_hours: z.coerce.number().int().min(0).max(720).default(24),
    })
    .refine((o) => new Date(o.ends_at) > new Date(o.starts_at), {
      message: "ends_at must be after starts_at",
      path: ["ends_at"],
    }),

  entitlementSet: z.object({
    metric: METRIC,
    limit_value: z.coerce.number().min(0),
    // Defaults to SOFT. A limit that blocks by default would mean a mistyped
    // entitlement locks a paying tenant out of their own workspace; making
    // "hard" an explicit choice keeps that a decision rather than an accident.
    hard: z.boolean().default(false),
  }),

  drillRun: z.object({
    // A drill normally restores the latest dump. `at` targets an older one,
    // which is how you verify a specific artefact after a suspicious run.
    at: isoDateTime.nullish(),
  }),

  /**
   * A REAL recovery, not a rehearsal.
   *
   * `confirm_slug` is typed by the operator and must equal the tenant in the
   * URL. It is not a formality: every other destructive console action is one
   * click away from the row above it, and the failure this guards against is
   * recovering the wrong tenant — which is not an error anyone notices until
   * that tenant's users report missing work. Typing the name is the cheapest
   * way to make the target a thing the operator STATED rather than a thing
   * they landed on.
   *
   * There is deliberately NO destination parameter. The server names the new
   * database itself, so no request can ask to be written over an existing one.
   */
  restoreRun: z.object({
    confirm_slug: slug,
    // Recover to an older dump when the damage predates the latest one.
    at: isoDateTime.nullish(),
  }),

  /**
   * Restoring documents into primary storage.
   *
   * Dry run is the DEFAULT, and the console always runs one first. There is no
   * `force`: forcing overwrites files that survived, and a surviving file is
   * never older than the backup — so overwriting can only lose data. That
   * remains a command-line decision made by someone who has read why.
   */
  objectRestoreRun: z.object({
    confirm_slug: slug,
    dry_run: z.boolean().default(true),
  }),
};

const PARAM_SCHEMAS = {
  tenantId: z.object({ tenantId: uuid }),
  slug: z.object({ slug }),
  maintenanceId: z.object({ id: uuid }),
  planId: z.object({ planId: uuid }),
  planMetric: z.object({ planId: uuid, metric: METRIC }),
  ticketId: z.object({ ticketId: uuid }),
};

function fail(next, message, err) {
  return next(new AppError("VALIDATION_ERROR", message, 422, err.flatten().fieldErrors));
}

const validateQuery = (key) => (req, _res, next) => {
  const parsed = QUERY_SCHEMAS[key].safeParse(req.query);
  if (!parsed.success) return fail(next, "Invalid query parameters", parsed.error);
  // Express 5 makes req.query a getter, so the validated copy rides alongside
  // rather than replacing it — same approach as errors.validator.js.
  req.validatedQuery = parsed.data;
  Object.assign(req.query, parsed.data);
  return next();
};

const validateBody = (key) => (req, _res, next) => {
  const parsed = BODY_SCHEMAS[key].safeParse(req.body ?? {});
  if (!parsed.success) return fail(next, "Invalid request body", parsed.error);
  req.body = parsed.data;
  return next();
};

const validateParams = (key) => (req, _res, next) => {
  const parsed = PARAM_SCHEMAS[key].safeParse(req.params);
  if (!parsed.success) return fail(next, "Invalid path parameters", parsed.error);
  return next();
};

module.exports = { validateQuery, validateBody, validateParams, QUERY_SCHEMAS, BODY_SCHEMAS };
