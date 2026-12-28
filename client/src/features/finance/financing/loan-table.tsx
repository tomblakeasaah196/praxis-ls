/** A repayment table to read: each payment, what it is made of, and where it stands. */
import type * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { Pill } from "@/components/ui/pill";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { dateFmt, money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type * as api from "@/lib/financing-api";
import { LINE_TONES, LINE_WORDS } from "./loan-words";

type Line = {
  no: number; due_on: string; principal: number; interest: number; fees: number;
  status?: api.LineStatus; paid_on?: string | null; our_principal?: number | null; our_interest?: number | null;
  cash_request_id?: string | null; request_number?: string | null; paid?: number; to_pay?: number; late?: boolean;
};
const cents = (n: number) => Math.round(n * 100) / 100;

/** What the bank asks more, or less, than our own arithmetic gives for one line. */
function gapOf(l: Line) {
  if (l.our_principal === null || l.our_principal === undefined || l.our_interest === null || l.our_interest === undefined) return 0;
  return cents(l.principal + l.interest - l.our_principal - l.our_interest);
}

export function ScheduleTable<L extends Line>({
  lines,
  currency,
  compare = false,
  action,
}: {
  lines: L[];
  currency: string;
  /** Show how the bank's lines differ from ours. */
  compare?: boolean;
  /** What a reader can do with a line, at its end. */
  action?: (line: L) => React.ReactNode;
}) {
  const standing = lines.some((l) => l.status);
  const fees = lines.some((l) => l.fees > 0);
  const gaps = compare && lines.some((l) => gapOf(l) !== 0);
  const sum = (k: "principal" | "interest" | "fees") => cents(lines.reduce((a, l) => a + l[k], 0));
  return (
    <div className="max-h-[28rem] overflow-auto rounded-lg border border-border">
      <Table>
        <THead>
          <TR>
            <TH className="w-10">{tr("No.")}</TH>
            <TH>{tr("Due On")}</TH>
            <TH className="text-right">{tr("Payment")}</TH>
            <TH className="text-right">{tr("Principal")}</TH>
            <TH className="text-right">{tr("Interest")}</TH>
            {fees && <TH className="text-right">{tr("Fees")}</TH>}
            {gaps && <TH className="text-right">{tr("Gap With Ours")}</TH>}
            {standing && <TH>{tr("Status")}</TH>}
            {action && <TH />}
          </TR>
        </THead>
        <TBody>
          {lines.map((l) => {
            const gap = gapOf(l);
            return (
              <TR key={l.no}>
                <TD className="num">{l.no}</TD>
                <TD className="whitespace-nowrap">{dateFmt(l.due_on)}</TD>
                <TD className="num text-right font-medium">{money(cents(l.principal + l.interest + l.fees), currency)}</TD>
                <TD className="num text-right">{money(l.principal, currency)}</TD>
                <TD className="num text-right">{money(l.interest, currency)}</TD>
                {fees && <TD className="num text-right">{money(l.fees, currency)}</TD>}
                {gaps && <TD className="num text-right text-muted-foreground">{gap === 0 ? tr("None") : `${gap > 0 ? "+" : ""}${money(gap, currency)}`}</TD>}
                {standing && (
                  <TD className="whitespace-nowrap">
                    {l.status && <Pill tone={l.late ? "bad" : LINE_TONES[l.status]}>{tr(LINE_WORDS[l.status])}</Pill>}
                    {l.status !== "PAID" && l.paid && l.to_pay ? <span className="micro ml-2">{tv("{{amount}} left", { amount: money(l.to_pay, currency) })}</span> : null}
                    {l.status === "PAID" && l.paid_on ? <span className="micro ml-2">{dateFmt(l.paid_on)}</span> : null}
                    {l.status === "ASKED" && l.cash_request_id ? (
                      <AccessLink to={`/payments/requests/${l.cash_request_id}`} whenDenied="text" className="micro ml-2 text-primary-ink hover:underline">
                        {l.request_number || tv("Payment {{n}}", { n: l.no })}
                      </AccessLink>
                    ) : null}
                  </TD>
                )}
                {action && <TD className="whitespace-nowrap py-1 text-right">{action(l)}</TD>}
              </TR>
            );
          })}
          <TR>
            <TD />
            <TD className="font-medium">{tr("Total")}</TD>
            <TD className="num text-right font-medium">{money(cents(sum("principal") + sum("interest") + sum("fees")), currency)}</TD>
            <TD className="num text-right font-medium">{money(sum("principal"), currency)}</TD>
            <TD className="num text-right font-medium">{money(sum("interest"), currency)}</TD>
            {fees && <TD className="num text-right font-medium">{money(sum("fees"), currency)}</TD>}
            {gaps && <TD />}
            {standing && <TD />}
            {action && <TD />}
          </TR>
        </TBody>
      </Table>
    </div>
  );
}
