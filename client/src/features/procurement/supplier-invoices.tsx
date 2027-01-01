/**
 * Payables: what suppliers have billed. The LIST (APP-51).
 *
 * A row opens the invoice on its own page (`supplier-invoice-360.tsx`), where
 * everything that can be done to it is done; one just entered opens there too.
 * The tiles say how many stand at each stage, and press to show only those.
 */
import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import { dateFmt, money } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { noOrderReason } from "./bill-order-reason";
import { billStatus, billTitle, PAYABLES_PATH } from "./bill-words";
import { tone } from "./shared";
import { SupplierInvoice360Modal } from "./supplier-invoice-360";
import { SupplierInvoiceForm } from "./supplier-invoice-form";

const PAGE_SIZE = 25;

/** Bills in the books and not finished paying: a draft is not a debt yet, a paid or reversed one no more. */
const isPayable = (i: api.SupplierInvoice) => i.status === "POSTED_LOCKED";

export function SupplierInvoicesPage() {
  const can = useCan("MOD-61");
  const find = useListFilters(["state"]);
  const [creating, setCreating] = React.useState(false);

  // `?focus=` is the invoice open over the list, so it stays where it is in it.
  const list = useRegister<api.SupplierInvoice>("/supplier-invoices", find.asked, { opensBy: "-invoice_date", bringForward: false, pageInAddress: true, pageSize: PAGE_SIZE });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(PAYABLES_PATH, list.rows, (r) => r.supplier_invoice_id);
  useTrailTitle(sheetRecord ? billTitle(sheetRecord) : null);

  const columns: Column<api.SupplierInvoice>[] = [
    {
      key: "ref",
      label: tr("Number"),
      render: (r) => (
        <span className="block">
          <span className="num font-medium text-foreground">{r.ref || tr("Draft")}</span>
          {r.supplier_ref ? <span className="micro block">{r.supplier_ref}</span> : null}
        </span>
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
            {r.supplier_name || ""}
            {on && <span className="micro block">{on}</span>}
          </>
        );
      },
    },
    { key: "invoice_date", label: tr("Date"), sort: "invoice_date", render: (r) => (r.invoice_date ? dateFmt(r.invoice_date) : "") },
    { key: "amount_ttc", label: tr("Total TTC"), className: "num text-right", render: (r) => money(r.draft_ttc ?? r.amount_ttc, r.currency || "XAF") },
    { key: "amount_paid", label: tr("Paid"), className: "num text-right", render: (r) => (Number(r.amount_paid) > 0 ? money(r.amount_paid, r.currency || "XAF") : "") },
    { key: "owed", label: tr("Still to Pay"), className: "num text-right", render: (r) => (isPayable(r) ? money(r.owed, r.currency || "XAF") : "") },
    { key: "due_on", label: tr("Due"), sort: "due_on", sortAs: "due", render: (r) => (r.due_on ? dateFmt(r.due_on) : "") },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => {
        const status = billStatus(r.status, r.approval?.waiting);
        return (
          <>
            <Pill tone={tone(status)}>{statusWords(status)}</Pill>
            {r.approval?.refused_because && (
              <span className="micro mt-1 block max-w-60 whitespace-normal">{tv("Sent back: {{reason}}", { reason: r.approval.refused_because })}</span>
            )}
          </>
        );
      },
    },
  ];

  const newInvoice = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Invoice")}</Button> : undefined;

  return (
    <ListPage<api.SupplierInvoice>
      eyebrow={<HubCrumb area="Payments" to="/payments" />}
      title={tr("Payables")}
      description={tr("What suppliers have billed you: enter it, post it, then request the payment.")}
      action={newInvoice}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.state}
          onPick={(state) => find.set("state", state)}
          tiles={[
            { value: "", label: trc("All Invoices", "payables"), count: list.figure("all") },
            { value: "DRAFT", label: tr("Drafts"), count: list.figure("draft") },
            { value: "WAITING", label: tr("To Approve"), count: list.figure("waiting") },
            { value: "UNPAID", label: trc("Not Paid", "invoices"), count: list.figure("unpaid") },
            { value: "PAID", label: trc("Paid", "invoices"), count: list.figure("paid") },
          ]}
        >
          <KpiTile label={tr("Still to Pay")} value={money(list.figure("owed"))} />
        </StateTiles>
      }
      toolbar={
        <SearchField {...find.search} label={tr("Search supplier invoices")} placeholder={tr("Search by number, supplier or order…")} className="sm:max-w-sm" />
      }
      {...list.table}
      columns={columns}
      rowKey={(r) => r.supplier_invoice_id}
      onRowClick={openRecord}
      empty={{ title: tr("No supplier invoices"), hint: tr("Enter one as soon as a supplier bills you."), action: newInvoice }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Supplier Invoices"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {creating ? (
        <SupplierInvoiceForm
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            list.reload();
            openRecord(saved);
          }}
        />
      ) : null}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId ? <SupplierInvoice360Modal key={sheetId} id={sheetId} row={sheetRecord} onClose={closeSheet} onChanged={list.reload} /> : null}
    </ListPage>
  );
}
