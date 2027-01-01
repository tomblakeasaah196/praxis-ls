/**
 * Where a deposit stands, beside its paper (BIL-01, APP-51): what came, what
 * invoices took off, what was given back and what the next invoice can still
 * take. Each payment opens its receipt, and a receipt its deposit invoice.
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { depositInvoiceHref, depositReceiptHref, getDeposit } from "@/lib/deposit-invoice-api";
import { dateFmt, money } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { useResource } from "@/lib/use-resource";

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="num min-w-0 break-words text-right text-foreground">{children}</dd>
    </>
  );
}

export default function DepositStanding({ id, version }: { id: string; version: number }) {
  const { data: it } = useResource(() => getDeposit(id), [id, version], { fresh: true });
  if (!it) return null;
  const link = "num text-primary-ink hover:underline";
  /** The receipt this page is: its deposit invoice has a page of its own. */
  const receipt = it.id !== id;
  const others = it.payments.filter((p) => p.advance_id !== id);
  // Nothing came on it: what is asked is among the details of the paper already.
  if (!receipt && !it.received && !it.cancel_reason) return null;
  return (
    <section className="rounded-xl border border-line p-4">
      <h2 className="micro mb-3">{tr("Where It Stands")}</h2>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        {receipt && (
          <Line label={tr("Deposit Invoice")}>
            <AccessLink to={depositInvoiceHref(it.id)} className={link}>
              {it.doc_number}
            </AccessLink>
          </Line>
        )}
        {receipt && <Line label={tr("Received")}>{tv("{{a}} of {{b}}", { a: money(it.received), b: money(it.amount) })}</Line>}
        {it.vat_amount > 0 && <Line label={tr("VAT")}>{money(it.vat_amount)}</Line>}
        {it.applied > 0 && <Line label={trc("Deducted", "advance")}>{money(it.applied)}</Line>}
        {it.refunded > 0 && <Line label={tr("Given Back")}>{money(it.refunded)}</Line>}
        {it.kept_for_refund > 0 && <Line label={tr("Kept for a Refund")}>{money(it.kept_for_refund)}</Line>}
        {it.received > 0 && <Line label={tr("Left to Deduct")}>{money(it.left_to_deduct)}</Line>}
      </dl>
      {it.cancel_reason && <p className="mt-3 break-words text-sm">{it.cancel_reason}</p>}
      {others.length > 0 && (
        <ul className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm">
          {others.map((p) => (
            <li key={p.advance_id} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <AccessLink to={depositReceiptHref(p.advance_id)} className={link}>
                {p.number ? tv("Receipt {{number}}", { number: p.number }) : tr("Receipt")}
              </AccessLink>
              <span className="num">
                {money(p.amount)}
                <span className="micro ml-2">{dateFmt(p.received_on)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
