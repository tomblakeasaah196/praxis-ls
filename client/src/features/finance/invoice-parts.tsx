/** What the page of an invoice and the page of a credit note say the same way. */
import * as React from "react";
import { RecordDetails } from "@/components/record-details";
import { Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { lineName, readerName } from "@/lib/dict-label";
import type { InvoiceDetail } from "@/lib/finance-api";
import { money, num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";

type Line = Omit<Partial<NonNullable<InvoiceDetail["lines"]>[number]>, "container_type_extra">;
export type Sum = { label: string; value: number; strong?: boolean };

/** Its lines as they are printed, then what they come to. */
export function PaperLines({ title, lines, currency, sums, children }: { title: string; lines: Line[]; currency: string; sums: Sum[]; children?: React.ReactNode }) {
  return (
    <Panel title={title}>
      {lines.length ? (
        <Table>
          <THead>
            <TR>
              <TH>{tr("Item")}</TH>
              <TH className="text-right">{tr("Amount")}</TH>
            </TR>
          </THead>
          <TBody>
            {lines.map((l, i) => {
              const qty = Number(l.qty ?? 1);
              const equipment = readerName(l.container_type_en, l.container_type_fr, l.container_type_code);
              const under = [
                qty !== 1 && l.unit_price !== null && l.unit_price !== undefined ? tv("{{qty}} at {{price}}", { qty: num(qty), price: money(l.unit_price, currency) }) : null,
                equipment || null,
                l.is_disbursement ? tr("Paid for the client, at cost") : null,
                Number(l.supplier_vat_amount) > 0 ? tv("with {{amount}} of the supplier's VAT", { amount: money(l.supplier_vat_amount, currency) }) : null,
              ].filter(Boolean);
              return (
                <TR key={i}>
                  <TD className="min-w-[12rem]">
                    {lineName(l)}
                    {under.length ? <span className="micro block">{under.join(" · ")}</span> : null}
                  </TD>
                  <TD className="num whitespace-nowrap text-right">{money(l.line_ht, currency)}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      ) : (
        <p className="text-sm text-muted-foreground">{tr("No line yet.")}</p>
      )}
      <dl className="ml-auto mt-3 w-full max-w-xs space-y-1.5 text-sm">
        {sums.map((s) => (
          <div key={s.label} className="flex items-baseline justify-between gap-3">
            <dt className={s.strong ? "font-medium text-foreground" : "text-muted-foreground"}>{s.label}</dt>
            <dd className="num font-medium">{money(s.value, currency)}</dd>
          </div>
        ))}
      </dl>
      {children}
    </Panel>
  );
}

/** A credit note is written in the invoices' register: one grey line serves both pages. */
export function InvoiceRecordDetails({ id, readWith }: { id: string; readWith: object }) {
  return <RecordDetails kind="invoice" id={id} readWith={readWith} />;
}
