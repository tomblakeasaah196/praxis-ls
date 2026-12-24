/**
 * Sales & CRM › Margins (MOD-27): what our quotations earn, added up.
 *
 * Totals only, never one line per quotation (owner, 23/12/2026). One quotation's
 * margin is on its own Margin tab, and the Quotations list shows it beside each
 * row; this says which service, client or month to price higher. It replaced
 * Margin Simulation.
 *
 * Offered only to a role that may see margins (@praxis/shared routeAccess.SHOWS_FIELD),
 * and refused by the server to any other.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { pageShell } from "@/lib/layout";
import { money, monthFmt, num } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { ScreenError } from "@/components/connection/screen-error";
import { FigureHead, MarginFigure } from "@/components/margin-figures";
import { lineName } from "@/lib/margin-words";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { AccessLink } from "@/components/ui/access-link";
import { Chart, SeriesBars } from "@/components/ui/chart";
import { Chips } from "@/components/ui/chips";
import { Panel } from "@/components/ui/panel";
import { RecordCard, ResponsiveList } from "@/components/ui/responsive-list";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getQuotationMargins, type QuotationMarginGroup, type QuotationMarginReport } from "@/lib/quotation-api";
import { CurrencyPicker, MarginStrip, type MarginTotals } from "./margin-totals";
import { STATUS_CHIPS, statusLabel } from "./quotation-words";

const PERIODS = ["3", "6", "12", "24"] as const;
type Period = (typeof PERIODS)[number];

type Line = MarginTotals & { id: string; name: string };

/** Status, month, service and client share one table: same columns, same order. */
function MarginTable({ caption, heading, lines, currency }: { caption: string; heading: string; lines: Line[]; currency: string }) {
  return (
    <ResponsiveList
      items={lines}
      renderItem={(l) => (
        <RecordCard
          title={l.name}
          meta={[
            [tr("Quotations"), num(l.quotations)],
            ...(l.quotations > 0
              ? ([
                  [tr("Price"), money(l.price, currency)],
                  [tr("Cost"), money(l.cost, currency)],
                  [tr("Margin"), <MarginFigure percent={l.percent} amount={l.margin} currency={currency} />],
                ] as [string, React.ReactNode][])
              : []),
          ]}
        />
      )}
    >
      <Table freezeFirstColumn aria-label={caption}>
        <THead>
          <TR>
            <TH>{heading}</TH>
            <FigureHead label={tr("Quotations")} />
            <FigureHead label={tr("Price")} />
            <FigureHead label={tr("Cost")} />
            <FigureHead label={tr("Margin")} />
          </TR>
        </THead>
        <TBody>
          {lines.map((l) => (
            <TR key={l.id}>
              <th scope="row" className="px-3 py-row text-left align-middle text-sm font-medium text-foreground">
                {l.name}
              </th>
              <TD className="num text-right">{num(l.quotations)}</TD>
              {l.quotations === 0 ? (
                <TD colSpan={3} className="text-right text-muted-foreground">
                  {tr("No quotation")}
                </TD>
              ) : (
                <>
                  <TD className="num text-right">{money(l.price, currency)}</TD>
                  <TD className="num text-right">{money(l.cost, currency)}</TD>
                  <TD className="text-right">
                    <MarginFigure percent={l.percent} amount={l.margin} currency={currency} />
                  </TD>
                </>
              )}
            </TR>
          ))}
        </TBody>
      </Table>
    </ResponsiveList>
  );
}

