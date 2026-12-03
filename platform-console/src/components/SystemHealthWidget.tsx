/**
 * Overview page health widget — spec §8.2.
 *
 * Deliberately MINIMAL. The spec's placement table is explicit that Overview
 * shows only uptime and error rate, and that the full KPI set belongs on the
 * Error Center. Duplicating the KPI row here would give two pages that disagree
 * the moment their queries drift, and would bury the tenant summary that is the
 * actual point of Overview.
 *
 * Fails quietly: an admin whose role lacks `errors.read` gets a 403 from the
 * stats endpoint, and this renders nothing rather than an error card on a page
 * that is otherwise fine.
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { errorsApi, ago, type ErrorStats, type HealthSummary } from "@/lib/errors-api";
import { can } from "@/lib/api";
import { Callout, HealthPill, KpiTile, type Health } from "@/components/blocks";

/** "over the last 6 hours" / "30d" — see `measured_from` in HealthSummary. */
function coverage(h: HealthSummary): string {
  if (!h.measured_from) return `${h.window_days}d`;
  const hours = (Date.now() - new Date(h.measured_from).getTime()) / 3_600_000;
  if (hours < 1) return "<1h";
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

export function SystemHealthWidget() {
  const [stats, setStats] = useState<ErrorStats | null>(null);
  const [health, setHealth] = useState<HealthSummary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!can("errors.read")) return;
    errorsApi
      // Whole 24h window, all statuses — "errors today" counts what happened,
      // not what is still outstanding.
      .stats({ status: "all", from: new Date(Date.now() - 86_400_000).toISOString() })
      .then(setStats)
      .catch(() => setFailed(true));
    // Independent of stats: uptime is a different measurement with a different
    // failure mode, and a missing collector must not blank the error counts.
    errorsApi.health().then(setHealth).catch(() => setHealth(null));
  }, []);

  if (failed || !can("errors.read")) return null;

  const today = stats?.today ?? null;
  const fatal = stats?.fatal ?? 0;

  /**
   * STATUS DESCRIBES NOW. That is the whole fix.
   *
   * This read `fatal > 0 → "Degraded"`, and `fatal` counts every fatal in the
   * last 24h whether or not anyone fixed it. So the card sat there reading
   *
   *     100.00% UPTIME · 5 ERRORS TODAY · 2 FATAL (24H) · 100% RESOLVED · Degraded
   *
   * — self-contradictory on its own face: full uptime, everything resolved, and
   * a red light. A status that will not go back to green after the work is done
   * is one people stop reading, which is the same failure mode as a muted alert
   * channel: the indicator survives, the information does not.
   *
   * `fatal_active` and `active` are the open counts. `fatal` stays on the KPI
   * card beside it, where "2 fatal in 24h" is exactly the right number.
   *
   * Order still matters. "All systems operational" inferred from an absence of
   * errors is a claim about our own logging, not about the platform — a process
   * that is down logs nothing and would read as perfectly healthy. A MEASURED
   * outage therefore outranks a quiet feed.
   */
  const fatalActive = stats?.fatal_active ?? 0;
  const active = stats?.active ?? 0;
  const outages = health && health.uptime_percent !== null && health.incidents ? health.incidents.length : 0;

  const status: { label: string; state: Health } =
    outages > 0
      ? { label: `${outages} outage${outages === 1 ? "" : "s"} in ${coverage(health as HealthSummary)}`, state: "down" }
      : today === null ? { label: "Checking", state: "unknown" }
        : fatalActive > 0 ? { label: "Degraded", state: "down" }
          : active > 0 ? { label: "Faults Open", state: "degraded" }
            : today > 0 ? { label: "All Resolved", state: "up" }
              : { label: "All Up", state: "up" };

  const pct = health && health.uptime_percent !== null ? health.uptime_percent : null;
  const uptimeValue = pct === null ? "None" : `${pct.toFixed(2)}%`;
  const uptimeCaption =
    !health || health.collector === "disabled" ? "Collector off"
      : pct === null ? "No samples yet"
        : `Last ${coverage(health)}`;

  return (
    <section style={{ marginBottom: 24 }} aria-label="System Health">
      <div className="between" style={{ marginBottom: 12 }}>
        <h2>System Health</h2>
        <div className="row" style={{ gap: 12 }}>
          <HealthPill state={status.state} label={status.label} />
          <Link to="/error-center" className="btn-link">Faults</Link>
        </div>
      </div>
      {/*
        Appendix A.5. The only failure in this module the dashboard cannot
        show you as a wrong number: a broken capture path renders a clean,
        empty, GREEN feed, and "zero errors" reads as "everything is fine".
        So it gets a callout rather than a metric: the point is to interrupt
        someone who is being reassured by silence.
      */}
      {health?.capture?.stale && (
        <Callout tone="warn">
          No faults captured in {health.capture.quiet_hours}h while the platform was up. Either it has been a quiet day, or
          fault capture has stopped, and the two look identical here. Last fault{" "}
          {health.capture.last_error_at ? ago(health.capture.last_error_at) : "never"}.
        </Callout>
      )}
      <div className="kpis">
        <KpiTile
          label="Uptime"
          value={uptimeValue}
          tone={pct !== null && pct < 99 ? "warn" : pct !== null ? "ok" : undefined}
          caption={uptimeCaption}
          about={
            health && pct !== null
              ? `${health.samples} of ${health.expected_samples} expected samples healthy. A missing sample counts as downtime.`
              : "Measured by the health collector. A missing sample counts as downtime."
          }
        />
        <KpiTile label="Faults Today" value={today === null ? "None" : String(today)} tone={fatal > 0 ? "bad" : undefined} caption={stats ? `${active} still open` : undefined} />
        <KpiTile label="Fatal, 24 Hours" value={stats ? String(stats.fatal ?? 0) : "None"} tone={fatal > 0 ? "bad" : undefined} caption={stats ? `${fatalActive} still open` : undefined} />
        <KpiTile
          label="Database Speed"
          value={health && health.p95_db_latency_ms !== null ? String(health.p95_db_latency_ms) : "None"}
          unit={health && health.p95_db_latency_ms !== null ? "ms" : undefined}
          caption={health && health.avg_db_latency_ms !== null ? `Average ${health.avg_db_latency_ms} ms` : undefined}
          about="95 of every 100 database checks answered within this time."
        />
      </div>
    </section>
  );
}
