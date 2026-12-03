import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Download } from "lucide-react";
import { ops, canOperate, ago, type FleetHealth, type HealthStatus, type TenantHealth } from "@/lib/ops-api";
import { monitoring, type MonitorStatus } from "@/lib/monitoring-api";
import { useAsync } from "@/lib/useAsync";
import { fmtDateTime } from "@/lib/format";
import { Button, Card, Empty, Loading, Modal, PageHeader, Pill } from "@/components/ui";
import { Callout, KpiGrid, KpiTile, OverallHealth, StatusList, StatusRow } from "@/components/blocks";
import { useToast } from "@/components/Toast";
import { canOpenPath } from "@/components/nav";
import { CallsPipeline } from "./CallsPipeline";
import { MainDownView } from "./OpsServer";
import { isMainUnreachable } from "@/lib/api";

/**
 * Monitoring · Status (doc/OPS_PLATFORM_PLAN.md PR 2, after MyCity's hub).
 *
 * The page answers "is anything wrong right now" before anything else: one
 * word in the header (All Up, 2 Down), four tiles a person acts on, then every
 * check with its state and the detail that says what to do. The organisations'
 * own health stays below, because one tenant's wedged database is the failure
 * the platform-wide checks cannot see.
 */
export function OpsStatus() {
  const nav = useNavigate();
  const { toast, fail } = useToast();
  const { data, loading, error, reload } = useAsync<MonitorStatus>(() => monitoring.status());
  const [testing, setTesting] = useState(false);

  // Proves the email and the phone both receive, without waiting for an outage.
  const sendTest = () => {
    setTesting(true);
    monitoring
      .testAlert()
      .then((r) => toast(`Test alert sent: email ${r.email ? "accepted" : "not accepted"}, ${r.push} ${r.push === 1 ? "person" : "people"} alerted on their devices`))
      .catch(fail)
      .finally(() => setTesting(false));
  };
  const [all, setAll] = useState(true);
  const [busy, setBusy] = useState(false);

  const download = () => {
    setBusy(true);
    monitoring
      .brief()
      .then(({ blob, name }) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch(fail)
      .finally(() => setBusy(false));
  };

  // The main server is down: what the second server knows, not an error.
  if (isMainUnreachable(error)) return <MainDownView page="status" />;

  const checks = data?.checks ?? [];
  const shown = all ? checks : checks.filter((c) => c.state !== "up");
  const f = data?.faults;
  const n = (v: number | null | undefined) => (v === null || v === undefined ? "?" : v);
  // Offer only what this person can open: the menu's own rule.
  const faultsOpen = canOpenPath("/error-center");

  return (
    <>
      <PageHeader
        title="Status"
        desc="Every check the platform runs on itself, the faults it has recorded, and each organisation's own health. Checked when the page opens."
        sub={data ? `Build ${data.release ? data.release.slice(0, 12) : "unknown"}` : undefined}
        actions={
          <div className="row" style={{ gap: 12 }}>
            {data && <OverallHealth down={data.checks_down} degraded={data.checks_degraded} />}
            <Button loading={busy} onClick={download}>
              <Download size={18} aria-hidden="true" />
              Download Brief
            </Button>
          </div>
        }
      />

      {loading ? (
        <Loading />
      ) : error ? (
        <Empty title="Status could not be loaded" action={<Button onClick={reload}>Try Again</Button>}>{error.message}</Empty>
      ) : data ? (
        <>
          {data.alerts.map((a) => (
            <div key={a.alert_key} style={{ marginBottom: 12 }}>
              <Callout tone="bad">
                <b>{a.title}</b> since {fmtDateTime(a.first_at)}. Alerted {a.sends === 1 ? "once" : `${a.sends} times`}.
              </Callout>
            </div>
          ))}

          <KpiGrid>
            <KpiTile label="Checks Down" value={data.checks_down} tone={data.checks_down ? "bad" : "ok"} about="Checks below that are Down right now. Degraded ones are not counted here." />
            <KpiTile label="Open Faults" value={n(f?.open)} tone={f?.open ? "warn" : "ok"} onOpen={faultsOpen ? () => nav("/error-center") : undefined} />
            <KpiTile label="New Today" value={n(f?.new_today)} tone={f?.new_today ? "warn" : undefined} onOpen={faultsOpen ? () => nav("/error-center") : undefined} />
            <KpiTile label="Came Back" value={n(f?.came_back)} tone={f?.came_back ? "bad" : undefined} onOpen={faultsOpen ? () => nav("/error-center?status=came_back") : undefined} />
          </KpiGrid>

          <Card
            title="Checks"
            flush
            actions={
              <button type="button" className="btn-link" onClick={() => setAll((v) => !v)}>
                {all ? "Show Fewer" : `Show All ${checks.length}`}
              </button>
            }
          >
            {shown.length === 0 ? (
              <div className="empty-state"><b>Every check is up</b></div>
            ) : (
              <StatusList label="Checks">
                {shown.map((c) => (
                  <StatusRow
                    key={c.key}
                    state={c.state}
                    name={c.name}
                    detail={c.detail}
                    action={
                      (c.key === "email" || c.key === "push") && canOperate() ? (
                        <Button size="sm" loading={testing} onClick={sendTest}>Send Test</Button>
                      ) : c.open && canOpenPath(c.open) ? (
                        <button type="button" className="btn-link" onClick={() => nav(c.open as string)} aria-label={`Open ${c.name}`}>
                          Open
                        </button>
                      ) : undefined
                    }
                  />
                ))}
              </StatusList>
            )}
          </Card>
        </>
      ) : null}

      <div style={{ height: 16 }} />
      <OpsHealth embedded />
    </>
  );
}

/**
 * WS-H1 / WS-H2 — the fleet grid.
 *
 * The failure this screen exists for is the one fleet-wide metrics are
 * structurally blind to: the process is up, thirty-nine tenants are fine, and
 * one tenant's database is wedged. So the default sort is worst-first, and a
 * tenant the collector has never sampled is shown as UNKNOWN rather than being
 * quietly absent — an unmonitored tenant looks exactly like a healthy one if you
 * only render the rows that have data.
 */

const TONE: Record<string, "ok" | "warn" | "bad" | "mute"> = {
  GREEN: "ok",
  AMBER: "warn",
  RED: "bad",
};

const RANK: Record<string, number> = { RED: 0, AMBER: 1, GREEN: 3 };
const rankOf = (s: HealthStatus | null) => (s ? (RANK[s] ?? 2) : 2); // unknown sorts above GREEN

export function OpsHealth({ embedded = false }: { embedded?: boolean }) {
  const { toast, fail } = useToast();
  const { data, loading, error, reload } = useAsync<FleetHealth>(() => ops.fleetHealth());
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<TenantHealth | null>(null);
  const [q, setQ] = useState("");

  const tenants = useMemo(() => {
    const rows = data?.tenants || [];
    const f = q.trim().toLowerCase();
    return rows
      .filter((t) => !f || t.slug.toLowerCase().includes(f))
      .slice()
      .sort((a, b) => rankOf(a.status) - rankOf(b.status) || a.slug.localeCompare(b.slug));
  }, [data, q]);

  const counts = useMemo(() => {
    const rows = data?.tenants || [];
    return {
      total: rows.length,
      red: rows.filter((t) => t.status === "RED").length,
      amber: rows.filter((t) => t.status === "AMBER").length,
      green: rows.filter((t) => t.status === "GREEN").length,
      unknown: rows.filter((t) => !t.status).length,
    };
  }, [data]);

  const collect = () => {
    setBusy(true);
    ops.collectHealth()
      .then((r) => { toast(`Collected: ${r.green} green, ${r.amber} amber, ${r.red} red`); reload(); })
      .catch(fail)
      .finally(() => setBusy(false));
  };

  return (
    <>
      {embedded ? (
        <div className="row between" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Organisations</h2>
          {canOperate() && <Button size="sm" loading={busy} onClick={collect}>Collect Now</Button>}
        </div>
      ) : (
        <PageHeader
          title="Organisations"
          desc="Each organisation's health, as the health collector last measured it."
          actions={canOperate() ? <Button variant="primary" loading={busy} onClick={collect}>Collect Now</Button> : undefined}
        />
      )}

      {loading ? (
        <Loading />
      ) : error ? (
        <Empty>Couldn’t load fleet health: {error.message}</Empty>
      ) : counts.total === 0 ? (
        <Empty>No organisations yet.</Empty>
      ) : (
        <>
          <div className="stats" style={{ marginBottom: 16 }}>
            <Stat n={counts.total} l="Organisations" />
            <Stat n={counts.red} l="Red" tone={counts.red ? "bad" : undefined} />
            <Stat n={counts.amber} l="Amber" tone={counts.amber ? "warn" : undefined} />
            <Stat n={counts.green} l="Green" tone="ok" />
            <Stat n={counts.unknown} l="Never sampled" tone={counts.unknown ? "warn" : undefined} />
          </div>

          {counts.unknown > 0 && (
            <div className="banner warn" style={{ marginBottom: 12 }}>
              {counts.unknown} organisation{counts.unknown === 1 ? " has" : "s have"} never been sampled by the
              health collector. An organisation with no data is not a healthy one: check that the ops sweep
              is scheduled.
            </div>
          )}

          <div className="toolbar">
            <input className="search" placeholder="Filter by slug…" value={q} onChange={(e) => setQ(e.target.value)} />
            <span className="muted">{tenants.length} of {counts.total}</span>
          </div>

          <Card>
            <div className="tbl-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Organisation</th><th>Status</th><th>Why</th><th>Liveness</th>
                    <th>Pool</th><th>Schema</th><th>Jobs failed 24h</th><th>Sampled</th>
                  </tr>
                </thead>
                <tbody>
                  {tenants.map((t) => (
                    <tr key={t.tenant_id} style={{ cursor: "pointer" }} onClick={() => setDetail(t)}>
                      <td className="mono">{t.slug}</td>
                      <td><Pill tone={TONE[t.status || ""] || "mute"}>{t.status || "Unknown"}</Pill></td>
                      <td className="muted" style={{ fontSize: 12, maxWidth: 280 }}>
                        {(t.reasons || []).join(" · ") || (t.status === "GREEN" ? "—" : "no reason recorded")}
                      </td>
                      <td>
                        {t.liveness_ok === null ? "—" : t.liveness_ok
                          ? <span className="muted">{t.liveness_ms}ms</span>
                          : <Pill tone="bad">failed</Pill>}
                      </td>
                      <td className="muted">
                        {t.pool_total === null ? "—" : `${t.pool_idle ?? 0}/${t.pool_total}`}
                        {(t.pool_waiting ?? 0) > 0 && <Pill tone="warn"> {t.pool_waiting} waiting</Pill>}
                      </td>
                      <td>
                        {t.schema_unreachable ? <Pill tone="bad">unreachable</Pill>
                          : (t.schema_behind ?? 0) > 0 ? <Pill tone="warn">{t.schema_behind} behind</Pill>
                          : <span className="muted">current</span>}
                      </td>
                      <td className={(t.jobs_failed_24h ?? 0) > 0 ? "" : "muted"}>{t.jobs_failed_24h ?? "—"}</td>
                      <td className="muted" style={{ whiteSpace: "nowrap" }}>{ago(t.captured_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {embedded && <CallsPipeline />}

      {detail && <HistoryModal tenant={detail} onClose={() => setDetail(null)} />}
    </>
  );
}

/** Drill-down: the last 24h of samples for one tenant. */
function HistoryModal({ tenant, onClose }: { tenant: TenantHealth; onClose: () => void }) {
  const [hours, setHours] = useState(24);
  const { data, loading, error } = useAsync<TenantHealth[]>(
    () => ops.tenantHealth(tenant.tenant_id, hours),
    [tenant.tenant_id, hours],
  );
  const rows = data || [];

  return (
    <Modal title={<span className="row" style={{ gap: 8 }}><span className="mono">{tenant.slug}</span> health history</span>} onClose={onClose} maxWidth={720}>
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        {[6, 24, 72, 168].map((h) => (
          <Button key={h} size="sm" variant={h === hours ? "primary" : "ghost"} onClick={() => setHours(h)}>
            {h < 24 ? `${h}h` : `${h / 24}d`}
          </Button>
        ))}
      </div>

      {loading ? <Loading /> : error ? (
        <div className="muted">Couldn’t load history — {error.message}</div>
      ) : rows.length === 0 ? (
        <div className="muted" style={{ fontSize: 13 }}>No samples in this window.</div>
      ) : (
        <>
          <StatusStrip rows={rows} />
          <div className="tbl-wrap" style={{ maxHeight: 320, overflow: "auto", marginTop: 12 }}>
            <table>
              <thead><tr><th>When</th><th>Status</th><th>Liveness</th><th>Why</th></tr></thead>
              <tbody>
                {rows.slice().reverse().map((r, i) => (
                  <tr key={i}>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>{fmtDateTime(r.captured_at)}</td>
                    <td><Pill tone={TONE[r.status || ""] || "mute"}>{r.status}</Pill></td>
                    <td className="muted">{r.liveness_ok === false ? "failed" : r.liveness_ms != null ? `${r.liveness_ms}ms` : "—"}</td>
                    <td className="muted" style={{ fontSize: 12 }}>{(r.reasons || []).join(" · ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

/**
 * A status timeline as coloured blocks. Deliberately not a line chart: the value
 * being plotted is categorical (three states), and the question is "when did it
 * change colour", which a strip answers at a glance and a line chart obscures.
 */
function StatusStrip({ rows }: { rows: TenantHealth[] }) {
  const colour = (s: HealthStatus | null) =>
    s === "GREEN" ? "var(--ok)" : s === "AMBER" ? "var(--warn)" : s === "RED" ? "var(--bad)" : "var(--line-2)";
  return (
    <div>
      <div className="f" style={{ marginBottom: 6 }}>Timeline (oldest → newest)</div>
      <div style={{ display: "flex", gap: 1, height: 26, borderRadius: 6, overflow: "hidden" }}>
        {rows.map((r, i) => (
          <div
            key={i}
            title={`${r.status} · ${fmtDateTime(r.captured_at)}${(r.reasons || []).length ? "\n" + (r.reasons || []).join("\n") : ""}`}
            style={{ flex: 1, minWidth: 2, background: colour(r.status) }}
          />
        ))}
      </div>
    </div>
  );
}

function Stat({ n, l, tone }: { n: number; l: string; tone?: "ok" | "bad" | "warn" }) {
  const color = tone === "ok" ? "var(--ok)" : tone === "bad" ? "var(--bad)" : tone === "warn" ? "var(--warn)" : "var(--ink)";
  return (
    <div className="stat">
      <div className="n" style={{ color }}>{n}</div>
      <div className="l">{l}</div>
    </div>
  );
}
