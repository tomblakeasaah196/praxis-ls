/**
 * Operations file 360° — the per-file rollup, in Details / Containers / Extra
 * Charges / Itinerary / Milestones / Queries / Money / People / Documents /
 * Supporting Documents.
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
import * as React from "react";
import { useParams } from "react-router-dom";
import { shipmentStart } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import {
  Record360Card,
  Record360Page,
  Record360Rail,
} from "@/components/record-360";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SectionTabs } from "@/components/ui/section-tabs";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { StepBar } from "@/components/ui/workflow";
import { RecordDetails } from "@/components/record-details";
import { WorksheetActions, WorksheetHeader } from "@/components/worksheet";
// A status is never shown raw (FRONTEND_GUIDE §5). The module that owns it says
// how it is said out loud, so these maps are read rather than copied.
import { statusLabel } from "@/features/costing/costing-model";
import { DepositInvoiceDialog } from "@/features/finance/deposit-invoice-dialog";
import { useDepositRights } from "@/features/finance/deposit-views";
import { invoiceStatus } from "@/features/finance/shared";
import { fileStatusLabel } from "@/features/masterdata/service-type-labels";
import { stageName } from "@/features/workspace/labels";
import { dateFmt, money, num, percentFmt } from "@/lib/format";
import { currentLocale, tr, trc, tv } from "@/lib/i18n";
import { costingName } from "@/lib/record-label";
import * as api from "@/lib/operations-api";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { useResource } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { budgetWord, signed } from "@/features/costing/budget-words";
import { MoneyRow, PersonRow } from "./components";
import { ClosedFile } from "./closed-file";
import { ContainerEditor } from "./container-editor";
import { FileDocumentsTab } from "./file-documents-tab";
import { FileExtraCharges } from "./file-extra-charges";
import { FileReportWindow } from "./file-report-window";
import { FileSupportingDocuments } from "./file-supporting-documents";
import { FileTasksTab } from "./file-tasks";
import { InChargeDialog } from "./in-charge-dialog";
import { ItineraryEditor } from "./itinerary-editor";
import { MilestoneChain } from "./milestone-chain";
import { PaperHistoryDialog } from "./paper-history";
import { QTickets } from "./q-tickets";
import { originMissingLabel, routeLabel, serviceLabel, tone, transportRefLabel } from "./shared";
import { FileReceivables } from "./file-receivables";
// The shared shipment/service details (0660): the same component every document,
// costing and quotation renders, so what ops sees on the file and what a client
// sees on an invoice are one projection, not two.
import { ContainerSummary, ShipmentDetailsPanel } from "./shipment-details";
import { useFileEdit } from "./use-file-edit";
import { useFileMoneyAccess } from "./use-file-money-access";
import { isClosed, isOver, nextMove, useFileMoves } from "./use-file-moves";
import { TypedContext, useTypedGuard } from "./use-typed-guard";

/** The file's own header, as the 360 response returns it. */
type FileHeader = api.DossierOverview["dossier"];

export type File360Tab =
  | "details"
  | "containers"
  | "extra-charges"
  | "itinerary"
  | "milestones"
  | "tasks"
  | "queries"
  | "money"
  | "people"
  | "documents"
  | "supporting-documents";

/** Tab order. `details` is first and is the default: what is actually moving is
 *  the question every other tab is about. `containers` sits next to it and is
 *  shown only when the service type captures equipment (see the render). */
export const FILE_360_TABS: readonly File360Tab[] = [
  "details",
  "containers",
  "extra-charges",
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
  // The proofs of the file's costs, cost line by cost line (BIL-04).
  "supporting-documents",
] as const;

const TAB_LABEL: Record<File360Tab, string> = {
  details: "Details",
  containers: "Containers",
  "extra-charges": "Extra Charges",
  itinerary: "Itinerary",
  milestones: "Milestones",
  tasks: "Tasks",
  queries: "Queries",
  money: "Money",
  people: "People",
  documents: "Documents",
  "supporting-documents": "Supporting Documents",
};

