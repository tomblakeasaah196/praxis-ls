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
 * the counts on the chips come from `X-Total-Count` rather than `rows.length`.
 *
 * The service-FAMILY chips are gone, and deliberately. They bucketed files by
 * substring-matching `service_key` against four hardcoded families ("SEA",
 * "AIR", "HINTERLAND", "WAREHOUSING") — a guess that could only ever be made
 * over the rows already loaded, and that silently filed anything else under
 * "OTHER". A service-type select is exact, server-side, and reflects the types
 * the tenant actually configured.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { ListPage } from "@/components/list-page";
import type { Column } from "@/components/data-list";
import { Pill } from "@/components/ui/pill";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { useList, useListPaged, useRefreshList } from "@/lib/use-resource";
import { useFocusRow } from "@/lib/use-focus-row";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { useRecordOpener } from "@/lib/record-360";
import { useDebounced } from "@/lib/use-debounced";
import { money0 } from "@/lib/format";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";
import { DossierForm } from "./dossier-form";
import { DossierWizard } from "./dossier-wizard";
import { OperationFile360Modal } from "./file-360";
import { fileStatus, routeLabel, serviceLabel, tone } from "./shared";
import { readerName } from "@/lib/dict-label";
import { MilestoneCell } from "./components";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";

const PAGE_SIZE = 25;
/** Status chips, in lifecycle order. `null` is "all". */
const STATUS_CHIPS: { key: string; status?: string }[] = [
  { key: "ALL" },
  { key: "OPEN", status: "OPEN" },
  { key: "IN_PROGRESS", status: "IN_PROGRESS" },
  { key: "COMPLETED", status: "COMPLETED" },
];

