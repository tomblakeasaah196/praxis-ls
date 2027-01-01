/**
 * What is done on a deposit's own paper (BIL-01, APP-51): record the money on
 * its deposit invoice, give back what no invoice used, and cancel one nobody
 * paid. The same on a deposit invoice and on the receipt of a deposit: a receipt
 * gives back its own money alone.
 */
import * as React from "react";
import type { PaperStepsOf } from "@/components/paper-steps";
import { PaperStepsUnread } from "@/components/paper-steps-unread";
import { StepDialog } from "@/components/step-dialog";
import { cancelDepositInvoice, getDeposit, isOpen } from "@/lib/deposit-invoice-api";
import { tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { useResource } from "@/lib/use-resource";
import { useDepositRights } from "./deposit-views";
import { RecordDeposit } from "./record-deposit";
import { RefundDeposit } from "./refund-deposit";

const DepositSteps: PaperStepsOf = ({ id, version, onChanged, children }) => {
  const { data: it, error } = useResource(() => getDeposit(id), [id, version], { fresh: true });
  const rights = useDepositRights();
  /** The money is Finance's alone. */
  const can = useCan("MOD-50");
  const [open, setOpen] = React.useState<"record" | "refund" | "cancel" | null>(null);
  const close = () => setOpen(null);
  if (!it) return error ? <PaperStepsUnread error={error} onAgain={onChanged}>{children}</PaperStepsUnread> : children(null);

  // Its own page is the deposit invoice's; a receipt is one payment on it.
  const asked = it.kind === "DEPOSIT_INVOICE" && it.id === id;
  const refundable = asked ? it.refundable : it.refundable.filter((d) => d.advance_id === id);
  const refund = refundable.length > 0 && can("edit");

  return children({
    next: asked && isOpen(it) && can("create") ? { label: tr("Record Money"), onSelect: () => setOpen("record") } : null,
    more: [refund && { label: tr("Give a Deposit Back"), onSelect: () => setOpen("refund") }],
    destructive: [asked && it.status === "UNPAID" && rights.cancel && { label: tr("Cancel the Deposit Invoice"), onSelect: () => setOpen("cancel") }],
    windows: (
      <>
        <RecordDeposit open={open === "record"} depositInvoiceId={id} onClose={close} onPaid={() => onChanged()} />
        <RefundDeposit row={open === "refund" ? { ...it, refundable } : null} onClose={close} onAsked={onChanged} />
        {open === "cancel" ? (
          <StepDialog
            destructive
            title={tv("Cancel deposit invoice {{number}}?", { number: it.doc_number || "" })}
            body={tr("It keeps its number and stays in the list, marked cancelled. Tell the client if it was sent.")}
            reason={{ label: tr("Why"), max: 500 }}
            confirmLabel={tr("Cancel the Deposit Invoice")}
            cancelLabel={tr("Keep It")}
            act={(reason) => cancelDepositInvoice(id, reason)}
            onDone={onChanged}
            onClose={close}
          />
        ) : null}
      </>
    ),
  });
};
export default DepositSteps;
