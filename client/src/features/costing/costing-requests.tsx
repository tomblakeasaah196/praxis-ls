/**
 * Costing > Costing Requests (ENG-04): Operations' queue of requests Sales
 * asked them to price, before any operations file exists.
 *
 * One row per ask. Start Pricing makes (or finds) the request's costing, a
 * costing with no file, and opens it in the Costing editor. Its approval sends
 * the price to Sales (COST-5), who quote from it with Create Quotation. A win moves that costing onto the file the win opens.
 *
 * `?focus=<id>` (a notification, ⌘K) opens that ask's sheet over the queue.
 */
import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { pageShell } from "@/lib/layout";
import { tr, trc, currentLocale } from "@/lib/i18n";
import { costingName } from "@/lib/record-label";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { Segmented } from "@/components/ui/segmented";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { RowActions } from "@/components/ui/row-actions";
import { useListOrder } from "@/lib/list-order";
import { useResource, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { reportActionError } from "@/lib/action-error";
import { useCan } from "@/lib/route-access";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { RecordDetails } from "@/components/record-details";
import { COSTING_BASE } from "./costing-model";
import { askedShipment } from "./asked-facts";
import { DueCell, RequestDocuments } from "./asked-shipment";
import { SentBackCallout } from "./sent-back-callout";
import {
  VIEW_LABEL,
  askLabel,
  askTone,
  assignCostingRequest,
  costingOfficers,
  getCostingRequest,
  isLive,
  isSentBack,
  listCostingRequests,
  startCostingRequest,
  stoppedWords,
  type CostingRequest,
  type CostingRequestView,
} from "@/lib/costing-request-api";

type Can = ReturnType<typeof useCan>;

const VIEWS: CostingRequestView[] = ["open", "mine", "priced", "all"];
const PAGE = 50;

/** "SQ-2026-0012 · Example Trading": what the ask is about, as a person names it. */
const requestName = (r: Pick<CostingRequest, "public_ref" | "company_name" | "request_title">) =>
  [r.public_ref, r.company_name || r.request_title].filter(Boolean).join(" · ") || tr("Request");

/** The service in the reader's language. */
const serviceOf = (r: CostingRequest, lang: string) =>
  (lang === "fr" ? r.service_name_fr || r.service_name_en : r.service_name_en || r.service_name_fr) || "";

export function CostingRequestsPage() {
  const can = useCan("MOD-46");
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [view, setView] = React.useState<CostingRequestView>("open");
  const [q, setQ] = React.useState("");
  const debouncedQ = useDebounced(q, 300);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const lang = currentLocale().startsWith("fr") ? "fr" : "en";

  const [page, setPage] = React.useState(0);
  React.useEffect(() => setPage(0), [view, debouncedQ]);
  // What waits is read by the day it is due; what is answered, by its last change.
  const waiting = view === "open" || view === "mine";
  const { sort, ...order } = useListOrder("/costing-requests", waiting ? "due_at" : "-changed_at", {
    restart: () => setPage(0),
  });
  const list = useResource(
    () => listCostingRequests({ view, q: debouncedQ, sort, limit: PAGE, offset: page * PAGE }),
    [view, debouncedQ, sort, page],
  );
  const rows = list.data?.rows ?? null;
  const tiles = list.data?.tiles ?? null;

  const focusId = params.get("focus");
  const focused = React.useMemo(
    () => (focusId && rows ? rows.find((r) => r.costing_request_id === focusId) || null : null),
    [focusId, rows],
  );
  // A focus on a row outside this view widens to All once, so a link always lands.
  React.useEffect(() => {
    if (focusId && rows && !focused && view !== "all") setView("all");
  }, [focusId, rows, focused, view]);

  const closeFocus = () => {
    const next = new URLSearchParams(params);
    next.delete("focus");
    setParams(next, { replace: true });
  };
  const openRow = (r: CostingRequest) => {
    const next = new URLSearchParams(params);
    next.set("focus", r.costing_request_id);
    setParams(next, { replace: true });
  };

  async function start(r: CostingRequest) {
    setBusyId(r.costing_request_id);
    try {
      const out = await startCostingRequest(r.costing_request_id);
      navigate(`${COSTING_BASE}/${out.costing_id}`);
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusyId(null);
    }
  }

  const columns: Column<CostingRequest>[] = [
    {
      key: "request",
      label: tr("Request"),
      render: (r) => (
        <span className="flex flex-col">
          <span className="font-medium text-foreground">{r.company_name || r.request_title || tr("Request")}</span>
          <span className="num text-xs text-muted-foreground">{r.public_ref}</span>
        </span>
      ),
    },
    { key: "service", label: tr("Service"), render: (r) => serviceOf(r, lang) },
    { key: "due", label: tr("Due"), sort: "due_at", sortAs: "due", render: (r) => <DueCell r={r} /> },
    {
      key: "assigned",
      label: tr("Assigned To"),
      render: (r) => r.assigned_to_name || <span className="text-muted-foreground">{tr("Operations")}</span>,
    },
    {
      key: "costing",
      label: trc("Costing", "sheet"),
      render: (r) => <span className="num">{r.costing_id ? costingName(r.costing_doc_number) : ""}</span>,
    },
    { key: "status", label: tr("Status"), render: (r) => <Pill tone={askTone(r)}>{askLabel(r)}</Pill> },
    {
      key: "actions",
      label: "",
      render: (r) => (
        <RowActions>
          <QueueActions r={r} can={can} busy={busyId === r.costing_request_id} onStart={start} onOpen={(id) => navigate(`${COSTING_BASE}/${id}`)} />
        </RowActions>
      ),
    },
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Costing" to="/costing" />}
        title={tr("Costing Requests")}
        description={tr("Requests Sales asked Operations to price, before any operations file exists.")}
      />
      <HubTabs />

      <KpiRow>
        <KpiTile label={trc("New", "requests")} value={tiles?.new ?? 0} hint={tr("Nobody assigned yet")} tone="info" />
        <KpiTile label={tr("Due Today")} value={tiles?.due_today ?? 0} tone="warn" />
        <KpiTile label={tr("Overdue")} value={tiles?.overdue ?? 0} tone="bad" />
        <KpiTile label={tr("Priced This Week")} value={tiles?.priced_this_week ?? 0} tone="ok" />
      </KpiRow>

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={tr("Search")}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Company or request")} />
        </Field>
        <Segmented
          label={tr("View")}
          value={view}
          onChange={setView}
          options={VIEWS.map((v) => ({ value: v, label: trc(VIEW_LABEL[v], "requests") }))}
        />
      </div>

      <DataList
        columns={columns}
        rows={rows}
        error={list.error ? errMsg(list.error) : null}
        loading={list.loading}
        rowKey={(r) => r.costing_request_id}
        onRowClick={openRow}
        highlightRowKey={focusId || undefined}
        order={order}
        pagination={{ page, pageSize: PAGE, total: list.data?.total ?? 0, onPageChange: setPage }}
        empty={{
          title: view === "open" ? tr("Nothing to price") : tr("No costing requests"),
          hint: tr("Sales ask from a lead's request with Request Costing."),
        }}
      />

      {focused && (
        <CostingRequestSheet
          r={focused}
          lang={lang}
          can={can}
          busy={busyId === focused.costing_request_id}
          onClose={closeFocus}
          onStart={start}
          onOpen={(id) => navigate(`${COSTING_BASE}/${id}`)}
          onChanged={list.reload}
        />
      )}
    </section>
  );
}

function QueueActions({
  r,
  can,
  busy,
  onStart,
  onOpen,
}: {
  r: CostingRequest;
  can: Can;
  busy: boolean;
  onStart: (r: CostingRequest) => void;
  onOpen: (costingId: string) => void;
}) {
  if (r.status === "OPEN" && can("create")) {
    return (
      <Button size="sm" onClick={() => onStart(r)} loading={busy}>
        {tr("Start Pricing")}
      </Button>
    );
  }
  if (r.status === "IN_PROGRESS" && r.costing_id) {
    return (
      <Button size="sm" variant="outline" onClick={() => onOpen(r.costing_id!)}>
        {tr("Open Costing")}
      </Button>
    );
  }
  if (r.costing_id) {
    return (
      <Button size="sm" variant="ghost" onClick={() => onOpen(r.costing_id!)}>
        {tr("Open Costing")}
      </Button>
    );
  }
  return null;
}

type Fact = [string, React.ReactNode];

function Facts({ facts }: { facts: Fact[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {facts
        .filter(([, v]) => v !== "" && v !== null)
        .map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="break-words text-sm text-foreground">{v}</dd>
          </div>
        ))}
    </dl>
  );
}

