/**
 * Operations file 360° — the per-file rollup, in Details / Itinerary /
 * Milestones / Queries / Money / People / Documents.
 *
 * ── ONE BODY, TWO SHELLS ────────────────────────────────────────────────────
 * This used to be a modal and only a modal. A dialog is the right container for
 * a glance and the wrong one for the screen an operator lives in all morning:
 * it caps at 768px while the display is 2560, it traps focus so nothing else on
 * the app is reachable, and — the part that actually cost people time — it has
 * no address, so "look at SBX-2026-0001" could not be sent to a colleague.
 *
 * So `OperationFile360` is the body, and it has two shells:
 *
 *   <OperationFile360Page>   `/operations/files/:fileId` — a real route, full
 *                            width, deep-linkable, back-arrow reachable. What
 *                            desktop gets.
 *   <OperationFile360Modal>  the dialog, opened over the list from `?focus=`.
 *                            What a phone gets, because a full-page detail on
 *                            a 390px viewport is a navigation dead end and a
 *                            sheet you dismiss is not.
 *
 * The branch is made in JavaScript rather than CSS (`useIsDesktop`), and
 * `lib/use-media-query.ts` opens with the reason: rendering both and hiding one
 * would mount the content twice, put a live focus trap in the phone's
 * accessibility tree, and give a screen reader two of every heading.
 *
 * ── THE HEADER COMES FROM THE RESPONSE, NOT FROM THE CALLER ─────────────────
 * The modal used to be handed the list row it was opened from, which is how it
 * knew the client name and the service label. A page opened from a pasted link
 * has no row. `/operations/:id/360` therefore returns the display fields as well
 * as the ids (see operations_file.service.js), and BOTH shells render from that
 * one response — so the two surfaces cannot drift, which is the failure the
 * milestone chain already had once.
 *
 * Margin figures arrive nulled for roles masked on `dossier.margin` (server-side
 * field mask, PRD §7.3/§11.3), so the Money tab shows a "restricted" note rather
 * than a number in that case. Do not "fix" a blank margin here — it is a grant.
 */
import { AccessLink } from "@/components/ui/access-link";
import * as React from "react";
import { useParams } from "react-router-dom";
import { readerLang, tr, trc, tv } from "@/lib/i18n";
import { shipmentStart } from "@shared";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { DocButton } from "@/components/doc-button";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { Stat } from "@/components/ui/stat";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { SectionTabs } from "@/components/ui/section-tabs";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { Pill } from "@/components/ui/pill";
// A status enum is never shown raw (FRONTEND_GUIDE §5). The costing module
// owns how its own statuses are said out loud, so this reads its label map
// rather than keeping a second copy that would drift on the next status.
import { statusLabel } from "@/features/costing/costing-model";
import { statusLabel as cashStatusLabel } from "@/features/costing/cash-request-model";
import { invoiceStatus } from "@/features/finance/shared";
import { useUrlTab } from "@/lib/use-url-tab";
import {
  Record360Card,
  Record360Header,
  Record360Page,
  Record360Rail,
} from "@/components/record-360";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { useResource, errMsg } from "@/lib/use-resource";
import { money, num, dateFmt } from "@/lib/format";
import * as api from "@/lib/operations-api";
import { stageName } from "@/features/workspace/labels";
import { MilestoneChain } from "./milestone-chain";
import { FileTasksTab } from "./file-tasks";
import { QTickets } from "./q-tickets";
import {
  fileStatus,
  humanizeKey,
  routeLabel,
  serviceLabel,
  tone,
  transportRefLabel,
} from "./shared";
import { DocGroup, DocRow, MoneyRow, PersonRow } from "./components";
// The shared shipment/service details (0660) — the same component every
// document, costing and quotation renders, so what ops sees on the file and
// what a client sees on an invoice are one projection, not two.
import { ShipmentDetailsPanel, ContainerSummary } from "./shipment-details";
import { ContainerEditor } from "./container-editor";
import { ItineraryEditor } from "./itinerary-editor";
import { DossierForm } from "./dossier-form";
import { useCan, useCanMove, useCanOpenRoute } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";

/** The file's own header, as the 360 response returns it. */
type FileHeader = api.DossierOverview["dossier"];

export type File360Tab =
  | "details"
  | "containers"
  | "itinerary"
  | "milestones"
  | "tasks"
  | "queries"
  | "money"
  | "people"
  | "documents";

/** Tab order. `details` is first and is the default: what is actually moving is
 *  the question every other tab is about. `containers` sits next to it and is
 *  shown only when the service type captures equipment (see the render). */
export const FILE_360_TABS: readonly File360Tab[] = [
  "details",
  "containers",
  "itinerary",
  "milestones",
  // Directly after the chain, because the two answer the same question from
  // opposite ends: the chain is what the system says has happened to this
  // file, Tasks is what people have undertaken to do about it (13920).
  "tasks",
  "queries",
  "money",
  "people",
  "documents",
] as const;

const TAB_LABEL: Record<File360Tab, string> = {
  details: "Details",
  containers: "Containers",
  itinerary: "Itinerary",
  milestones: "Milestones",
  tasks: "Tasks",
  queries: "Queries",
  money: "Money",
  people: "People",
  documents: "Documents",
};