/** What is moving, as the reader's language has it, and the equipment on it. */
function useShipment(fileId: string) {
  // Fresh on every visit: the file's form and the container editor change it.
  return useResource(() => api.getShipmentDetails(fileId), [fileId, currentLocale()], { fresh: true });
}

/**
 * What this file is about, and what it touches.
 *
 * The panel is service-type-agnostic (see shipment-details.tsx): a sea file
 * shows a Bill of Lading and a route, a warehousing file a warehouse and a
 * bonded status, and neither renders a placeholder for the other's vocabulary.
 */
function DetailsTab({
  fileId,
  header,
  onJump,
  onChanged,
}: {
  fileId: string;
  header: FileHeader;
  onJump: (tab: File360Tab) => void;
  onChanged: () => void;
}) {
  // The containers are saved with PUT /operations/:id/containers, MOD-29 `edit`.
  const can = useCan("MOD-29");
  const mayEdit = can("edit") && !isClosed(header.status);
  const [editing, setEditing] = React.useState(false);
  const details = useShipment(fileId);
  const block = details.data?.containers;

  return (
    <div className="space-y-5">
      {details.error ? (
        <ErrorState message={details.error} />
      ) : (
        <ShipmentDetailsPanel
          data={details.data}
          action={
            block?.enabled && mayEdit ? (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                {block.lines.length ? tr("Edit Containers") : tr("Add Containers")}
              </Button>
            ) : null
          }
        />
      )}
      <RelatedRail header={header} onJump={onJump} onChanged={onChanged} />
      <RecordDetails kind="dossier" id={fileId} readWith={header} />
      {editing && block && (
        <ContainerEditor
          dossierId={fileId}
          onClose={() => setEditing(false)}
          onSaved={() => details.reload()}
        />
      )}
    </div>
  );
}

/**
 * Just the boxes on the file: the numbers a delivery note is signed against have
 * a tab of their own. Shown only when the service type captures containers (the
 * tab itself is gated in the render); it opens the same editor Details does.
 */
