// Typed client for the Kaizen ops endpoints (/api/platform/ops/*).
//
// Separate from api.ts for the same reason errors-api.ts is: this is a whole
// subsystem with its own row shapes, and folding twenty more endpoints and a
// dozen types into the main client makes the file that every screen imports
// twice as long for the benefit of screens that don't use any of it.
//
// Every type here mirrors a table in migrations/platform/0094 and 0095. Where a
// field is nullable in the DDL it is nullable here — a tenant that has never
// been backed up, probed or drilled is the case these screens exist to make
// visible, and typing those away would hide exactly the rows worth reading.
import { api, can } from "./api";

/* ── Capability helpers ──────────────────────────────────────────────────── */
//
// Here rather than next to the nav component so the ops screens can import them
// without pulling in a React module (and so the nav file exports only
// components, which is what Fast Refresh needs).
//
// These mirror the server's three tiers exactly. They hide buttons; they do not
// enforce anything — requireCap on the route is the actual gate, and a hidden
// button is a courtesy, not a control.

/** Can the signed-in role trigger work — backups, drills, syncs, probes? */
export const canOperate = () => can("ops.operate");
/** Can it schedule or cancel a maintenance window (which tenant users see)? */
export const canMaintain = () => can("ops.maintain");
/**
 * Can it put data back into a LIVE tenant — restore a database from a backup,
 * or restore missing documents? Separate from `ops.operate` because everything
 * that capability allows is incapable of touching live data, which is what
 * makes the unattended drill safe. Migration 0112.
 */
export const canRestore = () => can("ops.restore");

/* ── Health (WS-H1 / H2) ─────────────────────────────────────────────────── */

export type HealthStatus = "GREEN" | "AMBER" | "RED";

export type TenantHealth = {
  slug: string;
  tenant_id: string;
  // Null across the board when the collector has never run for this tenant.
  captured_at: string | null;
  status: HealthStatus | null;
  reasons: string[] | null;
  pool_total: number | null;
  pool_idle: number | null;
  pool_waiting: number | null;
  schema_behind: number | null;
  schema_unreachable: boolean | null;
  jobs_failed_24h: number | null;
  mail_verified: boolean | null;
  redis_ok: boolean | null;
  liveness_ok: boolean | null;
  liveness_ms: number | null;
  last_error_at: string | null;
  error_count_24h: number | null;
};

export type FleetHealth = {
  tenants: TenantHealth[];
  green?: number;
  amber?: number;
  red?: number;
  total?: number;
};

/* ── Backup (WS-B1) ──────────────────────────────────────────────────────── */

export type BackupTenantStatus = {
  tenant_id: string;
  slug: string;
  last_ok_at: string | null;
  last_ok_bytes: number | null;
  last_ok_location: string | null;
  last_failure_at: string | null;
  last_error: string | null;
  never_backed_up: boolean;
  stale: boolean;
  age_hours: number | null;
};

export type BackupStatus = {
  rpo_hours: number;
  tenants: BackupTenantStatus[];
  stale_count: number;
  never_count: number;
};

/* Backup sets and where they are (doc/OPS_PLATFORM_PLAN.md, PR 1). */
export type BackupPlaceName = "main" | "ops" | "cloud" | "drive";
export type BackupPlace = {
  place: BackupPlaceName;
  label: string;
  configured: boolean;
  where: string | null;
  last_good_set: string | null;
  last_good_at: string | null;
  last_report_at: string | null;
  sets_held: number | null;
  bytes_held: number | null;
  free_bytes: number | null;
  error: string | null;
  keeps: string;
};
export type BackupSetRow = {
  set_id: string;
  tier: "6h" | "daily" | "monthly";
  status: "RUNNING" | "OK" | "PARTIAL" | "FAILED";
  started_at: string;
  finished_at: string | null;
  bytes: number | null;
  databases_ok: number;
  databases_failed: number;
  documents_pending: number | null;
  warnings: string[];
  error: string | null;
  copies: Partial<Record<BackupPlaceName, "OK" | "FAILED" | "REMOVED">>;
};
export type BackupTest = {
  test_id: string;
  place: string;
  set_id: string;
  ok: boolean;
  started_at: string;
  finished_at: string;
  databases: number;
  tables: number;
  rows_checked: number;
  mismatches: { database: string; table: string; expected: number | null; actual: number | null }[];
  error: string | null;
};
export type BackupOverview = {
  key: { set: boolean; recipient?: string; source?: "vault" | "env" };
  schedule: string | null;
  latest_set: BackupSetRow | null;
  latest_good_set: BackupSetRow | null;
  places: BackupPlace[];
  last_test: BackupTest | null;
  tests: BackupTest[];
  documents: { files: number; bytes: number };
  recent_sets: BackupSetRow[];
  problems: { event: string; subject: string; quiet?: boolean }[];
  settings_captured_at: string | null;
  legacy: { objects_files: number; objects_bytes: number; objects_safe_to_remove: boolean | null } | null;
  lost_document_chunks: Partial<Record<BackupPlaceName, number>>;
};