/** `/operations/files/<id>` — the 360's own address. One definition, because
 *  the list, the KPI drill-ins and the client 360 all have to spell it the same. */
export const filePath = (fileId: string, tab?: File360Tab) =>
  `/operations/files/${encodeURIComponent(fileId)}${tab && tab !== "details" ? `?tab=${tab}` : ""}`;

/**
 * The shipment/service details of this file, plus the one control that edits
 * its equipment.
 *
 * The panel itself is service-type-agnostic (see shipment-details.tsx) — a sea
 * file shows a Bill of Lading and a route, a warehousing file shows a warehouse
 * and a bonded status, and neither renders a placeholder for the other's
 * vocabulary. The container button appears only when the service type captures
 * equipment at all.
 */
function DetailsTab({
  fileId,
  header,
  onJump,
}: {
  fileId: string;
  header: FileHeader;
  onJump: (tab: File360Tab) => void;
}) {
  // The containers are saved with PUT /operations/:id/containers, MOD-29 `edit`.
  const can = useCan("MOD-29");
  const [editing, setEditing] = React.useState(false);
  const lang = readerLang();
  const details = useResource(() => api.getShipmentDetails(fileId, lang), [fileId, lang]);
  const block = details.data?.containers;

  return (
    <div className="space-y-5">
      <ShipmentDetailsPanel
        data={details.data}
        action={
          block?.enabled && can("edit") ? (
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              {block.lines.length ? tr("Edit Containers") : tr("Add Containers")}
            </Button>
          ) : null
        }
      />
      <RelatedRail header={header} onJump={onJump} />
      {editing && block && (
        <ContainerEditor
          dossierId={fileId}
          mode={block.mode}
          onClose={() => setEditing(false)}
          onSaved={() => details.reload()}
        />
      )}
    </div>
  );
}

/**
 * Just the boxes on the file — the dedicated home for equipment, so the numbers
 * a delivery note is signed against have a tab of their own rather than living
 * inside Details. Shown only when the service type captures containers (the tab
 * itself is gated in the render); the panel reuses the canonical container
 * display and opens the same editor the Details tab does.
 */
function ContainersTab({ fileId }: { fileId: string }) {
  // The containers are saved with PUT /operations/:id/containers, MOD-29 `edit`.
  const can = useCan("MOD-29");
  const [editing, setEditing] = React.useState(false);
  const lang = readerLang();
  const details = useResource(() => api.getShipmentDetails(fileId, lang), [fileId, lang]);
  const block = details.data?.containers;

  if (details.loading) return <SkeletonTable rows={3} cols={3} />;
  if (details.error)
    return <ErrorState message={details.error} />;
  if (!block?.enabled)
    return (
      <EmptyState
        title={tr("No equipment on this service type")}
        hint={tr("This service type does not track containers.")}
      />
    );

  return (
    <div className="space-y-4">
      {can("edit") && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            {block.lines.length ? tr("Edit Containers") : tr("Add Containers")}
          </Button>
        </div>
      )}
      {block.lines.length ? (
        <ContainerSummary block={block} />
      ) : (
        <EmptyState
          title={tr("No containers recorded yet")}
          hint={tr("Add a line for each type on the file. Container numbers can follow when the Bill of Lading arrives.")}
          action={
            can("edit") && (
              <Button size="sm" onClick={() => setEditing(true)}>
                {tr("Add Containers")}
              </Button>
            )
          }
        />
      )}
      {editing && (
        <ContainerEditor
          dossierId={fileId}
          mode={block.mode}
          onClose={() => setEditing(false)}
          onSaved={() => details.reload()}
        />
      )}
    </div>
  );
}

/**
 * What else this file touches — the rail that turns a terminus into a hub.
 *
 * ONLY LINKS THAT LAND. The client card and the invoice card leave for another
 * module because those two screens genuinely read `?focus=` and will select the
 * record. Transit orders, delivery notes and the vault do NOT — their screens
 * take no deep-link parameter today — so those cards jump to the tab that holds
 * the rows instead of navigating to a list that would arrive unfiltered and
 * pretend it had found something. A rail of links that quietly land on the
 * wrong row is worse than one that stays honest about where it can go.
 */
function RelatedRail({
  header,
  onJump,
}: {
  header: FileHeader;
  onJump: (tab: File360Tab) => void;
}) {
  const done = header.milestone_done || 0;
  const total = header.milestone_total || 0;
  return (
    <Record360Rail title={tr("Related")}>
        <Record360Card
          label={tr("Client")}
          value={header.client_name || tr("Not set")}
          hint={header.client_id ? tr("Open the client 360") : tr("No client on file")}
          to={
            header.client_id
              ? `/master/clients?focus=${encodeURIComponent(header.client_id)}`
              : undefined
          }
        />
        <Record360Card
          label={tr("Milestones")}
          value={total ? tv("{{done}} of {{total}} done", { done: num(done), total: num(total), context: "milestones" }) : tr("None yet")}
          hint={stageName(header.current_milestone, header.current_milestone_en) || undefined}
          onClick={() => onJump("milestones")}
        />
        <Record360Card
          label={tr("Carrier")}
          value={header.rate_provider_name || tr("Not confirmed")}
          hint={header.incoterm ? `Incoterm ${header.incoterm}` : undefined}
        />
        <Record360Card
          label={tr("Documents")}
          value={
            header.bl_mawb
              ? `${transportRefLabel(header.service_key)} ${header.bl_mawb}`
              : tr("Open the documents")
          }
          hint={header.vessel_flight || undefined}
          onClick={() => onJump("documents")}
        />
        <ShipmentStartCard header={header} />
    </Record360Rail>
  );
}

