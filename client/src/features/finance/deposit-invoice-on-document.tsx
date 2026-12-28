/**
 * What is done from a deposit invoice's own page (BIL-01): record the money on
 * it, open the receipt of each payment, and cancel one nobody paid. Sending it
 * is the page's own button.
 */
import * as React from "react";
import { depositInvoice } from "@shared";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { usePrompt } from "@/components/ui/use-prompt";
import { cancelDepositInvoice, getDepositInvoice, isOpen } from "@/lib/deposit-invoice-api";
import { tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";
import { useDepositRights } from "./deposit-views";
import { RecordDeposit } from "./record-deposit";

export default function DepositInvoiceOnDocument({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data: it, error, reload } = useResource(() => getDepositInvoice(id), [id], { fresh: true });
  const rights = useDepositRights();
  /** The money is Finance's alone. */
  const can = useCan("MOD-50");
  const toast = useToast();
  const [recording, setRecording] = React.useState(false);
  const [prompt, promptDialog] = usePrompt();
  const [busy, setBusy] = React.useState(false);

  if (error) return <ErrorState message={error} />;
  if (!it) return null;

  const changed = () => {
    reload();
    onChanged();
  };

  async function cancel() {
    if (!it) return;
    const reason = await prompt({
      title: tv("Cancel deposit invoice {{number}}?", { number: it.doc_number }),
      description: tr("It keeps its number and stays in the list, marked cancelled. Tell the client if it was sent."),
      label: tr("Why"),
      multiline: true,
      confirmLabel: tr("Cancel the Deposit Invoice"),
      validate: (v) => {
        const said = depositInvoice.cancel.safeParse({ reason: v });
        return said.success ? null : tr(said.error.issues[0].message);
      },
    });
    if (reason === null) return;
    setBusy(true);
    try {
      await cancelDepositInvoice(id, reason.trim());
      changed();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {isOpen(it) && can("create") && (
        <Button variant="outline" icon={null} onClick={() => setRecording(true)}>
          {tr("Record a Deposit Received")}
        </Button>
      )}
      {it.payments.map((p) => (
        <AccessLink key={p.advance_id} to={`/documents/PROFORMA_ADVANCE/${p.advance_id}`} className="text-sm text-primary-ink hover:underline">
          {p.number ? tv("Receipt {{number}}", { number: p.number }) : tr("Receipt")}
        </AccessLink>
      ))}
      {it.status === "UNPAID" && rights.cancel && (
        <Button variant="outline" icon={null} loading={busy} onClick={() => void cancel()}>
          {tr("Cancel the Deposit Invoice")}
        </Button>
      )}
      <RecordDeposit open={recording} depositInvoiceId={id} onClose={() => setRecording(false)} onPaid={changed} />
      {promptDialog}
    </>
  );
}