export type BackupRunKind = "PG_DUMP" | "WAL" | "OBJECT_SYNC" | "SNAPSHOT_SCAN";

export type BackupRun = {
  backup_run_id: string;
  tenant_id: string | null;
  slug: string | null;
  kind: BackupRunKind;
  status: "OK" | "FAILED";
  bytes: number | null;
  location: string | null;
  checksum: string | null;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  error: string | null;
};

export type BackupPreflight = {
  ok: boolean;
  pg_dump: string | null;
  pg_restore: string | null;
  server: string | null;
  error: string | null;
};

export type WalStatus = {
  enabled: boolean;
  healthy?: boolean;
  segments?: number;
  newest_at?: string | null;
  lag_minutes?: number | null;
  max_lag_minutes?: number;
  // The RPO that actually holds right now — minutes while the archive is
  // healthy, 24h otherwise. Not the number in the plan; the number in reality.
  rpo_minutes: number;
  error?: string | null;
  note?: string;
};

export type ObjectStatus = {
  slug: string;
  last_sync_at: string | null;
  last_sync_status: "OK" | "FAILED" | null;
  last_scan_at: string | null;
  last_scan_status: "OK" | "FAILED" | null;
  last_scan_error: string | null;
};

/* ── Restore drills (WS-B3) ──────────────────────────────────────────────── */

export type RestoreDrill = {
  restore_drill_id: string;
  tenant_id: string | null;
  slug: string | null;
  backup_run_id: string | null;
  restored_to: string | null;
  rto_seconds: number | null;
  ok: boolean;
  checks_json: Record<string, unknown>;
  error: string | null;
  ran_at: string;
};

export type DrillCoverage = {
  slug: string;
  last_drill_at: string | null;
  last_ok_drill_at: string | null;
  drill_count: number;
};

export type DrillsResult = {
  drills: RestoreDrill[];
  coverage: DrillCoverage[];
  never_drilled: string[];
  rto_target_seconds: number;
};

/* ── Uptime (WS-U1) ──────────────────────────────────────────────────────── */

export type HostAvailability = {
  host: string;
  tenant_id: string | null;
  recorded: number;
  // The denominator is EXPECTED samples derived from the probe interval, not
  // recorded ones. A missing sample counts as down — otherwise the metric goes
  // blind during exactly the outages that stopped the prober writing rows.
  expected: number;
  up_samples: number;
  availability_pct: number | null;
  avg_latency_ms: number | null;
  first_at: string;
  last_at: string;
};

export type UptimeIncident = {
  host: string;
  from: string;
  until: string;
  samples: number;
  error: string | null;
  resolved: boolean;
  duration_minutes: number;
};

export type ProbeTarget = { host: string; tenant_id: string | null; slug: string | null };

/* ── Maintenance (WS-M1) ─────────────────────────────────────────────────── */

export type MaintenanceWindow = {
  maintenance_window_id: string;
  tenant_id: string | null;
  // Joined server-side. Null means a fleet-wide window, not a missing lookup —
  // the tenant list endpoint doesn't return tenant_id to resolve against.
  slug: string | null;
  starts_at: string;
  ends_at: string;
  title: string;
  message: string | null;
  mode: "ANNOUNCE" | "READ_ONLY";
  // Hours before starts_at that tenant users begin seeing the banner. 0 = no
  // advance notice.
  notice_hours: number;
  cancelled_at: string | null;
  created_by: string | null;
  created_at: string;
};

