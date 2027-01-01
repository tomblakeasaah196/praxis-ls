/**
 * Outbound: the orders that leave the warehouse. The row opens the order on its
 * own page (`outbound-360.tsx`), where it is picked, packed and dispatched
 * (APP-51, owner 31/12/2026).
 */
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import type { Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { RecordSheet } from "@/components/record-sheet";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { useRegister } from "@/lib/use-register";
import { useListFilters } from "@/lib/use-list-filters";
import { useRecordOpener } from "@/lib/record-360";
import { dateFmt, enumLabel, num } from "@/lib/format";
import * as api from "@/lib/wms-api";
import { reportActionError } from "@/lib/action-error";
import { useCan } from "@/lib/route-access";
import { Outbound360 } from "./outbound-360";
import { OUTBOUND_LIST, OUTBOUND_TONE, outboundTitle } from "./outbound-words";

export function OutboundPage() {
  const can = useCan("MOD-36");
  const find = useListFilters(["status"]);
  const orders = useRegister<api.OutboundOrder>(api.OUTBOUND_PATH, find.asked, { opensBy: "-created_at", bringForward: false, pageInAddress: true });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(OUTBOUND_LIST, orders.rows, (o) => o.outbound_order_id);
  const [creating, setCreating] = React.useState(false);

  async function newOrder() {
    setCreating(true);
    try {
      const order = await api.createOutbound();
      orders.reload();
      openRecord(order);
    } catch (e) {
      reportActionError(e);
    } finally {
      setCreating(false);
    }
  }

  const cols: Column<api.OutboundOrder>[] = [
    {
      key: "number",
      label: trc("Order", "warehouse"),
      render: (o) => <span className={o.doc_number ? "num whitespace-nowrap font-medium text-foreground" : "text-muted-foreground"}>{outboundTitle(o)}</span>,
    },
    { key: "client", label: tr("Client"), render: (o) => o.client_name || "" },
    { key: "file", label: tr("File"), render: (o) => <span className="num text-muted-foreground">{o.dossier_ref || ""}</span> },
    { key: "lines", label: tr("Lines"), className: "text-right", render: (o) => <span className="num">{num(o.line_count || 0)}</span> },
    { key: "status", label: tr("Status"), render: (o) => <Pill tone={OUTBOUND_TONE[o.status] || "mute"}>{enumLabel(o.status)}</Pill> },
    { key: "created", label: tr("Created"), sort: "created_at", render: (o) => <span className="num">{dateFmt(o.created_at)}</span> },
    {
      key: "dispatched",
      label: tr("Dispatched"),
      sort: "dispatched_at",
      render: (o) => (o.dispatched_at ? <span className="num">{dateFmt(o.dispatched_at)}</span> : ""),
    },
  ];

  return (
    <ListPage<api.OutboundOrder>
      eyebrow={<HubCrumb area="Warehouse" to="/wms" />}
      title={tr("Outbound")}
      description={tr("Pick, pack and dispatch the orders that leave the warehouse.")}
      action={
        can("create") && (
          <Button onClick={() => void newOrder()} loading={creating}>
            {tr("New Order")}
          </Button>
        )
      }
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(state) => find.set("status", state)}
          tiles={[
            { value: "", label: trc("Orders", "warehouse"), count: orders.figure("all") },
            { value: "CREATED", label: enumLabel("CREATED"), count: orders.figure("created") },
            { value: "PICKING", label: enumLabel("PICKING"), count: orders.figure("picking"), tone: "info" },
            { value: "PACKED", label: enumLabel("PACKED"), count: orders.figure("packed"), tone: "warn" },
            { value: "DISPATCHED", label: enumLabel("DISPATCHED"), count: orders.figure("dispatched"), tone: "ok" },
            { value: "CANCELLED", label: enumLabel("CANCELLED"), count: orders.figure("cancelled"), tone: "bad" },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search outbound orders")} placeholder={tr("Search by number, client, file or goods…")} className="sm:max-w-sm" />}
      {...orders.table}
      columns={cols}
      rowKey={(o) => o.outbound_order_id}
      onRowClick={openRecord}
      empty={{ title: tr("No outbound orders"), hint: tr("Create an order to start picking.") }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Outbound Orders"),
        action: <Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button>,
      }}
    >
      {sheetId ? (
        <RecordSheet title={sheetRecord ? outboundTitle(sheetRecord) : tr("Outbound Order")} onClose={closeSheet}>
          {(named) => <Outbound360 id={sheetId} variant="modal" onNamed={named} onChanged={orders.reload} />}
        </RecordSheet>
      ) : null}
    </ListPage>
  );
}

export default OutboundPage;
