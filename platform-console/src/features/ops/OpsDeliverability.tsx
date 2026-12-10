import { useEffect, useId, useRef, useState } from "react";
import { MailCheck, RefreshCw, X } from "lucide-react";
import {
  ops,
  canOperate,
  ago,
  type DeliverabilityDomain,
  type DeliverabilityHistory,
  type DeliverabilityOverview,
  type DeliverabilityRecordKey,
  type DeliverabilityTenant,
  type DeliverabilityVerdict,
} from "@/lib/ops-api";
import { useAsync } from "@/lib/useAsync";
import { fmtDateTime } from "@/lib/format";
import { Button, Card, Empty, Loading, PageHeader, Pill, type Tone } from "@/components/ui";
import { Callout, EmptyState, KpiGrid, KpiTile } from "@/components/blocks";
import { useToast } from "@/components/Toast";

/**
 * Monitoring · Email Deliverability (SET-04, owner decision 10/12/2026).
 *
 * Deliverability used to be a tenant screen and a tenant alert. The owner moved
 * it here: "Praxis only; the tenant no longer receives any deliverability alert
 * or notification". So this page is the only place anyone sees whether an
 * organisation's mail will be trusted by the world: each LIVE organisation,
 * each domain it sends from, and the six records the daily check reads.
 *
 * The rows come from each organisation's own database, written by the daily
 * check. Opening the page reads every organisation once, one after another;
 * Check Now re-runs one organisation's lookups and redraws only that card.
 */

/** The records in the order a person fixes them: identity first, then reputation. */
const RECORDS: ReadonlyArray<{ key: DeliverabilityRecordKey; label: string }> = [
  { key: "SPF", label: "SPF" },
  { key: "DKIM", label: "DKIM" },
  { key: "DMARC", label: "DMARC" },
  { key: "MX", label: "MX" },
  { key: "PTR", label: "Reverse DNS" },
  { key: "RBL", label: "Blocklists" },
];
const RECORD_LABEL: Record<string, string> = Object.fromEntries(RECORDS.map((r) => [r.key, r.label]));

const VERDICT: Record<DeliverabilityVerdict, { label: string; tone: Tone }> = {
  PASS: { label: "Pass", tone: "ok" },
  FAIL: { label: "Fail", tone: "bad" },
  UNKNOWN: { label: "Unknown", tone: "warn" },
};

/** Reverse DNS and blocklists describe the server that hands the mail over. */
const SERVER_RECORDS = new Set<DeliverabilityRecordKey>(["PTR", "RBL"]);
const PROVIDER_HOLDS = "Sent through a mail provider's servers: their reverse DNS and reputation are the provider's to keep, so they are not checked.";

function Verdict({ v }: { v: DeliverabilityVerdict | null | undefined }) {
  if (!v) return <Pill tone="mute">Not Checked</Pill>;
  const s = VERDICT[v];
  return <Pill tone={s.tone} dot>{s.label}</Pill>;
}

/** One record of one domain: a provider's server records say so instead of "Not Checked". */
function RecordVerdict({ domain, record }: { domain: DeliverabilityDomain; record: DeliverabilityRecordKey }) {
  const s = domain.records[record];
  if (!s && SERVER_RECORDS.has(record) && domain.hosted && domain.last_checked_at) {
    return <span title={PROVIDER_HOLDS}><Pill tone="mute">Provider&apos;s</Pill></span>;
  }
  return <Verdict v={s?.verdict} />;
}

/** A current failure: a stale verdict is what was found then, not now. */
const failingNow = (d: DeliverabilityDomain) => d.verdict === "FAIL" && !d.stale;

