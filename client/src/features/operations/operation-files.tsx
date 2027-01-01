/**
 * Operations files — the list.
 *
 * PHASE 3, and this one is a CORRECTNESS fix, not a refactor (Addendum 3).
 *
 * The screen used to call `useList("/operations")` and filter the result in the
 * browser. The API's shared pagination helper clamps every list to 50 rows, so
 * on any tenant past its fiftieth file the search box was searching the fifty
 * most recent files and reporting "No operations files yet" for a file that
 * existed. Same shape as the Finance hub's defect, same fix: the search, the
 * status filter, the service-type filter and the paging all happen in SQL, and
 * the totals above the list come from `X-Total-Count` rather than `rows.length`.
 *
 * The list rule (FRONTEND_GUIDE §3.2): the row opens the file, everything that is
 * done to it is on its page, and what the list is narrowed to is in the address.
 *
 * The service-FAMILY chips are gone, and deliberately. They bucketed files by
 * substring-matching `service_key` against four hardcoded families ("SEA",
 * "AIR", "HINTERLAND", "WAREHOUSING") — a guess that could only ever be made
 * over the rows already loaded, and that silently filed anything else under
 * "OTHER". A service-type select is exact, server-side, and reflects the types
 * the tenant actually configured.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/app/auth/auth-context";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import { fileStatusLabel } from "@/features/masterdata/service-type-labels";
import { money0 } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useFocusRow } from "@/lib/use-focus-row";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { useList, useListPaged } from "@/lib/use-resource";
import { MilestoneCell } from "./components";
import { DossierWizard } from "./dossier-wizard";
import { OperationFile360Modal } from "./file-360";
import { originMissingLabel, routeLabel, serviceLabel, tone, transportRefLabel } from "./shared";
import { useFileMoneyAccess } from "./use-file-money-access";

const PAGE_SIZE = 25;
/** The totals, in the order a file lives them. The first one is every file. */
const STATUSES = ["", "OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"] as const;

/**
 * How many files match across the whole company, not how many are on the loaded
 * page: one row is asked for, and only its `X-Total-Count` is read. It follows
 * the search and the service, so the totals count what the reader narrowed to.
 */
function useStatusCount(filters: Record<string, string | undefined>, status: string) {
  return useListPaged<api.Dossier>("/operations", {
    ...filters,
    status: status || undefined,
    pageSize: 1,
  }).total;
}

