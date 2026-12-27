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
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/app/auth/auth-context";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { PencilIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { Tooltip } from "@/components/ui/tooltip";
import { fileStatusLabel } from "@/features/masterdata/service-type-labels";
import { money0 } from "@/lib/format";
import { localName, tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useDebounced } from "@/lib/use-debounced";
import { useFocusRow } from "@/lib/use-focus-row";
import { errMsg, useList, useListPaged, useRefreshList } from "@/lib/use-resource";
import { MilestoneCell } from "./components";
import { DossierForm } from "./dossier-form";
import { DossierWizard } from "./dossier-wizard";
import { OperationFile360Modal } from "./file-360";
import { routeLabel, serviceLabel, tone, transportRefLabel } from "./shared";
import { useFileMoneyAccess } from "./use-file-money-access";
import { isClosed, isFinished, nextMove, useFileMoves } from "./use-file-moves";

const PAGE_SIZE = 25;
/** The chips, in the order a file lives them. The first one is every file. */
const STATUSES = ["ALL", "OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"] as const;
type StatusKey = (typeof STATUSES)[number];

/**
 * How many files match across the whole company, not how many are on the loaded
 * page: one row is asked for, and only its `X-Total-Count` is read. It follows
 * the search and the service, so the chips count what the reader narrowed to.
 */
function useStatusCount(filters: Record<string, string | undefined>, status: StatusKey) {
  return useListPaged<api.Dossier>("/operations", {
    ...filters,
    status: status === "ALL" ? undefined : status,
    pageSize: 1,
  }).total;
}

