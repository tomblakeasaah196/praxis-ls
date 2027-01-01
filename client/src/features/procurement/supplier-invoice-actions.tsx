/**
 * What can be done to a supplier invoice, on its own page (APP-50, APP-51): send
 * it for approval, approve or refuse it, post it, ask for its payment, reverse it.
 *
 * `standing` says who decides it. On an approval chain it is sent there, whoever
 * it waits for answers, and the last approval posts it. With none, whoever may
 * post supplier invoices does it here: posting is the approval, so Approve asks
 * the day it goes into the books on, and Reject sends it back with a reason.
 */
import * as React from "react";
import { RequestPaymentDialog } from "@/components/request-payment-dialog";
import { StepDialog } from "@/components/step-dialog";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet";
import type { DecideAction } from "@/features/governance/use-decide-approval";
import type { AskedBill } from "@/lib/costing-api";
import { money } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { billTitle } from "./bill-words";
import { EntryDayForm, ReverseForm, type BillStep } from "./supplier-invoice-dialogs";
import { useBillMoves } from "./use-bill-moves";

type Open = BillStep | "refuse" | "pay" | "reverse";

export function SupplierInvoiceActions({
  bill,
  asked,
  onEdit,
  onChanged,
}: {
  bill: api.SupplierInvoiceRecord;
  /** The payment request that waits for it, if one does. */
  asked?: AskedBill;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const id = bill.supplier_invoice_id;
  const { mayEdit, maySubmit, mayPost, mayPay, mayReverse, direct, approval } = useBillMoves(bill, asked);
  const [open, setOpen] = React.useState<Open | null>(null);
  const close = () => setOpen(null);

  let next: WorksheetStep | null = null;
  if (maySubmit) next = { label: tr("Submit for Approval"), onSelect: () => setOpen("submit") };
  else if (mayPost) next = { label: trc("Post", "ledger"), onSelect: () => setOpen("post") };
  else if (mayPay) next = { label: tr("Request Payment"), onSelect: () => setOpen("pay") };

  // Both ask in a window of their own.
  const answer = async (action: DecideAction) => setOpen(action === "reject" ? "refuse" : "approve");
  // The windows read what the list calls it: its approval there is where it stands.
  const invoice: api.SupplierInvoice = { ...bill, approval: bill.standing ?? undefined };

  return (
    <WorksheetActions
      menuLabel={tr("Supplier invoice actions")}
      paper={{ docType: "SUPPLIER_INVOICE", id, title: billTitle(bill) }}
      approval={approval}
      onDecide={direct ? answer : undefined}
      next={next}
      change={mayEdit && { kind: "edit", onSelect: onEdit }}
      destructive={[mayReverse && { label: tr("Reverse the Invoice"), onSelect: () => setOpen("reverse") }]}
      onChanged={onChanged}
    >
      {open === "submit" || open === "approve" || open === "post" ? <EntryDayForm invoice={invoice} step={open} onClose={close} onSaved={onChanged} /> : null}
      {open === "refuse" ? (
        <StepDialog
          title={tv("Reject {{ref}}?", { ref: bill.supplier_ref || billTitle(bill) })}
          body={tr("It goes back to whoever entered it, to be corrected and sent again.")}
          reason={{ label: tr("Reason for Rejection"), max: api.BILL_REASON_MAX }}
          confirmLabel={tr("Reject the Invoice")}
          act={(reason) => api.refuseSupplierInvoice(id, reason)}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "pay" ? (
        <RequestPaymentDialog
          source={{ source_kind: "SUPPLIER_INVOICE", source_id: id }}
          title={tr("Ask for the Payment of This Invoice?")}
          body={tv("Finance is asked to pay {{amount}} to {{supplier}}. Nothing leaves until they approve and pay it.", {
            // What nobody has asked for yet.
            amount: money(asked ? asked.left : bill.owed, bill.currency),
            supplier: bill.supplier_name || tr("the supplier"),
          })}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "reverse" ? <ReverseForm invoice={invoice} onClose={close} onSaved={onChanged} /> : null}
    </WorksheetActions>
  );
}
