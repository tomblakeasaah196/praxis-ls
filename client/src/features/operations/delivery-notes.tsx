/**
 * Delivery notes: proof that goods reached the consignee, and who signed.
 *
 * The LIST. The form is `delivery-note-form.tsx`, the file-level progress panel
 * is `delivery-progress.tsx`, and the record's own 360 is
 * `delivery-note-360.tsx`: the list needs the 360 and the 360 needs the form, so
 * one file for all of them would be a cycle.
 *
 * The list rule (FRONTEND_GUIDE §3.2), as in `transit-orders.tsx`: the row opens
 * the note, View is on its page, and the search, the status and the page are the
 * database's and stay in the address.
 */
import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { dateFmt, num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { useResource } from "@/lib/use-resource";
import { DELIVERY_NOTES_PATH, DeliveryNote360Modal } from "./delivery-note-360";
import { DeliveryForm } from "./delivery-note-form";
import { PaperPills } from "./paper-approval";
import { paperTitle } from "./paper-words";

const PAGE_SIZE = 25;

export function DeliveryNotesPage() {
  const can = useCan("MOD-32");
  const find = useListFilters(["status"]);

  // `?focus=` is the record open over the list, so it stays where it is in it.
  const list = useRegister<api.DeliveryNote>(
    "/delivery-notes",
    find.asked,
    { opensBy: "-delivery_date", also: [{ by: "received_at", label: tr("Received On") }], bringForward: false, pageInAddress: true, pageSize: PAGE_SIZE },
  );
  const { data: counts, reload: reloadCounts } = useResource(() => api.deliveryNoteSummary(), []);
  const [creating, setCreating] = React.useState(false);

  // A desktop opens the note's own page, a phone opens a sheet over this list.
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(
    DELIVERY_NOTES_PATH,
    list.rows,
    (r) => r.delivery_note_id,
  );
  useTrailTitle(sheetRecord ? paperTitle("DELIVERY_NOTE", sheetRecord) : null);

  const refresh = () => {
    list.reload();
    reloadCounts();
  };

  const columns: Column<api.DeliveryNote>[] = [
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
    { key: "consignee", label: tr("Consignee"), render: (r) => r.consignee },
    { key: "address", label: tr("Delivery Address"), render: (r) => r.address },
    {
      key: "delivery_date",
      label: tr("Planned Date"),
      sort: "delivery_date",
      className: "whitespace-nowrap",
      render: (r) => (r.delivery_date ? dateFmt(r.delivery_date) : ""),
    },
    {
      key: "containers_delivered",
      label: tr("Containers Delivered"),
      className: "num whitespace-nowrap",
      render: (r) =>
        r.containers_delivered
          ? tv("{{n}} of {{total}}", { n: num(r.containers_delivered.delivered), total: num(r.containers_delivered.total) })
          : "",
    },
    {
      key: "received_by_name",
      label: tr("Received By"),
      render: (r) =>
        r.received_by_name ? (
          <>
            {r.received_by_name}
            {r.received_at && <span className="micro block text-muted-foreground">{dateFmt(r.received_at)}</span>}
          </>
        ) : (
          ""
        ),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => (
        <span className="flex flex-wrap gap-1">
          <PaperPills kind="DELIVERY_NOTE" paper={r} />
        </span>
      ),
    },
  ];

  const all = Object.values(counts || {}).reduce((sum, n) => sum + (n || 0), 0);
  const newNote = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Note")}</Button> : undefined;

  return (
    <ListPage<api.DeliveryNote>
      eyebrow={<HubCrumb area="Operations" to="/operations" />}
      title={tr("Delivery Notes")}
      description={tr("Proof that the goods reached the client, and who signed for them.")}
      action={newNote}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(status) => find.set("status", status)}
          tiles={[
            { value: "", label: tr("All Notes"), count: all },
            { value: "DRAFT", label: tr("Drafts"), count: counts?.DRAFT },
            { value: "ISSUED", label: tr("Out for Delivery"), count: counts?.ISSUED },
            { value: "DELIVERED", label: tr("Delivered"), count: counts?.DELIVERED },
            { value: "CANCELLED", label: tr("Cancelled"), count: counts?.CANCELLED },
          ]}
        />
      }
      toolbar={
        <SearchField
          {...find.search}
          label={tr("Search delivery notes")}
          placeholder={tr("Search by number, file, client or receiver…")}
          className="sm:max-w-sm"
        />
      }
      {...list.table}
      columns={columns}
      rowKey={(r) => r.delivery_note_id}
      onRowClick={openRecord}
      empty={{
        title: tr("No delivery notes yet"),
        hint: tr("Create one from an operations file when its goods are ready to go out."),
        action: newNote,
      }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Delivery Notes"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {creating && (
        <DeliveryForm
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            refresh();
            // Its next step is on the note, not in this list.
            openRecord(saved);
          }}
        />
      )}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId && (
        <DeliveryNote360Modal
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