export function OperationsFilesPage() {
  const can = useCan("MOD-29");
  const { user } = useAuth();
  const held = useFileMoneyAccess();
  // `?ref=` seeds the search box with a file reference: the Control Tower's
  // live-shipment rows use it, and it stays the friendlier half of the pair now
  // that `?focus=<id>` opens the 360 outright.
  const [searchParams] = useSearchParams();
  const [q, setQ] = React.useState(() => searchParams.get("ref") || "");
  const [status, setStatus] = React.useState<StatusKey>("ALL");
  // Seeded from the URL so a service type's 360 can link to "all its files".
  const [serviceTypeId, setServiceTypeId] = React.useState(
    () => searchParams.get("service_type_id") || "",
  );
  /** The files the reader is in charge of, and the late ones. Either, both, or
   *  neither, beside whatever status is chosen. An alert links to them. */
  const [mine, setMine] = React.useState(() => searchParams.get("mine") === "1");
  const [late, setLate] = React.useState(() => searchParams.get("late") === "1");
  const [page, setPage] = React.useState(0);
  const [creating, setCreating] = React.useState(false);
  const [editing, setEditing] = React.useState<api.Dossier | null>(null);
  const [editError, setEditError] = React.useState<string | null>(null);

  const search = useDebounced(q, 300);
  // Page 3 of the last filter is usually past the end of this one.
  React.useEffect(() => setPage(0), [search, status, serviceTypeId, mine, late]);

  const { rows: serviceTypes } = useList<api.ServiceType>("/service-types");

  const isMine = { in_charge: user?.user_id };
  const isLate = { late: "true" };
  const asked = { q: search, service_type_id: serviceTypeId || undefined };
  const filters = { ...asked, ...(mine ? isMine : {}), ...(late ? isLate : {}) };
  const list = useListPaged<api.Dossier>("/operations", {
    ...filters,
    status: status === "ALL" ? undefined : status,
    page,
    pageSize: PAGE_SIZE,
  });
  const counts: Record<StatusKey, number> = {
    ALL: useStatusCount(filters, "ALL"),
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

  // A write refreshes the table AND every chip: each count is its own request,
  // and reloading only the table left the chips one step behind (OUT-2).
  const refreshFiles = useRefreshList("/operations");
  const { mayMove, move, busyId, error: moveError, dialog } = useFileMoves(refreshFiles);

  // The form starts from the file as it is now
  // rather than from a row of this page.
  async function edit(r: api.Dossier) {
    setEditError(null);
    try {
      // The row in hand knows the client's and the service's names; the file itself
      // knows only which they are.
      setEditing({ ...r, ...(await api.getDossier(r.dossier_id)) });
    } catch (e) {
      setEditError(errMsg(e));
    }
  }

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
    // route pushed the row's buttons off the edge of a laptop screen.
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
      render: (r) => <span className="text-muted-foreground">{routeLabel(r) || "—"}</span>,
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
    {
      key: "_a",
      label: "",
      render: (r) => {
        // From the list a file is completed when its milestones are all done.
        // Closing one before that starts on the file, where they are.
        const step = nextMove(r);
        const next = step === "COMPLETED" && !isFinished(r) ? null : step;
        return (
          <div className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()} role="presentation">
            {can("edit") && !isClosed(r.status) && (
              // A laptop needs the room for the next column: the pencil says it
              // there, and the word stays on a card, a wide screen and for a
              // screen reader.
              <Tooltip content={tr("Edit")}>
                <Button
                  size="sm"
                  variant="ghost"
                  className="gap-0 sm:px-2.5 2xl:gap-2 2xl:px-3 max-sm:gap-2"
                  icon={<PencilIcon width={16} height={16} />}
                  onClick={() => void edit(r)}
                >
                  <span className="sm:sr-only 2xl:not-sr-only">{tr("Edit")}</span>
                </Button>
              </Tooltip>
            )}
            {next && mayMove(next) && (
              <Button
                size="sm"
                variant="outline"
                loading={busyId === r.dossier_id}
                onClick={() => void move(r, next)}
              >
                {next === "IN_PROGRESS" ? trc("Start", "verb") : tr("Complete")}
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const newFile = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New File")}</Button> : undefined;
  const problem = moveError || editError;

  return (
    <ListPage<api.Dossier>
      eyebrow={<HubCrumb area="Operations" to="/operations" />}
      title={tr("Operations Files")}
      description={tr("One file per shipment or job: its route, milestones, costing, money and documents.")}
      action={newFile}
      tabs={<HubTabs />}
      toolbar={
        <>
          <div className="chips">
            {STATUSES.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatus(key)}
                aria-pressed={status === key}
                className={`chip ${status === key ? "on" : ""}`}
              >
                {key === "ALL" ? tr("All") : fileStatusLabel(key)} <span className="ct num">{counts[key] ?? 0}</span>
              </button>
            ))}
            <span aria-hidden className="mx-1 w-px self-stretch bg-border" />
            <button type="button" onClick={() => setMine((v) => !v)} aria-pressed={mine} className={`chip ${mine ? "on" : ""}`}>
              {tr("Mine")} <span className="ct num">{mineCount ?? 0}</span>
            </button>
            <button type="button" onClick={() => setLate((v) => !v)} aria-pressed={late} className={`chip ${late ? "on" : ""}`}>
              {tr("Late")} <span className="ct num">{lateCount ?? 0}</span>
            </button>
          </div>
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <Select
              value={serviceTypeId}
              onChange={(e) => setServiceTypeId(e.target.value)}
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
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label={tr("Search operations files")}
              placeholder={tr("Search by reference, client, BL, AWB or vessel…")}
              className="w-full sm:max-w-sm"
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
        hint: tr("Open a file to start moving a shipment."),
        action: newFile,
      }}
      filtered={!!search || status !== "ALL" || !!serviceTypeId || mine || late}
      emptyFiltered={{
        title: tr("No operations file matches"),
        action: (
          <Button
            variant="outline"
            icon={null}
            onClick={() => {
              setQ("");
              setStatus("ALL");
              setServiceTypeId("");
              setMine(false);
              setLate(false);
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
      {problem && <ErrorState message={problem} />}
      {/* Creating walks the three-step wizard, which opens a DRAFT so documents
          can be attached before the file is finished. EDITING does not: somebody
          correcting an ETA should not be walked through three steps. */}
      {creating && <DossierWizard onClose={() => setCreating(false)} onCreated={refreshFiles} />}
      {editing && <DossierForm row={editing} onClose={() => setEditing(null)} onSaved={refreshFiles} />}
      {/* Phone only: a desktop `?focus=` was exchanged for the route above. */}
      {sheetId && <OperationFile360Modal key={sheetId} fileId={sheetId} refLabel={view?.ref} onClose={closeFile} onChanged={refreshFiles} />}
      {dialog}
    </ListPage>
  );
}
