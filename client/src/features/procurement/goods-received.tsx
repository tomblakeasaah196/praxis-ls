/**
 * Goods received: what arrived on the purchase orders. The LIST (APP-51).
 *
 * A row opens the receipt on its own page (`goods-receipt-360.tsx`), where
 * everything that can be done to it is done; one just recorded opens there too.
 * The tiles say where the goods went, and press to show only those.
 */
import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import { dateFmt, num } from "@/lib/format";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { GoodsReceipt360Modal } from "./goods-receipt-360";
import { GoodsReceiptForm } from "./goods-receipt-form";
import { GOODS_RECEIVED_PATH, goodsStanding, receiptTitle } from "./receipt-words";

const PAGE_SIZE = 25;

export function GoodsReceivedPage() {
  const can = useCan("MOD-61");
  const find = useListFilters(["state"]);
  const [recording, setRecording] = React.useState(false);

  // `?focus=` is the receipt open over the list, so it stays where it is in it.
  const list = useRegister<api.Grn>("/goods-received", find.asked, { opensBy: "-received_on", bringForward: false, pageInAddress: true, pageSize: PAGE_SIZE });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(GOODS_RECEIVED_PATH, list.rows, (r) => r.grn_id);
  useTrailTitle(sheetRecord ? receiptTitle(sheetRecord) : null);

  const columns: Column<api.Grn>[] = [
    { key: "ref", label: tr("Number"), render: (r) => <span className="num font-medium text-foreground">{receiptTitle(r)}</span> },
    {
      key: "po_id",
      label: tr("Purchase Order"),
      render: (r) => (
        <>
          <span className="num">{r.order_ref || ""}</span>
          {r.supplier_name ? <span className="micro block">{r.supplier_name}</span> : null}
        </>
      ),
    },
    { key: "supplier_invoice_ref", label: tr("Supplier's Invoice"), render: (r) => r.supplier_invoice_ref || "" },
    { key: "line_count", label: tr("Lines"), className: "num text-right", render: (r) => num(r.line_count ?? 0) },
    { key: "received_on", label: tr("Received On"), sort: "received_on", render: (r) => dateFmt(r.received_on || r.created_at) },
    {
      key: "delivery_note",
      label: tr("Delivery Note"),
      render: (r) =>
        r.delivery_note ? (
          <span className="flex flex-wrap items-center gap-1">
            <AccessLink
              whenDenied="text"
              className="num font-medium text-primary-ink underline underline-offset-2"
              to={`/operations/delivery-notes/${r.delivery_note.delivery_note_id}`}
            >
              {r.delivery_note.ref}
            </AccessLink>
            {/* Opened again to be corrected since: the client signs it once more. */}
            {r.delivery_note.accepted ? null : <Pill tone="warn">{tr("Not Signed")}</Pill>}
          </span>
        ) : (
          ""
        ),
    },
    {
      key: "goods",
      label: tr("Where the Goods Went"),
      render: (r) => {
        const goods = goodsStanding(r);
        return <Pill tone={goods.tone}>{goods.label}</Pill>;
      },
    },
  ];

  const record = can("create") ? <Button onClick={() => setRecording(true)}>{tr("Record Goods Received")}</Button> : undefined;

  return (
    <ListPage<api.Grn>
      eyebrow={<HubCrumb area="Procurement" to="/procurement" />}
      title={tr("Goods Received")}
      description={tr("What arrived on your purchase orders.")}
      action={record}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.state}
          onPick={(state) => find.set("state", state)}
          tiles={[
            { value: "", label: tr("All Receipts"), count: list.figure("all") },
            { value: "NOT_SENT", label: tr("Not Sent to the Warehouse"), count: list.figure("not_sent") },
            { value: "SENT", label: tr("Sent to the Warehouse"), count: list.figure("sent") },
            { value: "DELIVERED", label: tr("Delivered to the Client"), count: list.figure("delivered") },
          ]}
        />
      }
      toolbar={
        <SearchField {...find.search} label={tr("Search goods received")} placeholder={tr("Search by number, order or supplier…")} className="sm:max-w-sm" />
      }
      {...list.table}
      columns={columns}
      rowKey={(r) => r.grn_id}
      onRowClick={openRecord}
      empty={{ title: tr("No goods received"), hint: tr("Record what arrives on a purchase order."), action: record }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Goods Received"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {recording ? (
        <GoodsReceiptForm
          onClose={() => setRecording(false)}
          onSaved={(saved) => {
            list.reload();
            openRecord(saved);
          }}
        />
      ) : null}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId ? <GoodsReceipt360Modal key={sheetId} id={sheetId} row={sheetRecord} onClose={closeSheet} onChanged={list.reload} /> : null}
    </ListPage>
  );
}
