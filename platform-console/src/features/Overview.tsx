import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ClipboardList } from "lucide-react";
import { platform, session } from "@/lib/api";
import type { AuditRow, TenantListRow } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { fmtDateTime, humanizeAction } from "@/lib/format";
import { Card, Empty, Loading, PageHeader, orgState, type OrgState } from "@/components/ui";
import { EmptyState, KpiTile, StackBar } from "@/components/blocks";
import { SystemHealthWidget } from "@/components/SystemHealthWidget";

/** Good morning, afternoon or evening, by the reader's own clock. */
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good Morning" : h < 18 ? "Good Afternoon" : "Good Evening";
}

export function Overview() {
  const nav = useNavigate();
  const tenants = useAsync<TenantListRow[]>(() => platform.tenants() as Promise<TenantListRow[]>);
  const audit = useAsync<AuditRow[]>(() => platform.audit({ limit: 12 }) as Promise<AuditRow[]>);

  const stats = useMemo(() => {
    const rows = tenants.data || [];
    // One bucket per organisation, by the same word its pill shows.
    const by = (s: OrgState) => rows.filter((r) => orgState(r.status, r.is_live) === s).length;
    const planDist: Record<string, number> = {};
    for (const r of rows) {
      const p = r.plan || "No plan";
      planDist[p] = (planDist[p] || 0) + 1;
    }
    return {
      total: rows.length,
      live: by("live"),
      inTest: by("in-test"),
      suspended: by("suspended"),
      provisioning: by("setting-up"),
      overrides: rows.reduce((n, r) => n + (Number(r.overrides) || 0), 0),
      planDist,
    };
  }, [tenants.data]);

  const first = (session.user?.full_name || "").split(" ")[0];

  return (
    <>
      <PageHeader title={first ? `${greeting()}, ${first}` : greeting()} desc="Platform health at a glance across every organisation." />
      <SystemHealthWidget />

      <div className="between" style={{ marginBottom: 12 }}>
        <h2>Organisations</h2>
        <Link to="/tenants" className="btn-link">All Organisations</Link>
      </div>
      {tenants.loading ? (
        <Loading />
      ) : tenants.error ? (
        <Empty title="Organisations not loaded">{tenants.error.message}</Empty>
      ) : (
        <>
          <div className="kpis" style={{ marginBottom: 16 }}>
            <KpiTile label="Organisations" value={stats.total} onOpen={() => nav("/tenants")} />
            <KpiTile label="Live" value={stats.live} tone={stats.live ? "ok" : undefined} caption={`${stats.inTest} in test`} />
            <KpiTile label="Suspended" value={stats.suspended} tone={stats.suspended ? "bad" : undefined} />
            <KpiTile label="Setting Up" value={stats.provisioning} tone={stats.provisioning ? "warn" : undefined} caption={`${stats.overrides} feature overrides`} />
          </div>

          <div className="grid2">
            <Card title="By Plan">
              {stats.total === 0 ? (
                <p className="muted">No organisations yet.</p>
              ) : (
                <StackBar
                  label="Organisations by plan"
                  total={stats.total}
                  parts={Object.entries(stats.planDist)
                    .sort((a, b) => b[1] - a[1])
                    .map(([plan, n]) => ({ key: plan, label: plan, value: n, figure: String(n) }))}
                />
              )}
            </Card>

            <Card title="Recent Activity" flush actions={<Link to="/audit" className="btn-link">Audit Trail</Link>}>
              {audit.loading ? (
                <Loading />
              ) : (audit.data || []).length === 0 ? (
                <EmptyState icon={ClipboardList} title="No activity yet" />
              ) : (
                <ul className="status-list">
                  {(audit.data || []).slice(0, 6).map((a) => (
                    <li key={a.audit_id} className="status-row" style={{ minHeight: 0, padding: "12px 20px" }}>
                      <div className="what">
                        <b style={{ fontWeight: 550 }}>{humanizeAction(a.action)}</b>
                        {a.tenant_slug && <span>{a.tenant_slug}</span>}
                      </div>
                      <div className="aside" style={{ paddingLeft: 0, width: "auto" }}>{fmtDateTime(a.created_at)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
