/**
 * Financing's Due Soon view: every payment and fee that falls due on any loan,
 * the late ones first, with what they come to and the account that is short.
 * One list to look at on Monday, so nothing is paid late for being forgotten.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { financing } from "@praxis/shared";
import { ListPage } from "@/components/list-page";
import type { Column } from "@/components/data-list";
import { AccessLink } from "@/components/ui/access-link";
import { Callout } from "@/components/ui/callout";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import * as api from "@/lib/financing-api";
import { dateFmt, money, num, todayISO } from "@/lib/format";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { recordPath } from "@/lib/record-360";
import { useBaseCurrency } from "@/lib/use-base-currency";
import { useResource } from "@/lib/use-resource";
import { agendaName, FINANCING_PATH, LINE_TONES, LINE_WORDS } from "./loan-words";

type Shell = Pick<React.ComponentProps<typeof ListPage>, "eyebrow" | "title" | "description" | "action" | "tabs">;

const DAY = 86400000;
const daysTo = (day: string) => Math.round((Date.parse(day) - Date.parse(todayISO())) / DAY);
const keyOf = (r: api.AgendaRow) => [r.debt_engagement_id, r.kind, r.no ?? r.fee_kind ?? "", r.due_on].join(":");

export function LoanAgenda({ shell, views }: { shell: Shell; views: React.ReactNode }) {
  const navigate = useNavigate();
  const base = useBaseCurrency();
  const [days, setDays] = React.useState(financing.AGENDA_DAYS[0]);
  const read = useResource(() => api.loanAgenda(days), [days]);
  const a = read.data;
  const rows = a?.rows || [];

  const columns: Column<api.AgendaRow>[] = [
    {
      key: "due_on",
      label: tr("Due On"),
      className: "whitespace-nowrap",
      render: (r) => {
        const left = daysTo(r.due_on);
        return (
          <span className="block">
            <span className={r.late ? "num font-medium text-destructive" : "num"}>{dateFmt(r.due_on)}</span>
            <span className="micro block">{r.late ? tn(-left, "{{n}} day late", "{{n}} days late") : left === 0 ? tr("today") : tn(left, "in {{n}} day", "in {{n}} days")}</span>
          </span>
        );
      },
    },
    {
      key: "party_name",
      label: trc("Loan", "record"),
      render: (r) => (
        <span className="block min-w-0">
          <span className="font-medium text-foreground">{r.party_name || trc("Loan", "record")}</span>
          <span className="micro block">{r.doc_number}</span>
        </span>
      ),
    },
    {
      key: "kind",
      label: tr("What Is Due"),
      render: (r) => (
        <span className="block">
          {agendaName(r)}
          <span className="micro block">{r.direction === "LENT" ? tr("owed to us") : r.treasury_account_label ? tv("from {{account}}", { account: r.treasury_account_label }) : ""}</span>
        </span>
      ),
    },
    { key: "amount", label: tr("Amount"), className: "num text-right whitespace-nowrap", render: (r) => money(r.amount, r.currency) },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => (
        <span className="block">
          <Pill tone={LINE_TONES[r.status]}>{tr(LINE_WORDS[r.status])}</Pill>
          {r.cash_request_id ? (
            <AccessLink to={`/payments/requests/${r.cash_request_id}`} whenDenied="text" className="micro mt-0.5 block text-primary-ink hover:underline" onClick={(e: React.MouseEvent) => e.stopPropagation()}>
              {r.request_number || tr("Payment Request")}
            </AccessLink>
          ) : null}
        </span>
      ),
    },
  ];

  return (
    <ListPage<api.AgendaRow>
      {...shell}
      kpis={
        <>
          <KpiRow>
            <KpiTile label={tr("To Pay")} value={money(a?.to_pay ?? 0, base)} hint={tn(days, "in the next day", "in the next {{n}} days")} />
            <KpiTile label={tr("Already Late")} value={money(a?.late ?? 0, base)} tone={a && a.late > 0 ? "bad" : "ok"} hint={tr("counted in what is to pay")} />
            <KpiTile label={tr("Payments")} value={num(rows.filter((r) => r.direction !== "LENT").length)} />
            {a && a.to_receive > 0 ? <KpiTile label={tr("To Receive")} value={money(a.to_receive, base)} hint={a.late_to_us > 0 ? tv("{{amount}} is late", { amount: money(a.late_to_us, base) }) : undefined} tone={a.late_to_us > 0 ? "warn" : undefined} /> : null}
          </KpiRow>
          {(a?.short || []).map((s) => (
            <Callout key={s.account} tone="warn">{tv("{{account}} needs {{amount}} more to make these payments.", { account: s.account, amount: money(s.short, s.currency) })}</Callout>
          ))}
          {a && a.unconverted.length > 0 ? <Callout tone="warn">{tv("Loans in {{list}} are left out of these totals: no exchange rate for today.", { list: a.unconverted.join(", ") })}</Callout> : null}
        </>
      }
      toolbar={
        <div className="flex w-full flex-wrap items-center gap-2">
          {views}
          <Select aria-label={tr("How far ahead")} value={String(days)} onChange={(e) => setDays(Number(e.target.value))} className="w-full sm:w-44">
            {financing.AGENDA_DAYS.map((d) => <option key={d} value={d}>{tn(d, "Next Day", "Next {{n}} Days")}</option>)}
          </Select>
        </div>
      }
      columns={columns}
      rows={rows}
      loading={read.loading}
      error={read.error}
      rowKey={keyOf}
      onRowClick={(r) => navigate(recordPath(FINANCING_PATH, r.debt_engagement_id, "tab=payments"))}
      empty={{ title: tr("Nothing to pay"), hint: tn(days, "No loan payment or fee falls due in the next day.", "No loan payment or fee falls due in the next {{n}} days.") }}
    />
  );
}