function ContainersTab({ fileId, status }: { fileId: string; status: string }) {
  const can = useCan("MOD-29");
  const mayEdit = can("edit") && !isClosed(status);
  const [editing, setEditing] = React.useState(false);
  const details = useShipment(fileId);
  const block = details.data?.containers;

  if (details.loading) return <SkeletonTable rows={3} cols={3} />;
  if (details.error) return <ErrorState message={details.error} />;
  if (!block?.enabled) return <EmptyState title={tr("This service does not use containers")} />;

  return (
    <div className="space-y-4">
      {block.lines.length ? (
        <>
          {mayEdit && (
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                {tr("Edit Containers")}
              </Button>
            </div>
          )}
          <ContainerSummary block={block} />
        </>
      ) : (
        <EmptyState
          title={tr("No containers yet")}
          hint={mayEdit ? tr("Say how many of each type. The numbers can follow with the Bill of Lading.") : undefined}
          action={
            mayEdit && (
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
          onClose={() => setEditing(false)}
          onSaved={() => details.reload()}
        />
      )}
    </div>
  );
}

/**
 * What else this file touches. The client card leaves for another module, whose
 * screen reads `?focus=` and selects the record; the others jump to the tab that
 * holds the answer, because a link that lands on an unfiltered list pretends to
 * have found something.
 */
function RelatedRail({
  header,
  onJump,
  onChanged,
}: {
  header: FileHeader;
  onJump: (tab: File360Tab) => void;
  onChanged: () => void;
}) {
  const done = header.milestone_done || 0;
  const total = header.milestone_total || 0;
  return (
    <Record360Rail title={tr("Related")}>
      {header.client_name && (
        <Record360Card
          label={tr("Client")}
          value={header.client_name}
          to={header.client_id ? `/master/clients?focus=${encodeURIComponent(header.client_id)}` : undefined}
        />
      )}
      <InChargeCard header={header} onChanged={onChanged} />
      <Record360Card
        label={tr("Milestones")}
        value={total ? tv("{{done}} of {{total}} stages complete", { done: num(done), total: num(total) }) : tr("None yet")}
        hint={stageName(header.current_milestone, header.current_milestone_en) || undefined}
        onClick={() => onJump("milestones")}
      />
      <Record360Card
        label={tr("Carrier")}
        value={header.rate_provider_name || tr("Not confirmed")}
        hint={header.incoterm ? tv("Incoterm {{code}}", { code: header.incoterm }) : undefined}
      />
      <Record360Card
        label={tr("Documents")}
        value={
          header.bl_mawb
            ? `${transportRefLabel(header.service_key)} ${header.bl_mawb}`
            : tr("Open the Documents")
        }
        hint={header.vessel_flight || undefined}
        onClick={() => onJump("documents")}
      />
      <ShipmentStartCard header={header} />
    </Record360Rail>
  );
}

/** What is worth saying under the name: they left, or nobody follows the file. */
const inChargeNote = (header: FileHeader) =>
  header.in_charge_active === false ? tr("Their login is no longer active: nobody is told about this file.") : undefined;

/**
 * Who follows the file. Whoever may edit it hands it to somebody else from here;
 * for anybody else, and on a closed file, it only says who.
 */
function InChargeCard({ header, onChanged }: { header: FileHeader; onChanged: () => void }) {
  const can = useCan("MOD-29");
  const mayGive = can("edit") && !isClosed(header.status);
  const [giving, setGiving] = React.useState(false);
  return (
    <>
      <Record360Card
        label={tr("Person in Charge")}
        value={header.in_charge_name || tr("Nobody for now")}
        hint={inChargeNote(header) || (mayGive ? (header.owner_ops_id ? tr("Give it to somebody else") : tr("Choose somebody")) : undefined)}
        onClick={mayGive ? () => setGiving(true) : undefined}
      />
      {giving && <InChargeDialog file={header} onClose={() => setGiving(false)} onSaved={onChanged} />}
    </>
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

/** Every milestone done, or every invoice paid: said once. The step it allows is the page's main button. */
function ReadinessBanner({ readiness }: { readiness: NonNullable<api.DossierOverview["readiness"]> }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[rgb(var(--ok))]/40 bg-[rgb(var(--ok)/0.08)] px-4 py-3 text-sm text-foreground">
      {readiness.milestones_complete && <Pill tone="ok">{tr("All Milestones Done")}</Pill>}
      {readiness.fully_collected && <Pill tone="ok">{tr("Fully Paid")}</Pill>}
      {readiness.ready_to_complete && <span>{tr("This file can be completed.")}</span>}
    </div>
  );
}

function MoneyTab({ d }: { d: api.DossierOverview }) {
  const held = useFileMoneyAccess();
  const m = d.money;
  if (!m) return <EmptyState title={tr("No money on this file yet")} />;
  const over = m.budget?.over_budget;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* First, because it is what the Outstanding figure above opens. */}
      {held.invoices && d.receivables && (
        <div className="min-w-0 lg:col-span-2">
          <FileReceivables receivables={d.receivables} outstanding={Number(d.invoicing.outstanding || 0)} />
        </div>
      )}
      {held.invoices && (
        <Panel
          title={tr("Billed")}
          about={tr("From the invoices that are posted, less their credit notes.")}
          bodyClassName="space-y-1.5"
        >
          <MoneyRow label={tr("Services (HT)")} value={money(m.service_ht)} />
          <MoneyRow label={tr("Disbursement (pass-through)")} value={money(m.disbursement_total)} />
          <MoneyRow label={tr("Revenue (HT)")} value={money(m.revenue_ht)} />
          <MoneyRow label={tr("VAT")} value={money(m.vat_total)} />
          <MoneyRow label={tr("Total TTC")} value={money(m.billed_ttc)} strong />
        </Panel>
      )}
      {(held.costing || held.tracking) && (
        <Panel
          title={tr("Costs")}
          about={tr("What is paid for the client counts with the supplier's VAT, as the client pays it back. Our own costs count before VAT.")}
          bodyClassName="space-y-1.5"
        >
          {held.costing && (
            <>
              <MoneyRow label={tr("Planned Services")} value={money(m.planned_service_cost)} />
              <MoneyRow label={tr("Planned Disbursements")} value={money(m.planned_disbursement)} />
              <MoneyRow label={tr("Planned Total")} value={money(m.planned_cost)} strong={!held.tracking} />
            </>
          )}
          {held.tracking && <MoneyRow label={tr("Actual Cost")} value={money(m.actual_cost)} strong />}
        </Panel>
      )}
      {/* Revenue less actual cost: only for a reader who holds both halves. */}
      {held.invoices && held.tracking && (
        <Panel
          title={tr("File Margin")}
          about={tr("What was billed before our VAT, less what the file really cost. An amount paid for the client and billed at cost adds nothing.")}
          bodyClassName="space-y-1.5"
        >
          {m.dossier_margin == null ? (
            <p className="text-sm text-muted-foreground">{tr("Your role does not see the margin.")}</p>
          ) : (
            <>
              <MoneyRow
                label={tr("Margin")}
                value={money(m.dossier_margin)}
                strong
                toneCls={
                  Number(m.dossier_margin) < 0
                    ? "font-medium text-[rgb(var(--warn))]"
                    : "font-medium text-primary-ink"
                }
              />
              {m.margin_percent != null && (
                <MoneyRow label={tr("Margin %")} value={percentFmt(m.margin_percent)} />
              )}
            </>
          )}
        </Panel>
      )}
      {held.costing && held.tracking && (
        <Panel title={tr("Budget and Actual")} bodyClassName="space-y-1.5">
          <MoneyRow label={tr("Budget")} value={money(m.budget?.budget)} />
          <MoneyRow label={tr("Actual")} value={money(m.budget?.actual)} />
          <MoneyRow
            label={
              m.budget?.variance_percent != null
                ? `${budgetWord(m.budget.variance)} (${percentFmt(Math.abs(m.budget.variance_percent))})`
                : budgetWord(m.budget?.variance) || tr("Difference")
            }
            value={signed(m.budget?.variance)}
            strong
            toneCls={over ? "font-medium text-[rgb(var(--warn))]" : "font-medium text-foreground"}
          />
        </Panel>
      )}
    </div>
  );
}

/** Who follows the file, and who prepared, checked and approved its money documents. */
function PeopleTab({
  header,
  people,
  onChanged,
}: {
  header: FileHeader;
  people: api.DossierOverview["people"] | undefined;
  onChanged: () => void;
}) {
  const can = useCan("MOD-29");
  const held = useFileMoneyAccess();
  const [giving, setGiving] = React.useState(false);
  const costing = people?.costing;
  const invoice = people?.invoice;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel
        title={tr("Operations")}
        action={
          can("edit") && !isClosed(header.status) ? (
            <Button size="sm" variant="outline" onClick={() => setGiving(true)}>
              {header.owner_ops_id ? tr("Change") : tr("Choose")}
            </Button>
          ) : undefined
        }
        bodyClassName="space-y-1.5"
      >
        {header.owner_ops_id ? (
          <>
            <PersonRow role={tr("Person in Charge")} p={{ user_id: header.owner_ops_id, name: header.in_charge_name || null }} />
            {inChargeNote(header) && <p className="text-sm text-muted-foreground">{inChargeNote(header)}</p>}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{tr("Nobody is in charge of this file.")}</p>
        )}
      </Panel>
      {giving && <InChargeDialog file={header} onClose={() => setGiving(false)} onSaved={onChanged} />}
      {held.costing && (
        <Panel
          title={tr("Costing")}
          action={costing?.status ? <Pill tone={tone(costing.status)}>{statusLabel(costing.status)}</Pill> : undefined}
          bodyClassName="space-y-1.5"
        >
          {costing ? (
            <>
              {(costing.doc_number || costing.costing_id) &&
                (costing.costing_id ? (
                  <AccessLink
                    className="num inline-block text-sm font-medium text-primary-ink underline underline-offset-2"
                    whenDenied="text"
                    to={`/costing/costing/${costing.costing_id}`}
                  >
                    {costingName(costing.doc_number)}
                  </AccessLink>
                ) : (
                  <span className="num text-sm">{costing.doc_number}</span>
                ))}
              {/* No sheet has had a validator since that step went (OPS-16). */}
              {costing.validator && <PersonRow role={tr("Validator")} p={costing.validator} />}
              {/* Who actually did it, when that is not the person it was
                  addressed to: crediting the named validator for someone else's
                  decision is a Separation-of-Duties record that lies. */}
              {costing.validated_by && costing.validated_by.user_id !== costing.validator?.user_id && (
                <PersonRow role={tr("Validated By")} p={costing.validated_by} />
              )}
              <PersonRow role={tr("Approver")} p={costing.approver} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{tr("No costing on this file yet.")}</p>
          )}
        </Panel>
      )}
      {held.invoices && (
        <Panel
          title={tr("Final Invoice")}
          action={invoice?.status ? <Pill tone={tone(invoice.status)}>{invoiceStatus(invoice.status)}</Pill> : undefined}
          bodyClassName="space-y-1.5"
        >
          {invoice ? (
            <>
              {invoice.doc_number && <span className="num text-sm">{invoice.doc_number}</span>}
              <PersonRow role={tr("Issued By")} p={invoice.issuer} />
              {invoice.validator && <PersonRow role={tr("Validator")} p={invoice.validator} />}
              <PersonRow role={tr("Approver")} p={invoice.approver} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{tr("No final invoice on this file yet.")}</p>
          )}
        </Panel>
      )}
    </div>
  );
}

