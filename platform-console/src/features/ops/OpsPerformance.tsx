import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Target } from "lucide-react";
import { canOperate } from "@/lib/ops-api";
import { monitoring, mb, bytes, pct, kbs, NOT_MEASURED, type Performance, type PerfWindow, type Targets, type ServiceShare } from "@/lib/monitoring-api";
import { useAsync } from "@/lib/useAsync";
import { watchAvailable, watchPerformance } from "@/lib/watch-api";
import { fmtDateTime } from "@/lib/format";
import { Button, Card, Empty, Field, Loading, Modal, PageHeader } from "@/components/ui";
import { Callout, EmptyState, HealthPill, KeyValue, KpiGrid, KpiTile, Segmented, StackBar, type Health, type KpiTone, type StackPart } from "@/components/blocks";
import { useToast } from "@/components/Toast";
import { Gauge } from "lucide-react";

/**
 * Monitoring · Performance (doc/OPS_PLATFORM_PLAN.md PR 2, after MyCity's hub).
 *
 * The app against its targets first (availability, response time, failed
 * requests, requests a minute), then the server underneath it: processor,
 * memory and disk split by what uses them, with Full In for the disk, then
 * network and the server's own details.
 *
 * Anything not measured says Not Measured. A server whose collector stopped is
 * the case this page must make obvious, never one it quietly draws as zero.
 *
 * MAIN SERVER / OPS SERVER (owner's choice, 4 Dec 2026). The same cards for
 * the ops server, read from its watch service (the same collector, shaped by
 * the same src/services/platform/host-perf.js), so they still load while the
 * main server is down. That server serves no app traffic, so the app's
 * figures give way to its processor and memory history. Only on the console
 * served from the ops server, where the watch service is: elsewhere there is
 * no switch. `?server=ops` opens it directly (the ops server's alert emails).
 */

type ServerKey = "main" | "ops";

const SERVERS: ReadonlyArray<readonly [ServerKey, string]> = [
  ["main", "Main Server"],
  ["ops", "Ops Server"],
];

const WINDOWS: ReadonlyArray<readonly [PerfWindow, string]> = [
  ["hour", "Hour"],
  ["day", "Day"],
  ["week", "Week"],
  ["month", "Month"],
];

const WINDOW_WORD: Record<PerfWindow, string> = { hour: "Hour", day: "24 Hours", week: "7 Days", month: "30 Days" };

const LEVEL: Record<Health, string> = { up: "Normal", degraded: "High", down: "Critical", unknown: NOT_MEASURED };

/** Good news, bad news or neither, against a target. */
function against(value: number | null, target: number, higherIsBetter: boolean): KpiTone | undefined {
  if (value === null || value === undefined) return undefined;
  return (higherIsBetter ? value >= target : value <= target) ? "ok" : "bad";
}

export function OpsPerformance() {
  const [win, setWin] = useState<PerfWindow>("day");
  const [editing, setEditing] = useState(false);
  const [params, setParams] = useSearchParams();
  const both = watchAvailable();
  const server: ServerKey = both && params.get("server") === "ops" ? "ops" : "main";
  const pick = (v: ServerKey) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (v === "ops") next.set("server", "ops");
        else next.delete("server");
        return next;
      },
      { replace: true },
    );
  const { data, loading, error, reload } = useAsync<Performance>(() => (server === "ops" ? watchPerformance(win) : monitoring.performance(win)), [win, server]);

  // A minute's sample is the finest grain, so refreshing faster shows nothing new.
  useEffect(() => {
    const t = window.setInterval(() => reload(), 60_000);
    return () => window.clearInterval(t);
  }, [reload]);

  return (
    <>
      <PageHeader
        title="Performance"
        desc={
          server === "ops"
            ? "The ops server holds the backups, the live copy of every database and this console. Its figures come from its own host collector each minute, read through the ops server itself, so they load while the main server is down."
            : "Availability counts the minutes the app answered its ready check. Response time is the 95th percentile of every request. Server figures come from the host collector each minute."
        }
        sub={server === "ops" ? "The Ops Server, Against Target" : "The App and the Server, Against Target"}
        actions={
          <div className="row wrap" style={{ gap: 10 }}>
            {both && <Segmented label="Server" value={server} options={SERVERS} onChange={pick} />}
            <Segmented label="Window" value={win} options={WINDOWS} onChange={setWin} />
            {canOperate() && (
              <Button onClick={() => setEditing(true)}>
                <Target size={18} aria-hidden="true" />
                Edit Targets
              </Button>
            )}
          </div>
        }
      />

      {/* Never one server's cards under the other's heading while the switch loads. */}
      {(loading && !data) || (data && (data.source === "ops") !== (server === "ops") && !error) ? (
        <Loading />
      ) : error ? (
        <Empty title="Performance could not be loaded" action={<Button onClick={reload}>Try Again</Button>}>{error.message}</Empty>
      ) : data ? (
        <Body data={data} />
      ) : null}

      {editing && data && (
        <TargetsModal
          targets={data.targets}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}
    </>
  );
}

