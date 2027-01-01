/**
 * What can be done to a transfer, on its own page (APP-50, APP-51): send it for
 * approval, answer it, send the money, confirm that it arrived, or cancel it while
 * nothing has moved. Each of them asks first.
 *
 * On an approval chain, whoever it waits for answers it, and the answer goes to
 * that step. With none, whoever may approve transfers decides it here.
 */
import * as React from "react";
import { StepDialog } from "@/components/step-dialog";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet";
import type { DecideAction } from "@/features/governance/use-decide-approval";
import { money, todayISO } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/treasury-transfers-api";
import { useResource } from "@/lib/use-resource";
import { ReceiveTransferForm, TransferForm } from "./transfer-forms";
import type { TransferMoves } from "./use-transfer-moves";

type Open = "submit" | "edit" | "approve" | "refuse" | "reopen" | "send" | "both" | "receive" | "cancel";

/** The form lists the accounts with their balances: they are read when it opens. */
function EditTransfer({ t, onClose, onSaved }: { t: api.TransferRecord; onClose: () => void; onSaved: () => void }) {
  const accounts = useResource(() => api.transferAccounts(), []);
  return (
    <TransferForm
      row={t}
      accounts={accounts.data || []}
      onClose={onClose}
      onSaved={() => {
        onClose();
        onSaved();
      }}
    />
  );
}

export function TransferActions({ t, moves, onChanged }: { t: api.TransferRecord; moves: TransferMoves; onChanged: () => void }) {
  const id = t.treasury_transfer_id;
  const [open, setOpen] = React.useState<Open | null>(null);
  const [on, setOn] = React.useState(todayISO());
  const toast = useToast();
  const close = () => setOpen(null);
  const amount = money(t.amount, t.currency);
  const way = { amount, from: t.source_label, to: t.target_label };
  const said = (words: string) => () => {
    toast.success(words);
    onChanged();
  };

  /** Asked first: approving lets the money leave. */
  async function answer(action: DecideAction) {
    setOpen(action === "reject" ? "refuse" : "approve");
  }

  let next: WorksheetStep | null = null;
  if (moves.maySubmit) next = { label: tr("Submit for Approval"), onSelect: () => setOpen("submit") };
  else if (moves.mayReopen) next = { label: tr("Reopen as Draft"), onSelect: () => setOpen("reopen") };
  else if (moves.maySend) next = { label: tr("Send the Money"), onSelect: () => setOpen("send") };
  else if (moves.mayReceive) next = { label: tr("Confirm Receipt"), onSelect: () => setOpen("receive") };

  const day = (
    <Field label={tr("Sent On")} required>
      <DateField value={on} onChange={setOn} />
    </Field>
  );

  return (
    <WorksheetActions
      menuLabel={tr("Transfer actions")}
      approval={moves.approval}
      onDecide={moves.direct ? answer : undefined}
      next={next}
      change={moves.mayEdit && { kind: "edit", onSelect: () => setOpen("edit") }}
      more={[moves.mayDoBoth && { label: tr("Send and Receive"), onSelect: () => setOpen("both") }]}
      destructive={[moves.mayCancel && { label: tr("Cancel Transfer"), onSelect: () => setOpen("cancel") }]}
      onChanged={onChanged}
    >
      {open === "submit" ? (
        <StepDialog
          title={tr("Send This Transfer for Approval?")}
          body={tr("Somebody else approves it, and you cannot change it while they decide. It takes its number once it is approved.")}
          confirmLabel={tr("Submit for Approval")}
          act={() => api.submitTransfer(id)}
          onDone={said(tr("Sent for approval."))}
          onClose={close}
        />
      ) : null}
      {open === "approve" ? (
        <StepDialog
          title={tr("Approve This Transfer?")}
          body={tv("{{amount}} may then leave {{from}} for {{to}}. Nothing moves until somebody sends it.", way)}
          confirmLabel={tr("Approve")}
          act={() => api.approveTransfer(id)}
          onDone={said(tr("Transfer approved."))}
          onClose={close}
        />
      ) : null}
      {open === "refuse" ? (
        <StepDialog
          title={tr("Reject This Transfer?")}
          body={tr("The person who raised it sees this and can change the draft.")}
          reason={{ label: tr("Reason for Rejection") }}
          confirmLabel={tr("Reject")}
          act={(reason) => api.rejectTransfer(id, reason)}
          onDone={said(tr("Transfer rejected."))}
          onClose={close}
        />
      ) : null}
      {open === "reopen" ? (
        <StepDialog
          title={tr("Reopen This Transfer as a Draft?")}
          body={t.doc_number ? tr("You can then correct it and send it for approval again. It keeps its number.") : tr("You can then correct it and send it for approval again.")}
          confirmLabel={tr("Reopen as Draft")}
          act={() => api.reopenTransfer(id)}
          onDone={said(tr("Back to draft."))}
          onClose={close}
        />
      ) : null}
      {open === "send" ? (
        <StepDialog
          title={tr("Send This Transfer?")}
          body={[
            tv("{{amount}} leaves {{from}} and is in transit until it arrives.", way),
            Number(t.fee_amount) > 0 && tr("The bank's fee becomes a payment request."),
          ].filter(Boolean).join(" ")}
          confirmLabel={tr("Send the Money")}
          ready={Boolean(on)}
          act={() => api.sendTransfer(id, on)}
          onDone={said(tr("Transfer sent."))}
          onClose={close}
        >
          {day}
        </StepDialog>
      ) : null}
      {open === "both" ? (
        <StepDialog
          title={tr("Send and Receive This Transfer?")}
          body={tr("Both banks show the money today. It is sent and received in one step, still through 585.")}
          confirmLabel={tr("Send and Receive")}
          act={() => api.sendAndReceiveTransfer(id)}
          onDone={said(tr("Transfer sent and received."))}
          onClose={close}
        />
      ) : null}
      {open === "cancel" ? (
        <StepDialog
          title={tr("Cancel This Transfer?")}
          body={tr("Nothing has moved yet, so cancelling posts nothing.")}
          reason={{ optional: true }}
          confirmLabel={tr("Cancel Transfer")}
          cancelLabel={tr("Keep It")}
          destructive
          act={(reason) => api.cancelTransfer(id, reason || undefined)}
          onDone={said(tr("Transfer cancelled."))}
          onClose={close}
        />
      ) : null}
      {open === "edit" ? <EditTransfer t={t} onClose={close} onSaved={said(tr("Draft saved."))} /> : null}
      {open === "receive" ? (
        <ReceiveTransferForm
          t={t}
          onClose={close}
          onDone={() => {
            close();
            said(tr("Receipt confirmed."))();
          }}
        />
      ) : null}
    </WorksheetActions>
  );
}