/**
 * What can be done to the file, on the file, as on every worksheet: one main
 * button, View, the pencil and the three dots (components/worksheet).
 *
 * The main button is the file's next step: Start, or Complete, the strong one
 * only once its milestones are done. View is the file's report, which exists
 * once its work is over: a file has no other printed paper.
 */
function FileActions({
  header,
  ready,
  onExtraCharges,
  onChanged,
}: {
  header: FileHeader;
  /** Every milestone is done, so completing it is the next step. */
  ready: boolean;
  /** Absent where no extra charge is counted, and on their own tab. */
  onExtraCharges?: () => void;
  onChanged: () => void;
}) {
  const can = useCan("MOD-29");
  // The report prints the team's notes and the client's questions, which are the milestones' to show.
  const mayReadReport = useCanUseModule("MOD-31");
  const { mayMove, move, busyId, error, dialog } = useFileMoves(onChanged);
  const form = useFileEdit(header, onChanged);
  const deposits = useDepositRights();
  const [open, setOpen] = React.useState<"deposit" | "report" | "history" | null>(null);
  const closed = isClosed(header.status);
  const step = nextMove(header);
  const busy = busyId !== null;

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <WorksheetActions
        menuLabel={tr("Operations file actions")}
        onChanged={onChanged}
        busy={busy || form.opening}
        next={
          step && mayMove(step)
            ? {
                label: step === "IN_PROGRESS" ? tr("Start the File") : tr("Complete the File"),
                onSelect: () => void move(header, step),
                quiet: step === "COMPLETED" && !ready,
                loading: busy,
              }
            : null
        }
        onView={isOver(header) && mayReadReport ? () => setOpen("report") : null}
        change={can("edit") && !closed ? { kind: "edit", onSelect: () => void form.edit() } : null}
        more={[
          onExtraCharges && { label: tr("Extra Charges"), onSelect: onExtraCharges },
          deposits.ask && header.client_id && !closed && { label: tr("Ask for a Deposit"), onSelect: () => setOpen("deposit") },
        ]}
        onHistory={() => setOpen("history")}
        destructive={[!closed && mayMove("CANCELLED") && { label: tr("Cancel File"), onSelect: () => void move(header, "CANCELLED") }]}
      >
        {form.form}
        {dialog}
        {open === "history" && <PaperHistoryDialog title={tr("Operations File History")} load={() => api.dossierHistory(header.dossier_id)} onClose={() => setOpen(null)} />}
        {open === "report" && <FileReportWindow file={header} onClose={() => setOpen(null)} />}
        <DepositInvoiceDialog open={open === "deposit"} start={{ dossierId: header.dossier_id }} onClose={() => setOpen(null)} />
      </WorksheetActions>
      {(error || form.error) && <ErrorState message={(error || form.error) as string} />}
    </div>
  );
}

