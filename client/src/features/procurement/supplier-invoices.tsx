/**
 * Procurement — supplier invoices, and the three-way match they settle into.
 *
 * Split out of `features/procurement/pages.tsx` in Phase 4 (audit F7).
 */

import * as React from "react";
import { RequestPaymentButton } from "@/features/costing/request-payment-button";
import { tr, trc, tv } from "@/lib/i18n";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { DocButton } from "@/components/doc-button";
import { BooksDayNotice } from "@/components/books-day";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";
import { useList, errMsg } from "@/lib/use-resource";
import { useFocusRow } from "@/lib/use-focus-row";
import { RowActions } from "@/components/ui/row-actions";
import { ApiError } from "@/lib/api-client";
import { booksDayOf, type BooksDay } from "@/lib/books-day";
import { money, num, dateFmt, todayISO } from "@/lib/format";
import type { Supplier } from "@/lib/masterdata-api";
import * as api from "@/lib/procurement-api";
import { map, shell, tone } from "./shared";
import { BillFigures } from "./bill-figures";
import { noOrderReason } from "./bill-order-reason";
import { EditSupplierInvoice, SupplierInvoiceForm } from "./supplier-invoice-form";
import { useCan } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";

/**
 * A bill goes into the books on its own date, unless that month is closed: a
 * bill that arrives late is entered on the first day of an open one. It used to
 * be posted on the day somebody pressed the button (E2E-88). Whoever sends it
 * for approval says the day, and its last approval posts it then (INV-04).
 */
