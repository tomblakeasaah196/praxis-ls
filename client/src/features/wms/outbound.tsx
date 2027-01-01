/**
 * Outbound: the orders that leave the warehouse. The row opens the order on its
 * own page (`outbound-360.tsx`), where it is picked, packed and dispatched
 * (APP-51, owner 31/12/2026).
 */
import { pageShell } from "@/lib/layout";
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { RecordSheet } from "@/components/record-sheet";
import { RegisterSearch } from "@/components/register-search";
import { StatusTotals } from "@/components/status-totals";
import { useRegister } from "@/lib/use-register";
import { useNarrowed } from "@/lib/use-narrowed";
import { useRecordOpener } from "@/lib/record-360";
import { dateFmt, enumLabel, num } from "@/lib/format";
import * as api from "@/lib/wms-api";
import { reportActionError } from "@/lib/action-error";
import { useCan } from "@/lib/route-access";
import { Outbound360 } from "./outbound-360";
import { OUTBOUND_LIST, OUTBOUND_TONE, outboundRef, outboundTitle } from "./outbound-words";

export function OutboundPage() {
  const can = useCan("MOD-36");
  const by = useNarrowed();
  const orders = useRegister<api.OutboundOrder>(api.OUTBOUND_PATH, { q: by.q, status: by.status }, { opensBy: "-created_at" });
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
    { key: "id", label: trc("Order", "warehouse"), render: (o) => <span className="num font-medium text-foreground">{outboundRef(o)}</span> },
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
    <section className={pageShell.wide}>
      <PageHeader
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
      />
      <HubTabs />
      <StatusTotals
        of={orders}
        value={by.status}
        onChange={by.setStatus}
        totals={[
          ["", trc("Orders", "warehouse")],
          ["CREATED", enumLabel("CREATED")],
          ["PICKING", enumLabel("PICKING"), "info"],
          ["PACKED", enumLabel("PACKED"), "warn"],
          ["DISPATCHED", enumLabel("DISPATCHED"), "ok"],
          ["CANCELLED", enumLabel("CANCELLED"), "bad"],
        ]}
      />
      <RegisterSearch by={by} label={tr("Search outbound orders")} />
      <DataList
        {...orders.table}
        columns={cols}
        rowKey={(o) => o.outbound_order_id}
        onRowClick={openRecord}
        empty={
          by.on
            ? { title: tr("No outbound order matches that") }
            : { title: tr("No outbound orders"), hint: tr("Create an order to start picking.") }
        }
      />
      {sheetId ? (
        <RecordSheet title={sheetRecord ? outboundTitle(sheetRecord) : tr("Outbound Order")} onClose={closeSheet}>
          {(named) => <Outbound360 id={sheetId} variant="modal" onNamed={named} onChanged={orders.reload} />}
        </RecordSheet>
      ) : null}
    </section>
  );
}

export default OutboundPage;
