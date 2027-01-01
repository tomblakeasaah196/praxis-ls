/**
 * The windows of a supplier invoice (`supplier-invoice-actions.tsx`): send it for
 * approval, approve or post it, reverse it. Each says which invoice and how much
 * before anything moves.
 */
import * as React from "react";
import { BooksDayNotice } from "@/components/books-day";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Modal } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api-client";
import { booksDayOf, type BooksDay } from "@/lib/books-day";
import { todayISO } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { errMsg } from "@/lib/use-resource";
import { BillFigures } from "./bill-figures";

export type BillStep = "submit" | "approve" | "post";

/**
 * A bill goes into the books on its own date, unless that month is closed: a
 * bill that arrives late is entered on the first day of an open one. It used to
 * be posted on the day somebody pressed the button (E2E-88). Whoever sends it
 * for approval says the day, and its last approval posts it then (INV-04).
 */
export function EntryDayForm({
  invoice,
  step,
  onClose,
  onSaved,
}: {
  invoice: api.SupplierInvoice;
  /** Sent to its approvers, approved by the reader (posting is the approval), or posted. */
  step: BillStep;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const forApproval = step === "submit";
  const words = { submit: tr("Submit for Approval"), approve: tr("Approve and Post"), post: trc("Post", "ledger") }[step];
  // Sent back, it keeps the day it was sent with.
  const [entryDate, setEntryDate] = React.useState(() => invoice.entry_on || invoice.invoice_date || todayISO());
  const [books, setBooks] = React.useState<BooksDay | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const total = Number(invoice.draft_ttc) || 0;
  const vat = Number(invoice.vat_total) || 0;

  function pick(day: string) {
    setEntryDate(day);
    setBooks(null);
    setError(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const send = forApproval ? api.submitSupplierInvoice : api.postSupplierInvoice;
      await send(invoice.supplier_invoice_id, { entry_date: entryDate });
      if (forApproval) toast.success(tr("Sent for approval."));
      onSaved();
      onClose();
    } catch (err) {
      const refused = err instanceof ApiError ? booksDayOf(err.fields) : null;
      setBooks(refused);
      if (!refused) setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={step === "post" ? tr("Post Invoice") : words}
      description={
        forApproval
          ? tr("Once approved, it gets its number, goes into the books and is added to what you owe the supplier.")
          : tr("It gets its number, goes into the books and is added to what you owe the supplier.")
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        <BillFigures
          title={[invoice.supplier_name, invoice.supplier_ref].filter(Boolean).join(" · ")}
          beforeVat={total - vat}
          vat={vat}
          withheld={Number(invoice.wht_total) || 0}
          currency={invoice.currency || "XAF"}
        />
        <Field
          label={tr("Entry Date")}
          about={tr("The date of the supplier's invoice, or the first day of an open month when its own month is closed.")}
          required
          className="sm:max-w-xs"
        >
          <DateField value={entryDate} onChange={pick} />
        </Field>
        {books && <BooksDayNotice books={books} onUse={pick} />}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !entryDate || !!books}
          onCancel={onClose}
          saveLabel={words}
        />
      </form>
    </Modal>
  );
}

/** Reverse a posted or paid bill: contra entries for the posting and any
 *  payments (10721). The reason is the audit answer to "why did this hit the
 *  ledger and then come back". */
export function ReverseForm({
  invoice,
  onClose,
  onSaved,
}: {
  invoice: api.SupplierInvoice;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = React.useState("");
  const [entryDate, setEntryDate] = React.useState(todayISO);
  const [books, setBooks] = React.useState<BooksDay | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  function pick(day: string) {
    setEntryDate(day);
    setBooks(null);
    setError(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.reverseSupplierInvoice(invoice.supplier_invoice_id, {
        reason: reason || undefined,
        entry_date: entryDate,
      });
      onSaved();
      onClose();
    } catch (err) {
      const refused = err instanceof ApiError ? booksDayOf(err.fields) : null;
      setBooks(refused);
      if (!refused) setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Reverse Invoice")}
      description={tv(
        invoice.status === "PAID"
          ? "The entries of {{ref}} and of its payments are written again the other way round."
          : "The entry of {{ref}} is written again the other way round.",
        { ref: invoice.ref || tr("this invoice") },
      )}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label={tr("Reason")}
          about={tr("Kept with the invoice, so anybody can see why it was reversed.")}
        >
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={tr("Entered twice, supplier credit, wrong period…")}
          />
        </Field>
        <Field
          label={tr("Entry Date")}
          about={tr("Today, or the first day of an open month when this one is closed.")}
          required
          className="sm:max-w-xs"
        >
          <DateField value={entryDate} onChange={pick} />
        </Field>
        {books && <BooksDayNotice books={books} onUse={pick} />}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !entryDate || !!books}
          onCancel={onClose}
          saveLabel={tr("Reverse Invoice")}
        />
      </form>
    </Modal>
  );
}
