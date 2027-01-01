/**
 * Smart Receivables (MOD-52), the Ageing view of Billing › Invoices: what clients
 * still owe by how late it is, the reminders (./payment-reminders), and the LIST
 * of the payments received (APP-51).
 *
 * A row opens the receipt on its own page (`receipt-360.tsx`), where it is posted
 * and used on an invoice; one just recorded opens there too.
 */
import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import { PaymentProofQueue } from "@/features/portal/client-portal-staff";
import * as api from "@/lib/finance-api";
import { dateFmt, money } from "@/lib/format";
import { tr, trc } from "@/lib/i18n";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { useResource } from "@/lib/use-resource";
import { InvoiceViews } from "./invoice-view-switch";
import { PaymentReminders } from "./payment-reminders";
import { Receipt360Modal } from "./receipt-360";
import { ReceiptForm } from "./receipt-forms";
import { methodName, receiptPill, RECEIPTS_PATH, receiptTitle } from "./receipt-words";

const COLUMNS = (): Column<api.Receipt>[] => [
  { key: "doc_number", label: tr("Number"), render: (r) => <span className="num font-medium text-foreground">{r.doc_number || tr("Draft")}</span> },
  { key: "received_on", label: tr("Received On"), sort: "received_on", render: (r) => <span className="num">{dateFmt(r.received_on)}</span> },
  { key: "client_id", label: tr("Client"), render: (r) => r.client_name || "" },
  { key: "method", label: trc("Method", "payment"), render: (r) => <Pill tone="mute">{methodName(r.method)}</Pill> },
  { key: "amount", label: tr("Amount"), className: "num text-right", render: (r) => money(r.amount) },
  {
    key: "left_to_use",
    label: tr("Left to Use"),
    className: "num text-right",
    // Nothing to use before it is posted, then what no invoice took.
    render: (r) => (r.status === "POSTED_LOCKED" ? money(r.left_to_use) : ""),
  },
  {
    key: "status",
    label: tr("Status"),
    render: (r) => {
      const { tone, word } = receiptPill(r.status);
      return <Pill tone={tone}>{word}</Pill>;
    },
  },
];

export function ReceivablesPage() {
  const can = useCan("MOD-52");
  const find = useListFilters(["status"]);
  // `?focus=` is the receipt open over the list, so it stays where it is in it.
  const receipts = useRegister<api.Receipt>("/receivables", find.asked, { opensBy: "-received_on", bringForward: false, pageInAddress: true, pageSize: 25 });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(RECEIPTS_PATH, receipts.rows, (r) => r.receipt_id);
  useTrailTitle(sheetRecord ? receiptTitle(sheetRecord) : null);
  const ageing = useResource(() => api.getAgeing(), []);
  const dunning = useResource(() => api.getReminders(), []);
  const [creating, setCreating] = React.useState(false);
  const changed = () => {
    receipts.reload();
    ageing.reload();
    dunning.reload();
  };
  const a = ageing.data;
  const newReceipt = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Receipt")}</Button> : undefined;

  return (
    <ListPage<api.Receipt>
      eyebrow={<HubCrumb area="Billing" to="/billing" />}
      title={tr("Ageing")}
      description={tr("What clients still owe, how late it is, and the payments received.")}
      action={newReceipt}
      tabs={
        <>
          <HubTabs />
          <InvoiceViews />
        </>
      }
      kpis={
        <>
          <KpiRow stack>
            <KpiTile label={tr("Not Due Yet")} value={money(a?.current)} />
            <KpiTile label={tr("1 to 30 Days Late")} value={money(a?.d1_30)} />
            <KpiTile label={tr("31 to 60 Days Late")} value={money(a?.d31_60)} />
            <KpiTile label={tr("61 to 90 Days Late")} value={money(a?.d61_90)} />
            <KpiTile label={tr("Over 90 Days Late")} value={money(a?.d90_plus)} />
          </KpiRow>
          {/* Client-portal "I've paid" claims waiting for finance: absent when none. */}
          <PaymentProofQueue
            compact
            onChanged={() => {
              receipts.reload();
              ageing.reload();
            }}
          />
          <PaymentReminders plan={dunning.data} onChanged={dunning.reload} />
          <h2 className="mb-2 text-sm font-medium">{tr("Payments Received")}</h2>
          <StateTiles
            value={find.asked.status}
            onPick={(status) => find.set("status", status)}
            tiles={[
              { value: "", label: trc("All Receipts", "payments"), count: receipts.figure("all") },
              { value: "DRAFT", label: tr("To Post"), count: receipts.figure("draft") },
              { value: "POSTED_LOCKED", label: trc("Posted", "receipts"), count: receipts.figure("posted_locked") },
              { value: "REVERSED", label: trc("Reversed", "receipts"), count: receipts.figure("reversed") },
            ]}
          />
        </>
      }
      toolbar={<SearchField {...find.search} label={tr("Search receipts")} placeholder={tr("Search by number, client or account…")} className="sm:max-w-sm" />}
      {...receipts.table}
      columns={COLUMNS()}
      rowKey={(r) => r.receipt_id}
      onRowClick={openRecord}
      empty={{ title: tr("No receipts yet"), hint: tr("Record what a client paid to settle their invoices."), action: newReceipt }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Receipts"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {creating ? (
        <ReceiptForm
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            changed();
            openRecord(saved);
          }}
        />
      ) : null}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId ? <Receipt360Modal key={sheetId} id={sheetId} row={sheetRecord} onClose={closeSheet} onChanged={changed} /> : null}
    </ListPage>
  );
}
