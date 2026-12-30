/**
 * Transit order 360°: where the order stands, its one next step, and below them
 * what it says, in Details / Cargo / Documents.
 *
 * ── ONE BODY, TWO SHELLS ────────────────────────────────────────────────────
 * A page on desktop (`/operations/transit-orders/:orderId`), the sheet on a
 * phone. The reasoning, and the shared chrome, are in
 * `components/record-360.tsx`; the rule is doc/FRONTEND_GUIDE.md §3.11.
 *
 * It matters more here than on most records: a transit order is the document a
 * customs broker, a client and a declarant all refer to by its number, so it
 * has an address of its own.
 *
 * ── LEAN ON PURPOSE (TRO-01) ────────────────────────────────────────────────
 * It is read by people who are not used to software. Above the tabs there is
 * only what somebody has to know: the step it is at, in one sentence, what stops
 * it, and the two signatures (`transit-order-standing.tsx`). There are no figures
 * up there: each one is in Details, and a cargo that does not add up says so in
 * words. What can be DONE is one button and three dots
 * (`transit-order-actions.tsx`), and what has been done is their History.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Header, Record360Page, Record360Rail } from "@/components/record-360";
import { Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { SectionTabs } from "@/components/ui/section-tabs";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { RecordDetails } from "@/components/record-details";
import { dateFmt, money, num } from "@/lib/format";
import { currentLocale, localName, tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useCanOpenRoute } from "@/lib/route-access";
import { useResource } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { DossierDocuments, Fact } from "./components";
import { EarlierVersions } from "./correct-paper";
import { PaperPills, SentPanel } from "./paper-approval";
import { versionLine } from "./paper-version";
import { directionLabel, paperTitle, partyLabel, regimeCodes, regimeLabel, type NamedPaper } from "./paper-words";
import { ShipmentDetailsPanel } from "./shipment-details";
import { OrderActions } from "./transit-order-actions";
import { TransitForm } from "./transit-order-form";
import { cargoMismatch } from "./transit-order-model";
import { OrderStanding } from "./transit-order-standing";

export type TransitOrder360Tab = "details" | "cargo" | "documents";

/** Tab order. `details` is first and is the default: what the order actually
 *  instructs is the question the other two are about. */
export const TRANSIT_360_TABS: readonly TransitOrder360Tab[] = ["details", "cargo", "documents"] as const;

const TAB_LABEL: Record<TransitOrder360Tab, string> = {
  details: "Details",
  cargo: "Cargo",
  documents: "Documents",
};

/** `/operations/transit-orders/<id>` — the base path, in one place. */
export const TRANSIT_ORDERS_PATH = "/operations/transit-orders";

const declaredValue = (o: api.TransitOrder) =>
  o.totals?.declared_value != null ? money(o.totals.declared_value, o.declared_currency) : null;
const isForeign = (o: api.TransitOrder) => Boolean(o.declared_currency && o.declared_currency !== "XAF");

/* ── The tabs ──────────────────────────────────────────────────────────────── */