function Body({ data }: { data: Performance }) {
  const k = data.kpis;
  const t = data.targets;
  const words = WINDOW_WORD[data.window];
  const stale = !data.collector.fresh && (
    <div style={{ marginBottom: 12 }}>
      <Callout tone="warn">
        {data.collector.age_s === null
          ? "The host collector is not running on this server, so processor, memory and disk are Not Measured."
          : `The host collector last reported ${Math.round(data.collector.age_s / 60)} minutes ago. The server figures below are from then.`}
      </Callout>
    </div>
  );
  if (!k) {
    // The ops server: no app traffic, so its own history comes first.
    return (
      <>
        {stale}
        <HostChart data={data} />
        <div className="grid3" style={{ marginBottom: 16 }}>
          <Processor data={data} />
          <Memory data={data} />
          <Disk data={data} />
        </div>
        <div className="grid2" style={{ marginBottom: 16 }}>
          <Network data={data} />
          <Server data={data} />
        </div>
      </>
    );
  }
  return (
    <>
      {stale}

      <KpiGrid>
        <KpiTile
          label="Availability"
          value={k.availability_pct === null ? NOT_MEASURED : pct(k.availability_pct)}
          caption={`Target ${t.availability_pct}%`}
          tone={against(k.availability_pct, t.availability_pct, true)}
          about={`Minutes the app answered its ready check, over the last ${words.toLowerCase()}. A minute with no sample counts as down.`}
        />
        <KpiTile
          label="Response Time"
          value={k.response_p95_ms === null ? NOT_MEASURED : k.response_p95_ms}
          unit={k.response_p95_ms === null ? undefined : "ms"}
          caption={`Target ${t.response_p95_ms} ms`}
          tone={against(k.response_p95_ms, t.response_p95_ms, false)}
          about="95 in every 100 requests were answered at least this fast."
        />
        <KpiTile
          label="Failed Requests"
          value={k.failed_pct === null ? NOT_MEASURED : pct(k.failed_pct)}
          caption={`Target ${t.error_pct}%`}
          tone={against(k.failed_pct, t.error_pct, false)}
          about="Requests the server could not answer (a 5xx), as a share of all requests."
        />
        <KpiTile
          label="Requests"
          value={k.requests_per_min}
          unit="/ min"
          caption={`Peak ${k.peak_per_min} / min`}
          about={`${k.requests.toLocaleString("en-GB")} requests in the last ${words.toLowerCase()}.`}
        />
      </KpiGrid>

      <TrafficChart data={data} />

      <div className="grid3" style={{ marginBottom: 16 }}>
        <Processor data={data} />
        <Memory data={data} />
        <Disk data={data} />
      </div>

      <div className="grid2" style={{ marginBottom: 16 }}>
        <Network data={data} />
        <Server data={data} />
      </div>

      <SlowestRoutes data={data} />
    </>
  );
}

/* ── Traffic ─────────────────────────────────────────────────────────────── */