export function OperationsFilesPage() {
  const can = useCan("MOD-29");
  // A status move asks for a different grant per target state. The map is the
  // one the route mounts, so only the moves this role may make are offered.
  const mayMove = useCanMove("MOD-29", transitionActions.operationsFileTransition);
  // `?ref=` seeds the search box with a file reference — the Control Tower's
  // live-shipment rows use it, and it stays the friendlier half of the pair now
  // that `?focus=<id>` opens the 360 outright. The user can clear or change it
  // like any other query.
  const [searchParams] = useSearchParams();
  const [q, setQ] = React.useState(() => searchParams.get("ref") || "");
  const [status, setStatus] = React.useState("ALL");
  // Seeded from the URL so a service type's 360 can link to "all its files".
  const [serviceTypeId, setServiceTypeId] = React.useState(
    () => searchParams.get("service_type_id") || "",
  );
  const [page, setPage] = React.useState(0);
  const [editing, setEditing] = React.useState<api.Dossier | "new" | null>(
    null,
  );
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  // Search hits the API now, so it is debounced.
  const search = useDebounced(q, 300);
  // A new filter must restart at page 1. Without this, filtering while on page 3
  // asks for offset 50 of a result set that may hold two rows, and the table
  // renders empty for a query that matched.
  React.useEffect(() => setPage(0), [search, status, serviceTypeId]);

  const { rows: serviceTypes } = useList<api.ServiceType>("/service-types");

  const filters = { q: search, service_type_id: serviceTypeId || undefined };
  const active = STATUS_CHIPS.find((c) => c.key === status) ?? STATUS_CHIPS[0];
  const list = useListPaged<api.Dossier>("/operations", {
    ...filters,
    status: active.status,
    page,
    pageSize: PAGE_SIZE,
  });
  // `?focus=<dossier_id>` scrolls the row into view and highlights it — from
  // the client 360's files drill-in, and now from the back arrow too.
  // Operations also honours the friendlier `?ref=<ref>` (seeded into the search
  // box above); this is the path for links that only had the uuid at hand.
  const { focusId } = useFocusRow(list.rows);

  /*
   * OPENING A FILE IS TWO DIFFERENT GESTURES — desktop navigates to the file's
   * own page, a phone opens the sheet over this list — and the branch, the
   * `?focus=` exchange and the redirects are the same on all three operations
   * 360s. They live in components/record-360.tsx so there is one copy.
   */
  const {
    openRecord: openFile,
    sheetRecord: view,
    closeSheet: closeFile,
    isDesktop,
  } = useRecordOpener("/operations/files", list.rows, (d) => d.dossier_id);

  // What the back tooltip and the hold-menu call this step. The route can only
  // ever say "Files"; this screen is the one thing that knows the reference.
  useTrailTitle(view ? tv("Operations File {{ref}}", { ref: view.ref }) : null);

  /**
   * Chip counts, honestly.
   *
   * Each is a one-row request read purely for its `X-Total-Count`, so a chip
   * says how many files match ACROSS THE TENANT rather than how many happen
   * to be on the loaded page. They share the search and service filters, so the
   * counts track what the user has narrowed to. Four ~200-byte responses,
   * deduplicated and cached by Query for 30s.
   */
  const countAll = useListPaged<api.Dossier>("/operations", {
    ...filters,
    pageSize: 1,
  });
  const countOpen = useListPaged<api.Dossier>("/operations", {
    ...filters,
    status: "OPEN",
    pageSize: 1,
  });
  const countProgress = useListPaged<api.Dossier>("/operations", {
    ...filters,
    status: "IN_PROGRESS",
    pageSize: 1,
  });
  const countDone = useListPaged<api.Dossier>("/operations", {
    ...filters,
    status: "COMPLETED",
    pageSize: 1,
  });
  // A write refreshes the table AND every chip: each count is its own request,
  // and reloading only the table left the chips one step behind (OUT-2).
  const refreshFiles = useRefreshList("/operations");
  const counts: Record<string, number> = {
    ALL: countAll.total,
    OPEN: countOpen.total,
    IN_PROGRESS: countProgress.total,
    COMPLETED: countDone.total,
  };

  const clientOf = (r: api.Dossier) => r.client_name || "";

  // try/finally with no catch swallowed every failure here — see
  // doc/PERMISSION_SWEEP_BACKLOG.md §C and lib/use-action.ts.
  async function advance(d: api.Dossier) {
    const next =
      d.status === "OPEN"
        ? "IN_PROGRESS"
        : d.status === "IN_PROGRESS"
          ? "COMPLETED"
          : null;
    if (!next) return;
    setBusyId(d.dossier_id);
    setActionError(null);
    try {
      await api.transitionDossier(d.dossier_id, next);
      refreshFiles();
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  const columns: Column<api.Dossier>[] = [
    {
      key: "ref",
      label: tr("Reference"),
      className: "whitespace-nowrap",
      render: (r) => (
        <span className="num font-medium text-foreground">{r.ref}</span>
      ),
    },
    {
      key: "client",
      label: tr("Client"),
      className: "whitespace-nowrap",
      render: (r) => clientOf(r),
    },
    {
      key: "service",
      label: tr("Service"),
      className: "whitespace-nowrap",
      render: (r) =>
        r.service_key || r.service_name_en ? (
          <Pill tone="mute">{serviceLabel(r)}</Pill>
        ) : null,
    },
    {
      key: "route",
      label: tr("Route"),
      className: "whitespace-nowrap",
      render: (r) => (
        <span className="text-muted-foreground">{routeLabel(r)}</span>
      ),
    },
    {
      key: "milestone",
      label: tr("Milestone"),
      render: (r) => <MilestoneCell row={r} />,
    },
    {
      key: "costing",
      label: tr("Costing · XAF"),
      className: "num whitespace-nowrap text-right",
      render: (r) => money0(r.costing_total),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={tone(r.status)}>{fileStatus(r.status)}</Pill>,
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div
          className="flex justify-end gap-2"
          onClick={(e) => e.stopPropagation()}
          role="presentation"
        >
          {can("edit") && (
            <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
              {tr("Edit")}
            </Button>
          )}
          {(r.status === "OPEN" || r.status === "IN_PROGRESS") &&
            mayMove(r.status === "OPEN" ? "IN_PROGRESS" : "COMPLETED") && (
            <Button
              size="sm"
              variant="outline"
              loading={busyId === r.dossier_id}
              onClick={() => advance(r)}
            >
              {r.status === "OPEN" ? trc("Start", "file") : tr("Complete")}
            </Button>
          )}
        </div>
      ),
    },
  ];

  const filtered = !!search || status !== "ALL" || !!serviceTypeId;

  return (
    <ListPage<api.Dossier>
      eyebrow={<HubCrumb area="Operations" to="/operations" />}
      title={tr("Operations Files")}
      description={tr("The operations file is the centre of gravity: route, milestones, costing, money and documents in one 360° view.")}
      action={can("create") && <Button onClick={() => setEditing("new")}>{tr("New File")}</Button>}
      tabs={<HubTabs />}
      toolbar={
        <>
          <div className="chips">
            {STATUS_CHIPS.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setStatus(c.key)}
                aria-pressed={status === c.key}
                className={`chip ${status === c.key ? "on" : ""}`}
              >
                {c.status ? fileStatus(c.status) : tr("All")} <span className="ct num">{counts[c.key] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <Select
              value={serviceTypeId}
              onChange={(e) => setServiceTypeId(e.target.value)}
              aria-label={tr("Service Type")}
              className="w-full max-w-[14rem]"
            >
              <option value="">{tr("All Service Types")}</option>
              {(serviceTypes || []).map((s) => (
                <option key={s.service_type_id} value={s.service_type_id}>
                  {readerName(s.name_en, s.name_fr)}
                </option>
              ))}
            </Select>
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label={tr("Search operations files")}
              placeholder={tr("Search by ref, client, transport doc, vessel…")}
              className="w-full max-w-xs"
            />
          </div>
        </>
      }
      columns={columns}
      rows={list.rows}
      error={list.error}
      loading={list.loading}
      rowKey={(r) => r.dossier_id}
      onRowClick={openFile}
      highlightRowKey={focusId}
      empty={{
        title: tr("No operations files yet"),
        hint: tr("Open a file to start moving a shipment: route, milestones, costing and invoicing all hang off it."),
        action: can("create") ? <Button onClick={() => setEditing("new")}>{tr("New File")}</Button> : undefined,
      }}
      filtered={filtered}
      emptyFiltered={{
        title: tr("No operations files match"),
        hint: tr("The search covers reference, client, transport document (BL, MAWB, waybill or CIM) and vessel across every file, not just this page."),
        action: (
          <Button
            variant="outline"
            icon={null}
            onClick={() => {
              setQ("");
              setStatus("ALL");
              setServiceTypeId("");
            }}
          >
            {tr("Clear Filters")}
          </Button>
        ),
      }}
      pagination={{
        page: list.page,
        pageSize: list.pageSize,
        total: list.total,
        onPageChange: setPage,
      }}
    >
      {actionError && <ErrorState message={actionError} />}
      {/* Creating walks the three-step wizard, which opens a DRAFT so documents
          can be attached before the file is finished. EDITING does not: somebody
          correcting an ETA should not be walked through three steps. */}
      {editing === "new" && (
        <DossierWizard
          onClose={() => setEditing(null)}
          onCreated={refreshFiles}
        />
      )}
      {editing !== null && editing !== "new" && (
        <DossierForm
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={refreshFiles}
        />
      )}
      {/* Phone only — a desktop `?focus=` was exchanged for the route above. */}
      {view && !isDesktop && (
        <OperationFile360Modal
          file={view}
          clientLabel={clientOf(view)}
          onClose={closeFile}
          onEdit={() => setEditing(view)}
          onChanged={refreshFiles}
        />
      )}
    </ListPage>
  );
}