/** What the order instructs, where it was sent, and the file it is about. */
function DetailsTab({ order, onJump }: { order: api.TransitOrder; onJump: (tab: TransitOrder360Tab) => void }) {
  const canOpen = useCanOpenRoute();
  const t = order.totals;
  const { data: docTypes } = useResource(() => api.transitDocTypes(), []);
  // "Other" by the name each of them was given (TRO-06, TO-1).
  const documents = (docTypes || []).flatMap((d) =>
    (order.submitted_docs || []).filter((x) => x.code === d.code).map((x) => x.note || localName(d.label_en, d.label_fr)),
  );
  return (
    <div className="space-y-5">
      <Panel title={tr("Instruction")}>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Fact label={tr("Direction")} value={directionLabel(order.service_direction)} />
          <Fact label={tr("Customs Regime")} value={regimeLabel(order.customs_regime, order.customs_regime_name_en, order.customs_regime_name_fr, order.customs_regime_camcis) || order.customs_regime_other} />
          <Fact label={tr("Declared Value")} value={declaredValue(order)} />
          <Fact label={tr("In XAF")} value={isForeign(order) && t?.declared_value_xaf != null ? money(t.declared_value_xaf) : null} />
          <Fact label={tr("Departure Date")} value={order.departure_date ? dateFmt(order.departure_date) : null} />
          <Fact label={tr("Insurance Carried By")} value={partyLabel(order.insurance_type)} />
          <Fact label={tr("Surveyor Called By")} value={partyLabel(order.surveyor_party)} />
          <Fact label={tr("Declaration Reference")} value={order.declaration_ref} />
          <Fact wide label={tr("Documents Attached")} value={documents.join(", ")} />
          <Fact wide label={tr("Special Instructions")} value={order.instructions} />
        </dl>
      </Panel>

      <SentPanel paper={order} />
      <EarlierVersions paper={order.paper} />

      {order.dossier_id && (
        <ShipmentDetailsPanel
          data={order.shipment_details || undefined}
          dossierId={order.shipment_details ? undefined : order.dossier_id}
          variant="summary"
          title={tr("Shipment")}
          about={
            order.shipment_details_source === "SNAPSHOT"
              ? tr("As it was when the order was issued. A later change to the file does not change this order.")
              : undefined
          }
        />
      )}

      <Record360Rail title={tr("Related")}>
        {order.dossier_id && (
          <Record360Card
            label={tr("Operations File")}
            value={order.dossier_ref || tr("Open the File")}
            to={canOpen("/operations/files") ? `/operations/files/${encodeURIComponent(order.dossier_id)}` : undefined}
          />
        )}
        {order.client_name && <Record360Card label={tr("Client")} value={order.client_name} hint={order.entity_name || undefined} />}
        <Record360Card
          label={tr("Cargo")}
          value={order.lines?.length ? tv("Lines: {{n}} · {{total}}", { n: num(order.lines.length), total: money(t?.lines_total, order.declared_currency) }) : tr("No lines")}
          hint={cargoMismatch(order) ? tr("Does not match the declared value") : undefined}
          onClick={() => onJump("cargo")}
        />
        {order.lodged_at && (
          <Record360Card label={tr("Declaration")} value={order.declaration_ref || tr("Lodged")} hint={dateFmt(order.lodged_at)} />
        )}
      </Record360Rail>

      <RecordDetails kind="transit_order" id={order.transit_order_id} readWith={order} />
    </div>
  );
}