function TrafficChart({ data }: { data: Performance }) {
  const pts = data.series;
  if (!pts.length) return null;
  const max = Math.max(1, ...pts.map((p) => p.requests_per_min ?? 0));
  const H = 64;
  return (
    <Card title="Requests a Minute" about="Each bar is one point of the window. A red bar failed more requests than the target allows. The strip under the bars is availability: green up, amber partly down, red down." style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 1, height: H, minWidth: 0 }} aria-hidden="true">
        {pts.map((p) => {
          const h = Math.max(2, Math.round(((p.requests_per_min ?? 0) / max) * H));
          return (
            <div
              key={p.at}
              title={`${fmtDateTime(p.at)}: ${p.requests_per_min ?? 0} / min${p.p95_ms !== null ? `, 95% under ${p.p95_ms} ms` : ""}${p.failed_pct ? `, ${p.failed_pct}% failed` : ""}`}
              style={{
                flex: 1,
                minWidth: 0,
                height: h,
                borderRadius: 2,
                background: p.failed_pct !== null && p.failed_pct > data.targets.error_pct ? "var(--bad)" : "var(--series-1)",
                opacity: p.requests_per_min ? 1 : 0.3,
              }}
            />
          );
        })}
      </div>
      <div style={{ display: "flex", gap: 1, height: 6, marginTop: 4, minWidth: 0 }} aria-hidden="true">
        {pts.map((p) => (
          <div key={p.at} style={{ flex: 1, minWidth: 0, borderRadius: 2, background: p.up_pct === null ? "var(--line)" : p.up_pct >= 99.9 ? "var(--ok)" : p.up_pct >= 50 ? "var(--warn)" : "var(--bad)" }} />
        ))}
      </div>
      <div className="row between muted" style={{ fontSize: 12, marginTop: 6, gap: 8, flexWrap: "wrap" }}>
        <span>{fmtDateTime(pts[0].at)}</span>
        <span>{fmtDateTime(pts[pts.length - 1].at)}</span>
      </div>
    </Card>
  );
}

/** The ops server's history strip: the processor as bars, memory as the strip under them. */
function HostChart({ data }: { data: Performance }) {
  const pts = data.series;
  if (!pts.length) return null;
  const t = data.targets;
  const H = 64;
  const memColour = (m: number | null) => (m === null ? "var(--line)" : m >= t.memory_down_pct ? "var(--bad)" : m >= t.memory_warn_pct ? "var(--warn)" : "var(--ok)");
  return (
    <Card title="Processor and Memory" about="Each bar is one point of the window: how busy the processor was on average. A red bar was over the Processor High target. The strip under the bars is memory: green under Memory High, amber over it, red over Memory Critical." style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 1, height: H, minWidth: 0 }} aria-hidden="true">
        {pts.map((p) => (
          <div
            key={p.at}
            title={`${fmtDateTime(p.at)}: processor ${pct(p.cpu_pct, 1)}, memory ${pct(p.memory_pct, 1)}`}
            style={{
              flex: 1,
              minWidth: 0,
              height: Math.max(2, Math.round(((p.cpu_pct ?? 0) / 100) * H)),
              borderRadius: 2,
              background: p.cpu_pct !== null && p.cpu_pct >= t.cpu_warn_pct ? "var(--bad)" : "var(--series-1)",
              opacity: p.cpu_pct === null ? 0.3 : 1,
            }}
          />
        ))}
      </div>
      <div style={{ display: "flex", gap: 1, height: 6, marginTop: 4, minWidth: 0 }} aria-hidden="true">
        {pts.map((p) => (
          <div key={p.at} style={{ flex: 1, minWidth: 0, borderRadius: 2, background: memColour(p.memory_pct) }} />
        ))}
      </div>
      <div className="row between muted" style={{ fontSize: 12, marginTop: 6, gap: 8, flexWrap: "wrap" }}>
        <span>{fmtDateTime(pts[0].at)}</span>
        <span>{fmtDateTime(pts[pts.length - 1].at)}</span>
      </div>
    </Card>
  );
}

/* ── The three resource cards ────────────────────────────────────────────── */

function ResourceCard({ title, state, children }: { title: string; state: Health; children: ReactNode }) {
  return (
    <Card title={title} actions={<HealthPill state={state} label={LEVEL[state]} />}>
      {children}
    </Card>
  );
}

function Headline({ figure, word, sub }: { figure: string; word: string; sub?: ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div>
        <span style={{ fontFamily: "var(--serif)", fontSize: 30, fontWeight: 600 }}>{figure}</span>{" "}
        <span className="muted">{word}</span>
      </div>
      {sub && <div className="muted" style={{ fontSize: 13 }}>{sub}</div>}
    </div>
  );
}

const notMeasured = (title: string) => (
  <Card title={title} actions={<HealthPill state="unknown" label={NOT_MEASURED} />}>
    <EmptyState icon={Gauge} title={NOT_MEASURED}>No reading from the host collector yet.</EmptyState>
  </Card>
);

