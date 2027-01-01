/**
 * What can be done to an invoice, on its own page (APP-50, APP-51): submit it,
 * approve or refuse it, send its bills for approval, send both to the client.
 *
 * Its supporting bills go to the approver with it. Changed after that, they have
 * an approval of their own, answered from the same two buttons.
 */
import * as React from "react";
import { StepDialog } from "@/components/step-dialog";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet";
import type { InvoiceRecord } from "@/lib/finance-api";
import { tr, trc } from "@/lib/i18n";
import { submitInvoicePackage, withdrawInvoicePackage, type InvoicePackage } from "@/lib/invoice-package-api";
import { packageRefusal } from "./invoice-bills-data";
import { InvoiceEditForm, InvoiceSubmitForm } from "./invoice-forms";
import { InvoicePackageSendDialog } from "./invoice-package-send";
import { invoiceTitle } from "./invoice-words";
import type { InvoiceMoves } from "./use-invoice-moves";
import type { InvoicePack } from "./use-invoice-pack";

type Open = "submit" | "edit" | "bills" | "withdraw" | "send";

export function InvoiceActions({
  invoice,
  bills,
  moves,
  onOpenBills,
  onChanged,
}: {
  invoice: InvoiceRecord;
  bills: InvoicePack;
  moves: InvoiceMoves;
  /** Shows what its supporting bills still lack. */
  onOpenBills: () => void;
  onChanged: () => void;
}) {
  const id = invoice.invoice_id;
  const [open, setOpen] = React.useState<Open | null>(null);
  const toast = useToast();
  const close = () => setOpen(null);

  let next: WorksheetStep | null = null;
  if (moves.mayEdit) next = { label: invoice.needs_approval === false ? tr("Submit Invoice") : tr("Submit for Approval"), onSelect: () => setOpen("submit") };
  else if (moves.mayCompleteBills) next = { label: tr("Complete the Supporting Bills"), onSelect: onOpenBills };
  else if (moves.maySubmitBills) next = { label: tr("Send the Bills for Approval"), onSelect: () => setOpen("bills") };
  else if (moves.maySend && !moves.sent) next = { label: tr("Send to Client"), onSelect: () => setOpen("send") };

  const step = (work: (id: string) => Promise<InvoicePackage>) => () => bills.settled().then(() => work(id));

  return (
    <WorksheetActions
      menuLabel={tr("Invoice actions")}
      paper={{ docType: "FINAL_INVOICE", id, title: invoiceTitle(invoice) }}
      approval={moves.approval}
      waiting={moves.waiting}
      withdraw={moves.mayWithdrawBills && { onSelect: () => setOpen("withdraw") }}
      next={next}
      change={moves.mayEdit && { kind: "edit", onSelect: () => setOpen("edit") }}
      more={[moves.maySend && moves.sent && { label: tr("Send Again"), onSelect: () => setOpen("send") }]}
      onChanged={onChanged}
    >
      <InvoiceSubmitForm invoice={open === "submit" ? invoice : null} onClose={close} onSubmitted={onChanged} onEdit={() => setOpen("edit")} />
      <InvoiceEditForm invoiceId={open === "edit" ? id : null} onClose={close} onSaved={onChanged} />
      {open === "bills" ? (
        <StepDialog
          title={tr("Send the supporting bills for approval?")}
          body={tr("You cannot change them once they are sent. Once approved, they can go to the client with the invoice.")}
          confirmLabel={tr("Send for Approval")}
          act={step(submitInvoicePackage)}
          // It names the bill it is about, in the reader's words.
          refusal={packageRefusal}
          onDone={() => {
            toast.success(tr("Sent for approval."));
            onChanged();
          }}
          onClose={close}
        />
      ) : null}
      {open === "withdraw" ? (
        <StepDialog
          title={tr("Take the supporting bills back?")}
          body={tr("Their approver is no longer asked. You can change them, then send them for approval again.")}
          confirmLabel={trc("Take Back", "approval")}
          act={step(withdrawInvoicePackage)}
          refusal={packageRefusal}
          onDone={() => {
            toast.success(tr("Taken back. You can change the bills."));
            onChanged();
          }}
          onClose={close}
        />
      ) : null}
      {open === "send" ? (
        <InvoicePackageSendDialog
          invoiceId={id}
          again={moves.sent}
          onClose={close}
          onChanged={(sent) => (sent ? bills.setPack(sent) : bills.reload())}
        />
      ) : null}
    </WorksheetActions>
  );
}
