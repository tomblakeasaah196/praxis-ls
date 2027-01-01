/**
 * What can be done to a credit note, on its own page (APP-50, APP-51): submit or
 * post it, approve or refuse it, ask for the refund of what the client overpaid.
 */
import * as React from "react";
import { RequestPaymentDialog } from "@/components/request-payment-dialog";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet";
import type { CreditNoteRecord } from "@/lib/finance-api";
import { money } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { CreditNoteEditForm, CreditNoteSubmitForm } from "./credit-note-forms";
import { creditNoteTitle } from "./invoice-words";
import type { CreditNoteMoves } from "./use-credit-note-moves";

type Open = "submit" | "edit" | "refund";

export function CreditNoteActions({ note, moves, onChanged }: { note: CreditNoteRecord; moves: CreditNoteMoves; onChanged: () => void }) {
  const id = note.invoice_id;
  const [open, setOpen] = React.useState<Open | null>(null);
  const close = () => setOpen(null);

  let next: WorksheetStep | null = null;
  if (moves.maySubmit) next = { label: note.needs_approval === false ? trc("Post", "ledger") : tr("Submit for Approval"), onSelect: () => setOpen("submit") };
  else if (moves.mayRefund) next = { label: tr("Request Refund"), onSelect: () => setOpen("refund") };

  return (
    <WorksheetActions
      menuLabel={tr("Credit note actions")}
      paper={{ docType: "CREDIT_NOTE", id, title: creditNoteTitle(note) }}
      approval={note.approval}
      waiting={moves.waiting}
      next={next}
      change={moves.mayEdit && { kind: "edit", onSelect: () => setOpen("edit") }}
      onChanged={onChanged}
    >
      <CreditNoteSubmitForm creditNote={open === "submit" ? note : null} onClose={close} onSubmitted={onChanged} onEdit={() => setOpen("edit")} />
      <CreditNoteEditForm creditNoteId={open === "edit" ? id : null} onClose={close} onSaved={onChanged} />
      {open === "refund" ? (
        <RequestPaymentDialog
          source={{ source_kind: "CLIENT_REFUND", source_id: id }}
          title={tr("Ask for the Refund of This Credit Note?")}
          body={tv("Finance is asked to give {{amount}} back to {{client}}, which they paid beyond their invoices. Nothing leaves until they approve and pay it.", {
            amount: money(note.refundable, note.currency || "XAF"),
            client: note.client_name || tr("the client"),
          })}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
    </WorksheetActions>
  );
}