/** One ask, in full: what Sales wrote and chose, the papers, who was told, and who prices it. */
function CostingRequestSheet({
  r,
  lang,
  can,
  busy,
  onClose,
  onStart,
  onOpen,
  onChanged,
}: {
  r: CostingRequest;
  lang: string;
  can: Can;
  busy: boolean;
  onClose: () => void;
  onStart: (r: CostingRequest) => void;
  onOpen: (costingId: string) => void;
  onChanged: () => void;
}) {
  const officers = useResource(() => costingOfficers(), []);
  const full = useResource(() => getCostingRequest(r.costing_request_id, lang), [r.costing_request_id, lang]);
  const [assigning, setAssigning] = React.useState(false);

  async function assign(userId: string) {
    setAssigning(true);
    try {
      await assignCostingRequest(r.costing_request_id, userId || null);
      onChanged();
    } catch (e) {
      reportActionError(e);
    } finally {
      setAssigning(false);
    }
  }

  const stopped = stoppedWords(r);
  const about: Fact[] = [
    [tr("Service"), serviceOf(r, lang)],
    [tr("Due"), <DueCell key="due" r={r} />],
    [tr("Requested By"), r.requested_by_name || ""],
    [tr("Also Told"), (r.watchers || []).map((w) => w.name).filter(Boolean).join(", ")],
  ];
  const asked = full.data ? askedShipment(full.data) : null;
  const shipment: Fact[] = asked
    ? [[tr("Route"), asked.route], ...asked.facts.map((f): Fact => [f.label, f.value])]
    : [];

  return (
    <Dialog
      open
      onClose={onClose}
      title={requestName(r)}
      wrapTitle
      headerRight={<Pill tone={askTone(r)}>{askLabel(r)}</Pill>}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <QueueActions r={r} can={can} busy={busy} onStart={onStart} onOpen={onOpen} />
        </div>
      }
    >
      {isSentBack(r) && (
        <SentBackCallout ask={r} tone="warn" className="mb-4">
          {r.costing_sent_back_reason
            ? tr("Open it, correct it, then submit it for approval again.")
            : tr("Open it to read why, correct it, then submit it for approval again.")}
        </SentBackCallout>
      )}
      {stopped && <Callout tone="info" className="mb-4">{stopped}</Callout>}
      <Facts facts={about} />
      {r.note && (
        <div className="mt-4">
          <div className="text-xs text-muted-foreground">{tr("Note From Sales")}</div>
          <p className="whitespace-pre-wrap text-sm text-foreground">{r.note}</p>
        </div>
      )}
      <div className="mt-4 border-t pt-4">
        {full.error ? (
          <ErrorState
            message={errMsg(full.error)}
            action={
              <Button size="sm" variant="outline" onClick={full.reload}>
                {tr("Try Again")}
              </Button>
            }
          />
        ) : !full.data || !asked ? (
          <LoadingRow label={tr("Loading…")} />
        ) : (
          <>
            <Facts facts={shipment} />
            <RequestDocuments requestId={r.costing_request_id} documents={full.data.documents} />
          </>
        )}
      </div>
      {isLive(r) && can("edit") && (
        <div className="mt-4 max-w-sm">
          <Field
            label={tr("Assigned To")}
            about={tr("Leave it with Operations and anyone who prices costings can take it.")}
          >
            <Select
              value={r.assigned_to || ""}
              disabled={assigning || officers.loading}
              onChange={(e) => assign(e.target.value)}
            >
              <option value="">{tr("Operations")}</option>
              {/* Who holds it is always named, even once their right to price has gone. */}
              {r.assigned_to && !(officers.data || []).some((o) => o.user_id === r.assigned_to) ? (
                <option value={r.assigned_to}>{r.assigned_to_name || tr("Someone Else")}</option>
              ) : null}
              {(officers.data || []).map((o) => (
                <option key={o.user_id} value={o.user_id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}
      <RecordDetails kind="costing_request" id={r.costing_request_id} readWith={r} className="mt-4" />
    </Dialog>
  );
}