export function OpsDeliverability() {
  const { toast, fail } = useToast();
  const q = useAsync<DeliverabilityOverview>(() => ops.deliverability());
  // Check Now redraws one organisation from its answer, so the page does not
  // read every other organisation again to show one fresh card.
  const [fresh, setFresh] = useState<Record<string, DeliverabilityDomain[]>>({});
  const [checking, setChecking] = useState<string | null>(null);
  const [open, setOpen] = useState<{ tenant: DeliverabilityTenant; domain: DeliverabilityDomain } | null>(null);
  const operate = canOperate();

  const reload = () => {
    setFresh({});
    q.reload();
  };

  const checkNow = (t: DeliverabilityTenant) => {
    setChecking(t.slug);
    ops
      .checkDeliverability(t.slug)
      .then((r) => {
        setFresh((f) => ({ ...f, [t.slug]: r.domains }));
        const domains = `${r.checked} ${r.checked === 1 ? "domain" : "domains"}`;
        toast(
          r.regressions
            ? `Checked ${domains} for ${t.display_name}. ${r.regressions} ${r.regressions === 1 ? "record" : "records"} fell and will be in the morning summary.`
            : `Checked ${domains} for ${t.display_name}.`,
          r.regressions ? "bad" : "ok",
        );
      })
      .catch(fail)
      .finally(() => setChecking(null));
  };

  const data = q.data;
  const tenants = (data?.tenants ?? []).map((t) => (fresh[t.slug] ? { ...t, domains: fresh[t.slug] } : t));
  const domains = tenants.flatMap((t) => t.domains);
  const failing = domains.filter(failingNow).length;
  const never = domains.filter((d) => !d.last_checked_at).length;
  const unreadable = tenants.filter((t) => !t.ok).length;

  return (
    <>
      <PageHeader
        title="Email Deliverability"
        desc="SPF, DKIM, DMARC and MX for every domain each organisation sends from today, as the daily check last found them, plus reverse DNS and public blocklists for an organisation's own mail server. A mail provider's own domain (gmail.com, outlook.com) is not listed: nobody but the provider can fix it. Organisations are not told about a failing record: Praxis is, in the morning summary."
        sub={data ? `Read ${fmtDateTime(data.read_at)}` : undefined}
        actions={
          <Button onClick={reload} loading={q.loading && Boolean(data)}>
            <RefreshCw size={18} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {q.loading && !data ? (
        <Loading />
      ) : q.error ? (
        <Empty title="Deliverability could not be loaded" action={<Button onClick={reload}>Try Again</Button>}>
          {q.error.message}
        </Empty>
      ) : !tenants.length ? (
        <Empty title="No active organisations">Nothing sends mail yet.</Empty>
      ) : (
        <>
          <KpiGrid>
            <KpiTile label="Sending Domains" value={domains.length} caption={`${tenants.length} ${tenants.length === 1 ? "organisation" : "organisations"}`} />
            <KpiTile label="Domains Failing" value={failing} tone={failing ? "bad" : "ok"} about="Domains with at least one record that failed a check in the last three days. An older verdict shows as Stale and is not counted." />
            <KpiTile label="Never Checked" value={never} tone={never ? "warn" : undefined} about="Domains an organisation sends from that the daily check has not reached yet. Check Now runs it." />
            <KpiTile label="Not Readable" value={unreadable} tone={unreadable ? "bad" : undefined} about="Organisations whose database could not be read just now." />
          </KpiGrid>

          {tenants.map((t) => (
            <TenantCard
              key={t.slug}
              tenant={t}
              operate={operate}
              checking={checking === t.slug}
              disabled={checking !== null && checking !== t.slug}
              onCheck={() => checkNow(t)}
              onOpen={(d) => setOpen({ tenant: t, domain: d })}
            />
          ))}
        </>
      )}

      {open && <HistoryDrawer tenant={open.tenant} domain={open.domain} onClose={() => setOpen(null)} />}
    </>
  );
}

function TenantCard({
  tenant: t,
  operate,
  checking,
  disabled,
  onCheck,
  onOpen,
}: {
  tenant: DeliverabilityTenant;
  operate: boolean;
  checking: boolean;
  disabled: boolean;
  onCheck: () => void;
  onOpen: (d: DeliverabilityDomain) => void;
}) {
  const worst = t.domains.some(failingNow) ? "FAIL" : null;
  return (
    <Card
      title={t.display_name}
      flush
      style={{ marginBottom: 16 }}
      actions={
        <div className="row" style={{ gap: 8 }}>
          <span className="mono muted" style={{ fontSize: 12 }}>{t.slug}</span>
          {worst && <Pill tone="bad">Failing</Pill>}
          {operate && t.ok && (
            <Button size="sm" loading={checking} disabled={disabled} onClick={onCheck} aria-label={`Check Now for ${t.display_name}`}>
              Check Now
            </Button>
          )}
        </div>
      }
    >
      {!t.ok ? (
        <div style={{ padding: 16 }}>
          <Callout tone="bad">This organisation's database could not be read: {t.error}</Callout>
        </div>
      ) : !t.domains.length ? (
        <EmptyState icon={MailCheck} title="No sending domains">This organisation has no mailbox or sender address yet.</EmptyState>
      ) : (
        <div className="tbl-wrap" style={{ overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Domain</th>
                {RECORDS.map((r) => (
                  <th key={r.key}>{r.label}</th>
                ))}
                <th>Last Checked</th>
                <th><span className="sr-only">History</span></th>
              </tr>
            </thead>
            <tbody>
              {t.domains.map((d) => (
                <tr key={d.domain}>
                  <td className="mono">{d.domain}</td>
                  {RECORDS.map((r) => (
                    <td key={r.key}>
                      <RecordVerdict domain={d} record={r.key} />
                    </td>
                  ))}
                  <td title={d.last_checked_at ? fmtDateTime(d.last_checked_at) : undefined}>
                    {d.last_checked_at ? ago(d.last_checked_at) : "Never"}
                    {d.stale && (
                      <span title="This check is more than three days old. Its verdict is what was found then; Check Now reads the domain again.">
                        {" "}<Pill tone="warn">Stale</Pill>
                      </span>
                    )}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => onOpen(d)}
                      aria-label={`History for ${d.domain}`}
                    >
                      History
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/**
 * One domain: what each record says now and what to change, then every check
 * the domain has had, newest first. A side panel, so the organisation's card
 * stays where the person left it.
 */
function HistoryDrawer({
  tenant,
  domain,
  onClose,
}: {
  tenant: DeliverabilityTenant;
  domain: DeliverabilityDomain;
  onClose: () => void;
}) {
  const titleId = useId();
  const closeBtn = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const q = useAsync<DeliverabilityHistory>(
    () => ops.deliverabilityHistory(tenant.slug, domain.domain),
    [tenant.slug, domain.domain],
  );

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);

  const toFix = RECORDS.map((r) => ({ ...r, state: domain.records[r.key] })).filter(
    (r) => r.state && r.state.verdict !== "PASS" && r.state.suggestion,
  );

  return (
    <div
      className="scrim"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{ justifyContent: "flex-end", alignItems: "stretch" }}
    >
      <div
        className="card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{
          width: "min(640px, 100%)", maxHeight: "100%", overflowY: "auto",
          borderRadius: 0, margin: 0, display: "flex", flexDirection: "column",
        }}
      >
        <div className="hd" style={{ position: "sticky", top: 0, zIndex: 2, background: "var(--panel)" }}>
          <div style={{ minWidth: 0 }}>
            <h3 id={titleId} className="mono">{domain.domain}</h3>
            <div className="muted" style={{ fontSize: 12 }}>{tenant.display_name}</div>
          </div>
          {/* A plain button: Button does not forward a ref, and this one takes the focus on open. */}
          <button ref={closeBtn} type="button" className="btn sm ghost" onClick={onClose} aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="bd" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <section>
            <h4 style={{ margin: "0 0 8px" }}>Now</h4>
            <table className="table">
              <tbody>
                {RECORDS.map((r) => {
                  const s = domain.records[r.key];
                  return (
                    <tr key={r.key}>
                      <th scope="row" style={{ width: 120 }}>{r.label}</th>
                      <td><RecordVerdict domain={domain} record={r.key} /></td>
                      <td className="mono" style={{ fontSize: 12, wordBreak: "break-all" }}>{s?.value || ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          {toFix.length > 0 && (
            <section>
              <h4 style={{ margin: "0 0 8px" }}>What To Change</h4>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {toFix.map((r) => (
                  <Callout key={r.key} tone={r.state!.verdict === "FAIL" ? "bad" : "warn"}>
                    <b>{r.label}.</b> {r.state!.suggestion}
                  </Callout>
                ))}
              </div>
            </section>
          )}

          <section>
            <h4 style={{ margin: "0 0 8px" }}>History</h4>
            {q.loading && !q.data ? (
              <Loading />
            ) : q.error ? (
              <Callout tone="bad">The history could not be loaded: {q.error.message}</Callout>
            ) : !q.data || !q.data.rows.length ? (
              <div className="muted">No checks recorded for this domain yet.</div>
            ) : (
              <div className="tbl-wrap" style={{ overflowX: "auto" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Checked</th>
                      <th>Record</th>
                      <th>Result</th>
                      <th>Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.rows.map((h, i) => (
                      <tr key={`${h.record}-${h.checked_at}-${i}`}>
                        <td style={{ whiteSpace: "nowrap" }}>{fmtDateTime(h.checked_at)}</td>
                        <td>{RECORD_LABEL[h.record] || h.record}</td>
                        <td><Verdict v={h.verdict} /></td>
                        <td className="mono" style={{ fontSize: 12, wordBreak: "break-all" }}>{h.value || ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
