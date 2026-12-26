/**
 * Costing > Costing Requests (ENG-04): Operations' queue of requests Sales
 * asked them to price, before any operations file exists.
 *
 * One row per ask. Start Pricing makes (or finds) the request's costing, a
 * costing with no file, and opens it in the Costing editor; Send to Sales
 * tells the requester the price is ready, and Sales quotes from it with
 * Create Quotation. A win moves that costing onto the file the win opens.
 *
 * `?focus=<id>` (a notification, ⌘K) opens that ask's sheet over the queue.
 */
import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { quotation as quotationShape } from "@shared";
import { pageShell } from "@/lib/layout";
import { tr, trc, tv, currentLocale } from "@/lib/i18n";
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
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { reportActionError } from "@/lib/action-error";
import { useCan } from "@/lib/route-access";
import { dueTone } from "@/lib/lead-api";
import { documentKindLabel } from "@/lib/quote-request-api";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { COSTING_BASE } from "./costing-model";
import { incotermText, packagesText, withUnit } from "../sales/request-facts";
import {
  VIEW_LABEL,
  askLabel,
  askTone,
  assignCostingRequest,
  costingOfficers,
  costingRequestDocumentBase,
  getCostingRequest,
  isLive,
  isSentBack,
  listCostingRequests,
  sendCostingToSales,
  startCostingRequest,
  stoppedWords,
  type CostingCovered,
  type CostingFileFact,
  type CostingRequest,
  type CostingRequestDocument,
  type CostingRequestView,
} from "@/lib/costing-request-api";

type Can = ReturnType<typeof useCan>;

const VIEWS: CostingRequestView[] = ["open", "mine", "priced", "all"];

/** "SQ-2026-0012 · Solta": what the ask is about, as a person names it. */
const requestName = (r: Pick<CostingRequest, "public_ref" | "company_name" | "request_title">) =>
  [r.public_ref, r.company_name || r.request_title].filter(Boolean).join(" · ") || tr("Request");

/** The service in the reader's language. */
const serviceOf = (r: CostingRequest, lang: string) =>
  (lang === "fr" ? r.service_name_fr || r.service_name_en : r.service_name_en || r.service_name_fr) || "";

/** Red when overdue, amber when due today: the next step's colours. */
const DUE_TEXT: Record<"bad" | "warn", string> = {
  bad: "num text-[rgb(var(--bad))]",
  warn: "num text-[rgb(var(--warn))]",
};

function DueCell({ r }: { r: CostingRequest }) {
  if (!r.due_at) return null;
  const tone = isLive(r) ? dueTone(r.due_at) : null;
  return (
    <time dateTime={r.due_at} className={tone ? DUE_TEXT[tone] : "num"}>
      {dateTimeFmt(r.due_at)}
    </time>
  );
}

