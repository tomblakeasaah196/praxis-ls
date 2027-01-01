/**
 * One purchase request, on its own page (APP-51): where it stands and whose turn
 * it is, then what was asked for and why, how much of it is ordered, and the
 * orders made from it. A page on a desktop
 * (`/procurement/purchase-requests/:requestId`), a sheet over the list on a phone
 * (components/record-360.tsx).
 *
 * What can be DONE is `purchase-request-actions.tsx`. Whoever asked and has no
 * access to Procurement follows it in My Workspace › My Requests.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { entityRoute } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { RefusalCallout } from "@/components/refusal-callout";
import { Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { StepBar } from "@/components/ui/workflow";
import { WorksheetHeader } from "@/components/worksheet";
import { Fact } from "@/features/operations/components";
import { approvalTurn } from "@/lib/approval-state";
import { dateFmt, money, num } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { useCanOpenRoute } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useResource } from "@/lib/use-resource";
import { PurchaseRequestActions } from "./purchase-request-actions";
import { isToOrder, partlyOrdered, prStanding, PURCHASE_REQUESTS_PATH, requestTitle, requestTone } from "./purchase-request-model";
import { useRequestMoves } from "./use-request-moves";

type Step = "ASK" | "APPROVE" | "ORDER" | "ORDERED";
/** Null for one refused for good, before a refusal sent it back: it is on no road any more. */
function stepOf(pr: api.PurchaseRequest): Step | null {
  if (pr.status === "REJECTED") return null;
  if (pr.status === "DRAFT") return "ASK";
  if (pr.status === "SUBMITTED") return "APPROVE";
  return isToOrder(pr) ? "ORDER" : "ORDERED";
}

/** One sentence, for somebody who has never seen a purchase request. */
function hint(pr: api.PurchaseRequestRecord, { approval }: ReturnType<typeof useRequestMoves>): string {
  if (pr.status === "DRAFT" && pr.refusal) return tr("It came back. Correct it, then send it for approval again.");
  if (pr.status === "DRAFT") return tr("A draft: nobody has been asked yet. Submit it to send it for approval.");
  if (pr.status === "SUBMITTED") return approval ? approvalTurn(approval) : tr("Waiting for approval.");
  if (pr.status === "REJECTED") return tr("Refused: nothing is ordered from it.");
  if (partlyOrdered(pr)) return tr("Part of it is ordered. Make another order for the rest, or say that nothing more will be ordered.");
  if (isToOrder(pr)) return tr("Approved. The purchase order can be made from it.");
  return pr.order_state === "ALL" ? tr("Everything on it is ordered.") : tr("Finished: nothing more of it will be ordered.");
}

function Standing({ pr }: { pr: api.PurchaseRequestRecord }) {
  const step = stepOf(pr);
  const moves = useRequestMoves(pr);
  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-xl border bg-card p-4">
        {step ? (
          <StepBar
            current={step}
            steps={[
              { key: "ASK", label: tr("Ask") },
              { key: "APPROVE", label: tr("Approve") },
              { key: "ORDER", label: trc("Order", "step") },
              { key: "ORDERED", label: trc("Ordered", "request") },
            ]}
          />
        ) : null}
        <p className="text-sm text-foreground">{hint(pr, moves)}</p>
      </div>
      <RefusalCallout refusal={pr.refusal} />
    </div>
  );
}