/** Which file it is and where it is going. A sheet's title bar has its reference already. */
function FileHeaderCard({ variant, header, actions }: { variant: "page" | "modal"; header: FileHeader; actions: React.ReactNode }) {
  const service = serviceLabel(header);
  return (
    <WorksheetHeader
      variant={variant}
      title={header.ref}
      titleClassName="num"
      subtitle={header.title}
      pills={
        <>
          <Pill tone={tone(header.status)}>{fileStatusLabel(header.status)}</Pill>
          {service && <Pill tone="mute">{service}</Pill>}
          {header.origin_missing && <Pill tone="warn">{originMissingLabel(header.service_key)}</Pill>}
          {variant === "modal" && (
            <span className="text-sm text-muted-foreground">
              {[header.client_name, routeLabel(header)].filter(Boolean).join(" · ")}
            </span>
          )}
        </>
      }
      meta={[
        header.client_name,
        routeLabel(header),
        header.eta && tv("ETA {{date}}", { date: dateFmt(header.eta) }),
        header.bl_mawb && `${transportRefLabel(header.service_key)} ${header.bl_mawb}`,
      ]}
      actions={actions}
    />
  );
}

/**
 * The 360 itself. Both shells render this; neither adds content of its own.
 *
 * `variant` decides only what the shell has ALREADY drawn: the sheet puts the
 * reference in its title bar, so the page draws the header card and the sheet
 * draws a status line instead. Everything below is identical, which is the
 * point: a phone and a desktop are looking at the same file.
 */
