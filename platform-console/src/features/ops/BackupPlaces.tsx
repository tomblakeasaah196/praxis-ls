import { ago, fmtBytes, type BackupOverview, type BackupPlace, type BackupSetRow } from "@/lib/ops-api";
import { fmtDateTime } from "@/lib/format";
import { Card, Loading, Pill } from "@/components/ui";

/**
 * Where every backup is (doc/OPS_PLATFORM_PLAN.md, PR 1): this server, the ops
 * server, Cloudflare R2 and Google Drive, the newest good copy in each, and
 * the last restore test. The same overview drives the alerts, so a place this
 * panel shows as late is a place somebody has already been emailed about.
 */
export function BackupPlaces({ data, loading }: { data: BackupOverview | null; loading: boolean }) {
  if (loading && !data) return <Loading />;
  if (!data) return null;
  const latest = data.latest_good_set;
  const t = data.last_test;

  return (
    <div className="stack" style={{ gap: 16, marginBottom: 16 }}>
      {data.problems.length > 0 && (
        <div className="banner warn">
          {data.problems.map((p) => (
            <div key={p.subject}>{p.subject}</div>
          ))}
        </div>
      )}

      <Card
        title="Where Your Backups Are"
        actions={
          <span className="muted" style={{ fontSize: 12 }}>
            {data.key.set ? "Encrypted" : "No encryption key set"}
            {latest ? `, newest ${latest.set_id} (${ago(latest.finished_at)})` : ""}
          </span>
        }
      >
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Place</th>
                <th>Keeps</th>
                <th>Newest Copy</th>
                <th>Last Heard From</th>
                <th>Holds</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {data.places.map((p) => (
                <tr key={p.place}>
                  <td>
                    {p.label}
                    {p.where ? <div className="muted mono" style={{ fontSize: 11.5 }}>{p.where}</div> : null}
                  </td>
                  <td className="muted">{p.keeps}</td>
                  <td>
                    {p.last_good_set ? (
                      <span className="mono">{p.last_good_set}</span>
                    ) : (
                      <span className="muted">none yet</span>
                    )}
                  </td>
                  <td className="muted">{p.place === "main" || p.place === "cloud" ? "this server" : ago(p.last_report_at)}</td>
                  <td className="muted">
                    {p.sets_held != null ? `${p.sets_held} sets` : ""}
                    {p.bytes_held != null ? `, ${fmtBytes(p.bytes_held)}` : ""}
                    {p.free_bytes != null ? <div style={{ fontSize: 11.5 }}>{fmtBytes(p.free_bytes)} free</div> : null}
                  </td>
                  <td>{placeState(p, latest)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
          {data.documents.files} documents copied ({fmtBytes(data.documents.bytes)}). Each is copied once and again
          only if it changes.{" "}
          {data.settings_captured_at
            ? `Server settings last captured ${fmtDateTime(data.settings_captured_at)}.`
            : "Server settings are captured at the next deploy."}
        </div>
        {data.legacy && data.legacy.objects_files > 0 && (
          <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            The old document copies on this server ({data.legacy.objects_files} files,{" "}
            {fmtBytes(data.legacy.objects_bytes)}){" "}
            {data.legacy.objects_safe_to_remove
              ? "are all held off the server now. The folder data/backups/objects can be removed by hand."
              : "are being archived off the server, a slice with each backup. Keep the folder until this says otherwise."}
          </div>
        )}
      </Card>

      <Card title="Last Restore Test">
        {!t ? (
          <div className="muted" style={{ fontSize: 13 }}>
            No restore test has run yet. The ops server runs one every Sunday at 04:00 Lagos time.
          </div>
        ) : (
          <div className="stack" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              {t.ok ? <Pill tone="ok">Passed</Pill> : <Pill tone="bad">Failed</Pill>}
              <span className="muted" style={{ fontSize: 12.5 }}>
                Backup <span className="mono">{t.set_id}</span>, {fmtDateTime(t.finished_at)}: {t.databases} databases,{" "}
                {t.tables} tables, {t.rows_checked.toLocaleString("en-GB")} rows counted
              </span>
            </div>
            {t.error && <div className="banner warn">{t.error}</div>}
            {t.mismatches.length > 0 && (
              <div className="tbl-wrap">
                <table>
                  <thead><tr><th>Database</th><th>Table</th><th>Expected</th><th>Restored</th></tr></thead>
                  <tbody>
                    {t.mismatches.slice(0, 20).map((m) => (
                      <tr key={`${m.database}.${m.table}`}>
                        <td className="mono">{m.database}</td>
                        <td className="mono">{m.table}</td>
                        <td>{m.expected ?? "missing"}</td>
                        <td>{m.actual ?? "missing"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card title="Recent Backup Sets">
        {data.recent_sets.length === 0 ? (
          <div className="muted" style={{ fontSize: 13 }}>No backup set has been made yet.</div>
        ) : (
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr><th>Set</th><th>Kept As</th><th>Result</th><th>Size</th><th>Here</th><th>Ops</th><th>R2</th><th>Drive</th></tr>
              </thead>
              <tbody>
                {data.recent_sets.map((s) => (
                  <tr key={s.set_id}>
                    <td className="mono" title={fmtDateTime(s.started_at)}>{s.set_id}</td>
                    <td className="muted">{TIER_LABEL[s.tier]}</td>
                    <td title={[s.error, ...(s.warnings || [])].filter(Boolean).join("\n")}>{setResult(s)}</td>
                    <td className="muted">{fmtBytes(s.bytes)}</td>
                    {(["main", "ops", "cloud", "drive"] as const).map((pl) => (
                      <td key={pl}>{copyMark(s.copies[pl])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

const TIER_LABEL: Record<BackupSetRow["tier"], string> = {
  "6h": "7 Days",
  daily: "90 Days",
  monthly: "Forever",
};

function placeState(p: BackupPlace, latest: BackupSetRow | null) {
  if (!p.configured) return <Pill tone="mute">Not Set Up</Pill>;
  if (p.error) return <span title={p.error}><Pill tone="warn">Problem</Pill></span>;
  if (!p.last_good_set) return <Pill tone="warn">Waiting</Pill>;
  if (latest && p.last_good_set < latest.set_id) return <Pill tone="warn">Behind</Pill>;
  return <Pill tone="ok">Up To Date</Pill>;
}

function setResult(s: BackupSetRow) {
  if (s.status === "OK") return <Pill tone="ok">Complete</Pill>;
  if (s.status === "PARTIAL") return <Pill tone="warn">Incomplete</Pill>;
  if (s.status === "RUNNING") return <Pill tone="info">Running</Pill>;
  return <Pill tone="bad">Failed</Pill>;
}

function copyMark(status?: "OK" | "FAILED" | "REMOVED") {
  if (status === "OK") return <Pill tone="ok">Held</Pill>;
  if (status === "FAILED") return <Pill tone="bad">Failed</Pill>;
  if (status === "REMOVED") return <span className="muted">Aged Out</span>;
  return <span className="muted">Not Yet</span>;
}