/** The manifest. A total that is not the declared value is said above the tabs. */
function CargoTab({ order }: { order: api.TransitOrder }) {
  if (!order.lines?.length)
    return <EmptyState title={tr("No cargo on this order")} hint={tr("The cargo comes from the operations file. Edit the order to add a line.")} />;
  return (
    <Table>
      <THead>
        <TR>
          <TH>{tr("Description")}</TH>
          <TH>{tr("Marks & Numbers")}</TH>
          <TH className="text-right">{tr("Packages")}</TH>
          <TH className="text-right">{tr("Weight")}</TH>
          <TH className="text-right">{tr("Value")}</TH>
        </TR>
      </THead>
      <TBody>
        {order.lines.map((l) => (
          <TR key={l.transit_order_line_id || l.label}>
            <TD className="min-w-[12rem]">
              {l.label}
              {l.hs_code ? <span className="micro block">{tv("HS code {{code}}", { code: l.hs_code })}</span> : null}
            </TD>
            <TD className="text-muted-foreground">{l.marks}</TD>
            <TD className="num text-right">{num(Number(l.packages || 0))}</TD>
            <TD className="num text-right">{l.weight}</TD>
            <TD className="num text-right">{l.value_amount != null ? money(l.value_amount, order.declared_currency) : ""}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

/** What the file it belongs to has on hand. The order itself is one press away, on View. */
function DocumentsTab({ order }: { order: api.TransitOrder }) {
  if (!order.dossier_id) return <EmptyState title={tr("No documents")} />;
  return (
    <Panel title={tr("On the Operations File")} about={tr("What is already attached to the file, so you can check it without leaving this order.")}>
      <DossierDocuments dossierId={order.dossier_id} />
    </Panel>
  );
}

/* ── The 360 ───────────────────────────────────────────────────────────────── */

/**
 * The body. Both shells render this and neither adds content of its own.
 *
 * `variant` decides only what the shell has ALREADY drawn: the dialog puts the
 * reference in its title bar, so the page draws the header card and the modal
 * draws a status line instead. The ACTIONS belong in both.
 */
export function TransitOrder360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind this view reloads when the order's status changes. */
  onChanged?: () => void;
  /** The sheet around this view takes its title from the order itself. */
  onRead?: (paper: NamedPaper) => void;
}) {
  const order = useResource(() => api.getTransitOrder(id), [id, currentLocale()]);
  const [tab, setTab] = useUrlTab<TransitOrder360Tab>(TRANSIT_360_TABS, "details");
  /** Its form is open; `unlock` is why, when saving it opens an approved order again. */
  const [editing, setEditing] = React.useState<{ unlock?: string } | null>(null);
  const data = order.data;

  // `order.reload` is a stable callback; `order` itself is a fresh object every
  // render, so depending on the object would rebuild this on every one.
  const { reload: reloadOrder } = order;
  const refresh = React.useCallback(() => {
    reloadOrder();
    onChanged?.();
  }, [reloadOrder, onChanged]);

  // Names this step for the back-arrow tooltip and the hold-menu. The route can
  // only ever say "Transit Orders"; this screen knows which one.
  useTrailTitle(variant === "page" && data ? paperTitle("TRANSIT_ORDER", data) : null);

  React.useEffect(() => {
    if (data) onRead?.(data);
  }, [data, onRead]);

  if (order.loading) return <SkeletonTable rows={5} cols={4} />;
  if (order.error) return <ErrorState message={order.error} />;
  if (!data) return <EmptyState title={tr("Not found")} hint={tr("This transit order could not be loaded.")} />;

  const count: Partial<Record<TransitOrder360Tab, string>> = {
    cargo: data.lines?.length ? String(data.lines.length) : undefined,
  };
  const actions = <OrderActions order={data} onEdit={(unlock) => setEditing({ unlock })} onChanged={refresh} />;

  return (
    <div className="space-y-5">
      {variant === "page" ? (
        <Record360Header
          title={paperTitle("TRANSIT_ORDER", data)}
          titleClassName={data.ref ? "num" : undefined}
          pills={<PaperPills kind="TRANSIT_ORDER" paper={data} />}
          meta={[
            versionLine(data.paper),
            data.client_name,
            data.dossier_ref && tv("File {{ref}}", { ref: data.dossier_ref }),
            regimeCodes(data),
            data.departure_date && tv("Departs {{date}}", { date: dateFmt(data.departure_date) }),
          ]}
          actions={actions}
        />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <PaperPills kind="TRANSIT_ORDER" paper={data} />
          </div>
          {actions}
        </div>
      )}

      <OrderStanding order={data} onCargo={tab === "cargo" ? undefined : () => setTab("cargo")} />

      <SectionTabs
        label={tr("Transit order sections")}
        value={tab}
        onChange={setTab}
        sticky
        record={{ kind: tr("Transit order"), name: paperTitle("TRANSIT_ORDER", data) }}
        tabs={TRANSIT_360_TABS.map((value) => ({ value, label: tr(TAB_LABEL[value]), count: count[value] }))}
      />

      {tab === "details" && <DetailsTab order={data} onJump={setTab} />}
      {tab === "cargo" && <CargoTab order={data} />}
      {tab === "documents" && <DocumentsTab order={data} />}

      {editing && <TransitForm row={data} unlock={editing.unlock} onClose={() => setEditing(null)} onSaved={refresh} />}
    </div>
  );
}

/**
 * The phone shell. Opened over the list from `?focus=<id>`, dismissed like any
 * other sheet — which is what a detail view has to be on a viewport where a
 * full-page drill-in is a navigation dead end.
 */
export function TransitOrder360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list row when the list holds it, so the sheet has its name at once. A
   *  link may open one it does not hold, and the sheet then names itself. */
  row?: NamedPaper | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<NamedPaper>();
  const paper = read ?? row;
  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      title={paperTitle("TRANSIT_ORDER", paper)}
      description={paper?.dossier_ref ? tv("File {{ref}}", { ref: paper.dossier_ref }) : undefined}
    >
      <TransitOrder360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/**
 * `/operations/transit-orders/:orderId` — the desktop shell.
 *
 * A full route because the order's number is what a broker, a client and a
 * declarant all refer to the document by, and it has to be something you can
 * send.
 */
export function TransitOrder360Page() {
  const { orderId = "" } = useParams();
  return (
    <Record360Page basePath={TRANSIT_ORDERS_PATH} backLabel={tr("Transit Orders")} id={orderId}>
      <TransitOrder360 id={orderId} variant="page" />
    </Record360Page>
  );
}
