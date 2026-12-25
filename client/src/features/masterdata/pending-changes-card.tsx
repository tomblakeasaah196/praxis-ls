/**
 * The Pending Approval card on a client's, a supplier's and a corporate
 * entity's 360 (owner decision D1 of 14/12/2026, audit A-04).
 *
 * Each row names the change from and to ("Status: Draft to Active"), who
 * raised it and when, and who decides it (the chain step's role or person).
 * Approve and Reject are offered only to someone who may decide it:
 *
 *  - on a chain, the step's role or named person (the server answers that per
 *    row as `chain_decides`, the CEO always);
 *  - with no chain left (the company deleted it), the register's approve grant.
 *
 * The person who raised a change is never offered Approve. The CEO is the
 * exception (APR-01): asked first, and the decision is logged as an override.
 * A rejection always says why, as on the Approvals list.
 */
import * as React from "react";
import { tr, tv, trc } from "@/lib/i18n";
import { ApiError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { dateFmt } from "@/lib/format";
import { roleName } from "@/lib/names";
import { changeSentence } from "@/lib/server-words";
import type { PendingChange, ChangeDecision } from "@/lib/masterdata-api";
import { mayDecide } from "./pending-changes";

export type DecideChange = (
  changeRequestId: string,
  action: "approve" | "reject",
  body: ChangeDecision,
) => Promise<unknown>;

/** Who decides it, in words. */
function deciderOf(c: PendingChange): string | null {
  if (c.decider_name) return c.decider_name;
  if (c.decider_role) return roleName(c.decider_role);
  return c.via_chain ? null : tr("Anyone with the approve grant");
}

export function PendingChangesCard({
  items,
  approveGrant,
  onDecide,
  onDone,
}: {
  items: PendingChange[] | undefined;
  /** The register's approve grant: decides a row whose chain was deleted. */
  approveGrant: boolean;
  onDecide: DecideChange;
  /** After a decision: reload the dossier and say what happened. */
  onDone: (message: string) => void;
}) {
  const [prompt, promptDialog] = usePrompt();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  if (!items || items.length === 0) return null;

  const askOverride = (action: "approve" | "reject") =>
    confirm({
      title: action === "approve" ? tr("You raised this. Approve it as CEO?") : tr("You raised this. Reject it as CEO?"),
      body: tr("Someone else would normally decide it. Your decision is recorded in the audit ledger as a CEO decision on your own item."),
      confirmLabel: action === "approve" ? tr("Approve as CEO") : tr("Reject as CEO"),
      cancelLabel: tr("Leave It"),
    });

  async function decide(c: PendingChange, action: "approve" | "reject") {
    let note: string | undefined;
    if (action === "reject") {
      const typed = await prompt({
        title: tr("Reject this change?"),
        description: tr("The person who raised it reads this reason to know what to change."),
        label: tr("Reason for Rejection"),
        multiline: true,
        validate: (v) => (v.trim().length < 3 ? tr("Say why this is rejected.") : null),
        confirmLabel: tr("Reject Change"),
      });
      if (typed === null) return;
      note = typed;
    }
    let override = false;
    if (c.can_override) {
      if (!(await askOverride(action))) return;
      override = true;
    }
    setBusy(c.change_request_id);
    setError(null);
    try {
      try {
        await onDecide(c.change_request_id, action, { note, ...(override ? { ceo_override: true } : {}) });
      } catch (e) {
        if (!override && e instanceof ApiError && e.code === "CEO_OVERRIDE_CONFIRM") {
          if (!(await askOverride(action))) return;
          await onDecide(c.change_request_id, action, { note, ceo_override: true });
        } else {
          throw e;
        }
      }
      onDone(action === "approve" ? tr("Change approved") : tr("Change rejected"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      aria-labelledby="pending-approval-title"
      className="rounded-xl border border-warn/40 bg-warn-fill/40 p-4"
    >
      <h4
        id="pending-approval-title"
        className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground"
      >
        <Pill tone="orange">{tr("Pending Approval")}</Pill>
        {tr("Changes Waiting for Approval")}
      </h4>
      <ul className="space-y-3">
        {items.map((c) => {
          const decider = deciderOf(c);
          const can = mayDecide(c, approveGrant);
          return (
            <li
              key={c.change_request_id}
              className="flex flex-wrap items-start justify-between gap-2 text-sm"
            >
              <div className="min-w-0">
                <p className="font-medium text-foreground">{changeSentence(c.change || c.label || "")}</p>
                <p className="text-muted-foreground">
                  {c.requested_by_name
                    ? tv("Raised by {{name}}", { name: c.requested_by_name })
                    : trc("Raised", "change")}
                  {c.requested_at ? ` · ${dateFmt(c.requested_at)}` : ""}
                  {decider ? ` · ${tv("Decided by {{who}}", { who: decider })}` : ""}
                </p>
                {c.reason && <p className="text-muted-foreground">{c.reason}</p>}
              </div>
              {can && (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => void decide(c, "approve")}
                  >
                    {tr("Approve")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={() => void decide(c, "reject")}
                  >
                    {tr("Reject")}
                  </Button>
                </div>
              )}
              {!can && c.mine && (
                <span className="text-muted-foreground">{tr("You raised this, so someone else decides it.")}</span>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {promptDialog}
      {confirmDialog}
    </section>
  );
}
