/**
 * Variance Over Time (MOD-76): is what we quote enough?
 *
 * One file's sheet says whether that file made money. This adds up the settled
 * ones, so a pattern shows: a service or a client we keep pricing too low, jobs
 * that keep costing more than budgeted, and whether it is getting better.
 *
 * Two margins side by side, everywhere, because they are fixed by different
 * people: the PLANNED one (quoted less budget) is the price, the difference
 * between it and the ACTUAL one is the spending.
 *
 * Every figure shows how many files it is based on. Two files are not a trend,
 * and the screen says so instead of drawing one.
 */
import * as React from "react";
import { tr, tv, currentLocale } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { dateFmt, money, monthFmt, num } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { ScreenError } from "@/components/connection/screen-error";
import { AccessLink } from "@/components/ui/access-link";
import { Callout } from "@/components/ui/callout";
import { Chart, SeriesBars } from "@/components/ui/chart";
import { InfoHint } from "@/components/ui/info-hint";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Pill, type Tone } from "@/components/ui/pill";
import { RecordCard, ResponsiveList } from "@/components/ui/responsive-list";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import * as api from "@/lib/costing-api";

const PERIODS = ["3", "6", "12", "24"] as const;
type Period = (typeof PERIODS)[number];

/** Below this many files a percentage is an anecdote. */
const ENOUGH_FILES = 5;

const CAUSE: Record<api.VarianceCause, { label: string; tone: Tone }> = {
  PRICE: { label: "Priced Below Budget", tone: "bad" },
  SPEND: { label: "Cost More Than Budgeted", tone: "warn" },
  BOTH: { label: "Priced Low, Cost More", tone: "bad" },
};

const pct = (v: number | null) => (v === null ? "—" : `${num(v)}%`);
const inkOf = (v: number) => (v < 0 ? "text-[rgb(var(--bad))]" : "text-foreground");

function nameOf(row: { name_en: string | null; name_fr: string | null }, missing: string): string {
  const fr = currentLocale().startsWith("fr");
  return (fr ? row.name_fr || row.name_en : row.name_en || row.name_fr) || missing;
}

/** A margin as its percentage, with the amount beneath. */
function Margin({ percent, amount }: { percent: number | null; amount: number }) {
  return (
    <span className="block">
      <span className={cn("num block tabular-nums", inkOf(amount))}>{pct(percent)}</span>
      <span className="micro num tabular-nums">{money(amount)}</span>
    </span>
  );
}

/** A figure that costs more than planned reads as bad, one that costs less as is. */
function Overspend({ value }: { value: number }) {
  return (
    <span className={cn("num tabular-nums", value > 0 ? "text-[rgb(var(--bad))]" : "text-foreground")}>
      {value > 0 ? "+" : ""}
      {money(value)}
    </span>
  );
}

/** A column heading with its meaning behind an ⓘ, beside it and never inside. */
function Head({ label, about }: { label: string; about?: string }) {
  return (
    <TH className="text-right">
      <span className="inline-flex items-center gap-1">
        {label}
        {about ? <InfoHint label={tv("About {{name}}", { name: label })}>{about}</InfoHint> : null}
      </span>
    </TH>
  );
}

type Line = api.VarianceTotals & { id: string; name: string };