export type MaintenanceInput = {
  // Slug, not id: it's what the operator sees everywhere else in the console.
  tenant_slug?: string | null;
  starts_at: string;
  ends_at: string;
  title: string;
  message?: string | null;
  mode?: "ANNOUNCE" | "READ_ONLY";
  notice_hours?: number;
};

/* ── Entitlement & metering (WS-S3) ──────────────────────────────────────── */

export type MetricSpec = {
  metric: string;
  kind: "level" | "flow";
  label: string;
  unit: string | null;
  // false = declared so an entitlement can be set, but nothing measures it yet.
  // Shown explicitly rather than silently always reading zero.
  metered: boolean;
};

export type UsageMetric = {
  metric: string;
  label: string;
  unit: string | null;
  used: number;
  // null = unlimited, which is NOT the same as zero. A metric with no
  // entitlement is uncapped.
  limit: number | null;
  hard: boolean;
  measured_at: string | null;
  pct: number | null;
  over: boolean;
  warning?: boolean;
};

export type TenantUsage = {
  slug: string;
  tenant_id: string;
  plan: string | null;
  metrics: UsageMetric[];
};

export type FleetUsage = {
  period: string;
  tenants: TenantUsage[];
  over: { slug: string; metrics: string[] }[];
};

export type Entitlement = {
  plan_id: string;
  metric: string;
  limit_value: number;
  hard: boolean;
  updated_at: string;
};

/**
 * WS-M2 — everything the platform already knew about the reporting tenant,
 * assembled for one ticket.
 *
 * Every block is independently nullable, and that is a contract rather than
 * laziness: a tenant with no health samples, no backups yet, or a plan with no
 * entitlements are all ordinary states. The screen renders what it has.
 */
export type SupportContext = {
  ticket: SupportTicketRef;
  health: {
    status: "GREEN" | "AMBER" | "RED" | null;
    reasons?: string[];
    captured_at?: string;
    liveness_ms?: number | null;
    error_count_24h?: number | null;
    last_error_at?: string | null;
    schema_behind?: number | null;
    pool_utilisation_pct?: number | null;
    pool_max?: number | null;
    pool_total?: number | null;
    note?: string;
  } | null;
  uptime_7d: { host: string; availability_pct: number }[] | null;
  history: {
    window_hours: number;
    green: number;
    amber: number;
    red: number;
    // The flag that matters most: fine now, was not during the window.
    degraded_in_window: boolean;
    worst_seen: "GREEN" | "AMBER" | "RED" | null;
    last_red_at: string | null;
  } | null;
  backups: {
    last_ok_dump?: string | null;
    last_ok_objects?: string | null;
    failures_7d?: number;
    age_hours?: number | null;
    stale?: boolean;
  } | null;
  last_drill: { ok: boolean; rto_seconds: number | null; ran_at: string; restored_to: string | null } | null;
  usage: UsageMetric[];
  maintenance: { title: string; starts_at: string; ends_at: string }[];
  summary: string;
};

type SupportTicketRef = { ticket_id: string; tenant_slug: string; created_at: string };

/* ── Client ──────────────────────────────────────────────────────────────── */

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  }
  const s = q.toString();
  return s ? "?" + s : "";
};

/* ── Comms calls (WS-C3, Smart Comms PR-3 §7.2/§7.4.4) ────────────────────── */

/**
 * One aggregated day for one tenant+env. Written nightly by the metrics job
 * from each tenant's OWN database; read here.
 *
 * The outcome counts are kept apart on purpose (started / answered / no answer
 * / declined / busy / failed) rather than collapsed into one "success rate": a
 * call nobody picked up is the product working, and an operator who cannot tell
 * "nobody was at their desk" from "the media path failed" cannot act on either.
 */
export type CommsMetricRow = {
  tenant_slug: string;
  env: string;
  metric_date: string;
  calls_started: number;
  calls_answered: number;
  calls_no_answer: number;
  calls_declined: number;
  calls_busy: number;
  calls_failed: number;
  avg_duration_seconds: number | null;
  transcription_failed: number;
  transcription_failed_reasons: Record<string, number>;
  ring_socket: number;
  ring_notification: number;
  ring_push: number;
  ring_none: number;
  /** end_reason → count, answered calls only (FN-2). */
  ended_reasons: Record<string, number>;
  transcription_alert_at: string | null;
  computed_at: string;
};