function Lines({ pr }: { pr: api.PurchaseRequestRecord }) {
  if (!pr.lines.length) return <EmptyState title={tr("No items")} />;
  const some = pr.order_state !== "NONE";
  return (
    <Panel title={tr("What Was Asked For")}>
      <Table>
        <THead>
          <TR>
            <TH>{tr("Item")}</TH>
            <TH className="hidden text-right sm:table-cell">{tr("Quantity")}</TH>
            <TH className="hidden text-right sm:table-cell">{tr("Unit Price")}</TH>
            <TH className="text-right">{tr("Amount")}</TH>
          </TR>
        </THead>
        <TBody>
          {pr.lines.map((l, i) => (
            <TR key={i}>
              {/* On a phone the quantity and the price go under the item, so that the amount stays in view. */}
              <TD className="sm:min-w-[12rem]">
                {l.label}
                <span className="micro block sm:hidden">{tv("{{qty}} at {{price}}", { qty: num(l.qty), price: money(l.unit_price) })}</span>
                {some ? (
                  <span className="micro block">
                    {l.to_order > 0
                      ? tv("{{ordered}} of {{asked}} ordered, {{left}} still to order", { ordered: num(l.ordered), asked: num(l.qty), left: num(l.to_order) })
                      : tr("All of it is ordered")}
                  </span>
                ) : null}
              </TD>
              <TD className="num hidden text-right sm:table-cell">{num(l.qty)}</TD>
              <TD className="num hidden text-right sm:table-cell">{money(l.unit_price)}</TD>
              <TD className="num whitespace-nowrap text-right">{money(l.qty * l.unit_price)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <dl className="ml-auto mt-3 w-full max-w-xs text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">{tr("Total")}</dt>
          <dd className="num font-medium">{money(pr.total)}</dd>
        </div>
      </dl>
    </Panel>
  );
}

function Orders({ pr }: { pr: api.PurchaseRequestRecord }) {
  const canOpen = useCanOpenRoute();
  if (!pr.orders?.length) return null;
  return (
    <Record360Rail>
      {pr.orders.map((o) => {
        const url = entityRoute.urlFor(`purchase_order:${o.po_id}`);
        return (
          <Record360Card
            key={o.po_id}
            label={tr("Purchase Order")}
            value={o.ref || tr("No number yet")}
            hint={statusWords(o.status, "PURCHASE_ORDER")}
            // For a reader who may not open it, the card still says its name.
            to={url && canOpen(url) ? url : undefined}
          />
        );
      })}
    </Record360Rail>
  );
}

/* ── The page ──────────────────────────────────────────────────────────────── */

export function PurchaseRequest360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind a sheet reads again too. */
  onChanged?: () => void;
  onRead?: (pr: api.PurchaseRequestRecord) => void;
}) {
  const { data: pr, loading, error, reload } = useResource(() => api.getPurchaseRequest(id), [id]);
  const refresh = useRecordRefresh([reload], onChanged);
  useTrailTitle(variant === "page" && pr ? requestTitle(pr) : null);
  React.useEffect(() => {
    if (pr) onRead?.(pr);
  }, [pr, onRead]);

  if (loading) return <SkeletonTable rows={5} cols={4} />;
  if (error) return <ErrorState message={error} />;
  if (!pr) return <EmptyState title={tr("Not found")} hint={tr("This purchase request could not be loaded.")} />;

  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={requestTitle(pr)}
        titleClassName={pr.ref ? "num" : undefined}
        pills={<Pill tone={requestTone(pr)}>{prStanding(pr)}</Pill>}
        meta={[pr.ref && pr.asked_by, pr.department, money(pr.total)]}
        actions={<PurchaseRequestActions pr={pr} onChanged={refresh} />}
      />
      <Standing pr={pr} />
      <Lines pr={pr} />
      <Panel title={tr("Request Details")}>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Fact wide label={tr("Justification")} value={pr.justification} />
          <Fact label={tr("Asked By")} value={pr.asked_by} />
          <Fact label={tr("Department")} value={pr.department} />
          <Fact label={tr("Asked On")} value={pr.created_at ? dateFmt(pr.created_at) : null} />
        </dl>
      </Panel>
      <Orders pr={pr} />
      <RecordDetails kind="purchase_request" id={id} readWith={pr} />
    </div>
  );
}

/** The phone shell, opened over the list from `?focus=<id>`. */
export function PurchaseRequest360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list's row when it holds it, so the sheet has its name at once. */
  row?: api.PurchaseRequest | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<api.PurchaseRequestRecord>();
  const pr = read ?? row;
  return (
    <Dialog open onClose={onClose} size="xl" title={pr ? requestTitle(pr) : tr("Purchase Request")} description={pr?.department || undefined}>
      <PurchaseRequest360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/procurement/purchase-requests/:requestId`: the desktop shell. */
export function PurchaseRequest360Page() {
  const { requestId = "" } = useParams();
  return (
    <Record360Page basePath={PURCHASE_REQUESTS_PATH} backLabel={tr("Purchase Requests")} id={requestId}>
      <PurchaseRequest360 id={requestId} />
    </Record360Page>
  );
}
