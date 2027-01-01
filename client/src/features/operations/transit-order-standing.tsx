/**
 * Where a transit order stands, for somebody who has never seen one: the four
 * steps of its road, one sentence on the step it is at, what stops it if
 * anything does, and the two signatures it needs (TRO-01, TRO-05).
 *
 * The same on the order's page and beside its document.
 */
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { StepBar } from "@/components/ui/workflow";
import { ReturnedCopyOnRecord } from "@/features/vault/returned-copy";
import { money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { TransitOrder } from "@/lib/operations-api";
import { PaperCallouts } from "./paper-approval";
import { PaperSignatures } from "./paper-signatures";
import { paperHint } from "./paper-words";
import { cargoMismatch, orderStep } from "./transit-order-model";

export function OrderStanding({ order, onCargo, onChanged }: { order: TransitOrder; /** Opens the cargo, where there is one to open. */ onCargo?: () => void; onChanged: () => void }) {
  const step = orderStep(order);
  return (
    <div className="space-y-4">
      <Card className="space-y-2 p-4">
        {step ? (
          <StepBar
            current={step}
            steps={[
              { key: "PREPARE", label: tr("Prepare") },
              { key: "APPROVE", label: tr("Approve") },
              { key: "SEND", label: tr("Send and Sign") },
              { key: "SIGNED", label: tr("Signed") },
            ]}
          />
        ) : null}
        <p className="text-sm text-foreground">{paperHint("TRANSIT_ORDER", order)}</p>
      </Card>

      {/* Waiting for approval is said in the sentence above, with whose turn it is. */}
      {order.approval_state === "PENDING" ? null : <PaperCallouts paper={order} blockers={order.issue_blockers || []} />}
      {order.status === "CANCELLED" && order.cancel_reason ? (
        <Callout tone="bad" title={tr("Cancelled.")}>
          {order.cancel_reason}
        </Callout>
      ) : null}
      {step && order.status !== "LODGED" && cargoMismatch(order) ? (
        <Callout
          tone="warn"
          title={tr("The cargo does not match the declared value.")}
          action={
            onCargo ? (
              <Button size="sm" variant="outline" onClick={onCargo}>
                {tr("View Cargo")}
              </Button>
            ) : undefined
          }
        >
          {tv("The lines add up to {{total}}. The declared value is {{declared}}.", {
            total: money(order.totals?.lines_total, order.declared_currency),
            declared: money(order.totals?.declared_value || 0, order.declared_currency),
          })}
        </Callout>
      ) : null}
      <ReturnedCopyOnRecord entityRef={`transit_order:${order.transit_order_id}`} asked={Boolean(order.out_for_signature)} onChanged={onChanged} />
      <PaperSignatures order={order} />
    </div>
  );
}
