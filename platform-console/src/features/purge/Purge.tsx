/**
 * Purge (PRG-01 to PRG-04): every purge asked for, and the permanent log of
 * the ones that ran. A purge is started from New Purge and followed on its own
 * page; nothing is deleted from here.
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Trash2 } from "lucide-react";
import { can } from "@/lib/api";
import { useAsync, type AsyncState } from "@/lib/useAsync";
import { fmtDateTime } from "@/lib/format";
import { purge, STATUS_LABEL, STATUS_TONE, type LogRow, type PurgeStatus, type RequestRow } from "@/lib/purge";
import { Button, Empty, Loading, PageHeader, Pill } from "@/components/ui";
import { EmptyState, Tabs } from "@/components/blocks";
import { failMessage } from "@/lib/fail-message";

type Tab = "open" | "all" | "log";
const OPEN: PurgeStatus[] = ["awaiting_ceo", "approved", "expired", "failed"];

export function Purge() {
  const [tab, setTab] = useState<Tab>("open");
  const navigate = useNavigate();
  const requests = useAsync<RequestRow[]>(() => purge.list(), []);
  const log = useAsync<LogRow[]>(() => (tab === "log" ? purge.log() : Promise.resolve([])), [tab]);
  const rows = (requests.data || []).filter((r) => tab !== "open" || OPEN.includes(r.status));
  const openCount = (requests.data || []).filter((r) => OPEN.includes(r.status)).length;

  return (
    <>
      <PageHeader
        title="Purge"
        desc="Permanent removal of an organisation's live records, or of a person, on the CEO's written approval. Every purge is logged for good, in the organisation and here."
        actions={can("purge.run") ? <Button variant="primary" onClick={() => navigate("/purge/new")}>New Purge</Button> : undefined}
      />
      <div style={{ marginBottom: 16 }}>
        <Tabs
          label="Purge Views"
          value={tab}
          onChange={setTab}
          tabs={[
            { key: "open", label: "In Progress", count: openCount },
            { key: "all", label: "All Requests" },
            { key: "log", label: "Log" },
          ]}
        />
      </div>
      {tab === "log" ? (
        <LogTable state={log} />
      ) : requests.loading ? (
        <Loading />
      ) : requests.error ? (
        <Empty title="Could not load the purges">{failMessage(requests.error)}</Empty>
      ) : rows.length === 0 ? (
        <EmptyState icon={Trash2} title={tab === "open" ? "No purge in progress" : "No purge asked for yet"} />
      ) : (
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr><th>Reference</th><th>Organisation</th><th>What</th><th>Status</th><th>Asked By</th><th>Asked</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.purge_id}>
                  <td><Link to={`/purge/requests/${r.purge_id}`} className="mono">{r.ref}</Link></td>
                  <td>{r.tenant_name}</td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{r.root_label}</div>
                    {r.total != null && r.kind !== "person" && <div className="muted" style={{ fontSize: 12.5 }}>{r.total} records</div>}
                  </td>
                  <td><Pill tone={STATUS_TONE[r.status]} dot>{STATUS_LABEL[r.status]}</Pill></td>
                  <td className="dim">{r.requested_by_name}</td>
                  <td className="dim">{fmtDateTime(r.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function LogTable({ state }: { state: AsyncState<LogRow[]> }) {
  if (state.loading) return <Loading />;
  if (state.error) return <Empty title="Could not load the log">{failMessage(state.error)}</Empty>;
  const rows = state.data || [];
  if (!rows.length) return <EmptyState icon={Trash2} title="Nothing purged yet" />;
  return (
    <div className="tbl-wrap">
      <table>
        <thead>
          <tr><th>Reference</th><th>Organisation</th><th>What</th><th>Approved By</th><th>Run By</th><th>When</th><th>Seal</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.log_id}>
              <td><Link to={`/purge/requests/${r.purge_id}`} className="mono">{r.ref}</Link></td>
              <td>{r.tenant_slug}</td>
              <td style={{ fontWeight: 600 }}>{r.root_label}</td>
              <td className="dim">{r.approval?.by || "CEO"}{r.approval?.via === "document" ? ", by document" : ""}</td>
              <td className="dim">{r.actor_name}</td>
              <td className="dim">{fmtDateTime(r.created_at)}</td>
              <td className="mono dim" title={r.snapshot_sha256}>{r.snapshot_sha256.slice(0, 12)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
