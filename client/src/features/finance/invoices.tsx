/**
 * Final invoices — the list, its KPI band and the lifecycle actions.
 *
 * Split out of `features/finance/pages.tsx` in Phase 3 (audit F7).
 */
import { pageShell } from "@/lib/layout";
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useRegister } from "@/lib/use-register";
import { dateFmt, money as moneyFmt, num, smartCell } from "@/lib/format";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { InvoiceViews } from "./invoice-view-switch";
import { invoiceStatus } from "./shared";
import { supportingBillsPath } from "./supporting-bills-words";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import {
  InvoiceDraftForm,
  InvoiceSubmitForm,
  InvoiceEditForm,
} from "./invoice-forms";
import { useCan } from "@/lib/route-access";

function invField(r: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) if (r[k] !== undefined && r[k] !== null) return r[k];
  return null;
}

export function InvoicesPage() {
  const can = useCan("MOD-51");
  // Every invoice, a page at a time, by the date it shows. `?focus=<invoice_id>`
  // from the client 360's KPI drill-in comes first, ringed, so the user can act
  // on it from the list.
  const invoices = useRegister("/final-invoices", {}, { opensBy: "-invoice_date" });
  const reload = invoices.reload;
  const [draftOpen, setDraftOpen] = React.useState(false);
  const [submitTarget, setSubmitTarget] = React.useState<Record<
    string,
    unknown
  > | null>(null);
  const [editId, setEditId] = React.useState<string | null>(null);
  const navigate = useNavigate();

  const isDraft = (r: Record<string, unknown>) => {
    const s = String(invField(r, ["status", "state"]) ?? "").toUpperCase();
    return s === "" || s === "DRAFT";
  };

  const money0 = (v: unknown) => moneyFmt(v as number | string | null);
  const columns: Column<Record<string, unknown>>[] = [
    {
      key: "ref",
      label: tr("Number"),
      render: (r) => (
        <span className="num font-medium text-foreground">
          {smartCell(invField(r, ["doc_number", "ref"]) ?? tr("Draft"))}
        </span>
      ),
    },
    {
      key: "client",
      label: tr("Client"),
      render: (r) => String(r.client_name ?? ""),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => {
        const s = String(invField(r, ["status", "state"]) ?? "");
        return s ? (
          <Pill
            tone={
              /PAID|LOCKED|ISSUED/i.test(s)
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
      // A draft has no VAT yet, so it has no total: its lines' amount is shown, and says so.
      render: (r) =>
        r.lines_ht !== null && r.lines_ht !== undefined ? (
          <>
            {money0(r.lines_ht)}
            <span className="block text-xs font-normal text-muted-foreground">{tr("before VAT")}</span>
          </>
        ) : (
          money0(invField(r, ["total_ttc", "total", "amount_ttc"]))
        ),
    },
    {
      key: "date",
      label: tr("Date"),
      sort: "invoice_date",
      // A draft is dated when it is submitted: until then, the day it was saved.
      render: (r) => (
        <>
          {dateFmt(invField(r, ["invoice_date", "created_at"]) as string | null)}
          {isDraft(r) && !r.issued_on && (
            <span className="block text-xs font-normal text-muted-foreground">{tr("draft saved")}</span>
          )}
        </>
      ),
    },
    {
      key: "due",
      label: tr("Due"),
      sort: "payment_due_on",
      sortAs: "due",
      render: (r) => dateFmt(invField(r, ["payment_due_on"]) as string | null),
    },
    {
      key: "owed",
      label: tr("Still to Pay"),
      className: "num text-right",
      render: (r) => (r.owed === null || r.owed === undefined ? "" : money0(r.owed)),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex flex-wrap justify-end gap-2">
          {/* Editing a draft and submitting it are both `edit` on the route. */}
          {isDraft(r) && can("edit") && (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setEditId(String(invField(r, ["invoice_id", "id"]) ?? ""))
                }
              >
                {tr("Edit")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSubmitTarget(r)}
              >
                {trc("Submit", "invoice")}
              </Button>
            </>
          )}
          {String(invField(r, ["type"]) ?? "FINAL").toUpperCase() === "FINAL" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate(supportingBillsPath(String(invField(r, ["invoice_id", "id"]) ?? "")))}
              title={tr("Check the bills behind the invoice, and send it to the client")}
            >
              {tr("Supporting Bills")}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              navigate(
                `/documents/FINAL_INVOICE/${String(invField(r, ["invoice_id", "id"]) ?? "")}?title=${encodeURIComponent(String(invField(r, ["doc_number", "ref"]) ?? tr("Invoice")))}`,
              )
            }
          >
            {tr("View")}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Billing" to="/billing" />}
        title={tr("Invoices")}
        description={[
          tr("Final invoices. Once approved, each one is numbered and posted, and the advances paid on its file are deducted."),
          tr("Billed is what was posted, less the credit notes."),
        ].join(" ")}
        action={can("create") && <Button onClick={() => setDraftOpen(true)}>{tr("New Draft")}</Button>}
      />
      <HubTabs />
      <InvoiceViews />
      <KpiRow>
        <KpiTile label={tr("Invoices")} value={num(invoices.total)} />
        <KpiTile label={tr("Drafts")} value={num(invoices.figure("drafts"))} />
        <KpiTile label={tr("Billed (TTC)")} value={money0(invoices.figure("billed"))} />
      </KpiRow>
      <DataList
        {...invoices.table}
        columns={columns}
        rowKey={(r, i) => String(invField(r, ["invoice_id", "id"]) ?? i)}
        empty={{
          title: tr("No invoices yet"),
          hint: tr("Create a draft to get started."),
        }}
      />

      <InvoiceDraftForm
        open={draftOpen}
        onClose={() => setDraftOpen(false)}
        onCreated={reload}
      />
      <InvoiceSubmitForm
        invoice={submitTarget}
        onClose={() => setSubmitTarget(null)}
        onSubmitted={reload}
        onEdit={(id) => {
          setSubmitTarget(null);
          setEditId(id);
        }}
      />
      <InvoiceEditForm
        invoiceId={editId}
        onClose={() => setEditId(null)}
        onSaved={reload}
      />
    </section>
  );
}
