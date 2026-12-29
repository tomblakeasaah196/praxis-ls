/**
 * Procurement — goods-received notes: what actually arrived.
 *
 * Split out of `features/procurement/pages.tsx` in Phase 4 (audit F7).
 * 10720: a GRN now records the RECEIVED LINES (ordered / received / condition)
 * against the PO's items, so a partial delivery is a document, not a checkbox,
 * and the three-way match can compare quantities. Each row opens its native
 * GOODS_RECEIVED document page.
 */

import * as React from "react";
import { tr } from "@/lib/i18n";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { DocButton } from "@/components/doc-button";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { useList } from "@/lib/use-resource";
import { reportActionError } from "@/lib/action-error";
import { num, dateFmt } from "@/lib/format";
import * as api from "@/lib/procurement-api";
import { AccessLink } from "@/components/ui/access-link";
import { GoodsReceiptForm } from "./goods-receipt-form";
import { ReceiptDeliveryNoteDialog } from "./receipt-delivery-note";
import { map, shell } from "./shared";
import { useCan } from "@/lib/route-access";

export function GoodsReceivedPage() {
  const can = useCan("MOD-61");
  const { rows, error, loading, reload } = useList<api.Grn>("/goods-received");
  const { rows: pos } = useList<api.PurchaseOrder>("/purchase-orders");
  const [open, setOpen] = React.useState(false);
  const [linking, setLinking] = React.useState<api.Grn | null>(null);
  const poref = map(pos, "po_id", "ref");
  const columns: Column<api.Grn>[] = [
    {
      key: "ref",
      label: "Ref",
      render: (r) => (
        <span className="num font-medium text-foreground">
          {r.ref || r.grn_id.slice(0, 8)}
        </span>
      ),
    },
    {
      key: "po_id",
      label: "Purchase Order",
      render: (r) => (r.po_id ? poref[r.po_id] || r.po_id.slice(0, 8) : "—"),
    },
    { key: "supplier_invoice_ref", label: "Supplier Inv. Ref" },
    {
      key: "lines",
      label: "Lines",
      render: (r) =>
        (r as api.Grn & { line_count?: number }).line_count !== undefined
          ? num((r as api.Grn & { line_count?: number }).line_count)
          : "—",
    },
    {
      key: "created_at",
      label: "Received",
      render: (r) => dateFmt(r.received_on || r.created_at),
    },
    {
      key: "delivery_note",
      label: tr("Delivery Note"),
      render: (r) => (
        <span className="flex flex-wrap items-center gap-1">
          {r.delivery_note ? (
            <AccessLink
              whenDenied="text"
              className="num font-medium text-primary-ink underline underline-offset-2"
              to={`/operations/delivery-notes/${r.delivery_note.delivery_note_id}`}
            >
              {r.delivery_note.ref}
            </AccessLink>
          ) : null}
          {/* Opened again to be corrected since: the client signs it once more. */}
          {r.delivery_note && !r.delivery_note.accepted ? <Pill tone="warn">{tr("Not Signed")}</Pill> : null}
          {!r.wms_inbound_id && can("edit") ? (
            <Button size="sm" variant="ghost" onClick={() => setLinking(r)}>
              {r.delivery_note ? tr("Change") : tr("Add Delivery Note")}
            </Button>
          ) : null}
        </span>
      ),
    },
    {
      key: "wms_inbound_id",
      label: "Warehouse",
      render: (r) =>
        r.delivery_note ? (
          <Pill tone="mute">{tr("Delivered to the Client")}</Pill>
        ) : r.wms_inbound_id ? (
          <Pill tone="ok">Sent</Pill>
        ) : (
          <Pill tone="mute">Pending</Pill>
        ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end gap-1">
          <DocButton
            docType="GOODS_RECEIVED"
            id={r.grn_id}
            title={r.ref || `GRN ${r.grn_id.slice(0, 8)}`}
            label={tr("View")}
          />
          {!r.wms_inbound_id && !r.delivery_note && can("edit") && (
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await api.sendGrnToWarehouse(r.grn_id);
                  reload();
                } catch (e) {
                  reportActionError(e);
                }
              }}
            >
              Send to warehouse
            </Button>
          )}
        </div>
      ),
    },
  ];
  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Procurement" to="/procurement" />}
        title={tr("Goods Received")}
        description="Receipt notes (GRN) against purchase orders."
        action={can("create") && <Button onClick={() => setOpen(true)}>New GRN</Button>}
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label="Receipts" value={num((rows || []).length)} />
      </KpiRow>
      <DataList
        columns={columns}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.grn_id}
        empty={{
          title: "No goods received",
          hint: "Record receipt when a PO is delivered.",
        }}
      />
      {open && <GoodsReceiptForm onClose={() => setOpen(false)} onSaved={reload} />}
      {linking ? <ReceiptDeliveryNoteDialog grn={linking} onClose={() => setLinking(null)} onDone={reload} /> : null}
    </section>
  );
}
