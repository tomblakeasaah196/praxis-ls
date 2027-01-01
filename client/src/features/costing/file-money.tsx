/**
 * One operations file's money on Cost Tracking: budget, paid out, spent and left,
 * line by line (owner, 31/12/2026, CST-26). The server works the figures out by the
 * rules of Budget Reconciliation, so a payment counts the day it leaves, not the day
 * it is settled. What the client gave stands apart: it is not part of the budget.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { money, percentFmt } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { AccessLink } from "@/components/ui/access-link";
import { Callout } from "@/components/ui/callout";
import { DataList, type Column } from "@/components/data-list";
import { ErrorState } from "@/components/ui/states";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import * as api from "@/lib/costing-api";
import { budgetLineName } from "./cost-words";

/** What the client gave, in one line above the figures. */
export function ReceivedLine({ received, applied, spent }: { received: number | null | undefined; applied?: number; spent?: number }) {
  const more = [
    applied ? tv("{{amount}} already deducted on invoices", { amount: money(applied) }) : null,
    received && spent ? tv("covers {{percent}} of what was spent", { percent: percentFmt(Math.round((received / spent) * 1000) / 10) }) : null,
  ].filter(Boolean);
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 rounded-md border bg-card px-3 py-2 text-sm">
      <span className="text-muted-foreground">{tr("Received from the Client")}</span>
      <span className="num font-semibold text-foreground">{money(received)}</span>
      {more.length > 0 && <span className="text-xs text-muted-foreground">{more.join(" · ")}</span>}
    </p>
  );
}

/** Budget, Paid Out, Spent, Left: the same four on the list of files and on one file. */
export function MoneyTiles({ of, children }: { of: Omit<api.FileMoneyFigures, "over_budget"> | null | undefined; children?: React.ReactNode }) {
  const none = tr("No approved costing yet");
  return (
    <KpiRow stack>
      {children}
      <KpiTile label={tr("Budget")} value={of && of.budget === null ? none : money(of?.budget)} />
      <KpiTile label={trc("Paid Out", "filemoney")} value={money(of?.paid_out)} />
      <KpiTile label={tr("Spent")} value={money(of?.spent)} />
      <KpiTile
        label={trc("Left", "filemoney")}
        value={of && of.left === null ? none : money(of?.left)}
        tone={of && of.left !== null && of.left < 0 ? "bad" : "ok"}
      />
    </KpiRow>
  );
}

/** `children`: another of the file's lists, in place of its budget lines. */
export function FileMoney({ dossierId, changed, children }: { dossierId: string; changed: number; children?: React.ReactNode }) {
  const file = useResource(() => api.fileMoney(dossierId), [dossierId, changed]);
  const data = file.data;
  const at = (n: number) => money(n, data?.currency);

  const cols: Column<api.FileMoneyLine>[] = [
    { key: "label", label: tr("Charge"), render: (l) => <span className="font-medium text-foreground">{budgetLineName(l)}</span> },
    { key: "budget", label: tr("Budget"), className: "num text-right", render: (l) => at(l.budget) },
    { key: "paid_out", label: trc("Paid Out", "filemoney"), className: "num text-right", render: (l) => at(l.paid_out) },
    { key: "spent", label: tr("Spent"), className: "num text-right", render: (l) => at(l.spent) },
    {
      key: "left",
      label: trc("Left", "filemoney"),
      className: "num text-right",
      render: (l) => <span className={l.left < 0 ? "text-bad" : undefined}>{at(l.left)}</span>,
    },
  ];

  const outside = data && [
    data.outside.spent ? tv("{{amount}} was spent on no line of the budget.", { amount: money(data.outside.spent) }) : null,
    data.outside.paid_out ? tv("{{amount}} was paid out on no line of the budget.", { amount: money(data.outside.paid_out) }) : null,
  ].filter(Boolean);

  if (file.error) return <ErrorState message={file.error} />;
  return (
    <div className="space-y-4">
      <ReceivedLine received={data?.received} applied={data?.applied} spent={data?.totals.spent} />
      <MoneyTiles of={data?.totals} />
      {outside && outside.length > 0 && <Callout tone="warn">{outside.join(" ")}</Callout>}
      {children ?? (
        <>
          <DataList
            columns={cols}
            rows={data ? data.lines : null}
            error={null}
            loading={file.loading}
            rowKey={(l) => l.costing_line_id}
            empty={{
              title: tr("No approved costing yet"),
              hint: tr("The approved costing is the budget of a file. Its lines appear here once it is approved."),
            }}
          />
          <AccessLink to={`/costing/reconciliation?dossier=${dossierId}`} className="inline-block text-sm text-primary-ink underline">
            {tr("Open Budget Reconciliation")}
          </AccessLink>
        </>
      )}
    </div>
  );
}