/**
 * What the client told us when accepting the quotation online (E2E-37): when
 * the cargo is ready, and who to call at pickup and at delivery. Shown only
 * when they answered; nothing here is asked of the client again.
 */
function ShipmentStartCard({ header }: { header: FileHeader }) {
  // "Answered" means what the API means by it: one shared rule.
  if (!shipmentStart.answeredAny(header)) return null;
  const people = [
    { label: trc("Pickup", "cargo"), name: header.pickup_contact_name, phone: header.pickup_contact_phone },
    { label: tr("Delivery"), name: header.delivery_contact_name, phone: header.delivery_contact_phone },
  ].filter((c) => c.name || c.phone);
  // Its own lines, never the shared card's one cut-off hint: a number nobody
  // can read to the end is a number nobody can call.
  return (
    <div className="w-full rounded-lg border bg-card px-3.5 py-2.5 sm:col-span-2">
      <span className="micro uppercase tracking-wide">{tr("Cargo Ready")}</span>
      <span className="mt-1 block text-sm font-medium text-foreground">
        {header.cargo_ready_date ? dateFmt(header.cargo_ready_date) : tr("Not given")}
      </span>
      {people.length > 0 && (
        <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
          {people.map((c) => (
            <React.Fragment key={c.label}>
              <dt className="text-muted-foreground">{c.label}</dt>
              <dd className="break-words text-foreground">
                {c.name}
                {c.name && c.phone ? " · " : null}
                {c.phone && (
                  <a className="whitespace-nowrap text-primary-ink hover:underline" href={`tel:${c.phone.replace(/[^+\d]/g, "")}`}>
                    {c.phone}
                  </a>
                )}
              </dd>
            </React.Fragment>
          ))}
        </dl>
      )}
    </div>
  );
}

/** Lifecycle readiness banner (consumes the dossier.milestones_completed /
 *  dossier.fully_collected orchestration signals, surfaced via overview.readiness).
 *  Prompts to complete the file once its milestones are done. */
