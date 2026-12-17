/**
 * Outflows (MOD-77, Transact restructure §6, TRX-50 to TRX-56): money that
 * left the company for good, by family. Replaces Office Expenses.
 *
 * READ-ONLY. Nothing here creates or posts: money leaves through a payment
 * request (BUILD_CONVENTIONS §1.1), so the page's one action, Disburse, opens
 * the requests waiting to be paid. The rows come from the payment requests
 * paid directly and from the receipts and write-offs that justified a cash
 * advance (src/modules/finance/outflow/outflow.rules.js says what counts).
 *
 * The one write is Finance moving a line to another family, with a reason.
 * It is a label on this report, kept in the audit log; the ledger, and so the
 * cash-flow statement, never sees it. The reconciliation panel reads the
 * family each line's source gives it, for that reason.
 */
import * as React from "react";
import { outflow as shared } from "@praxis/shared";
import { pageShell } from "@/lib/layout";
import { tr, currentLocale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Modal, Field } from "@/components/ui/modal";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Chart, AnswerChart, type AnswerChartData } from "@/components/ui/chart";
import { SearchField } from "@/features/workspace/search-field";
import { useResource, errMsg } from "@/lib/use-resource";
import { money, moneyCompact, dateFmt, num, todayISO } from "@/lib/format";
import * as api from "@/lib/finance-api";
import { useCan } from "@/lib/route-access";
import { AccessLink } from "@/components/ui/access-link";

const shell = pageShell.wide;
const DISBURSE_TO = "/payments/requests?stage=to-disburse";
const NEW_REQUEST_TO = "/payments/requests";
const LINK_PRIMARY =
  "btn-primary inline-flex h-10 items-center justify-center gap-2 rounded-[11px] px-[17px] text-[13px] font-semibold";
const LINK_TEXT = "text-sm font-medium text-primary-ink underline-offset-2 hover:underline";

const FAMILIES = shared.FAMILIES as api.OutflowFamily[];
const lang = (): "en" | "fr" => (currentLocale().startsWith("fr") ? "fr" : "en");
const familyName = (f: string) =>
  (shared.FAMILY_LABEL as Record<string, { en: string; fr: string }>)[f]?.[lang()] ?? f;
const subFamilyName = (s: string) =>
  (shared.SUB_FAMILY_LABEL as Record<string, { en: string; fr: string }>)[s]?.[lang()] ?? s;
const subFamiliesOf = (f: string): string[] =>
  (shared.SUB_FAMILIES as Record<string, string[]>)[f] ?? [];

const KIND_LABEL: Record<api.OutflowRow["kind"], string> = {
  PAYMENT: "Paid Directly",
  RECEIPT: "Cash Advance Receipt",
  WRITE_OFF: "Cash Advance Written Off",
};
const SECTION_LABEL: Record<string, string> = {
  operating: "Operating",
  investing: "Investing",
  financing: "Financing",
};
const REASON_LABEL: Record<string, string> = {
  AGED_ADVANCE: "Cash Advances Moved to Staff Receivables",
  TRANSFER: "Transfers Between Accounts",
  OUTSIDE_REQUESTS: "Paid Outside Payment Requests",
};

