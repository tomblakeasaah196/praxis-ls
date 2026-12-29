/**
 * Credit notes: the list, against locked final invoices. One is submitted, and
 * counts once its approver has approved and signed it (SIG-08). Approve and
 * Reject stand on the paper's own page, and on the Approvals list.
 *
 * Split out of `features/finance/pages.tsx` in Phase 3 (audit F7). The write
 * forms live in `./credit-note-forms`.
 */
import { pageShell } from "@/lib/layout";
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { RequestPaymentButton } from "@/features/costing/request-payment-button";
import { ApiError } from "@/lib/api-client";
import { dateFmt, money as moneyFmt, smartCell } from "@/lib/format";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { DocButton } from "@/components/doc-button";
import * as fin from "@/lib/finance-api";
import type { CreditNote } from "@/lib/finance-api";
import { invoiceStatus } from "./shared";
import {
  CreditNoteCreateForm,
  CreditNoteEditForm,
  CreditNoteSubmitForm,
} from "./credit-note-forms";
import { useCan } from "@/lib/route-access";

export function CreditNotesPage() {
  const can = useCan("MOD-51");
  const [rows, setRows] = React.useState<CreditNote[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [nonce, setNonce] = React.useState(0);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editId, setEditId] = React.useState<string | null>(null);
  const [submitTarget, setSubmitTarget] = React.useState<CreditNote | null>(null);
  const reload = () => setNonce((n) => n + 1);

  React.useEffect(() => {
    let live = true;
    setRows(null);
    setError(null);
    fin
      .listCreditNotes()
      .then((d) => live && setRows(Array.isArray(d) ? d : []))
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 403)
          setError(tr("You don't have permission to view this."));
        else setError(e instanceof ApiError ? e.message : tr("Failed to load."));
      });
    return () => {
      live = false;
    };
  }, [nonce]);

  const isDraft = (r: CreditNote) => {
    const s = String(r.status ?? "").toUpperCase();
    return s === "" || s === "DRAFT";
  };

  const list = rows ?? [];
  const columns: Column<CreditNote>[] = [
    {
      key: "ref",
      label: tr("Number"),
      render: (r) => (
        <span className="num font-medium text-foreground">
          {smartCell(r.doc_number ?? tr("Draft"))}
        </span>
      ),
    },
    {
      key: "client",
      label: tr("Client"),
      render: (r) => r.client_name || "",
    },
    {
      key: "original",
      label: tr("Invoice"),
      render: (r) => <span className="num">{r.original_number || ""}</span>,
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => {
        const s = String(r.status ?? "");
        return s ? (
          <Pill
            tone={
              /POSTED|LOCKED/i.test(s)
                ? "ok"
                : /DRAFT/i.test(s)
                  ? "mute"
                  : "blue"
            }
          >
            {invoiceStatus(s)}
          </Pill>
        ) : (
          <Pill tone="mute">{tr("Draft")}</Pill>
        );
      },
    },
    {
      key: "total",
      label: tr("Total TTC"),
      className: "num text-right",
      // As on the invoices: a draft has no VAT yet, so its lines' amount is shown, and says so.
      render: (r) =>
        r.lines_ht !== null && r.lines_ht !== undefined ? (
          <>
            {moneyFmt(r.lines_ht)}
            <span className="block text-xs font-normal text-muted-foreground">{tr("before VAT")}</span>
          </>
        ) : (
          moneyFmt(r.total_ttc as number | string | null)
        ),
    },
    {
      key: "date",
      label: tr("Date"),
      render: (r) => (
        <>
          {dateFmt(r.invoice_date ?? r.created_at)}
          {isDraft(r) && (
            <span className="block text-xs font-normal text-muted-foreground">{tr("draft saved")}</span>
          )}
        </>
      ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end gap-2">
          <DocButton
            docType="CREDIT_NOTE"
            id={r.invoice_id}
            title={r.doc_number ? String(r.doc_number) : tr("Credit note")}
            label={tr("View")}
          />
          {/* PATCH /credit-notes/:id and /:id/submit are MOD-51 `edit`; /:id/post, where nobody approves one, is `approve`. */}
          {isDraft(r) && (
            <>
              {can("edit") && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditId(r.invoice_id)}
                >
                  {tr("Edit")}
                </Button>
              )}
              {(can("edit") || can("approve")) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setSubmitTarget(r)}
                >
                  {trc("Submit", "approval")}
                </Button>
              )}
            </>
          )}
          {/* A refund is money out: Finance pays it from a payment request
              (TRX-33, BUILD_CONVENTIONS §1.1). Only what the client paid beyond
              their invoices: most notes only lower what they owe (INV-30). */}
          {Number(r.refundable) > 0 && (
            <RequestPaymentButton
              sourceKind="CLIENT_REFUND"
              sourceId={r.invoice_id}
              label={tr("Request Refund")}
              onRequested={reload}
            />
          )}
        </div>
      ),
    },
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Billing" to="/billing" />}
        title={tr("Credit Notes")}
        description={tr("Take back all or part of a posted invoice.")}
        action={
          can("create") && <Button onClick={() => setCreateOpen(true)}>{tr("New Credit Note")}</Button>
        }
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label={tr("Credit Notes")} value={String(list.length)} />
        <KpiTile label={tr("Drafts")} value={String(list.filter(isDraft).length)} />
        <KpiTile label={tr("Waiting for Approval")} value={String(list.filter((r) => r.status === "SUBMITTED_FOR_APPROVAL").length)} />
      </KpiRow>
      <DataList
        columns={columns}
        rows={list}
        loading={rows === null}
        error={error}
        rowKey={(r) => r.invoice_id}
        empty={{
          title: tr("No credit notes yet"),
          hint: tr("Create one to take back all or part of a posted invoice."),
        }}
      />

      <CreditNoteCreateForm
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={reload}
      />
      <CreditNoteEditForm
        creditNoteId={editId}
        onClose={() => setEditId(null)}
        onSaved={reload}
      />
      <CreditNoteSubmitForm
        creditNote={submitTarget}
        onClose={() => setSubmitTarget(null)}
        onSubmitted={reload}
        onEdit={(id) => {
          setSubmitTarget(null);
          setEditId(id);
        }}
      />
    </section>
  );
}