function ReadinessBanner({
  readiness,
  status,
  fileId,
  onChanged,
}: {
  readiness: NonNullable<api.DossierOverview["readiness"]>;
  status: string;
  fileId: string;
  onChanged: () => void;
}) {
  // A status move asks for a different grant per target state. The map is the
  // one the route mounts, so only the moves this role may make are offered.
  const mayMove = useCanMove("MOD-29", transitionActions.operationsFileTransition);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const done = status === "COMPLETED";

  async function complete() {
    setBusy(true);
    setErr(null);
    try {
      await api.transitionDossier(fileId, "COMPLETED");
      onChanged();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-[rgb(var(--ok))]/40 bg-[rgb(var(--ok)/0.08)] px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 text-sm text-foreground">
          {readiness.milestones_complete && (
            <Pill tone="ok">{tr("Milestones complete")}</Pill>
          )}
          {readiness.fully_collected && <Pill tone="ok">{tr("Fully collected")}</Pill>}
          <span className="text-muted-foreground">
            {done
              ? tr("This file is complete.")
              : readiness.ready_to_complete
                ? tr("Ready to complete.")
                : tr("In progress.")}
          </span>
        </div>
        {readiness.ready_to_complete && !done && mayMove("COMPLETED") && (
          <Button size="sm" onClick={complete} loading={busy}>
            {tr("Mark Complete")}
          </Button>
        )}
      </div>
      {err && (
        <div className="mt-2">
          <ErrorState message={err} />
        </div>
      )}
    </div>
  );
}

function MilestonesTab({ fileId, clientId }: { fileId: string; clientId?: string | null }) {
  // The chain, its dates and its actions now live in one component shared with
  // the Milestones screen — two renderings of the same thing had already
  // drifted once (the standalone screen advanced, this one only listed). The
  // client's questions on each stage show here too (tenant review 29 Sep
  // 2026, item 1.7).
  return <MilestoneChain dossierId={fileId} clientId={clientId} />;
}

/**
 * The other modules whose figures a file rolls up. A reader without one sees
 * none of its figures, rows or tiles (owner decision 08/12/2026): costings are
 * MOD-46, cost tracking MOD-47, cash requests MOD-49, invoices MOD-51 and
 * purchase orders MOD-60.
 */
function useFileMoneyAccess() {
  const canOpen = useCanOpenRoute();
  return {
    costing: canOpen("/costing/costing"),
    tracking: canOpen("/costing/cost-tracking"),
    cash: canOpen("/payments/requests"),
    invoices: canOpen("/billing/invoices"),
    purchases: canOpen("/procurement/purchase-orders"),
  };
}

function MoneyTab({ m }: { m: api.DossierOverview["money"] | undefined }) {
  const held = useFileMoneyAccess();
  if (!m) return <span className="micro">{tr("No money data on this file yet.")}</span>;
  const marginMasked = m.dossier_margin == null;
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      {held.invoices && (
      <div className="space-y-1.5">
        <div className="micro mb-2">{tr("Billed (locked final invoices)")}</div>
        <MoneyRow label={tr("Service HT")} value={money(m.service_ht)} />
        <MoneyRow
          label={tr("Disbursement (Pass-through)")}
          value={money(m.disbursement_total)}
        />
        <MoneyRow label={tr("VAT")} value={money(m.vat_total)} />
        <MoneyRow label={tr("Revenue HT")} value={money(m.revenue_ht)} />
        <MoneyRow label={tr("Total TTC")} value={money(m.billed_ttc)} strong />
      </div>
      )}
      {(held.costing || held.tracking) && (
      <div className="space-y-1.5">
        <div className="micro mb-2">{tr("Costs")}</div>
        {held.costing && (
          <>
            <MoneyRow
              label={tr("Planned Service Cost")}
              value={money(m.planned_service_cost)}
            />
            <MoneyRow
              label={tr("Planned Débours")}
              value={money(m.planned_disbursement)}
            />
            <MoneyRow label={tr("Planned Total")} value={money(m.planned_cost)} />
          </>
        )}
        {held.tracking && (
          <MoneyRow label={tr("Actual (GL)")} value={money(m.actual_cost)} strong />
        )}
      </div>
      )}
      {/* Revenue less actual cost: only for a reader who holds both halves. */}
      {held.invoices && held.tracking && (
      <div className="space-y-1.5">
        <div className="micro mb-2">{tr("File margin")}</div>
        {marginMasked ? (
          <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
            {tr("Restricted for your role.")}
          </div>
        ) : (
          <>
            <MoneyRow
              label={tr("Margin (Revenue HT Less Actual Costs)")}
              value={money(m.dossier_margin)}
              strong
              toneCls={
                Number(m.dossier_margin) < 0
                  ? "font-medium text-[rgb(var(--warn))]"
                  : "font-medium text-primary-ink"
              }
            />
            <MoneyRow
              label={tr("Margin %")}
              value={
                m.margin_percent != null ? `${num(m.margin_percent)}%` : ""
              }
            />
          </>
        )}
      </div>
      )}
      {held.costing && held.tracking && (
      <div className="space-y-1.5">
        <div className="micro mb-2">{tr("Budget vs actual")}</div>
        <MoneyRow label={tr("Budget (Costing)")} value={money(m.budget?.budget)} />
        <MoneyRow label={tr("Actual")} value={money(m.budget?.actual)} />
        <MoneyRow
          label={m.budget?.variance_percent != null ? tv("Variance ({{percent}}%)", { percent: num(m.budget.variance_percent) }) : tr("Variance")}
          value={money(m.budget?.variance)}
          strong
          toneCls={
            m.budget?.over_budget
              ? "font-medium text-[rgb(var(--warn))]"
              : "font-medium text-foreground"
          }
        />
      </div>
      )}
    </div>
  );
}

function PeopleTab({
  people,
}: {
  people: api.DossierOverview["people"] | undefined;
}) {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <div className="space-y-1.5">
        <div className="mb-2 flex items-center gap-2">
          <span className="micro">{trc("Costing", "sheet")}</span>
          {/* 12766: the reference is a LINK now. The one screen that tells you
              a file has a costing was the one place you could not open it. */}
          {people?.costing?.doc_number &&
            (people.costing.costing_id ? (
              <AccessLink
                className="num micro underline-offset-2 hover:underline"
                whenDenied="text"
                to={`/costing/costing/${people.costing.costing_id}`}
              >
                {people.costing.doc_number}
              </AccessLink>
            ) : (
              <span className="num micro">{people.costing.doc_number}</span>
            ))}
          {people?.costing?.status && (
            <Pill tone={tone(people.costing.status)}>
              {statusLabel(people.costing.status)}
            </Pill>
          )}
        </div>
        {people?.costing ? (
          <>
            <PersonRow role={tr("Validator")} p={people.costing.validator} />
            {/* Who actually did it, when that is not the person it was
                addressed to — crediting the named validator for someone
                else's decision is a Separation-of-Duties record that lies. */}
            {people.costing.validated_by &&
              people.costing.validated_by.user_id !==
                people.costing.validator?.user_id && (
                <PersonRow
                  role={tr("Validated By")}
                  p={people.costing.validated_by}
                />
              )}
            <PersonRow role={tr("Approver")} p={people.costing.approver} />
          </>
        ) : (
          <span className="micro">{tr("No costing sheet on this file yet.")}</span>
        )}
      </div>
      <div className="space-y-1.5">
        <div className="mb-2 flex items-center gap-2">
          <span className="micro">{tr("Final Invoice")}</span>
          {people?.invoice?.doc_number && (
            <span className="num micro">{people.invoice.doc_number}</span>
          )}
          {people?.invoice?.status && (
            <Pill tone={tone(people.invoice.status)}>
              {invoiceStatus(people.invoice.status)}
            </Pill>
          )}
        </div>
        {people?.invoice ? (
          <>
            <PersonRow role={tr("Issuer")} p={people.invoice.issuer} />
            <PersonRow role={tr("Validator")} p={people.invoice.validator} />
            <PersonRow role={tr("Approver")} p={people.invoice.approver} />
          </>
        ) : (
          <span className="micro">{tr("No final invoice on this file yet.")}</span>
        )}
      </div>
    </div>
  );
}