const parts = (list: ServiceShare[], figure: (v: number) => string): StackPart[] =>
  list.filter((s) => s.value > 0).map((s) => ({ key: s.key, label: s.label, value: s.value, figure: figure(s.value) }));

function Processor({ data }: { data: Performance }) {
  const p = data.processor;
  if (!p || p.busy_pct === null) return notMeasured("Processor");
  const svc = parts(p.services, (v) => pct(v));
  const containers = svc.reduce((a, s) => a + s.value, 0);
  const system = Math.max(0, p.busy_pct - containers);
  if (system > 0.01) svc.push({ key: "system", label: "System", value: system, figure: pct(system) });
  return (
    <ResourceCard title="Processor" state={p.state}>
      <Headline figure={pct(p.busy_pct)} word="busy" sub={[p.cores ? `${p.cores} cores` : null, p.model].filter(Boolean).join(", ")} />
      <StackBar label="Processor by service" parts={svc} total={100} rest={{ label: "Idle", figure: pct(Math.max(0, 100 - p.busy_pct), 0) }} />
      <div style={{ height: 14 }} />
      <KeyValue
        items={[
          ["Steal", pct(p.steal_pct)],
          ["I/O Wait", pct(p.iowait_pct)],
          [`Peak, ${WINDOW_WORD[data.window]}`, p.peak ? `${pct(p.peak.pct)} at ${fmtDateTime(p.peak.at)}` : NOT_MEASURED],
          ["Load, 1 Minute", p.load_1m === null ? NOT_MEASURED : String(p.load_1m)],
        ]}
      />
    </ResourceCard>
  );
}

function Memory({ data }: { data: Performance }) {
  const m = data.memory;
  if (!m || m.total_mb === null || m.in_use_mb === null) return notMeasured("Memory");
  const svc = parts(m.services, mb);
  const containers = svc.reduce((a, s) => a + s.value, 0);
  const system = Math.max(0, m.in_use_mb - containers);
  if (system > 0) svc.push({ key: "system", label: "System", value: system, figure: mb(system) });
  // The system's file cache, given back on demand; "cache" is already Redis.
  if (m.cache_mb) svc.push({ key: "file-cache", label: "File Cache", value: m.cache_mb, figure: mb(m.cache_mb), series: 6 });
  const left = m.total_mb - m.in_use_mb;
  return (
    <ResourceCard title="Memory" state={m.state}>
      <Headline figure={mb(m.in_use_mb)} word="in use" sub={`of ${mb(m.total_mb)}, ${mb(left)} left (${pct((left * 100) / m.total_mb, 0)})`} />
      <StackBar label="Memory by service" parts={svc} total={m.total_mb} rest={{ label: "Free", figure: mb(m.free_mb) }} />
      <div style={{ height: 14 }} />
      <KeyValue
        items={[
          ["File Cache", mb(m.cache_mb)],
          ["Swap Used", m.swap_total_mb ? `${mb(m.swap_used_mb)} of ${mb(m.swap_total_mb)}` : "No swap"],
        ]}
      />
    </ResourceCard>
  );
}

/** The ops server's disk, as the collector's ops profile splits it. */
const OPS_DISK_PARTS: ReadonlyArray<readonly [string, string]> = [
  ["backups_held", "Backups Held Here"],
  ["standby_databases", "Standby Database Copies"],
  ["images", "Docker Images"],
  ["container_logs", "Container Logs"],
  ["system_logs", "System Logs"],
  ["other_volumes", "Other Volumes"],
];

/** The disk's parts as a person names them, in bytes from disk_use. */
const DISK_PARTS: ReadonlyArray<readonly [string, string]> = [
  ["tenant_databases", "Organisation Databases"],
  ["platform_database", "Platform Database"],
  ["documents", "Documents"],
  ["backups", "Backups"],
  ["images", "App Images"],
  ["uploads", "Uploads"],
  ["container_logs", "Container Logs"],
  ["system_logs", "System Logs"],
  ["app_logs", "App Logs"],
  ["other_volumes", "Other Volumes"],
];