export type CommsDaySeries = {
  date: string;
  started: number;
  answered: number;
  failed: number;
  transcription_failed: number;
};

export type CommsFleet = {
  days: number;
  started: number;
  /** Of those, the calls of more than two people. */
  groups: number;
  answered: number;
  failed: number;
  transcription_failed: number;
  ring_socket: number;
  ring_notification: number;
  ring_push: number;
  /** Nobody acknowledged the ring — the honest "did it reach anyone" number. */
  ring_none: number;
  /** Weighted by answered calls, never a mean of per-tenant means. */
  avg_duration_seconds: number | null;
  series: CommsDaySeries[];
  reasons: Record<string, number>;
  /** How ANSWERED calls ended: hangup, disconnected, max_duration,
   *  ice_failed. The three that nobody chose are the operator's signal. */
  end_reasons: Record<string, number>;
  last_computed_at: string | null;
};

export type CommsTenantRow = {
  tenant_slug: string;
  envs: string[];
  started: number;
  answered: number;
  failed: number;
  transcription_failed: number;
  avg_duration_seconds: number | null;
  rings: { socket: number; notification: number; push: number; none: number };
  ring_acknowledged: number;
  last_computed_at: string | null;
};

/** The daily platform call check (calls audit PR-7, O5). */
export type CanaryCheck = { key: string; label: string; ok: boolean; ms: number | null; error: string | null };
export type CanaryTenant = { slug: string; env: "live" | "sandbox"; ok: boolean; problems: string[] };
export type CommsCanary = {
  latest: {
    run_id: string; started_at: string; finished_at: string | null; status: "PASSED" | "FAILED";
    checks: CanaryCheck[]; tenant_checks: CanaryTenant[]; summary: string | null;
  } | null;
  history: { run_id: string; started_at: string; status: "PASSED" | "FAILED"; failed: string[] }[];
};

export type CommsCalls = {
  fleet: CommsFleet;
  tenants: CommsTenantRow[];
  alert: { threshold: number; window_hours: number; source: string };
};

/* ── Email Deliverability (SET-04) ───────────────────────────────────────── */
//
// Every LIVE tenant's sending domains, read from its own `domain_health_check`
// rows (tenant migration 10767), which the daily check writes. Praxis only:
// the tenant has no deliverability screen and is told nothing (owner decision
// 10/12/2026). A domain with `last_checked_at: null` is one the tenant sends
// from that has never been checked, which is shown, not hidden.

export type DeliverabilityVerdict = "PASS" | "FAIL" | "UNKNOWN";
export type DeliverabilityRecordKey = "SPF" | "DKIM" | "DMARC" | "MX" | "PTR" | "RBL";

export type DeliverabilityRecordState = {
  verdict: DeliverabilityVerdict;
  value: string | null;
  /** What to change in DNS, as the check worded it. */
  suggestion: string | null;
  selector: string | null;
  checked_at: string | null;
};

export type DeliverabilityDomain = {
  domain: string;
  /** The worst record's verdict; null when the domain was never checked. */
  verdict: DeliverabilityVerdict | null;
  last_checked_at: string | null;
  /** The newest check is days old: its verdict is history, not counted as failing. */
  stale: boolean;
  /** Sent through a provider's servers: reverse DNS and blocklists are the provider's, not checked. */
  hosted: boolean;
  records: Partial<Record<DeliverabilityRecordKey, DeliverabilityRecordState>>;
};

export type DeliverabilityTenant = {
  slug: string;
  display_name: string;
  tenant_id: string;
  /** False when the tenant's database could not be read; `error` says why. */
  ok: boolean;
  error: string | null;
  domains: DeliverabilityDomain[];
};

export type DeliverabilityOverview = {
  tenants: DeliverabilityTenant[];
  totals: { tenants: number; unreadable: number; domains: number; failing: number; stale: number; never_checked: number };
  read_at: string;
};

export type DeliverabilityHistory = {
  slug: string;
  domain: string;
  rows: (DeliverabilityRecordState & { record: DeliverabilityRecordKey })[];
};

export type DeliverabilityCheck = {
  slug: string;
  /** Sending domains checked. */
  checked: number;
  /** Records that went from Pass to Fail in this run (sent to the morning summary). */
  regressions: number;
  domains: DeliverabilityDomain[];
  checked_at: string;
};

