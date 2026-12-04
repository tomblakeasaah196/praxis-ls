import { can } from "@/lib/api";
import { ops, ago, type FleetUsage, type UsageMetric } from "@/lib/ops-api";
import { useAsync } from "@/lib/useAsync";
import { Card, Empty, Loading, Pill } from "@/components/ui";

/**
 * Spend by organisation: this month's Praxis AI spend for every live
 * organisation, against its plan's AI spend limit (tracker A-09, 3 Dec 2026).
 *
 * Read from the platform meter (`platform.tenant_usage`, metric `ai_spend_xaf`,
 * summed from each organisation's AI ledger by the hourly sweep), so it is as
 * fresh as the last sweep and says when that was. Test and Live count together
 * in an organisation's ledger, so this is the one figure the organisation sees
 * in its own AI Control.
 *
 * The limit here is the PLAN's (`plan_entitlement`), set by Praxis. The
 * organisation's own monthly budget lives in its own database and is enforced
 * there; whichever is lower stops the assistant first.
 *
 * Needs `plans.read`, the capability the usage endpoint asks for; without it
 * the section is not drawn rather than drawn as an error.
 */
const AI = "ai_spend_xaf";

const cfa = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} CFA`;

function tone(m: UsageMetric): "ok" | "warn" | "bad" | "mute" {
  if (m.limit === null || m.pct === null) return "mute";
  if (m.pct >= 100) return "bad";
  if (m.pct >= 80) return "warn";
  return "ok";
}

export function AiSpendSection() {
  if (!can("plans.read")) return null;
  return <AiSpendTable />;
}

function AiSpendTable() {
  const { data, loading, error } = useAsync<FleetUsage>(() => ops.usage());
  const rows = (data?.tenants || [])
    .map((t) => ({ slug: t.slug, plan: t.plan, m: t.metrics.find((x) => x.metric === AI) || null }))
    .sort((a, b) => (b.m?.used || 0) - (a.m?.used || 0));

  return (
    <section style={{ marginTop: 24 }} data-testid="ai-spend-by-organisation">
      <Card
        title="Spend by Organisation"
        about="This month's Praxis AI spend for each organisation, Test and Live together, against its plan's AI limit. Measured every hour."
      >
        {loading ? <Loading /> : error ? <Empty>Couldn’t load AI spend: {error.message}</Empty> : rows.length === 0 ? (
          <Empty>No live organisations.</Empty>
        ) : (
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr><th>Organisation</th><th>AI Spend This Month</th><th>Plan Limit</th><th>Used</th><th>Measured</th></tr>
              </thead>
              <tbody>
                {rows.map(({ slug, plan, m }) => (
                  <tr key={slug}>
                    <td>
                      <span className="mono">{slug}</span>
                      {plan && <> <Pill tone="mute">{plan}</Pill></>}
                    </td>
                    <td>{m ? cfa(m.used) : <span className="muted">Not measured yet</span>}</td>
                    <td>{m && m.limit !== null ? cfa(m.limit) : <span className="muted">No limit</span>}</td>
                    <td>{m && m.pct !== null ? <Pill tone={tone(m)}>{m.pct}%</Pill> : <span className="muted">-</span>}</td>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>{m ? ago(m.measured_at) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </section>
  );
}