function Disk({ data }: { data: Performance }) {
  const d = data.disk;
  if (!d || d.total_mb === null || d.used_mb === null) return notMeasured("Disk");
  const raw = d.parts || {};
  const ops = data.source === "ops";
  const list: StackPart[] = [];
  for (const [key, label] of ops ? OPS_DISK_PARTS : DISK_PARTS) {
    const v = raw[key];
    if (typeof v === "number" && v > 0) list.push({ key, label, value: v / 1048576, figure: bytes(v) });
  }
  // The database volume holds more than the databases (write-ahead log, free
  // pages): shown as its own part so the parts add up to what is on disk.
  const dbs = (raw.tenant_databases || 0) + (raw.platform_database || 0) + (raw.other_databases || 0);
  const overhead = ops ? 0 : (raw.database_files || 0) - dbs;
  if (overhead > 0) list.push({ key: "db_overhead", label: "Database Logs", value: overhead / 1048576, figure: bytes(overhead) });
  const named = list.reduce((a, p) => a + p.value, 0);
  const other = d.used_mb - named;
  if (other > 1) list.push({ key: "system", label: "System and Other", value: other, figure: mb(other) });
  return (
    <ResourceCard title="Disk" state={d.state}>
      <Headline figure={mb(d.used_mb)} word="used" sub={`of ${mb(d.total_mb)}, ${mb(d.free_mb)} left (${pct(100 - (d.used_pct ?? 0), 0)})`} />
      <StackBar label="Disk by what fills it" parts={list} total={d.total_mb} rest={{ label: "Left", figure: mb(d.free_mb) }} />
      <div style={{ height: 14 }} />
      <KeyValue
        items={[
          ["Full In", d.full_in_days === null ? (d.growth_mb_per_day === null ? "Not enough history" : "Not filling up") : `About ${d.full_in_days.toLocaleString("en-GB")} days`],
          ["Growth", d.growth_mb_per_day === null ? NOT_MEASURED : `${mb(d.growth_mb_per_day)} a day`],
          ["Read, Write", `${kbs(d.read_kb_s)}, ${kbs(d.written_kb_s)}`],
          ...(ops ? [] : [["Organisations", typeof raw.tenant_database_count === "number" ? `${raw.tenant_database_count} databases` : NOT_MEASURED] as const]),
          ["Measured", d.parts_at ? fmtDateTime(d.parts_at) : NOT_MEASURED],
        ]}
      />
    </ResourceCard>
  );
}

function Network({ data }: { data: Performance }) {
  const n = data.network;
  return (
    <Card title="Network">
      {!n ? (
        <EmptyState icon={Gauge} title={NOT_MEASURED} />
      ) : (
        <KeyValue
          items={[
            ["In, Out Now", `${kbs(n.in_kb_s)}, ${kbs(n.out_kb_s)}`],
            [`Peak, ${WINDOW_WORD[data.window]}`, `${kbs(n.peak_in_kb_s)}, ${kbs(n.peak_out_kb_s)}`],
            [`Total, ${WINDOW_WORD[data.window]}`, `${mb(n.total_in_mb)} in, ${mb(n.total_out_mb)} out`],
            ["Connections", n.tcp_connections === null ? NOT_MEASURED : String(n.tcp_connections)],
          ]}
        />
      )}
    </Card>
  );
}

function Server({ data }: { data: Performance }) {
  const s = data.server;
  if (data.source === "ops") {
    return (
      <Card title="Server">
        <KeyValue
          items={[
            ["System", [s.os, s.kernel && `kernel ${s.kernel}`].filter(Boolean).join(", ") || NOT_MEASURED],
            ["Up Since", s.up_since ? fmtDateTime(s.up_since) : NOT_MEASURED],
            ["Containers", s.containers === null || s.containers === undefined ? NOT_MEASURED : String(s.containers)],
          ]}
        />
      </Card>
    );
  }
  const v = s.versions;
  const alive = s.processes.filter((p) => p.alive);
  const roles = ["api", "worker"].map((r) => `${alive.filter((p) => p.role === r).length} ${r === "api" ? "app" : "worker"}`).join(", ");
  return (
    <Card title="Server">
      <KeyValue
        items={[
          ["System", [s.os, s.kernel && `kernel ${s.kernel}`].filter(Boolean).join(", ") || NOT_MEASURED],
          ["Versions", [v.node && `Node ${v.node}`, v.postgres && `PostgreSQL ${v.postgres}`, v.redis && `Redis ${v.redis}`].filter(Boolean).join(", ")],
          ["Up Since", s.up_since ? fmtDateTime(s.up_since) : NOT_MEASURED],
          ["Build", s.release ? s.release.slice(0, 12) : "Unknown"],
          ["Processes", alive.length ? roles : "None reporting"],
          [`Restarts, ${WINDOW_WORD[data.window]}`, String(s.restarts)],
        ]}
      />
    </Card>
  );
}

