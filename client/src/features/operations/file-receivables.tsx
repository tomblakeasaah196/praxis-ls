/**
 * What the client of a file was billed, paid and still owes, invoice by invoice:
 * what the Outstanding figure of the file opens (OPS-14).
 */
import { DataList, type Column } from "@/components/data-list";
import { DocButton } from "@/components/doc-button";
import { Panel } from "@/components/ui/panel";
import { dateFmt, money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { FileReceivables as Receivables } from "@/lib/operations-api";
import { MoneyRow } from "./components";

type Line = Receivables["invoices"][number];

const amount = "num whitespace-nowrap text-right";

export function FileReceivables({ receivables, outstanding }: { receivables: Receivables; outstanding: number }) {
  const { invoices, unused_deposits: unused, refund_waiting: goingBack, paid_too_much: tooMuch } = receivables;
  const columns: Column<Line>[] = [
    {
      key: "ref",
      label: tr("Invoice"),
      render: (r) => (
        <>
          <span className="num whitespace-nowrap">{r.ref}</span>
          {r.issued_on && <span className="micro block">{dateFmt(r.issued_on)}</span>}
        </>
      ),
    },
    { key: "billed", label: tr("Billed"), className: amount, render: (r) => money(r.billed) },
    {
      key: "received",
      label: tr("Received"),
      className: amount,
      render: (r) => (
        <>
          {money(r.received)}
          {r.from_deposits > 0 && (
            <span className="micro block">{tv("deposits: {{amount}}", { amount: money(r.from_deposits) })}</span>
          )}
        </>
      ),
    },
    { key: "credited", label: tr("Credited"), className: amount, render: (r) => money(r.credited) },
    {
      key: "left",
      label: tr("Left to Pay"),
      className: amount,
      render: (r) => <span className={r.left_to_pay > 0 ? "font-medium text-[rgb(var(--warn))]" : undefined}>{money(r.left_to_pay)}</span>,
    },
    {
      key: "_a",
      label: "",
      render: (r) => <DocButton docType="FINAL_INVOICE" id={r.invoice_id} title={r.ref || undefined} label={tr("View")} />,
    },
  ];
  return (
    <Panel
      title={tr("Paid and Outstanding")}
      about={tr("Every invoice issued on this file. What was billed, less what was received and credited, is what is left to pay. A draft bills nothing yet.")}
      bodyClassName="space-y-3"
    >
      <DataList<Line>
        columns={columns}
        rows={invoices}
        error={null}
        loading={false}
        rowKey={(r) => r.invoice_id}
        empty={{ title: tr("No invoice issued on this file yet") }}
      />
      <div className="space-y-1.5">
        <MoneyRow label={tr("Left to Pay")} value={money(outstanding)} strong />
        <MoneyRow label={tr("Unused Deposits")} value={money(unused)} />
        {goingBack > 0 && <MoneyRow label={tr("Deposits Being Given Back")} value={money(goingBack)} />}
        {tooMuch > 0 && <MoneyRow label={tr("Paid on an Invoice Credited Since")} value={money(tooMuch)} />}
      </div>
    </Panel>
  );
}
