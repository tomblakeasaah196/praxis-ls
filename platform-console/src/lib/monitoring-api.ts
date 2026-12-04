// Typed client for Monitoring (/api/platform/ops/monitoring/*), doc/OPS_PLATFORM_PLAN.md PR 2.
//
// Every figure that can be missing is nullable: a server whose collector is not
// running, or a window with no traffic, is what these screens must show as
// Not Measured rather than as zero.
import { api, session } from "./api";
import type { Health } from "@/components/blocks";

export type Check = {
  key: string;
  name: string;
  state: Health;
  detail: string;
  open: string | null;
  ms: number;
  items?: Array<{ name: string; note?: string | null; at?: string | null }>;
};

export type MonitorStatus = {
  release: string | null;
  checked_at: string;
  checks_down: number;
  checks_degraded: number;
  faults: { open: number | null; new_today: number | null; came_back: number | null; spiking: number | null };
  alerts: Array<{ alert_key: string; kind: string; title: string; detail: string | null; first_at: string; last_sent_at: string | null; sends: number }>;
  checks: Check[];
};

export type Targets = {
  availability_pct: number;
  response_p95_ms: number;
  error_pct: number;
  disk_warn_pct: number;
  disk_down_pct: number;
  memory_warn_pct: number;
  memory_down_pct: number;
  cpu_warn_pct: number;
  cpu_down_pct: number;
  updated_at?: string | null;
  is_default?: boolean;
};

export type PerfWindow = "hour" | "day" | "week" | "month";

export type ServiceShare = { key: string; label: string; value: number; containers: number | null };

export type Performance = {
  /** "ops" when it is the ops server's, read from its watch service (no app traffic there). */
  source?: "main" | "ops";
  window: PerfWindow;
  targets: Targets;
  /** Null for the ops server, which serves no app traffic. */
  kpis: null | {
    availability_pct: number | null;
    response_p95_ms: number | null;
    failed_pct: number | null;
    requests: number;
    requests_per_min: number;
    peak_per_min: number;
    peak_at: string | null;
  };
  series: Array<{
    at: string;
    requests_per_min: number | null;
    failed_pct: number | null;
    p95_ms: number | null;
    cpu_pct: number | null;
    memory_pct: number | null;
    up_pct: number | null;
  }>;
  collector: { fresh: boolean; age_s: number | null; measured_at: string | null };
  processor: null | {
    state: Health;
    busy_pct: number | null;
    steal_pct: number | null;
    iowait_pct: number | null;
    load_1m: number | null;
    cores: number | null;
    model: string | null;
    services: ServiceShare[];
    peak: { pct: number; at: string } | null;
  };
  memory: null | {
    state: Health;
    total_mb: number | null;
    in_use_mb: number | null;
    in_use_pct: number | null;
    cache_mb: number | null;
    free_mb: number | null;
    swap_total_mb: number | null;
    swap_used_mb: number | null;
    services: ServiceShare[];
  };
  disk: null | {
    state: Health;
    total_mb: number | null;
    used_mb: number | null;
    free_mb: number | null;
    used_pct: number | null;
    read_kb_s: number | null;
    written_kb_s: number | null;
    busy_pct: number | null;
    full_in_days: number | null;
    growth_mb_per_day: number | null;
    parts: Record<string, number | null> | null;
    parts_at: string | null;
  };
  network: null | {
    in_kb_s: number | null;
    out_kb_s: number | null;
    peak_in_kb_s: number | null;
    peak_out_kb_s: number | null;
    total_in_mb: number | null;
    total_out_mb: number | null;
    tcp_connections: number | null;
  };
  server: {
    os: string | null;
    kernel: string | null;
    up_since: string | null;
    versions: { node: string | null; postgres: string | null; redis: string | null };
    release: string | null;
    processes: Array<{ role: string; host: string; release: string | null; started_at: string; last_beat_at: string; memory_mb: number | null; heap_mb: number | null; loop_delay_ms: number | null; alive: boolean }>;
    restarts: number;
    /** The ops server: how many containers the collector saw. */
    containers?: number | null;
  };
  slowest_routes: Array<{ method: string; route: string; requests: number; failed_pct: number; mean_ms: number | null; p95_ms: number | null; max_ms: number | null }>;
};

export const monitoring = {
  status: () => api<MonitorStatus>("/ops/monitoring/status"),
  performance: (window: PerfWindow) => api<Performance>(`/ops/monitoring/performance?window=${window}`),
  targets: () => api<Targets>("/ops/monitoring/targets"),
  saveTargets: (body: Partial<Targets>) => api<Targets>("/ops/monitoring/targets", { method: "PUT", body }),
  testAlert: () => api<{ email: boolean; push: number }>("/ops/monitoring/test-alert", { method: "POST", body: {} }),
  /** The brief is a file, not JSON, so it carries the token itself (as errors export does). */
  brief: async () => {
    const res = await fetch(session.base + "/ops/monitoring/brief", {
      headers: session.token ? { Authorization: "Bearer " + session.token } : {},
    });
    if (!res.ok) throw new Error(`The brief could not be made (${res.status})`);
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || "praxis-ls-status.txt";
    return { blob: await res.blob(), name };
  },
};

/* ── Figures as a person reads them ─────────────────────────────────────── */

export const NOT_MEASURED = "Not Measured";

export function mb(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return NOT_MEASURED;
  if (Math.abs(n) >= 1024) return `${(n / 1024).toFixed(1)} GB`;
  return `${Math.round(n)} MB`;
}

export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return NOT_MEASURED;
  return mb(n / 1048576);
}

export function pct(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return NOT_MEASURED;
  return `${Number(n.toFixed(digits))}%`;
}

export function kbs(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return NOT_MEASURED;
  return n >= 1024 ? `${(n / 1024).toFixed(1)} MB/s` : `${Math.round(n)} KB/s`;
}
