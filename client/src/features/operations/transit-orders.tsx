/**
 * Transit orders: the client's written authorisation to declare their cargo.
 *
 * The LIST. The form is `transit-order-form.tsx` and the record's own 360 is
 * `transit-order-360.tsx`: the list needs the 360 and the 360 needs the form, so
 * one file for all of them would be a cycle.
 *
 * The tiles are the road an order travels, and each narrows the list. Search,
 * the status and the pages are all the database's: filtering one loaded page in
 * the browser reads "3 lodged" on a tenant with four hundred orders.
 */
import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { DocButton } from "@/components/doc-button";
import { ListPage } from "@/components/list-page";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { money, num } from "@/lib/format";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useDebounced } from "@/lib/use-debounced";
import { useListPaged, useRefreshList, useResource } from "@/lib/use-resource";
import { PaperPills } from "./paper-approval";
import { directionLabel, paperWord } from "./paper-words";
import { TRANSIT_ORDERS_PATH, TransitOrder360Modal } from "./transit-order-360";
import { TransitForm } from "./transit-order-form";

const PAGE_SIZE = 25;

export function TransitOrdersPage() {
  const can = useCan("MOD-30");
  const [status, setStatus] = React.useState("");
  const [q, setQ] = React.useState("");
  const [page, setPage] = React.useState(0);
  const search = useDebounced(q, 300);
  // Page 3 of the last search is usually past the end of this one.
  React.useEffect(() => setPage(0), [search, status]);

  const list = useListPaged<api.TransitOrder>("/transit-orders", { q: search, status, page, pageSize: PAGE_SIZE });
  const { data: counts, reload: reloadCounts } = useResource(() => api.transitOrderSummary(), []);
  const [creating, setCreating] = React.useState(false);

  // A desktop opens the order's own page, a phone opens a sheet over this list.
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(
    TRANSIT_ORDERS_PATH,
    list.rows,
    (r) => r.transit_order_id,
  );
  useTrailTitle(sheetRecord ? sheetRecord.ref || paperWord("TRANSIT_ORDER", "draftTitle") : null);

  // Every page and every search of it, not only the one on screen.
  const refreshList = useRefreshList("/transit-orders");
  const refresh = () => {
    refreshList();
    reloadCounts();
  };

  const columns: Column<api.TransitOrder>[] = [
    {
      key: "ref",
      label: tr("Number"),
      className: "whitespace-nowrap",
      render: (r) =>
        r.ref ? (
          <span className="num font-medium text-foreground">{r.ref}</span>
        ) : (
          <span className="text-muted-foreground">{tr("No number yet")}</span>
        ),
    },
    { key: "dossier_ref", label: tr("File"), className: "num whitespace-nowrap", render: (r) => r.dossier_ref },
    { key: "client_name", label: tr("Client"), render: (r) => r.client_name },
    {
      key: "customs_regime",
      label: tr("Customs Regime"),
      render: (r) => r.customs_regime || r.customs_regime_other,
    },
    { key: "service_direction", label: tr("Direction"), render: (r) => directionLabel(r.service_direction) },
    {
      key: "declared_value",
      label: tr("Declared Value"),
      className: "num whitespace-nowrap text-right",
      render: (r) => (r.declared_value == null ? "" : money(r.declared_value, r.declared_currency)),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => (
        <span className="flex flex-wrap gap-1">
          <PaperPills kind="TRANSIT_ORDER" paper={r} />
        </span>
      ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end">
          <DocButton
            docType="TRANSIT_ORDER"
            id={r.transit_order_id}
            title={r.ref || paperWord("TRANSIT_ORDER", "draftTitle")}
            label={tr("View")}
          />
        </div>
      ),
    },
  ];

  const tile = (label: string, value: number | undefined, key: string) => (
    <KpiTile
      label={label}
      value={num(value ?? 0)}
      active={status === key}
      ariaLabel={label}
      onClick={() => setStatus(status === key ? "" : key)}
    />
  );
  const newOrder = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Order")}</Button> : undefined;

  return (
    <ListPage<api.TransitOrder>
      eyebrow={<HubCrumb area="Operations" to="/operations" />}
      title={tr("Transit Orders")}
      description={tr("The client's written authorisation to declare their cargo.")}
      action={newOrder}
      tabs={<HubTabs />}
      kpis={
        <KpiRow>
          {tile(tr("All Orders"), counts?.TOTAL, "")}
          {tile(tr("Drafts"), counts?.DRAFT, "DRAFT")}
          {tile(tr("Awaiting Signature"), counts?.ISSUED, "ISSUED")}
          {tile(tr("Ready to Lodge"), counts?.SIGNED, "SIGNED")}
          {tile(tr("Lodged"), counts?.LODGED, "LODGED")}
        </KpiRow>
      }
      toolbar={
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label={tr("Search transit orders")}
          placeholder={tr("Search by number, file, client or declaration…")}
          className="w-full sm:max-w-sm"
        />
      }
      columns={columns}
      rows={list.rows}
      error={list.error}
      loading={list.loading}
      rowKey={(r) => r.transit_order_id}
      onRowClick={openRecord}
      empty={{
        title: tr("No transit orders yet"),
        hint: tr("Create one from an operations file when its cargo has to be declared."),
        action: newOrder,
      }}
      filtered={!!search || !!status}
      emptyFiltered={{
        title: tr("No Matching Transit Orders"),
        action: (
          <Button
            variant="outline"
            onClick={() => {
              setQ("");
              setStatus("");
            }}
          >
            {tr("Clear Filters")}
          </Button>
        ),
      }}
      pagination={{ page: list.page, pageSize: list.pageSize, total: list.total, onPageChange: setPage }}
    >
      {creating && (
        <TransitForm
          row={null}
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            refresh();
            // Its next step is on the order, not in this list.
            openRecord(saved);
          }}
        />
      )}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId && (
        <TransitOrder360Modal
          key={sheetId}
          id={sheetId}
          row={sheetRecord}
          onClose={closeSheet}
          onChanged={refresh}
        />
      )}
    </ListPage>
  );
}