function SlowestRoutes({ data }: { data: Performance }) {
  if (!data.slowest_routes.length) return null;
  return (
    <Card title="Slowest Routes" flush about="Routes with at least five requests in the window, slowest 95th percentile first.">
      <div className="tbl-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Route</th>
              <th style={{ textAlign: "right" }}>Requests</th>
              <th style={{ textAlign: "right" }}>95th Percentile</th>
              <th style={{ textAlign: "right" }}>Average</th>
              <th style={{ textAlign: "right" }}>Failed</th>
            </tr>
          </thead>
          <tbody>
            {data.slowest_routes.map((r) => (
              <tr key={`${r.method} ${r.route}`}>
                <td className="mono" style={{ fontSize: 12.5, overflowWrap: "anywhere" }}>{r.method} {r.route}</td>
                <td style={{ textAlign: "right" }}>{r.requests.toLocaleString("en-GB")}</td>
                <td style={{ textAlign: "right" }}>{r.p95_ms === null ? NOT_MEASURED : `${r.p95_ms} ms`}</td>
                <td style={{ textAlign: "right" }}>{r.mean_ms === null ? NOT_MEASURED : `${r.mean_ms} ms`}</td>
                <td style={{ textAlign: "right" }}>{pct(r.failed_pct, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ── Edit Targets ────────────────────────────────────────────────────────── */

const TARGET_FIELDS: ReadonlyArray<{ key: keyof Targets; label: string; unit: string; min: number; max: number; step: number }> = [
  { key: "availability_pct", label: "Availability", unit: "%", min: 90, max: 100, step: 0.01 },
  { key: "response_p95_ms", label: "Response Time", unit: "ms", min: 50, max: 30000, step: 10 },
  { key: "error_pct", label: "Failed Requests", unit: "%", min: 0, max: 50, step: 0.1 },
  { key: "disk_warn_pct", label: "Disk Alert", unit: "%", min: 1, max: 100, step: 1 },
  { key: "disk_down_pct", label: "Disk Critical", unit: "%", min: 1, max: 100, step: 1 },
  { key: "memory_warn_pct", label: "Memory High", unit: "%", min: 1, max: 100, step: 1 },
  { key: "memory_down_pct", label: "Memory Critical", unit: "%", min: 1, max: 100, step: 1 },
  { key: "cpu_warn_pct", label: "Processor High", unit: "%", min: 1, max: 100, step: 1 },
  { key: "cpu_down_pct", label: "Processor Critical", unit: "%", min: 1, max: 100, step: 1 },
];

function TargetsModal({ targets, onClose, onSaved }: { targets: Targets; onClose: () => void; onSaved: () => void }) {
  const { toast, fail } = useToast();
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(TARGET_FIELDS.map((f) => [f.key, String(targets[f.key] ?? "")])),
  );
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true);
    const body = Object.fromEntries(TARGET_FIELDS.map((f) => [f.key, Number(form[f.key])])) as Partial<Targets>;
    monitoring
      .saveTargets(body)
      .then(() => {
        toast("Targets saved");
        onSaved();
      })
      .catch(fail)
      .finally(() => setBusy(false));
  };
  return (
    <Modal
      title="Edit Targets"
      onClose={onClose}
      maxWidth={560}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={save}>Save Targets</Button>
        </>
      }
    >
      <div className="grid2">
        {TARGET_FIELDS.map((f) => (
          <Field key={f.key} label={`${f.label} (${f.unit})`} hint={f.key === "disk_warn_pct" ? "An urgent alert is sent when the disk passes this." : undefined}>
            <input
              type="number"
              inputMode="decimal"
              min={f.min}
              max={f.max}
              step={f.step}
              value={form[f.key]}
              onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))}
            />
          </Field>
        ))}
      </div>
    </Modal>
  );
}
