/**
 * Invoices: what clients are billed. The LIST (APP-51).
 *
 * A row opens the invoice on its own page (`invoice-360.tsx`), where everything
 * that can be done to it is done, its supporting bills included; one just begun
 * opens there too. The tiles say how many stand at each stage, and press to show
 * only those.
 */
import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import type { InvoiceRow } from "@/lib/finance-api";
import { dateFmt, money, todayISO } from "@/lib/format";
import { tr, trc } from "@/lib/i18n";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { Invoice360Modal } from "./invoice-360";
import { InvoiceDraftForm } from "./invoice-forms";
import { InvoiceViews } from "./invoice-view-switch";
import { invoicePill, INVOICES_PATH, invoiceTitle } from "./invoice-words";

const PAGE_SIZE = 25;

const isLate = (r: InvoiceRow) => Number(r.owed) > 0 && !!r.payment_due_on && r.payment_due_on < todayISO();

const COLUMNS = (): Column<InvoiceRow>[] => [
  { key: "ref", label: tr("Number"), render: (r) => <span className="num font-medium text-foreground">{r.doc_number || tr("Draft")}</span> },
  {
    key: "client",
    label: tr("Client"),
    render: (r) => (
      <>
        {r.client_name || ""}
        {r.dossier_ref ? <span className="micro block">{r.dossier_ref}</span> : null}
      </>
    ),
  },
  {
    key: "date",
    label: tr("Date"),
    sort: "invoice_date",
    // A draft is dated when it is submitted: until then, the day it was saved.
    render: (r) => (
      <>
        {dateFmt(r.invoice_date)}
        {r.status === "DRAFT" && !r.issued_on ? <span className="micro block">{tr("draft saved")}</span> : null}
      </>
    ),
  },
  {
    key: "total",
    label: tr("Total TTC"),
    className: "num text-right",
    // A draft has no VAT yet, so it has no total: its lines' amount is shown, and says so.
    render: (r) =>
      r.lines_ht !== null && r.lines_ht !== undefined ? (
        <>
          {money(r.lines_ht)}
          <span className="micro block">{tr("before VAT")}</span>
        </>
      ) : (
        money(r.total_ttc)
      ),
  },
  { key: "owed", label: tr("Still to Pay"), className: "num text-right", render: (r) => (r.owed === null || r.owed === undefined ? "" : money(r.owed)) },
  { key: "due", label: tr("Due"), sort: "payment_due_on", sortAs: "due", render: (r) => (r.payment_due_on ? dateFmt(r.payment_due_on) : "") },
  {
    key: "status",
    label: tr("Status"),
    render: (r) => {
      const { tone, word } = invoicePill(r);
      return (
        <span className="flex flex-wrap gap-1">
          <Pill tone={tone}>{word}</Pill>
          {isLate(r) ? <Pill tone="bad">{trc("Overdue", "invoice")}</Pill> : null}
        </span>
      );
    },
  },
];

export function InvoicesPage() {
  const can = useCan("MOD-51");
  const find = useListFilters(["state"]);
  const [creating, setCreating] = React.useState(false);

  // `?focus=` is the invoice open over the list, so it stays where it is in it.
  const list = useRegister<InvoiceRow>("/final-invoices", find.asked, { opensBy: "-invoice_date", bringForward: false, pageInAddress: true, pageSize: PAGE_SIZE });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener<{ invoice_id: string }>(INVOICES_PATH, list.rows, (r) => r.invoice_id);
  const row = list.rows?.find((r) => r.invoice_id === sheetRecord?.invoice_id) ?? null;
  useTrailTitle(row ? invoiceTitle(row) : null);

  const newInvoice = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Invoice")}</Button> : undefined;

  return (
    <ListPage<InvoiceRow>
      eyebrow={<HubCrumb area="Billing" to="/billing" />}
      title={tr("Invoices")}
      description={[
        tr("Final invoices. Once approved, each one is numbered and posted, and the advances paid on its file are deducted."),
        tr("Billed is what was posted, less the credit notes."),
      ].join(" ")}
      action={newInvoice}
      tabs={
        <>
          <HubTabs />
          <InvoiceViews />
        </>
      }
      kpis={
        <StateTiles
          value={find.asked.state}
          onPick={(state) => find.set("state", state)}
          tiles={[
            { value: "", label: tr("All Invoices"), count: list.figure("all") },
            { value: "DRAFT", label: tr("Drafts"), count: list.figure("draft") },
            { value: "WAITING", label: tr("To Approve"), count: list.figure("waiting") },
            { value: "UNPAID", label: trc("Not Paid", "invoices"), count: list.figure("unpaid") },
            { value: "PAID", label: trc("Paid", "invoices"), count: list.figure("paid") },
          ]}
        >
          <KpiTile label={tr("Billed (TTC)")} value={money(list.figure("billed"))} />
        </StateTiles>
      }
      toolbar={<SearchField {...find.search} label={tr("Search invoices")} placeholder={tr("Search by number, client or file…")} className="sm:max-w-sm" />}
      {...list.table}
      columns={COLUMNS()}
      rowKey={(r) => r.invoice_id}
      onRowClick={openRecord}
      empty={{ title: tr("No invoices yet"), hint: tr("Begin one when a file is ready to be billed."), action: newInvoice }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Invoices"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      <InvoiceDraftForm
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(saved) => {
          list.reload();
          openRecord(saved);
        }}
      />
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId ? <Invoice360Modal key={sheetId} id={sheetId} row={row} onClose={closeSheet} onChanged={list.reload} /> : null}
    </ListPage>
  );
}