function Report({ report, status }: { report: QuotationMarginReport; status: string }) {
  const { currency } = report;
  // From the first month with a quotation: the empty ones before it say nothing,
  // an empty one in between does, so it stays.
  const months = React.useMemo(() => {
    const first = report.by_month.findIndex((m) => m.quotations > 0);
    return first < 0 ? [] : report.by_month.slice(first);
  }, [report]);
  const bars = React.useMemo(
    () =>
      months.map((m) => ({
        label: monthFmt(m.month),
        values: { margin: m.percent ?? 0 },
        tones: m.margin < 0 ? { margin: "bad" as const } : undefined,
      })),
    [months],
  );
  const group = (missing: string) => (g: QuotationMarginGroup): Line => ({ ...g, id: g.key ?? "none", name: lineName(g, missing) });

  return (
    <>
      <MarginStrip totals={report.totals} currency={currency} />

      {!status && (
        <Panel title={tr("By Status")} about={tr("What is still being priced, what is with clients, and what was sold. Accepted includes the quotations already invoiced.")}>
          <MarginTable
            caption={tr("By Status")}
            heading={tr("Status")}
            currency={currency}
            lines={report.by_status.map((s) => ({ ...s, id: s.status, name: statusLabel(s.status) }))}
          />
        </Panel>
      )}

      <Panel title={tr("By Month")} about={tr("By the month the quotation was sent, or started when it is still a draft.")}>
        <div className="space-y-4">
          <Chart
            titleAs="h3"
            title={tr("Margin, % of Price")}
            height={240}
            ariaLabel={tr("Margin as a percentage of the price, month by month. The table below holds the same figures.")}
          >
            <SeriesBars data={bars} height={230} formatValue={(v) => `${num(v)}%`} series={[{ key: "margin", tone: "accent", label: tr("Margin %") }]} />
          </Chart>
          <MarginTable
            caption={tr("By Month")}
            heading={tr("Month")}
            currency={currency}
            lines={[...months].reverse().map((m) => ({ ...m, id: m.month, name: monthFmt(m.month) }))}
          />
        </div>
      </Panel>

      <Panel title={tr("By Service")} about={tr("The lowest margin first: the next price to raise.")}>
        <MarginTable caption={tr("By Service")} heading={tr("Service")} currency={currency} lines={report.by_service.map(group(tr("No service recorded")))} />
      </Panel>

      <Panel title={tr("By Client")} about={tr("The lowest margin first. A company that is not a client yet is counted too.")}>
        <MarginTable caption={tr("By Client")} heading={tr("Client")} currency={currency} lines={report.by_client.map(group(tr("No client recorded")))} />
      </Panel>
    </>
  );
}

export function MarginsPage() {
  const [period, setPeriod] = React.useState<Period>("12");
  const [status, setStatus] = React.useState("");
  const [currency, setCurrency] = React.useState<string | null>(null);
  const res = useResource(() => getQuotationMargins({ months: Number(period), status, currency }), [period, status, currency]);
  const report = res.data;

  let body: React.ReactNode;
  if (res.error) {
    body = <ScreenError message={res.error} what={tr("Margins")} onRetry={res.reload} />;
  } else if (!report) {
    body = (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-20 w-full rounded-md" />
        <Skeleton className="h-64 w-full rounded-md" />
      </div>
    );
  } else if (report.totals.quotations === 0) {
    body = (
      <EmptyState
        title={tr("No Quotation to Add Up")}
        hint={tr("A quotation counts once it has a charge. Try a longer period or another status.")}
        action={
          <AccessLink to="/sales/quotations" className="text-sm text-primary-ink underline">
            {tr("Open Quotations")}
          </AccessLink>
        }
      />
    );
  } else {
    body = <Report report={report} status={status} />;
  }

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Sales & CRM" to="/sales" />}
        title={tr("Margins")}
        description={tr("What your quotations earn, added up: which services, clients and months to price higher.")}
      />
      <HubTabs />
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label={tr("Period")}
            value={period}
            onChange={setPeriod}
            options={PERIODS.map((p) => ({ value: p, label: tv("{{n}} Months", { n: p }) }))}
          />
          <Chips
            label={tr("Filter margins by status")}
            value={status}
            options={STATUS_CHIPS.map((c) => ({ value: c.value, label: tr(c.label) }))}
            onChange={setStatus}
          />
          {report && <CurrencyPicker value={report.currency} options={report.currencies.map((c) => c.currency)} onChange={setCurrency} />}
        </div>
        {body}
      </div>
    </section>
  );
}