/** Month, service and client share one table: same columns, same order. */
function VarianceTable({ caption, heading, lines }: { caption: string; heading: string; lines: Line[] }) {
  return (
    <ResponsiveList
      items={lines}
      renderItem={(l) => (
        <RecordCard
          title={l.name}
          meta={
            l.files === 0
              ? [[tr("Files"), "0"]]
              : [
                  [tr("Files"), num(l.files)],
                  [tr("Quoted Price"), money(l.quoted)],
                  [tr("Planned Margin"), <Margin percent={l.planned_margin_percent} amount={l.planned_margin} />],
                  [tr("Actual Margin"), <Margin percent={l.actual_margin_percent} amount={l.actual_margin} />],
                  [tr("Against Budget"), <Overspend value={l.overspend} />],
                ]
          }
        />
      )}
    >
      <Table freezeFirstColumn aria-label={caption}>
        <THead>
          <TR>
            <TH>{heading}</TH>
            <Head label={tr("Files")} />
            <Head label={tr("Quoted Price")} />
            <Head
              label={tr("Planned Margin")}
              about={tr("The quoted price less the approved budget: what the price promised before any work was done.")}
            />
            <Head
              label={tr("Actual Margin")}
              about={tr("The quoted price less what was really spent: what the files earned.")}
            />
            <Head
              label={tr("Against Budget")}
              about={tr("What was spent less what was budgeted. A plus means the work cost more than planned.")}
            />
          </TR>
        </THead>
        <TBody>
          {lines.map((l) => (
            <TR key={l.id}>
              <th scope="row" className="px-3 py-row text-left align-middle text-sm font-medium text-foreground">
                {l.name}
              </th>
              <TD className="num text-right">{num(l.files)}</TD>
              {l.files === 0 ? (
                <TD colSpan={4} className="text-right text-muted-foreground">
                  {tr("No file settled")}
                </TD>
              ) : (
                <>
                  <TD className="num text-right">{money(l.quoted)}</TD>
                  <TD className="text-right">
                    <Margin percent={l.planned_margin_percent} amount={l.planned_margin} />
                  </TD>
                  <TD className="text-right">
                    <Margin percent={l.actual_margin_percent} amount={l.actual_margin} />
                  </TD>
                  <TD className="text-right">
                    <Overspend value={l.overspend} />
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

function FileLink({ file }: { file: api.VarianceFile }) {
  return (
    <AccessLink
      to={`/costing/reconciliation?dossier=${file.dossier_id}`}
      whenDenied="text"
      className="font-medium text-primary-ink hover:underline"
    >
      {file.ref}
    </AccessLink>
  );
}

function CausePill({ cause }: { cause: api.VarianceCause | null }) {
  if (!cause) return null;
  return <Pill tone={CAUSE[cause].tone}>{tr(CAUSE[cause].label)}</Pill>;
}

function Losses({ report }: { report: api.VarianceReport }) {
  const { losses } = report;
  if (!losses.length) {
    return <p className="text-sm text-muted-foreground">{tr("No settled file lost money in this period.")}</p>;
  }
  const service = (f: api.VarianceFile) => nameOf({ name_en: f.service_en, name_fr: f.service_fr }, "—");
  return (
    <ResponsiveList
      items={losses}
      renderItem={(f) => (
        <RecordCard
          title={<FileLink file={f} />}
          subtitle={f.client_name ?? undefined}
          pills={<CausePill cause={f.cause} />}
          meta={[
            [tr("Service"), service(f)],
            [tr("Settled On"), dateFmt(f.settled_at)],
            [tr("Quoted Price"), money(f.quoted)],
            [tr("Spent"), money(f.actual)],
            [tr("Lost"), <span className="num text-[rgb(var(--bad))]">{money(-f.actual_margin)}</span>],
          ]}
        />
      )}
    >
      <Table freezeFirstColumn aria-label={tr("Files That Lost the Most")}>
        <THead>
          <TR>
            <TH>{tr("File")}</TH>
            <TH>{tr("Client")}</TH>
            <TH>{tr("Service")}</TH>
            <TH>{tr("Settled On")}</TH>
            <TH className="text-right">{tr("Quoted Price")}</TH>
            <TH className="text-right">{tr("Spent")}</TH>
            <TH className="text-right">{tr("Lost")}</TH>
            <TH>{tr("Why")}</TH>
          </TR>
        </THead>
        <TBody>
          {losses.map((f) => (
            <TR key={f.dossier_id}>
              <TD><FileLink file={f} /></TD>
              <TD>{f.client_name ?? "—"}</TD>
              <TD>{service(f)}</TD>
              <TD className="whitespace-nowrap">{dateFmt(f.settled_at)}</TD>
              <TD className="num text-right">{money(f.quoted)}</TD>
              <TD className="num text-right">{money(f.actual)}</TD>
              <TD className="num text-right text-[rgb(var(--bad))]">{money(-f.actual_margin)}</TD>
              <TD><CausePill cause={f.cause} /></TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </ResponsiveList>
  );
}

/** Settled files that could not be compared, and why. Null when there is none. */
function leftOutWords(left: api.VarianceReport["left_out"]): string | null {
  const parts = [
    left.no_quotation ? tv("no accepted quotation: {{n}}", { n: left.no_quotation }) : null,
    left.no_rate ? tv("no exchange rate for the quotation's currency: {{n}}", { n: left.no_rate }) : null,
    left.no_costing ? tv("no approved costing any more: {{n}}", { n: left.no_costing }) : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  const total = left.no_quotation + left.no_rate + left.no_costing;
  return `${tv("Settled files left out: {{n}}", { n: total })} (${parts.join(", ")}).`;
}

export function VarianceOverTime() {
  const [period, setPeriod] = React.useState<Period>("12");
  const res = useResource(() => api.getVarianceOverTime(Number(period)), [period]);
  const report = res.data;

  // From the first month a file was settled in. The empty ones before it say
  // nothing about margins; an empty one in between does, so it stays.
  const months = React.useMemo(() => {
    const all = report?.by_month ?? [];
    const first = all.findIndex((m) => m.files > 0);
    return first < 0 ? [] : all.slice(first);
  }, [report]);
  const bars = React.useMemo(
    () =>
      months.map((m) => ({
        label: monthFmt(m.month),
        values: { planned: m.planned_margin_percent ?? 0, actual: m.actual_margin_percent ?? 0 },
        tones: m.actual_margin < 0 ? { actual: "bad" as const } : undefined,
      })),
    [months],
  );

  const picker = (
    <Segmented
      label={tr("Period")}
      value={period}
      onChange={setPeriod}
      options={PERIODS.map((p) => ({ value: p, label: tv("{{n}} Months", { n: p }) }))}
    />
  );

  if (res.error) return <ScreenError message={res.error} what={tr("Variance over time")} onRetry={res.reload} />;
  if (res.loading || !report) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-9 w-72 rounded-md" />
        <Skeleton className="h-20 w-full rounded-md" />
        <Skeleton className="h-64 w-full rounded-md" />
      </div>
    );
  }

  const t = report.totals;
  const leftOut = leftOutWords(report.left_out);

  if (t.files === 0) {
    return (
      <div className="space-y-4">
        {picker}
        <EmptyState
          title={tr("No File to Compare Yet")}
          hint={[
            tr("A file counts here once Finance has settled its reconciliation and it has an accepted quotation."),
            leftOut,
          ]
            .filter(Boolean)
            .join(" ")}
        />
      </div>
    );
  }

  const group = (missing: string) => (g: api.VarianceGroup): Line => ({ ...g, id: g.key ?? "none", name: nameOf(g, missing) });

  return (
    <div className="space-y-4">
      {picker}

      {t.files < ENOUGH_FILES && (
        <Callout tone="info" title={tv("Files compared so far: {{n}}.", { n: t.files })}>
          {tr("That is too few to call a trend. Read each one on its own for now.")}
        </Callout>
      )}

      <KpiRow stack>
        <KpiTile label={tr("Files Compared")} value={num(t.files)} hint={tv("of {{n}} settled", { n: report.settled })} />
        <KpiTile label={tr("Quoted Price")} value={money(t.quoted, report.currency)} hint={tr("Services only, before VAT")} />
        <KpiTile
          label={tr("Planned Margin")}
          value={pct(t.planned_margin_percent)}
          hint={money(t.planned_margin, report.currency)}
          tone={t.planned_margin < 0 ? "bad" : "accent"}
        />
        <KpiTile
          label={tr("Actual Margin")}
          value={pct(t.actual_margin_percent)}
          hint={money(t.actual_margin, report.currency)}
          tone={t.actual_margin < 0 ? "bad" : "ok"}
        />
        <KpiTile
          label={tr("Against Budget")}
          value={`${t.overspend > 0 ? "+" : ""}${money(t.overspend, report.currency)}`}
          hint={t.overspend > 0 ? tr("Spent more than budgeted") : tr("Within the budgets")}
          tone={t.overspend > 0 ? "warn" : "ok"}
        />
      </KpiRow>
      {leftOut && <p className="micro">{leftOut}</p>}

      <Panel
        title={tr("Margin by Month")}
        about={tr("By the month Finance settled the file. When both bars are low the price was too low. When the second is lower than the first, the work cost more than its budget.")}
      >
        <div className="space-y-4">
          <Chart
            titleAs="h3"
            title={tr("Planned and Actual Margin, % of Price")}
            height={260}
            ariaLabel={tr("Planned and actual margin as a percentage of the quoted price, month by month. The table below holds the same figures.")}
          >
            <SeriesBars
              data={bars}
              height={250}
              formatValue={(v) => `${num(v)}%`}
              series={[
                { key: "planned", tone: "neutral", label: tr("Planned Margin") },
                { key: "actual", tone: "accent", label: tr("Actual Margin") },
              ]}
            />
          </Chart>
          <VarianceTable
            caption={tr("Margin by Month")}
            heading={tr("Month")}
            lines={[...months].reverse().map((m) => ({ ...m, id: m.month, name: monthFmt(m.month) }))}
          />
        </div>
      </Panel>

      <Panel title={tr("By Service")} about={tr("The lowest actual margin first. A low planned margin here means the next price should go up.")}>
        <VarianceTable
          caption={tr("By Service")}
          heading={tr("Service")}
          lines={report.by_service.map(group(tr("No service recorded")))}
        />
      </Panel>

      <Panel title={tr("By Client")} about={tr("The lowest actual margin first.")}>
        <VarianceTable
          caption={tr("By Client")}
          heading={tr("Client")}
          lines={report.by_client.map(group(tr("No client recorded")))}
        />
      </Panel>

      <Panel
        title={tr("Files That Lost the Most")}
        subtitle={
          report.losses_total > report.losses.length
            ? tv("The {{shown}} largest of {{n}}", { shown: report.losses.length, n: report.losses_total })
            : undefined
        }
      >
        <Losses report={report} />
      </Panel>
    </div>
  );
}