export function OperationFile360({
  fileId,
  variant = "page",
  onChanged,
  onNamed,
  onTyped,
}: {
  fileId: string;
  variant?: "page" | "modal";
  /** The list behind this view reloads when the file's status changes. */
  onChanged?: () => void;
  /** The sheet around this view learns its title from the file itself. */
  onNamed?: (ref: string) => void;
  /** The sheet around this view asks before it closes over something typed. */
  onTyped?: (unsaved: boolean) => void;
}) {
  // Fresh on every visit: it adds up what a dozen other screens write.
  const ov = useResource(() => api.getOverview(fileId), [fileId], { fresh: true });
  const held = useFileMoneyAccess();
  /** Bumped on every change, for the tab that reads the shipment itself. */
  const [stamp, setStamp] = React.useState(0);
  // `?tab=` rather than `useState`: a colleague can be sent straight to the
  // Money tab of a file, and the tab survives a refresh. Each tab pressed is a
  // step for the back arrow; "← Files" and the sheet's ✕ leave in one press.
  const [tab, openTab] = useUrlTab<File360Tab>(FILE_360_TABS, "details");
  const typed = useTypedGuard();
  const { unsaved } = typed;
  React.useEffect(() => onTyped?.(unsaved), [onTyped, unsaved]);
  /** Another tab closes the form of this one: what was typed in it is asked about first. */
  const setTab = (next: File360Tab) => (next === tab ? undefined : typed.guard.leave(() => openTab(next)));
  const d = ov.data;

  // `ov.reload` is a stable callback; `ov` itself is a fresh object every
  // render, so depending on the object would rebuild this on every one.
  const { reload: reloadOverview } = ov;
  const reload = React.useCallback(() => {
    reloadOverview();
    setStamp((n) => n + 1);
    onChanged?.();
  }, [reloadOverview, onChanged]);

  // Names this step for the back arrow and the hold-menu: the route can only
  // ever say "Files", and this screen knows which one.
  useTrailTitle(variant === "page" && d ? tv("Operations File {{ref}}", { ref: d.dossier.ref }) : null);

  const ref = d?.dossier.ref;
  React.useEffect(() => {
    if (ref) onNamed?.(ref);
  }, [ref, onNamed]);

  if (ov.loading) return <SkeletonTable rows={5} cols={4} />;
  if (ov.error) return <ErrorState message={ov.error} />;
  if (!d) return <EmptyState title={tr("Not found")} hint={tr("This operations file could not be loaded.")} />;

  const header = d.dossier;
  const msDone = header.milestone_done || 0;
  const msTotal = header.milestone_total || 0;
  const docCount =
    (held.invoices ? (d.documents.invoices ?? d.invoicing.count) : 0) +
    d.documents.transit_orders +
    d.documents.delivery_notes +
    (d.documents.vault ?? 0);
  // A tab that has nothing to show this reader is not in the strip: containers
  // on a service that carries none, the money of modules they do not hold.
  const hidden: Partial<Record<File360Tab, boolean>> = {
    containers: header.captures_containers !== true,
    "extra-charges": header.extra_charges !== true,
    money: !(held.invoices || held.costing || held.tracking),
    "supporting-documents": !(held.costing || held.tracking || held.cash),
  };
  // A link to a tab this reader does not have lands on Details.
  const activeTab: File360Tab = hidden[tab] ? "details" : tab;
  // The TRUE counts from the response, not the length of the capped row lists.
  const count: Partial<Record<File360Tab, string>> = {
    containers: header.container_boxes ? String(header.container_boxes) : undefined,
    milestones: msTotal ? `${msDone}/${msTotal}` : undefined,
    queries: d.queries?.count ? String(d.queries.count) : undefined,
    documents: docCount ? String(docCount) : undefined,
    "supporting-documents": d.documents.supporting ? String(d.documents.supporting) : undefined,
  };
  const tabs = FILE_360_TABS.filter((value) => !hidden[value]).map((value) => ({
    value,
    // "Queries" alone is the word HR uses for a request to explain oneself.
    label: trc(TAB_LABEL[value], "client"),
    count: count[value],
  }));

  const closed = isClosed(header.status);
  const ready = !closed && d.readiness?.ready_to_complete === true;
  const paid = d.readiness?.fully_collected === true;
  const actions = (
    <FileActions
      header={header}
      ready={ready}
      onExtraCharges={hidden["extra-charges"] || activeTab === "extra-charges" ? undefined : () => setTab("extra-charges")}
      onChanged={reload}
    />
  );

  return (
    <div className="space-y-5">
      <FileHeaderCard variant={variant} header={header} actions={actions} />
      {header.status === "CANCELLED" ? null : (
        <StepBar steps={["OPEN", "IN_PROGRESS", "COMPLETED"].map((key) => ({ key, label: fileStatusLabel(key) }))} current={header.status} />
      )}
      {typed.tabQuestion}
      {typed.linkQuestion}

      {closed && d.closing && <ClosedFile fileId={fileId} status={header.status} closing={d.closing} />}

      {/* Every tile is a drill-in: the figure names a tab that explains it, so
          "why is 95.7M outstanding" is one click rather than a hunt. A reader
          without the module behind a figure does not see its tile. */}
      {(held.costing || held.tracking || held.invoices) && (
        <KpiRow stack>
          {held.costing && (
            <KpiTile
              label={tr("Planned Cost")}
              value={money(d.costing.planned_cost)}
              hint={
                [d.costing.doc_number, d.costing.status && statusLabel(d.costing.status)].filter(Boolean).join(" · ") ||
                undefined
              }
              onClick={() => setTab("money")}
              ariaLabel={tr("Planned cost: open the Money tab")}
            />
          )}
          {held.tracking && (
            <KpiTile
              label={tr("Actual Cost")}
              value={money(d.costs.actual_cost)}
              onClick={() => setTab("money")}
              ariaLabel={tr("Actual cost: open the Money tab")}
            />
          )}
          {held.invoices && (
            <>
              <KpiTile
                label={tr("Billed")}
                value={money(d.invoicing.billed_ttc)}
                tone="ok"
                hint={
                  d.invoicing.count === 1
                    ? tr("1 invoice")
                    : d.invoicing.count
                      ? tv("{{n}} invoices", { n: num(d.invoicing.count) })
                      : undefined
                }
                onClick={() => setTab("documents")}
                ariaLabel={tr("Billed: open the Documents tab")}
              />
              <KpiTile
                label={tr("Outstanding")}
                value={money(d.invoicing.outstanding)}
                tone={Number(d.invoicing.outstanding || 0) > 0 ? "warn" : undefined}
                onClick={() => setTab("money")}
                ariaLabel={tr("Outstanding: see what was paid on each invoice")}
              />
            </>
          )}
        </KpiRow>
      )}

      {d.readiness && (ready || paid) && (
        <ReadinessBanner readiness={{ ...d.readiness, ready_to_complete: ready }} />
      )}

      <SectionTabs
        label={tr("Operations file sections")}
        value={activeTab}
        onChange={setTab}
        sticky
        record={{ kind: tr("Operations file"), name: header.ref }}
        tabs={tabs}
      />

      <TypedContext.Provider value={typed.guard}>
        {activeTab === "details" && <DetailsTab key={stamp} fileId={fileId} header={header} onJump={setTab} onChanged={reload} />}
        {activeTab === "containers" && <ContainersTab fileId={fileId} status={header.status} />}
        {activeTab === "extra-charges" && <FileExtraCharges header={header} stamp={stamp} onContainers={() => setTab("containers")} onChanged={reload} />}
        {activeTab === "itinerary" && <ItineraryEditor dossierId={fileId} closed={closed} />}
        {/* The chain, its dates and its actions are one component shared with the
            Milestones screen, the client's questions on each stage included. */}
        {activeTab === "milestones" && (
          <MilestoneChain dossierId={fileId} clientId={header.client_id} closed={closed} onChanged={reload} />
        )}
        {activeTab === "tasks" && <FileTasksTab fileId={fileId} closed={closed} />}
        {activeTab === "queries" && <QTickets dossierId={fileId} />}
        {activeTab === "money" && <MoneyTab d={d} />}
        {activeTab === "people" && <PeopleTab header={header} people={d.people} onChanged={reload} />}
        {activeTab === "documents" && <FileDocumentsTab d={d} onChanged={reload} />}
        {activeTab === "supporting-documents" && <FileSupportingDocuments file={header} />}
      </TypedContext.Provider>
    </div>
  );
}