export function OperationsFilesPage() {
  const can = useCan("MOD-29");
  const { user } = useAuth();
  const held = useFileMoneyAccess();
  // What the list is narrowed to stays in the address, so Back finds it as it was
  // left and an alert or a service type can link to it (`?late=1`,
  // `?service_type_id=`). Mine and Late are either, both or neither, beside
  // whatever status is chosen.
  const find = useListFilters(["status", "service_type_id", "mine", "late"]);
  const { status, service_type_id: serviceTypeId } = find.asked;
  const mine = find.asked.mine === "1";
  const late = find.asked.late === "1";
  // `?ref=` is what other screens write to search for a file by its reference.
  // Handed to the search box, where the reader can clear it.
  const [params, setParams] = useSearchParams();
  const linked = params.get("ref");
  React.useEffect(() => {
    if (linked === null) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("ref");
        if (linked && !next.get("q")) next.set("q", linked);
        return next;
      },
      { replace: true },
    );
  }, [linked, setParams]);
  const search = find.asked.q || linked || "";
  const [creating, setCreating] = React.useState(false);

  const { rows: serviceTypes } = useList<api.ServiceType>("/service-types");

  const isMine = { in_charge: user?.user_id };
  const isLate = { late: "true" };
  const asked = { q: search, service_type_id: serviceTypeId || undefined };
  const filters = { ...asked, ...(mine ? isMine : {}), ...(late ? isLate : {}) };
  const list = useRegister<api.Dossier>(
    "/operations",
    { ...filters, status: status || undefined },
    { opensBy: "-created_at", bringForward: false, pageInAddress: true, pageSize: PAGE_SIZE },
  );
  const counts: Record<(typeof STATUSES)[number], number | undefined> = {
    "": useStatusCount(filters, ""),
    OPEN: useStatusCount(filters, "OPEN"),
    IN_PROGRESS: useStatusCount(filters, "IN_PROGRESS"),
    COMPLETED: useStatusCount(filters, "COMPLETED"),
    CANCELLED: useStatusCount(filters, "CANCELLED"),
  };
  // Each says how many it would leave, with everything else as it is.
  const mineCount = useStatusCount({ ...filters, ...isMine }, status);
  const lateCount = useStatusCount({ ...filters, ...isLate }, status);
  // `?focus=<dossier_id>` scrolls the row into view and highlights it: from the
  // client 360's files, and from the back arrow.
  const { focusId } = useFocusRow(list.rows);

  // A desktop opens the file's own page, a phone opens a sheet over this list.
  const {
    openRecord: openFile,
    sheetId,
    sheetRecord: view,
    closeSheet: closeFile,
  } = useRecordOpener("/operations/files", list.rows, (d) => d.dossier_id);
  useTrailTitle(view ? tv("Operations File {{ref}}", { ref: view.ref }) : null);

  // A write refreshes the table AND every total: each count is its own request,
  // and reloading only the table left them one step behind (OUT-2).
  const refreshFiles = list.reload;

  const columns: Column<api.Dossier>[] = [
    {
      key: "ref",
      label: tr("Reference"),
      className: "whitespace-nowrap",
      // Who follows it, under its reference: there is no room for a column on a laptop.
      render: (r) => (
        <>
          <span className="num font-medium text-foreground">{r.ref}</span>
          {r.in_charge_name && (
            <span className="micro mt-0.5 block max-w-[11rem] truncate">
              <span className="sr-only">{tr("Person in Charge")}: </span>
              {r.in_charge_name}
            </span>
          )}
        </>
      ),
    },
    // Two lines when they need them, as the milestone always has: a long name or
    // route pushed the last columns off the edge of a laptop screen.
    {
      key: "client",
      label: tr("Client"),
      className: "sm:min-w-[8rem]",
      // The number the carrier and customs know it by, under its client (OPS-1).
      render: (r) => (
        <>
          {r.client_name}
          {r.bl_mawb?.trim() && (
            <span className="micro mt-0.5 block max-w-[14rem] truncate" title={r.bl_mawb}>
              {transportRefLabel(r.service_key)} {r.bl_mawb}
            </span>
          )}
        </>
      ),
    },
    {
      key: "service",
      label: tr("Service"),
      className: "whitespace-nowrap",
      render: (r) => (serviceLabel(r) ? <Pill tone="mute">{serviceLabel(r)}</Pill> : ""),
    },
    {
      key: "route",
      label: tr("Route"),
      className: "sm:min-w-[7rem]",
      render: (r) => (
        <span className="text-muted-foreground">
          {routeLabel(r) || "—"}
          {r.origin_missing && <span className="micro mt-0.5 block text-[rgb(var(--warn))]">{originMissingLabel(r.service_key)}</span>}
        </span>
      ),
    },
    { key: "milestone", label: tr("Milestone"), render: (r) => <MilestoneCell row={r} /> },
    ...(held.costing
      ? [
          {
            key: "costing",
            label: tr("Costing (XAF)"),
            className: "num whitespace-nowrap text-right",
            render: (r: api.Dossier) => money0(r.costing_total),
          },
        ]
      : []),
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={tone(r.status)}>{fileStatusLabel(r.status)}</Pill>,
    },
  ];

  const newFile = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New File")}</Button> : undefined;

  return (
    <ListPage<api.Dossier>
      eyebrow={<HubCrumb area="Operations" to="/operations" />}
      title={tr("Operations Files")}
      description={tr("One file per shipment or job: its route, milestones, costing, money and documents.")}
      action={newFile}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={status}
          onPick={(to) => find.set("status", to)}
          tiles={STATUSES.map((key) => ({
            value: key,
            label: key ? fileStatusLabel(key) : tr("All Files"),
            count: counts[key],
          }))}
        />
      }
      toolbar={
        <>
          <div className="chips">
            <button type="button" onClick={() => find.set("mine", "1")} aria-pressed={mine} className={`chip ${mine ? "on" : ""}`}>
              {tr("Mine")} <span className="ct num">{mineCount ?? 0}</span>
            </button>
            <button type="button" onClick={() => find.set("late", "1")} aria-pressed={late} className={`chip ${late ? "on" : ""}`}>
              {tr("Late")} <span className="ct num">{lateCount ?? 0}</span>
            </button>
          </div>
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <Select
              value={serviceTypeId}
              onChange={(e) => find.set("service_type_id", e.target.value)}
              aria-label={tr("Service Type")}
              className="w-full sm:max-w-[14rem]"
            >
              <option value="">{tr("All Service Types")}</option>
              {(serviceTypes || []).map((s) => (
                <option key={s.service_type_id} value={s.service_type_id}>
                  {localName(s.name_en, s.name_fr)}
                </option>
              ))}
            </Select>
            <SearchField
              {...find.search}
              label={tr("Search operations files")}
              placeholder={tr("Search by reference, client, BL, AWB or vessel…")}
              className="sm:max-w-sm"
            />
          </div>
        </>
      }
      {...list.table}
      columns={columns}
      rowKey={(r) => r.dossier_id}
      onRowClick={openFile}
      highlightRowKey={focusId}
      empty={{
        title: tr("No operations files yet"),
        hint: tr("Open a file to start moving a shipment."),
        action: newFile,
      }}
      filtered={find.narrowed || !!linked}
      emptyFiltered={{
        title: tr("No operations file matches"),
        action: (
          <Button variant="outline" icon={null} onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {/* Creating walks the three-step wizard, which opens a DRAFT so documents
          can be attached before the file is finished. */}
      {creating && (
        <DossierWizard
          onClose={() => setCreating(false)}
          onCreated={(file) => {
            refreshFiles();
            openFile(file);
          }}
        />
      )}
      {/* Phone only: a desktop `?focus=` was exchanged for the route above. */}
      {sheetId && <OperationFile360Modal key={sheetId} fileId={sheetId} refLabel={view?.ref} onClose={closeFile} onChanged={refreshFiles} />}
    </ListPage>
  );
}