export function CostingRequestsPage() {
  const can = useCan("MOD-46");
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [view, setView] = React.useState<CostingRequestView>("open");
  const [q, setQ] = React.useState("");
  const debouncedQ = useDebounced(q, 300);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const lang = currentLocale().startsWith("fr") ? "fr" : "en";

  const list = useResource(() => listCostingRequests({ view, q: debouncedQ }), [view, debouncedQ]);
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

  async function send(r: CostingRequest) {
    setBusyId(r.costing_request_id);
    try {
      await sendCostingToSales(r.costing_request_id);
      toast.success(tr("Sent to Sales"));
      list.reload();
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
    { key: "due", label: tr("Due"), render: (r) => <DueCell r={r} /> },
    {
      key: "assigned",
      label: tr("Assigned To"),
      render: (r) => r.assigned_to_name || <span className="text-muted-foreground">{tr("Operations")}</span>,
    },
    {
      key: "costing",
      label: trc("Costing", "sheet"),
      render: (r) => <span className="num">{r.costing_doc_number || (r.costing_id ? tr("Draft") : "")}</span>,
    },
    { key: "status", label: tr("Status"), render: (r) => <Pill tone={askTone(r)}>{askLabel(r)}</Pill> },
    {
      key: "actions",
      label: "",
      render: (r) => (
        <RowActions>
          <QueueActions r={r} can={can} busy={busyId === r.costing_request_id} onStart={start} onSend={send} onOpen={(id) => navigate(`${COSTING_BASE}/${id}`)} />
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
          onSend={send}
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
  onSend,
  onOpen,
}: {
  r: CostingRequest;
  can: Can;
  busy: boolean;
  onStart: (r: CostingRequest) => void;
  onSend: (r: CostingRequest) => void;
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
      <>
        <Button size="sm" variant="outline" onClick={() => onOpen(r.costing_id!)}>
          {tr("Open Costing")}
        </Button>
        {can("edit") && quotationShape.COSTING_QUOTABLE.includes(r.costing_status || "") && (
          <Button size="sm" onClick={() => onSend(r)} loading={busy}>
            {tr("Send to Sales")}
          </Button>
        )}
      </>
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

/** A file detail as a person reads it: a date day first, anything else as the form showed it. */
const factValue = (f: CostingFileFact) =>
  f.data_type === "DATE" ? dateFmt(f.value) : f.data_type === "DATETIME" ? dateTimeFmt(f.value) : f.value;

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

/** The papers on the client's request (CST-04), opened on the queue's own right to read it. */
function RequestDocuments({ requestId, documents }: { requestId: string; documents: CostingRequestDocument[] }) {
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  return (
    <section className="mt-4">
      <h3 className="text-xs text-muted-foreground">{tr("Documents")}</h3>
      {documents.length === 0 ? (
        <p className="text-sm text-foreground">{tr("No document on the client's request.")}</p>
      ) : (
        <ul className="divide-y">
          {documents.map((d) => (
            <li key={d.doc_id} className="flex items-center gap-2 py-2">
              <button
                type="button"
                className="min-w-0 truncate text-left text-sm text-foreground hover:text-primary-ink hover:underline"
                onClick={() =>
                  setPreview({
                    doc_id: d.doc_id,
                    title: d.name || tr("Document"),
                    filename: d.name,
                    base: costingRequestDocumentBase(requestId, d.doc_id),
                  })
                }
              >
                {d.name || tr("Document")}
              </button>
              {d.document_kind ? <Pill tone="mute">{documentKindLabel(d.document_kind)}</Pill> : null}
            </li>
          ))}
        </ul>
      )}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </section>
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
  onSend,
  onOpen,
  onChanged,
}: {
  r: CostingRequest;
  lang: string;
  can: Can;
  busy: boolean;
  onClose: () => void;
  onStart: (r: CostingRequest) => void;
  onSend: (r: CostingRequest) => void;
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

  // What the request carries since 15610 (E2E-17, E2E-18): the cargo in
  // numbers and the containers, so Operations price what was asked.
  const cargo = r as CostingRequest & {
    estimated_weight?: number | string | null;
    package_count?: number | null;
    package_sizes?: unknown;
    volume_cbm?: number | string | null;
    containers_en?: string | null;
    containers_fr?: string | null;
    collection_location?: string | null;
    delivery_location?: string | null;
  };
  const stopped = stoppedWords(r);
  const about: Fact[] = [
    [tr("Service"), serviceOf(r, lang)],
    [tr("Due"), <DueCell key="due" r={r} />],
    [tr("Requested By"), r.requested_by_name || ""],
    [tr("Also Told"), (r.watchers || []).map((w) => w.name).filter(Boolean).join(", ")],
  ];
  // What Sales chose in the form, then whatever only the client's request says
  // (CST-05): a fact the form answers is never shown twice, with two answers.
  const covered = new Set<CostingCovered>(full.data?.file.covers || []);
  const own = (fact: CostingCovered, value: string) => (covered.has(fact) ? "" : value);
  const from = own("origin", r.origin_location || "");
  const to = own("destination", r.destination_location || "");
  const cargoFacts: Fact[] = [
    ...(full.data?.file.facts || []).map((f): Fact => [f.label, factValue(f)]),
    ...(from && to ? ([[tr("Route"), tv("{{origin}} to {{destination}}", { origin: from, destination: to })]] as Fact[]) : ([[tr("Origin"), from], [tr("Destination"), to]] as Fact[])),
    [tr("Place of Collection"), own("collection", cargo.collection_location || "")],
    [tr("Place of Delivery"), own("delivery", cargo.delivery_location || "")],
    [tr("Incoterm"), own("incoterm", incotermText(r.incoterm))],
    [tr("Cargo"), own("cargo", r.cargo_description || "")],
    [tr("Weight"), own("weight", withUnit(cargo.estimated_weight, "kg"))],
    [tr("Packages"), own("packages", packagesText(cargo.package_count, cargo.package_sizes))],
    [tr("Volume"), own("volume", withUnit(cargo.volume_cbm, "m³"))],
    [tr("Containers"), (lang === "fr" ? cargo.containers_fr : cargo.containers_en) || cargo.containers_en || ""],
  ];

  return (
    <Dialog
      open
      onClose={onClose}
      title={requestName(r)}
      wrapTitle
      headerRight={<Pill tone={askTone(r)}>{askLabel(r)}</Pill>}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <QueueActions r={r} can={can} busy={busy} onStart={onStart} onSend={onSend} onOpen={onOpen} />
        </div>
      }
    >
      {isSentBack(r) && (
        <Callout tone="warn" className="mb-4" title={tv("An approver sent this costing back on {{date}}", { date: dateFmt(r.costing_sent_back_at) })}>
          {tr("Open it to read why, correct it, then submit it for approval again.")}
        </Callout>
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
        ) : !full.data ? (
          <LoadingRow label={tr("Loading…")} />
        ) : (
          <>
            <Facts facts={cargoFacts} />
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
    </Dialog>
  );
}
