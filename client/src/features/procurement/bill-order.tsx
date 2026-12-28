/**
 * What a supplier's bill rests on, asked first on its form (D12, BIL-06): the
 * purchase order it bills, or why there is none. And what it comes to against
 * that order, both before VAT, as the server compares them (BIL-07).
 */
import { billWithoutOrder } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { readerName } from "@/lib/dict-label";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { dateFmt, money } from "@/lib/format";
import type { OrderToBill } from "@/lib/procurement-api";
import type { NoOrder } from "./bill-order-reason";

const orderKey = (r: Row) => String(r.po_id);
const orderName = (r: Row) => [r.ref, r.supplier_name].filter(Boolean).join(" · ");

function OrderRow({ order }: { order: OrderToBill }) {
  return (
    <>
      <span className="flex items-baseline justify-between gap-2">
        <span className="num font-medium text-foreground">{order.ref}</span>
        <span className="num">{money(order.total_ht ?? order.total_ttc, order.currency)}</span>
      </span>
      <span className="micro block">
        {[order.supplier_name, order.file_ref, dateFmt(order.ordered_on), Number(order.billed_ht) > 0 && tr("already billed")]
          .filter(Boolean)
          .join(" · ")}
      </span>
    </>
  );
}

/** The purchase order, or the way out of it: a bill with none says why. */
export function BillOrder({ order, without, noOrder, onOrder, onClear, onWithout, onNoOrder }: {
  order: OrderToBill | null;
  /** Somebody said it has no order. */
  without: boolean;
  noOrder: NoOrder;
  onOrder: (poId: string) => void;
  onClear: () => void;
  onWithout: (without: boolean) => void;
  onNoOrder: (next: NoOrder) => void;
}) {
  return (
    <div className="space-y-3">
      {without ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Why There Is No Order")}
            about={tr("The rent or a shipping line on credit has no order: say so, and give the day it is due. A small cost paid at once is a payment request with its receipt.")}
            required
          >
            <Select value={noOrder.reason} onChange={(e) => onNoOrder({ ...noOrder, reason: e.target.value })}>
              <option value="">{tr("Choose a reason…")}</option>
              {billWithoutOrder.REASONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {readerName(r.en, r.fr)}
                </option>
              ))}
            </Select>
          </Field>
          {noOrder.reason === billWithoutOrder.OTHER && (
            <Field label={tr("The Reason")} required>
              <Input value={noOrder.note} maxLength={200} onChange={(e) => onNoOrder({ ...noOrder, note: e.target.value })} />
            </Field>
          )}
        </div>
      ) : (
        <Field
          label={tr("Purchase Order")}
          about={tr("The order this invoice bills. It fills the supplier, the file and the lines. Only approved orders are listed.")}
          required
        >
          <SearchSelect
            path="/supplier-invoices/orders"
            // The server searched the number, the supplier and the file.
            narrow={false}
            value={order ? orderName(order) : null}
            label={tr("Purchase Order")}
            placeholder={tr("Search by number, supplier or file…")}
            noMatch={tr("No approved purchase order.")}
            getKey={orderKey}
            getLabel={orderName}
            renderRow={(r) => <OrderRow order={r as OrderToBill} />}
            onSelect={(r) => onOrder(String(r.po_id))}
            onClear={onClear}
          />
        </Field>
      )}
      <button type="button" onClick={() => onWithout(!without)} className="text-xs text-muted-foreground underline">
        {without ? tr("Choose a purchase order instead") : tr("This invoice has no purchase order")}
      </button>
    </div>
  );
}

/** What this bill comes to against its order, with what was billed on it already. */
export function AgainstOrder({ order, beforeVat, currency }: { order: OrderToBill; beforeVat: number; currency: string }) {
  if (order.total_ht === null || order.total_ht === undefined || order.currency !== currency) return null;
  const ordered = Number(order.total_ht);
  const billed = Number(order.billed_ht) || 0;
  const over = Math.round((billed + beforeVat - ordered) * 100) / 100;
  return (
    <div className="rounded-lg border border-border bg-card/40 px-3 py-2 text-sm">
      <dl className="space-y-1">
        <div className="flex items-baseline justify-between text-muted-foreground">
          <dt>{tv("Order {{ref}}, before VAT", { ref: order.ref ?? "" })}</dt>
          <dd className="num">{money(ordered, currency)}</dd>
        </div>
        {billed > 0 && (
          <div className="flex items-baseline justify-between text-muted-foreground">
            <dt>{tr("Billed on it already")}</dt>
            <dd className="num">{money(billed, currency)}</dd>
          </div>
        )}
      </dl>
      <p className="mt-2">
        {over === 0 ? (
          <Pill tone="ok">{tr("Same as the order")}</Pill>
        ) : over > 0 ? (
          <Pill tone="warn">{tv("{{amount}} more than the order", { amount: money(over, currency) })}</Pill>
        ) : (
          <Pill tone="blue">{tv("{{amount}} left to bill on the order", { amount: money(-over, currency) })}</Pill>
        )}
      </p>
    </div>
  );
}