/** 202 from a real database recovery. The live database is NOT replaced. */
export type RestoreAccepted = {
  accepted: boolean;
  slug: string;
  /** The NEW database the dump was restored into. */
  into: string;
  live_database_untouched: boolean;
  next_steps: string;
};

/**
 * A document restore, real or dry-run. `restored` counts files written back;
 * `skipped` are files that were already in primary storage and were therefore
 * left alone — a surviving file is never older than the backup.
 */
export type ObjectRestoreResult = {
  ok: boolean;
  slug: string;
  dry_run: boolean;
  /** Documents the database says should exist for this tenant. */
  considered: number;
  restored: number;
  skipped: number;
  bytes: number;
  /** Written without a fingerprint to check against — not damage, not proof. */
  unverified: number;
  /** The rows whose file is in neither place. These are unrecoverable here. */
  missing_offsite: { doc_id?: string; storage_path: string }[];
  mismatched: { doc_id?: string; storage_path: string }[];
  failed: { doc_id?: string; storage_path: string; error?: string }[];
  duration_ms: number;
  error?: string;
};

export const ops = {
  // Health
  fleetHealth: () => api<FleetHealth>("/ops/health"),
  tenantHealth: (tenantId: string, hours = 24) =>
    api<TenantHealth[]>(`/ops/health/${encodeURIComponent(tenantId)}${qs({ hours })}`),
  collectHealth: () => api<{ total: number; red: number; amber: number; green: number }>(
    "/ops/health/collect", { method: "POST" },
  ),

  // Postgres backup
  backupStatus: (rpoHours?: number) =>
    api<BackupStatus>(`/ops/backups${qs({ rpo_hours: rpoHours })}`),
  backupRuns: (params: { limit?: number; kind?: BackupRunKind; status?: "OK" | "FAILED"; slug?: string } = {}) =>
    api<BackupRun[]>(`/ops/backups/runs${qs(params)}`),
  backupPreflight: () => api<BackupPreflight>("/ops/backups/preflight"),
  walStatus: () => api<WalStatus>("/ops/backups/wal"),
  backupTenant: (slug: string) =>
    api<{ accepted: boolean; slug: string }>(`/ops/backups/${encodeURIComponent(slug)}`, { method: "POST" }),
  backupFleet: () => api<{ accepted: boolean }>("/ops/backups", { method: "POST" }),
  backupOverview: () => api<BackupOverview>("/ops/backups/overview"),
  pruneBackups: () => api<{ removed: string[]; kept: number }>("/ops/backups/prune", { method: "POST" }),

  // Objects
  objectStatus: () => api<ObjectStatus[]>("/ops/objects"),
  syncObjects: (slug: string) =>
    api<{ accepted: boolean }>(`/ops/objects/${encodeURIComponent(slug)}/sync`, { method: "POST" }),
  scanObjects: (slug: string) =>
    api<{ accepted: boolean }>(`/ops/objects/${encodeURIComponent(slug)}/scan`, { method: "POST" }),

  // Drills
  drills: (limit = 50) => api<DrillsResult>(`/ops/drills${qs({ limit })}`),
  drillTenant: (slug: string, at?: string | null) =>
    api<{ accepted: boolean }>(`/ops/drills/${encodeURIComponent(slug)}`, { method: "POST", body: { at: at ?? null } }),
  drillScheduled: () => api<{ accepted: boolean }>("/ops/drills", { method: "POST" }),

  // Recovery (ops.restore). `confirm_slug` is the tenant name typed back by the
  // operator; the server rejects a mismatch. The database restore has no
  // destination parameter on purpose — the server names a NEW database and the
  // live one is never written to.
  restoreDatabase: (slug: string, confirmSlug: string, at?: string | null) =>
    api<RestoreAccepted>(`/ops/restore/${encodeURIComponent(slug)}`, {
      method: "POST",
      body: { confirm_slug: confirmSlug, at: at ?? null },
    }),
  restoreObjects: (slug: string, confirmSlug: string, dryRun: boolean) =>
    api<ObjectRestoreResult | { accepted: boolean; slug: string }>(
      `/ops/objects/${encodeURIComponent(slug)}/restore`,
      { method: "POST", body: { confirm_slug: confirmSlug, dry_run: dryRun } },
    ),

  // Uptime
  availability: (days = 30) => api<HostAvailability[]>(`/ops/uptime${qs({ days })}`),
  incidents: (days = 30) => api<UptimeIncident[]>(`/ops/uptime/incidents${qs({ days })}`),
  probeTargets: () => api<ProbeTarget[]>("/ops/uptime/targets"),
  probeNow: () => api<{ probed: number; down: number }>("/ops/uptime/probe", { method: "POST" }),

  // Maintenance
  maintenance: (includePast = false) =>
    api<MaintenanceWindow[]>(`/ops/maintenance${qs({ include_past: includePast })}`),
  scheduleMaintenance: (body: MaintenanceInput) =>
    api<MaintenanceWindow>("/ops/maintenance", { method: "POST", body }),
  cancelMaintenance: (id: string) =>
    api<MaintenanceWindow>(`/ops/maintenance/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Comms call health (WS-C3) — the aggregation is a nightly job, so this is a
  // read of already-computed rows and the screen has no "collect now" button.
  commsCalls: (days = 30) => api<CommsCalls>(`/ops/comms/calls${qs({ days })}`),
  // The daily call check — read-only here: it runs on its own schedule.
  commsCanary: () => api<CommsCanary>("/ops/comms/canary"),

  // Email Deliverability (SET-04). The overview reads every LIVE tenant once,
  // one after another; Check Now re-runs one tenant's checks (ops.operate).
  deliverability: () => api<DeliverabilityOverview>("/ops/deliverability"),
  deliverabilityHistory: (slug: string, domain: string, limit = 50) =>
    api<DeliverabilityHistory>(
      `/ops/deliverability/${encodeURIComponent(slug)}/domains/${encodeURIComponent(domain)}/history${qs({ limit })}`,
    ),
  checkDeliverability: (slug: string) =>
    api<DeliverabilityCheck>(`/ops/deliverability/${encodeURIComponent(slug)}/check`, { method: "POST" }),

  // Entitlement & metering (WS-S3)
  usage: (period?: string) => api<FleetUsage>(`/ops/usage${qs({ period })}`),
  tenantUsage: (tenantId: string) => api<UsageMetric[]>(`/ops/usage/${encodeURIComponent(tenantId)}`),
  usageMetrics: () => api<MetricSpec[]>("/ops/usage/metrics"),
  measureUsage: () => api<{ accepted: boolean }>("/ops/usage/measure", { method: "POST" }),
  entitlements: () => api<Entitlement[]>("/ops/entitlements"),
  setEntitlement: (planId: string, body: { metric: string; limit_value: number; hard: boolean }) =>
    api<Entitlement>(`/ops/entitlements/${encodeURIComponent(planId)}`, { method: "PUT", body }),
  removeEntitlement: (planId: string, metric: string) =>
    api<{ removed: boolean }>(`/ops/entitlements/${encodeURIComponent(planId)}/${encodeURIComponent(metric)}`, { method: "DELETE" }),

  // Support telemetry (WS-M2)
  telemetry: (slug: string) => api<Record<string, unknown>>(`/ops/telemetry/${encodeURIComponent(slug)}`),
  // Ticket-keyed: resolves the tenant from the ticket and adds what a
  // slug-keyed snapshot cannot know — whether the tenant was degraded around
  // the time the ticket was FILED, whether they are against a plan limit, and
  // whether a maintenance window overlaps it.
  supportContext: (ticketId: string, hours?: number) =>
    api<SupportContext>(`/ops/support/${encodeURIComponent(ticketId)}/context${qs({ hours })}`),
};

/* ── Small shared formatters ─────────────────────────────────────────────── */

export function fmtBytes(n?: number | null): string {
  if (n === null || n === undefined) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = Number(n);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 && i > 0 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export function fmtDuration(seconds?: number | null): string {
  if (seconds === null || seconds === undefined) return "—";
  const s = Math.round(Number(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** "3 hours ago" / "just now" — the form a staleness column actually needs. */
export function ago(iso?: string | null): string {
  if (!iso) return "never";
  const ms = Date.now() - new Date(iso).getTime();
  if (isNaN(ms)) return "—";
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}