const yearStartISO = (iso: string) => iso.slice(0, 4) + "-01-01";
/** "2026-03" as the reader's short month, day-first locales included. */
function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(currentLocale(), {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
}

/* ── one line, in detail, with Finance's reclassification ── */
function OutflowDetail({
  row,
  canEdit,
  onClose,
  onSaved,
}: {
  row: api.OutflowRow;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [family, setFamily] = React.useState<string>(row.family);
  const [subFamily, setSubFamily] = React.useState<string>(row.sub_family);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [reasonError, setReasonError] = React.useState<string | null>(null);

  const changed = family !== row.family || subFamily !== row.sub_family;
  const backToDerived = family === row.derived_family && subFamily === row.derived_sub_family;

  async function save(next: { family: api.OutflowFamily | null; sub_family: string | null }) {
    const parsed = shared.reclassify.safeParse({ ...next, reason });
    if (!parsed.success) {
      const fields = parsed.error.flatten().fieldErrors as Record<string, string[] | undefined>;
      setReasonError(fields.reason?.[0] ?? fields.sub_family?.[0] ?? tr("Give a reason."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.reclassifyOutflow(row.line_key, {
        family: next.family,
        sub_family: next.sub_family,
        reason: reason.trim(),
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    // Moving a line back to where its source puts it clears the override,
    // rather than storing a label that says what the rules already say.
    if (backToDerived) void save({ family: null, sub_family: null });
    else void save({ family: family as api.OutflowFamily, sub_family: subFamily });
  }

  const facts: Array<[string, React.ReactNode]> = [
    [tr("Date"), dateFmt(row.date)],
    [tr("Amount"), <span className="num">{money(row.amount)}</span>],
    [tr("Payee"), row.payee || "—"],
    [tr("How It Left"), tr(KIND_LABEL[row.kind])],
    [tr("Account"), row.account_code ? <span className="num">{row.account_code}</span> : "—"],
    [
      tr("Payment Request"),
      row.cash_request_id ? (
        <AccessLink to={`/payments/requests/${row.cash_request_id}`} whenDenied="text" className={LINK_TEXT}>
          {row.doc_number || tr("Open Request")}
        </AccessLink>
      ) : (
        "—"
      ),
    ],
    [
      tr("File"),
      row.dossier_id && row.dossier_ref ? (
        <AccessLink to={`/operations/files/${row.dossier_id}`} whenDenied="text" className={LINK_TEXT}>
          {row.dossier_ref}
        </AccessLink>
      ) : (
        "—"
      ),
    ],
    [tr("Paid From"), row.treasury_account_label || "—"],
  ];
  if (row.passed_through_vat > 0) {
    facts.push([tr("Supplier VAT Passed Through"), <span className="num">{money(row.passed_through_vat)}</span>]);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={row.description || tr("Outflow")}
      size="lg"
    >
      <div className="space-y-5">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {facts.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="micro">{k}</dt>
              <dd className="text-sm text-foreground">{v}</dd>
            </div>
          ))}
        </dl>

        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone="mute">{familyName(row.family)}</Pill>
            <span className="text-sm text-foreground">{subFamilyName(row.sub_family)}</span>
            {row.override ? <Pill tone="warn">{tr("Reclassified")}</Pill> : null}
          </div>
          <p className="micro">
            {row.override
              ? `${tr("From")} ${familyName(row.derived_family)}, ${subFamilyName(row.derived_sub_family)}. ${row.override.reason}`
              : tr(row.basis)}
          </p>
        </div>

        {canEdit && (
          <form className="space-y-4 border-t border-border pt-4" onSubmit={submit}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={tr("Family")}
                about={tr(
                  "A label on this report only. The ledger and the cash-flow statement keep the account the money was paid to.",
                )}
              >
                <NativeSelect
                  value={family}
                  onChange={(e) => {
                    setFamily(e.target.value);
                    setSubFamily(subFamiliesOf(e.target.value)[0] ?? "");
                  }}
                >
                  {FAMILIES.map((f) => (
                    <option key={f} value={f}>
                      {familyName(f)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label={tr("Sub-Family")}>
                <NativeSelect value={subFamily} onChange={(e) => setSubFamily(e.target.value)}>
                  {subFamiliesOf(family).map((s) => (
                    <option key={s} value={s}>
                      {subFamilyName(s)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label={tr("Reason")} required error={reasonError ?? undefined} className="sm:col-span-2">
                <Textarea
                  rows={2}
                  value={reason}
                  maxLength={500}
                  onChange={(e) => {
                    setReason(e.target.value);
                    if (reasonError) setReasonError(null);
                  }}
                />
              </Field>
            </div>
            {error && <ErrorState message={error} />}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {row.override ? (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void save({ family: null, sub_family: null })}
                >
                  {tr("Reset to Source")}
                </Button>
              ) : (
                <span />
              )}
              <FormButtons
                busy={busy}
                disabled={busy || !changed || !reason.trim()}
                onCancel={onClose}
                saveLabel={tr("Reclassify")}
              />
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

/* ── Outflows against the cash-flow statement, section by section ── */
function Reconciliation({ from, to }: { from: string; to: string }) {
  const rec = useResource(() => api.outflowReconciliation({ from, to }), [from, to]);
  if (rec.error) return <ErrorState message={rec.error} />;
  const sections = (rec.data && !Array.isArray(rec.data) && rec.data.sections) || [];
  return (
    <Panel
      title={tr("Against the Cash-Flow Statement")}
      subtitle={`${dateFmt(from)} · ${dateFmt(to)}`}
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th scope="col" className="py-1.5 pr-3 font-medium">{tr("Section")}</th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">{tr("Outflows")}</th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">{tr("Statement")}</th>
              <th scope="col" className="py-1.5 pr-3 font-medium">{tr("Explained")}</th>
              <th scope="col" className="py-1.5 text-right font-medium">{tr("Unexplained")}</th>
            </tr>
          </thead>
          <tbody>
            {sections.map((s) => (
              <tr key={s.section} className="border-t border-border align-top">
                <th scope="row" className="py-2 pr-3 text-left font-medium text-foreground">
                  {tr(SECTION_LABEL[s.section] ?? s.section)}
                </th>
                <td className="num py-2 pr-3 text-right">{money(s.outflows)}</td>
                <td className="num py-2 pr-3 text-right">{money(s.statement)}</td>
                <td className="py-2 pr-3">
                  {s.explained.length === 0 ? (
                    "—"
                  ) : (
                    <ul className="space-y-0.5">
                      {s.explained.map((u) => (
                        <li key={u.reason}>
                          {tr(REASON_LABEL[u.reason] ?? u.reason)}{" "}
                          <span className="num">{money(u.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className="num py-2 text-right">
                  {Math.abs(s.unexplained) < 0.01 ? (
                    <Pill tone="ok">{tr("Agrees")}</Pill>
                  ) : (
                    <Pill tone="bad">{money(s.unexplained)}</Pill>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export function OutflowsPage() {
  const can = useCan("MOD-77");
  const today = todayISO();
  const [from, setFrom] = React.useState(yearStartISO(today));
  const [to, setTo] = React.useState(today);
  const [family, setFamily] = React.useState<"" | api.OutflowFamily>("");
  const [subFamily, setSubFamily] = React.useState("");
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState<api.OutflowRow | null>(null);

  const query: api.OutflowQuery = {
    from: from || undefined,
    to: to || undefined,
    family: family || undefined,
    sub_family: subFamily || undefined,
    q: q.trim() || undefined,
  };
  const deps = [from, to, family, subFamily, q];
  const list = useResource(() => api.listOutflows({ ...query, limit: 500 }), deps);
  const summary = useResource(() => api.outflowSummary(query), deps);
  const reload = () => {
    list.reload();
    summary.reload();
  };

  // Read defensively: an old server, or a test harness, may answer with an
  // empty array, and a report should render its empty state, not throw.
  const sum = summary.data && !Array.isArray(summary.data) ? summary.data : null;
  const byMonthData = sum?.by_month ?? [];
  const byFamilyData = sum?.by_family ?? [];
  const topPayees = sum?.top_payees ?? [];
  const rows = list.data ? (Array.isArray(list.data.rows) ? list.data.rows : []) : null;
  const k = sum?.kpis;
  const filtered = !!(family || subFamily || q.trim());
  const clear = () => {
    setFamily("");
    setSubFamily("");
    setQ("");
  };

  const byMonth: AnswerChartData | null = byMonthData.length
    ? {
        kind: "stacked_bar",
        series: FAMILIES.map((f) => ({ key: f, label: familyName(f) })),
        points: byMonthData.map((m) => ({
          x: monthLabel(m.month),
          ...Object.fromEntries(FAMILIES.map((f) => [f, m[f] ?? 0])),
        })),
      }
    : null;
  const bySub: AnswerChartData | null = sum?.total
    ? {
        kind: "horizontal_bar",
        series: [{ key: "total", label: tr("Amount") }],
        points: byFamilyData.flatMap((f) =>
          f.sub_families
            .filter((s) => s.total > 0)
            .map((s) => ({ x: `${familyName(f.family)}: ${subFamilyName(s.sub_family)}`, total: s.total })),
        ),
      }
    : null;

  const columns: Column<api.OutflowRow>[] = [
    {
      key: "description",
      label: "Outflow",
      render: (r) => (
        <div className="min-w-0">
          <span className="font-medium text-foreground">{r.description || r.payee || "—"}</span>
          <span className="micro block">{r.payee && r.description ? r.payee : tr(KIND_LABEL[r.kind])}</span>
        </div>
      ),
    },
    { key: "date", label: "Date", render: (r) => dateFmt(r.date) },
    {
      key: "family",
      label: "Family",
      render: (r) => (
        <div>
          <span className="text-foreground">{familyName(r.family)}</span>
          <span className="micro block">
            {subFamilyName(r.sub_family)}
            {r.override ? ` · ${tr("Reclassified")}` : ""}
          </span>
        </div>
      ),
    },
    {
      key: "doc_number",
      label: "Request",
      render: (r) => (r.doc_number ? <span className="num">{r.doc_number}</span> : "—"),
    },
    { key: "dossier_ref", label: "File", render: (r) => r.dossier_ref || "—" },
    {
      key: "amount",
      label: "Amount",
      className: "num text-right",
      render: (r) => money(r.amount),
    },
  ];

  const waiting = k?.waiting_to_be_paid_count ?? 0;

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Payments" to="/payments" />}
        title={tr("Outflows")}
        description="Money that left the company for good, by family: what was paid directly by a payment request, and what receipts justified out of a cash advance."
        action={
          <AccessLink to={DISBURSE_TO} className={LINK_PRIMARY}>
            {tr("Disburse")}
          </AccessLink>
        }
      />
      <HubTabs />
      {summary.error ? <ErrorState message={summary.error} /> : null}
      <KpiRow>
        <KpiTile label={tr("Out This Month")} value={money(k?.out_this_month ?? 0)} />
        <KpiTile label={tr("Out This Year")} value={money(k?.out_this_year ?? 0)} />
        <KpiTile
          label={tr("Held in Advances")}
          value={money(k?.held_in_advances ?? 0)}
          hint={tr("Not spent yet")}
          tone="info"
        />
        <KpiTile
          label={tr("Overdue Advances")}
          value={money(k?.overdue_advances ?? 0)}
          hint={k?.overdue_advances_count ? `${num(k.overdue_advances_count)} ${tr("overdue")}` : undefined}
          tone={k?.overdue_advances ? "bad" : "accent"}
        />
        <KpiTile
          label={tr("Waiting to Be Paid")}
          value={money(k?.waiting_to_be_paid ?? 0)}
          hint={waiting ? `${num(waiting)} ${tr("requests")}` : undefined}
          tone={waiting ? "warn" : "accent"}
        />
      </KpiRow>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Field label={tr("From")}>
          <DateField value={from} max={to || undefined} onChange={(v) => setFrom(v)} />
        </Field>
        <Field label={tr("To")}>
          <DateField value={to} min={from || undefined} onChange={(v) => setTo(v)} />
        </Field>
        <Field label={tr("Family")}>
          <NativeSelect
            value={family}
            onChange={(e) => {
              setFamily(e.target.value as "" | api.OutflowFamily);
              setSubFamily("");
            }}
          >
            <option value="">{tr("All Families")}</option>
            {FAMILIES.map((f) => (
              <option key={f} value={f}>
                {familyName(f)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={tr("Sub-Family")}>
          <NativeSelect value={subFamily} disabled={!family} onChange={(e) => setSubFamily(e.target.value)}>
            <option value="">{tr("All Sub-Families")}</option>
            {subFamiliesOf(family).map((s) => (
              <option key={s} value={s}>
                {subFamilyName(s)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <SearchField value={q} onChange={setQ} label={tr("Search Outflows")} className="self-end" />
      </div>

      {(byMonth || bySub) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {byMonth && (
            <Panel title={tr("By Month")} subtitle={moneyCompact(sum?.total ?? 0)}>
              <Chart
                title={tr("Outflows by month and family")}
                titleAs="h3"
                ariaLabel={tr("Stacked bars of the money paid out each month, split by family.")}
                height={260}
              >
                <AnswerChart chart={byMonth} height={260} formatValue={(v) => moneyCompact(v)} />
              </Chart>
            </Panel>
          )}
          {bySub && (
            <Panel title={tr("By Family")} subtitle={moneyCompact(sum?.total ?? 0)}>
              <Chart
                title={tr("Outflows by sub-family")}
                titleAs="h3"
                ariaLabel={tr("Bars of the money paid out under each family and sub-family.")}
                height={260}
              >
                <AnswerChart chart={bySub} height={260} formatValue={(v) => moneyCompact(v)} />
              </Chart>
            </Panel>
          )}
        </div>
      )}

      <DataList
        columns={columns}
        rows={rows}
        error={list.error}
        loading={list.loading}
        rowKey={(r) => r.row_id}
        onRowClick={(r) => setOpen(r)}
        highlightRowKey={open?.row_id ?? null}
        empty={
          filtered
            ? {
                title: tr("No matching outflows"),
                action: (
                  <Button variant="outline" onClick={clear}>
                    {tr("Clear Filters")}
                  </Button>
                ),
              }
            : waiting
              ? {
                  title: tr("Nothing paid out in this period"),
                  hint: tr("Payment requests are waiting to be paid."),
                  action: (
                    <AccessLink to={DISBURSE_TO} className={LINK_PRIMARY}>
                      {tr("Disburse")}
                    </AccessLink>
                  ),
                }
              : {
                  title: tr("Nothing paid out in this period"),
                  hint: tr("Money leaves through a payment request."),
                  action: (
                    <AccessLink to={NEW_REQUEST_TO} className={LINK_PRIMARY}>
                      {tr("Raise a Payment Request")}
                    </AccessLink>
                  ),
                }
        }
      />
      {list.data && rows && list.data.count > rows.length ? (
        <p className="micro" role="status">
          {`${num(rows.length)} / ${num(list.data.count)} · ${money(list.data.total)}`}
        </p>
      ) : null}

      <Reconciliation from={from || yearStartISO(today)} to={to || today} />

      {sum && topPayees.length ? (
        <Panel title={tr("Top Payees")} subtitle={`${dateFmt(sum.period.from)} · ${dateFmt(sum.period.to)}`}>
          <ol className="space-y-1.5 text-sm">
            {topPayees.map((p) => (
              <li key={p.payee} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-foreground">{p.payee}</span>
                <span className="num shrink-0">{money(p.amount)}</span>
              </li>
            ))}
          </ol>
        </Panel>
      ) : null}

      {open && (
        <OutflowDetail row={open} canEdit={can("edit")} onClose={() => setOpen(null)} onSaved={reload} />
      )}
    </section>
  );
}