function EntryDayForm({
  invoice,
  supplier,
  forApproval,
  onClose,
  onSaved,
}: {
  invoice: api.SupplierInvoice;
  supplier?: string;
  /** Sent to its approvers, instead of posted here. */
  forApproval: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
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
      title={forApproval ? tr("Submit for Approval") : tr("Post Invoice")}
      description={
        forApproval
          ? tr("Once approved, it gets its number, goes into the books and is added to what you owe the supplier.")
          : tr("It gets its number, goes into the books and is added to what you owe the supplier.")
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        <BillFigures
          title={[supplier, invoice.supplier_ref].filter(Boolean).join(" · ")}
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
          saveLabel={forApproval ? tr("Submit for Approval") : trc("Post", "ledger")}
        />
      </form>
    </Modal>
  );
}

/** Reverse a posted or paid bill: contra entries for the posting and any
 *  payments (10721). The reason is the audit answer to "why did this hit the
 *  ledger and then come back". */
function ReverseForm({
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

/** Bills in the books and not finished paying: a draft is not a debt yet, a paid or reversed one no more. */
const isPayable = (i: api.SupplierInvoice) => i.status === "POSTED_LOCKED";

export function SupplierInvoicesPage() {
  const can = useCan("MOD-61");
  const { rows, error, loading, reload } =
    useList<api.SupplierInvoice>("/supplier-invoices");
  const { rows: suppliers } = useList<Supplier>("/suppliers");
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<api.SupplierInvoice | null>(null);
  const [sending, setSending] = React.useState<{ invoice: api.SupplierInvoice; forApproval: boolean } | null>(null);
  const [reversing, setReversing] = React.useState<api.SupplierInvoice | null>(null);
  const sname = map(suppliers, "supplier_id", "name");
  const list = rows || [];
  // `?focus=<supplier_invoice_id>` from the supplier 360's payables drill-ins.
  const { focusId } = useFocusRow(rows);

  const columns: Column<api.SupplierInvoice>[] = [
    {
      key: "ref",
      label: tr("Number"),
      render: (r) => (
        <>
          <span className="num font-medium text-foreground">{r.ref || tr("Draft")}</span>
          {r.supplier_ref ? <span className="micro block">{r.supplier_ref}</span> : null}
        </>
      ),
    },
    {
      key: "supplier_id",
      label: tr("Supplier"),
      render: (r) => {
        // What it rests on: its order, or why it has none.
        const on = r.order_ref || noOrderReason(r.no_po_reason, r.no_po_note);
        return (
          <>
            {r.supplier_id ? sname[r.supplier_id] || "—" : "—"}
            {on && <span className="micro block">{on}</span>}
          </>
        );
      },
    },
    { key: "invoice_date", label: tr("Date"), render: (r) => dateFmt(r.invoice_date) },
    {
      key: "amount_ttc",
      label: tr("Total TTC"),
      className: "num text-right",
      render: (r) => money(r.draft_ttc ?? r.amount_ttc, r.currency || "XAF"),
    },
    {
      key: "amount_paid",
      label: tr("Paid"),
      className: "num text-right",
      render: (r) =>
        r.amount_paid !== null && r.amount_paid !== undefined && Number(r.amount_paid) > 0
          ? money(r.amount_paid, r.currency || "XAF")
          : "—",
    },
    {
      key: "owed",
      label: tr("Still to Pay"),
      className: "num text-right",
      render: (r) => (isPayable(r) ? money(r.owed, r.currency || "XAF") : "—"),
    },
    { key: "due_on", label: tr("Due"), render: (r) => dateFmt(r.due_on) },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => {
        const status = r.approval?.waiting ? "SUBMITTED_FOR_APPROVAL" : r.status;
        return (
          <>
            <Pill tone={tone(status)}>{statusWords(status)}</Pill>
            {r.approval?.refused_because && (
              <span className="micro mt-1 block max-w-60 whitespace-normal">
                {tv("Sent back: {{reason}}", { reason: r.approval.refused_because })}
              </span>
            )}
          </>
        );
      },
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <RowActions>
          <DocButton
            docType="SUPPLIER_INVOICE"
            id={r.supplier_invoice_id}
            title={r.ref || r.supplier_ref || tr("Draft")}
            label={tr("View")}
          />
          {/* What its approvers are reading is not changed under them. */}
          {r.approval && !(r.approval.waiting && r.approval.by_chain) && can("edit") && (
            <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
              {tr("Edit")}
            </Button>
          )}
          {r.approval && !r.approval.waiting && (r.approval.by_chain || !can("approve")) && can("edit") && (
            <Button size="sm" variant="outline" onClick={() => setSending({ invoice: r, forApproval: true })}>
              {tr("Submit for Approval")}
            </Button>
          )}
          {r.approval && !r.approval.by_chain && can("approve") && (
            <Button size="sm" variant="outline" onClick={() => setSending({ invoice: r, forApproval: false })}>
              {trc("Post", "ledger")}
            </Button>
          )}
          {/* TRX-33: the invoice asks Finance to pay it; the money leaves
              when the payment request is disbursed (BUILD_CONVENTIONS §1.1). */}
          {String(r.status) === "POSTED_LOCKED" && (
            <RequestPaymentButton
              sourceKind="SUPPLIER_INVOICE"
              sourceId={r.supplier_invoice_id}
              onRequested={reload}
            />
          )}
          {["POSTED_LOCKED", "PAID"].includes(String(r.status)) && can("approve") && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setReversing(r)}
            >
              {tr("Reverse")}
            </Button>
          )}
        </RowActions>
      ),
    },
  ];
  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Payments" to="/payments" />}
        title={tr("Payables")}
        description={tr("What suppliers have billed you: enter it, post it, then request the payment.")}
        action={can("create") && <Button onClick={() => setOpen(true)}>{tr("New Invoice")}</Button>}
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label={tr("Invoices")} value={num(list.length)} />
        <KpiTile
          label={tr("Posted")}
          value={num(
            list.filter((i) => String(i.status).includes("POSTED")).length,
          )}
        />
        <KpiTile
          label={tr("Still to Pay")}
          value={money(
            list.filter(isPayable).reduce((s, r) => s + (Number(r.owed_xaf) || 0), 0),
          )}
        />
      </KpiRow>
      <DataList
        columns={columns}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.supplier_invoice_id}
        highlightRowKey={focusId}
        empty={{
          title: tr("No supplier invoices"),
          hint: tr("Enter one as soon as a supplier bills you."),
        }}
      />
      {open && (
        <SupplierInvoiceForm onClose={() => setOpen(false)} onSaved={reload} />
      )}
      {editing && (
        <EditSupplierInvoice bill={editing} onClose={() => setEditing(null)} onSaved={reload} />
      )}
      {sending && (
        <EntryDayForm
          {...sending}
          supplier={sname[sending.invoice.supplier_id ?? ""]}
          onClose={() => setSending(null)}
          onSaved={reload}
        />
      )}
      {reversing && (
        <ReverseForm
          invoice={reversing}
          onClose={() => setReversing(null)}
          onSaved={reload}
        />
      )}
    </section>
  );
}
