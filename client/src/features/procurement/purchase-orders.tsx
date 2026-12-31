/**
 * Purchase orders: what was ordered from a supplier. The LIST (APP-51).
 *
 * A row opens the order on its own page (`purchase-order-360.tsx`), where
 * everything that can be done to it is done. A new order opens there too: its
 * next step is on it, not in this list. The tiles say how many stand at each
 * stage, and press to show only those.
 *
 * Each row says what was requested, paid and is left (BIL-08), what arrived
 * (BIL-13), and which purchase request it comes from.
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
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { categoryName, noRequestReason, orderTitle, PURCHASE_ORDERS_PATH } from "./order-words";
import { OrderPills, PurchaseOrder360Modal } from "./purchase-order-360";
import { PurchaseOrderForm } from "./purchase-order-form";

const PAGE_SIZE = 25;

export function PurchaseOrdersPage() {
  const can = useCan("MOD-60");
  const find = useListFilters(["status"]);
  const [creating, setCreating] = React.useState(false);

  // `?focus=` is the order open over the list, so it stays where it is in it.
  const list = useRegister<api.PurchaseOrder>("/purchase-orders", find.asked, { opensBy: "-created_at", bringForward: false, pageInAddress: true, pageSize: PAGE_SIZE });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(PURCHASE_ORDERS_PATH, list.rows, (r) => r.po_id);
  useTrailTitle(sheetRecord ? orderTitle(sheetRecord) : null);
  const unpriced = list.figure("unpriced");

  const amount = (r: api.PurchaseOrder, value?: number | null) => (value == null ? "" : money(value, r.currency || "XAF"));
  const columns: Column<api.PurchaseOrder>[] = [
    {
      key: "ref",
      label: tr("Number"),
      render: (r) => (
        <span className="block">
          {r.ref ? <span className="num font-medium text-foreground">{r.ref}</span> : <span className="text-muted-foreground">{tr("No number yet")}</span>}
          {r.request_ref || r.no_request_reason ? (
            <span className="micro block">
              {r.request_ref ?? tv("No request: {{reason}}", { reason: noRequestReason(r.no_request_reason, r.no_request_note) })}
            </span>
          ) : null}
        </span>
      ),
    },
    { key: "supplier_id", label: tr("Supplier"), render: (r) => r.supplier_name || "" },
    { key: "expense_category", label: tr("Category"), render: (r) => (r.expense_category ? <Pill tone="mute">{categoryName(r.expense_category)}</Pill> : "") },
    { key: "total_ttc", label: tr("Total"), className: "num text-right", render: (r) => amount(r, r.total_ttc) },
    { key: "net_payable", label: tr("Net Payable"), className: "num text-right", render: (r) => amount(r, r.net_payable) },
    ...(
      [
        ["requested", tr("Requested")],
        ["paid", tr("Paid")],
        ["left", tr("Left to Pay")],
      ] as const
    ).map(
      ([key, label]): Column<api.PurchaseOrder> => ({
        key,
        label,
        className: "num text-right",
        render: (r) => (r.money && r.money[key] > 0 ? amount(r, r.money[key]) : ""),
      }),
    ),
    { key: "due_on", label: tr("Due"), sort: "due_on", sortAs: "due", render: (r) => (r.due_on ? dateFmt(r.due_on) : "") },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => (
        <span className="flex flex-wrap items-center gap-1">
          <OrderPills po={r} />
          {r.closed_reason ? <span className="micro block">{r.closed_reason}</span> : null}
        </span>
      ),
    },
  ];

  const newOrder = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Order")}</Button> : undefined;

  return (
    <ListPage<api.PurchaseOrder>
      eyebrow={<HubCrumb area="Procurement" to="/procurement" />}
      title={tr("Purchase Orders")}
      description={tr("What was ordered from suppliers.")}
      action={newOrder}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(status) => find.set("status", status)}
          tiles={[
            { value: "", label: trc("All Orders", "purchase"), count: list.figure("all") },
            { value: "DRAFT", label: tr("Drafts"), count: list.figure("draft") },
            { value: "ISSUED_LOCKED", label: tr("To Approve"), count: list.figure("issued_locked") },
            { value: "APPROVED_LOCKED", label: trc("Approved", "orders"), count: list.figure("approved_locked") },
            { value: "UNLOCK_REQUESTED", label: tr("Unlock Requests"), count: list.figure("unlock_requested") },
          ]}
        >
          <KpiTile
            label={tr("Spend")}
            value={money(list.figure("spend"))}
            hint={
              unpriced
                ? tv("{{n}} document(s) in {{currencies}} have no exchange rate to {{base}} for their date.", {
                    n: unpriced,
                    currencies: ((list.figures?.unpriced_in as string[] | undefined) ?? []).join(", "),
                    base: "XAF",
                  })
                : undefined
            }
          />
        </StateTiles>
      }
      toolbar={
        <SearchField {...find.search} label={tr("Search purchase orders")} placeholder={tr("Search by order or supplier…")} className="sm:max-w-sm" />
      }
      {...list.table}
      columns={columns}
      rowKey={(r) => r.po_id}
      onRowClick={openRecord}
      empty={{ title: tr("No purchase orders"), hint: tr("Order goods or services from a supplier."), action: newOrder }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Purchase Orders"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {creating ? (
        <PurchaseOrderForm
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            list.reload();
            openRecord(saved);
          }}
        />
      ) : null}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId ? <PurchaseOrder360Modal key={sheetId} id={sheetId} row={sheetRecord} onClose={closeSheet} onChanged={list.reload} /> : null}
    </ListPage>
  );
}
