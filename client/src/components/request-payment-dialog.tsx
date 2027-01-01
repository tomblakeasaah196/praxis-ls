/**
 * "Request Payment" on a record's own page: what is asked, for whom, then the
 * request. Money leaves a tenant only through an approved payment request
 * (BUILD_CONVENTIONS §1.1), so this pays nothing, and says so.
 *
 * The row button of `features/costing/request-payment-button.tsx` asked nothing
 * before it sent it; on a page it is a step like any other, and asks (APP-50).
 */
import type * as React from "react";
import { StepDialog } from "@/components/step-dialog";
import { useToast } from "@/components/ui/toast";
import { requestPayment } from "@/lib/costing-api";
import { tr, tv } from "@/lib/i18n";

export function RequestPaymentDialog({
  source,
  title,
  body,
  refusal,
  onDone,
  onClose,
}: {
  source: Parameters<typeof requestPayment>[0];
  title: string;
  /** How much, to whom, and that nothing leaves before Finance approve it. */
  body: string;
  refusal?: React.ComponentProps<typeof StepDialog>["refusal"];
  onDone: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  return (
    <StepDialog
      title={title}
      body={body}
      confirmLabel={tr("Request Payment")}
      act={async () => {
        const asked = await requestPayment(source);
        const number = asked.doc_number || asked.ref;
        toast.success(number ? tv("Payment request {{ref}} sent to Finance", { ref: number }) : tr("Payment request sent to Finance."));
      }}
      refusal={refusal}
      onDone={onDone}
      onClose={onClose}
    />
  );
}