function DocumentsTab({ d }: { d: api.DossierOverview }) {
  const docs = d.document_rows;
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const held = useFileMoneyAccess();
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {held.invoices && <Stat label={tr("Invoices")} value={num(d.invoicing.count)} />}
        {held.purchases && (
          <Stat
            label={tr("Purchase Orders")}
            value={`${num(d.procurement.po_count)} · ${money(d.procurement.po_total)}`}
          />
        )}
        <Stat
          label={tr("Transit Orders")}
          value={num(d.documents.transit_orders)}
        />
        <Stat
          label={tr("Delivery Notes")}
          value={num(d.documents.delivery_notes)}
        />
        {held.costing && (
          <>
            <Stat
              label={tr("Planned Services")}
              value={money(d.money?.planned_service_cost)}
            />
            <Stat
              label={tr("Planned Disbursements")}
              value={money(d.money?.planned_disbursement)}
            />
          </>
        )}
      </div>

      {held.costing && (
      <DocGroup
        title={tr("Costings")}
        rows={docs?.costings || []}
        empty={tr("No costing documents on this file.")}
        keyOf={(r) => r.costing_id}
        render={(r) => (
          <DocRow
            label={
              <AccessLink whenDenied="text" className="num text-sm font-medium text-primary-ink underline underline-offset-2" to={`/costing/costing/${r.costing_id}`}>
                {r.ref || tr("Unnumbered Draft")}
              </AccessLink>
            }
          >
            {r.status ? <Pill tone={tone(r.status)}>{statusLabel(r.status)}</Pill> : null}
            <span className="num micro">{money(r.total_ttc, r.currency || undefined)}</span>
            <DocButton docType="COSTING" id={r.costing_id} title={r.ref || trc("Costing", "sheet")} label={tr("View")} />
          </DocRow>
        )}
      />
      )}
      {held.cash && (
      <DocGroup
        title={tr("Cash Requests")}
        rows={docs?.cashRequests || []}
        empty={tr("No cash requests on this file.")}
        keyOf={(r) => r.cash_request_id}
        render={(r) => (
          <DocRow
            label={
              <AccessLink whenDenied="text" className="num text-sm font-medium text-primary-ink underline underline-offset-2" to={`/payments/requests/${r.cash_request_id}`}>
                {r.ref || tr("Draft")}
              </AccessLink>
            }
          >
            {r.status ? <Pill tone={tone(r.status)}>{cashStatusLabel(r.status)}</Pill> : null}
            <span className="num micro">
              {money(r.disbursed_amount, r.currency || undefined)} / {money(r.amount, r.currency || undefined)}
            </span>
            <DocButton docType="CASH_REQUEST" id={r.cash_request_id} title={r.ref || tr("Cash Request")} label={tr("View")} />
          </DocRow>
        )}
      />
      )}

      {held.invoices && (
      <DocGroup
        title={tr("Invoices")}
        rows={docs?.invoices || []}
        empty={tr("No invoices on this file.")}
        keyOf={(r) => r.invoice_id}
        render={(r) => (
          <DocRow
            label={
              <span className="num text-sm text-foreground">
                {r.ref || tr("Draft")}
              </span>
            }
          >
            {r.status && <Pill tone={tone(r.status)}>{invoiceStatus(r.status)}</Pill>}
            <span className="num micro">{money(r.total_ttc)}</span>
            <DocButton
              docType={
                r.type === "CREDIT_NOTE" ? "CREDIT_NOTE" : "FINAL_INVOICE"
              }
              id={r.invoice_id}
              title={r.ref || tr("Draft Invoice")}
              label={tr("View")}
            />
          </DocRow>
        )}
      />
      )}
      <DocGroup
        title={tr("Vault Documents")}
        rows={docs?.vault || []}
        empty={tr("No documents in the vault for this file.")}
        keyOf={(r) => r.doc_id}
        render={(r) => (
          <DocRow
            label={
              <span className="text-sm text-foreground">
                {r.doc_type ? humanizeKey(r.doc_type) : tr("Document")}
                {r.version_no && r.version_no > 1 ? ` · v${r.version_no}` : ""}
              </span>
            }
          >
            <span className="micro">{dateFmt(r.created_at)}</span>
            {r.status ? <Pill tone={tone(r.status)}>{humanizeKey(r.status)}</Pill> : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setPreview({
                doc_id: r.doc_id,
                title: r.original_name || (r.doc_type ? humanizeKey(r.doc_type) : tr("Document")),
                filename: r.original_name,
              })}
            >
              {tr("Preview")}
            </Button>
          </DocRow>
        )}
      />
      {/*
       * SUPPORTING DOCUMENTS (MOD-76 Q8, owner naming — "Supporting
       * documents", NOT "Cost proofs"). Section inside the Documents tab per
       * the guide's recommended placement; the correction table upstream
       * records the owner picked the name over the guide's "Cost Proofs".
       *
       * Grouped BY BUDGET LINE, because the question asked of this section
       * is "what proves what was spent on THIS line" — the Vault group above
       * answers "what documents live on the file".
       */}
      {(() => {
        const rows = docs?.supportingDocs || [];
        // First-seen order of line_no (the server sorts it) — a document is
        // attached to ONE line, so partition by the line's label.
        const groups = new Map<string, typeof rows>();
        for (const r of rows) {
          const key = r.line_label || tr("Not assigned to a line");
          const g = groups.get(key) || [];
          g.push(r);
          groups.set(key, g);
        }
        return (
          <div>
            <div className="micro mb-2">{tr("Supporting documents")}</div>
            {rows.length ? (
              <div className="space-y-3">
                {[...groups.entries()].map(([lineLabel, g]) => (
                  <div key={lineLabel}>
                    <div className="text-micro uppercase text-muted-foreground">{lineLabel}</div>
                    <ul className="mt-1 space-y-1.5">
                      {g.map((r) => (
                        <li key={r.recon_document_id}>
                          <DocRow
                            label={
                              <span className="text-sm text-foreground">
                                {r.note || r.original_name || humanizeKey(r.doc_type || "Document")}
                              </span>
                            }
                          >
                            {r.doc_status && <Pill tone={tone(r.doc_status)}>{humanizeKey(r.doc_status)}</Pill>}
                            {r.uploaded_by_name && <span className="micro">{r.uploaded_by_name}</span>}
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setPreview({
                                doc_id: r.doc_id,
                                title: r.note || r.original_name || tr("Supporting document"),
                                filename: r.original_name,
                              })}
                            >
                              {tr("Preview")}
                            </Button>
                          </DocRow>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : (
              <p className="micro text-muted-foreground">
                {tr("No supporting documents on this file yet: receipts attached on the reconciliation sheet land here, on their budget line.")}
              </p>
            )}
          </div>
        );
      })()}
      <DocGroup
        title={tr("Transit Orders")}
        rows={docs?.transit || []}
        empty={tr("No transit orders on this file.")}
        keyOf={(r) => r.transit_order_id}
        render={(r) => (
          <DocRow
            label={
              <span className="num text-sm text-foreground">
                {r.ref || tr("Draft")}
              </span>
            }
          >
            {r.customs_regime && <Pill tone="mute">{r.customs_regime}</Pill>}
            {r.service_direction ? <span className="micro">{humanizeKey(r.service_direction)}</span> : null}
            <span className="num micro">{money(r.declared_value)}</span>
            <DocButton
              docType="TRANSIT_ORDER"
              id={r.transit_order_id}
              title={r.ref || tr("Transit Order")}
              label={tr("View")}
            />
          </DocRow>
        )}
      />
      <DocGroup
        title={tr("Delivery Notes")}
        rows={docs?.delivery || []}
        empty={tr("No delivery notes on this file.")}
        keyOf={(r) => r.delivery_note_id}
        render={(r) => (
          <DocRow
            label={
              <span className="num text-sm text-foreground">
                {r.ref || tr("Draft")}
              </span>
            }
          >
            <span className="text-sm text-muted-foreground">
              {r.consignee || ""}
            </span>
            <span className="micro">{dateFmt(r.created_at)}</span>
            <DocButton
              docType="DELIVERY_NOTE"
              id={r.delivery_note_id}
              title={r.ref || tr("Delivery Note")}
              label={tr("View")}
            />
          </DocRow>
        )}
      />
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

/**
 * The lifecycle controls, in the 360 itself.
 *
 * They used to exist only on the list row, so acting on the file you were
 * reading meant closing it, finding the row again and hoping the filter had not
 * moved it. Same two transitions the table offers (OPEN → IN_PROGRESS →
 * COMPLETED), same endpoint.
 */
function FileActions({
  header,
  onEdit,
  onChanged,
}: {
  header: FileHeader;
  onEdit?: () => void;
  onChanged: () => void;
}) {
  const can = useCan("MOD-29");
  // A status move asks for a different grant per target state. The map is the
  // one the route mounts, so only the moves this role may make are offered.
  const mayMove = useCanMove("MOD-29", transitionActions.operationsFileTransition);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const next =
    header.status === "OPEN"
      ? "IN_PROGRESS"
      : header.status === "IN_PROGRESS"
        ? "COMPLETED"
        : null;

  async function advance() {
    if (!next) return;
    setBusy(true);
    setErr(null);
    try {
      await api.transitionDossier(header.dossier_id, next);
      onChanged();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {err && (
        <span className="micro text-[rgb(var(--bad))]" role="alert">
          {err}
        </span>
      )}
      {onEdit && can("edit") && (
        <Button size="sm" variant="ghost" onClick={onEdit}>
          {tr("Edit")}
        </Button>
      )}
      {next && mayMove(next) && (
        <Button size="sm" variant="outline" loading={busy} onClick={advance}>
          {next === "IN_PROGRESS" ? trc("Start", "file") : tr("Complete")}
        </Button>
      )}
    </div>
  );
}

/** The identity block: reference, what it is, and where it is going. Page-only —
 *  in the modal the dialog's own title bar says all of this. */
function FileHeaderCard({
  header,
  onEdit,
  onChanged,
}: {
  header: FileHeader;
  onEdit?: () => void;
  onChanged: () => void;
}) {
  const svc = serviceLabel(header);
  const route = routeLabel(header);
  return (
    <Record360Header
      title={header.ref}
      titleClassName="num"
      subtitle={header.title}
      pills={
        <>
          <Pill tone={tone(header.status)}>{fileStatus(header.status)}</Pill>
          {svc && <Pill tone="mute">{svc}</Pill>}
        </>
      }
      meta={[
        header.client_name,
        route,
        header.eta && `ETA ${dateFmt(header.eta)}`,
        header.bl_mawb &&
          `${transportRefLabel(header.service_key)} ${header.bl_mawb}`,
      ]}
      actions={
        <FileActions header={header} onEdit={onEdit} onChanged={onChanged} />
      }
    />
  );
}

/**
 * The 360 itself. Both shells render this; neither adds content of its own.
 *
 * `variant` decides only what the shell has ALREADY drawn: the dialog puts the
 * reference and the client in its title bar, so the page draws the header card
 * and the modal does not. Everything below the header is identical, which is the
 * point — a phone and a desktop are looking at the same file.
 */
export function OperationFile360({
  fileId,
  variant = "page",
  onEdit,
  onChanged,
}: {
  fileId: string;
  variant?: "page" | "modal";
  /** Opens the edit form. Omitted where there is nowhere to open it. */
  onEdit?: () => void;
  /** The list behind this view reloads when the file's status changes. */
  onChanged?: () => void;
}) {
  const ov = useResource(() => api.getOverview(fileId), [fileId]);
  // `?tab=` rather than `useState`: a colleague can be sent straight to the
  // Money tab of a file, and the tab survives a refresh. `useUrlTab` writes with
  // `replace`, so reading a file does not fill the back button with its own tabs.
  const [tab, setTab] = useUrlTab<File360Tab>(FILE_360_TABS, "details");
  const d = ov.data;

  // `ov.reload` is a stable callback; `ov` itself is a fresh object every
  // render, so depending on the object would rebuild this on every one.
  const { reload: reloadOverview } = ov;
  const reload = React.useCallback(() => {
    reloadOverview();
    onChanged?.();
  }, [reloadOverview, onChanged]);

  if (ov.loading) return <SkeletonTable rows={5} cols={4} />;
  if (ov.error) return <ErrorState message={ov.error} />;
  if (!d)
    return (
      <EmptyState
        title={tr("Not found")}
        hint={tr("This operations file could not be loaded.")}
      />
    );

  const header = d.dossier;
  const msDone = header.milestone_done || 0;
  const msTotal = header.milestone_total || 0;
  const docCount =
    (d.documents.invoices ?? d.invoicing.count) +
    d.documents.transit_orders +
    d.documents.delivery_notes +
    (d.documents.vault ?? 0);
  // The Containers tab exists only for service types that carry boxes. A file
  // deep-linked to `?tab=containers` that does not capture them falls back to
  // Details rather than showing a tab that is not in the strip.
  const capturesContainers = header.captures_containers === true;
  const activeTab: File360Tab =
    tab === "containers" && !capturesContainers ? "details" : tab;
  // Counts ride the label because `Segmented` takes a string — and they are the
  // TRUE counts from the response, not the length of the capped row lists.
  const count: Partial<Record<File360Tab, string>> = {
    containers: header.container_boxes ? String(header.container_boxes) : undefined,
    milestones: msTotal ? `${msDone}/${msTotal}` : undefined,
    queries: d.queries?.count ? String(d.queries.count) : undefined,
    documents: docCount ? String(docCount) : undefined,
  };
  // Nine sections, some with a count. They used to be a `<Segmented>` with the
  // count baked into the label string — a radio group of nine on a phone, which
  // wrapped onto three lines and read as a set of filters. `SectionTabs` is the
  // shared section strip every other 360 uses: one scrollable row, the count in
  // its own badge, the active section centred.
  const tabs = FILE_360_TABS.filter(
    (value) => value !== "containers" || capturesContainers,
  ).map((value) => ({
    value,
    label: tr(TAB_LABEL[value]),
    count: count[value],
  }));

  return (
    <div className="space-y-5">
      {variant === "page" ? (
        <FileHeaderCard header={header} onEdit={onEdit} onChanged={reload} />
      ) : (
        <FileActions header={header} onEdit={onEdit} onChanged={reload} />
      )}

      {/* Every tile is a drill-in: the figure names a tab that explains it, so
          "why is 95.7M outstanding" is one click rather than a hunt. */}
      <KpiRow stack>
        <KpiTile
          label={tr("Planned Cost")}
          value={money(d.costing.planned_cost)}
          hint={
            d.costing.doc_number
              ? `${d.costing.doc_number}${d.costing.status ? ` · ${statusLabel(d.costing.status)}` : ""}`
              : undefined
          }
          onClick={() => setTab("money")}
          ariaLabel={tr("Planned cost: open the Money tab")}
        />
        <KpiTile
          label={tr("Actual Cost")}
          value={money(d.costs.actual_cost)}
          hint={d.costs.gl_entries === 1 ? tr("1 ledger entry") : tv("{{n}} ledger entries", { n: num(d.costs.gl_entries) })}
          onClick={() => setTab("money")}
          ariaLabel={tr("Actual cost: open the Money tab")}
        />
        <KpiTile
          label={tr("Billed")}
          value={money(d.invoicing.billed_ttc)}
          tone="ok"
          hint={!d.invoicing.count ? tr("No invoice yet") : d.invoicing.count === 1 ? tr("1 invoice") : tv("{{n}} invoices", { n: num(d.invoicing.count) })}
          onClick={() => setTab("documents")}
          ariaLabel={tr("Billed: open the Documents tab")}
        />
        <KpiTile
          label={tr("Outstanding")}
          value={money(d.invoicing.outstanding)}
          tone="warn"
          onClick={() => setTab("money")}
          ariaLabel={tr("Outstanding: open the Money tab")}
        />
      </KpiRow>

      {d.readiness &&
        (d.readiness.ready_to_complete ||
          d.readiness.fully_collected ||
          header.status === "COMPLETED") && (
          <ReadinessBanner
            readiness={d.readiness}
            status={header.status}
            fileId={fileId}
            onChanged={reload}
          />
        )}

      <SectionTabs
        label={tr("Operations File Sections")}
        value={activeTab}
        onChange={setTab}
        sticky
        tabs={tabs}
      />

      {activeTab === "details" && (
        <DetailsTab fileId={fileId} header={header} onJump={setTab} />
      )}
      {activeTab === "containers" && <ContainersTab fileId={fileId} />}
      {activeTab === "itinerary" && <ItineraryEditor dossierId={fileId} />}
      {activeTab === "milestones" && <MilestonesTab fileId={fileId} clientId={header.client_id} />}
      {activeTab === "tasks" && <FileTasksTab fileId={fileId} />}
      {activeTab === "queries" && <QTickets dossierId={fileId} />}
      {activeTab === "money" && <MoneyTab m={d.money} />}
      {activeTab === "people" && <PeopleTab people={d.people} />}
      {activeTab === "documents" && <DocumentsTab d={d} />}
    </div>
  );
}

/**
 * The phone shell. Opened over the list from `?focus=<id>`, dismissed like any
 * other sheet — which is what a detail view has to be on a viewport where a
 * full-page drill-in is a navigation dead end.
 *
 * `ref` and `clientLabel` come from the list row so the dialog can name itself
 * on the first frame; everything inside comes from the response.
 */
export function OperationFile360Modal({
  file,
  clientLabel,
  onClose,
  onEdit,
  onChanged,
}: {
  file: api.Dossier;
  clientLabel: string;
  onClose: () => void;
  onEdit?: () => void;
  onChanged?: () => void;
}) {
  const svc = serviceLabel(file);
  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      wrapTitle
      title={tv("Operations File {{ref}}", { ref: file.ref })}
      description={[clientLabel, svc].filter(Boolean).join(" · ")}
    >
      <OperationFile360
        fileId={file.dossier_id}
        variant="modal"
        onEdit={onEdit}
        onChanged={onChanged}
      />
    </Dialog>
  );
}

/**
 * `/operations/files/:fileId` — the desktop shell.
 *
 * A full route for the same reason the entity and treasury 360s have theirs: a
 * file reference gets pasted into an email, and "open Operations, then Files,
 * then find SBX-2026-0001" is not a link.
 */
export function OperationFile360Page() {
  const { fileId = "" } = useParams();
  const [editing, setEditing] = React.useState(false);
  /*
   * THE FILE ROW ITSELF, alongside the 360 rollup — and it is not a duplicate
   * fetch for the sake of one.
   *
   * `DossierForm` edits an `api.Dossier`: every writable column, including the
   * dozen the 360 header has no reason to carry. Editing in place is what makes
   * this a workbench rather than a read-out, and the alternative — bouncing back
   * to the list to open the same file's form — is the round trip the page exists
   * to remove. It also names this step for the back-arrow tooltip.
   */
  const file = useResource(() => api.getDossier(fileId), [fileId]);
  useTrailTitle(file.data?.ref ? tv("Operations File {{ref}}", { ref: file.data.ref }) : null);

  // The back link, the width and the hand-off to the phone's sheet are the same
  // three things on every 360 — see components/record-360.tsx.
  return (
    <Record360Page
      basePath="/operations/files"
      backLabel={tr("Operations files")}
      id={fileId}
    >
      <OperationFile360
        fileId={fileId}
        variant="page"
        onEdit={file.data ? () => setEditing(true) : undefined}
        onChanged={file.reload}
      />
      {editing && file.data && (
        <DossierForm
          row={file.data}
          onClose={() => setEditing(false)}
          onSaved={file.reload}
        />
      )}
    </Record360Page>
  );
}