/**
 * The phone shell. Opened over the list from `?focus=<id>`, dismissed like any
 * other sheet, which is what a detail view has to be on a viewport where a
 * full-page drill-in is a navigation dead end.
 *
 * It opens on the id alone: a link in an email or an alert leads to any file,
 * and the list behind it holds only its first page.
 */
export function OperationFile360Modal({
  fileId,
  refLabel,
  onClose,
  onChanged,
}: {
  fileId: string;
  /** From the list row when the list holds it, so the sheet has its name at once. */
  refLabel?: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [named, setNamed] = React.useState<string>();
  const [unsaved, setUnsaved] = React.useState(false);
  return (
    // The reference alone, as on the two papers: with a word in front of it, the
    // end of the reference is what a phone cut off.
    // `dirty` only when a tab says it holds something (a tick, a draft kept from
    // another tab); otherwise the window watches its own boxes.
    <Dialog open onClose={onClose} dirty={unsaved || undefined} size="xl" title={named || refLabel || tr("Operations File")}>
      <OperationFile360 fileId={fileId} variant="modal" onChanged={onChanged} onNamed={setNamed} onTyped={setUnsaved} />
    </Dialog>
  );
}

/**
 * `/operations/files/:fileId`, the desktop shell.
 *
 * A full route for the same reason the entity and treasury 360s have theirs: a
 * file reference gets pasted into an email, and "open Operations, then Files,
 * then find SBX-2026-0001" is not a link.
 */
export function OperationFile360Page() {
  const { fileId = "" } = useParams();
  // The back link, the width and the hand-off to the phone's sheet are the same
  // three things on every 360: see components/record-360.tsx.
  return (
    <Record360Page basePath="/operations/files" backLabel={tr("Operations Files")} id={fileId}>
      <OperationFile360 fileId={fileId} variant="page" />
    </Record360Page>
  );
}
