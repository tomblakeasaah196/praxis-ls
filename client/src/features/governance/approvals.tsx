/**
 * Governance: the approver's own queue.
 *
 * Split out of `features/governance/pages.tsx` in Phase 4 (audit F7). Deciding
 * goes through useDecideApproval, which asks for the reason on a rejection and
 * asks the CEO once before deciding an item they raised (APR-01).
 */

import { pageShell } from "@/lib/layout";
import { localName, tr, trc, tv } from "@/lib/i18n";
import { chainName } from "@/lib/names";
import { serverWords } from "@/lib/server-words";
import { recordKind, recordLabel } from "@/lib/record-label";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Pill } from "@/components/ui/pill";
import { useList, errMsg } from "@/lib/use-resource";
import { money, num, dateFmt, enumLabel, humanizeRef } from "@/lib/format";
import { RowActions } from "@/components/ui/row-actions";
import { useDecideApproval, type DecideAction } from "./use-decide-approval";
import { AccessLink } from "@/components/ui/access-link";
import { useFocusRow } from "@/lib/use-focus-row";
import { useCan } from "@/lib/route-access";
import { entityRoute } from "@praxis/shared";
import { LeaveRequestDialog } from "@/features/hr/leave-request-dialog";
import { daysText, leaveKindLabel, periodText } from "@/features/hr/leave-model";

type ApprovalTask = {
  approval_task_id?: string;
  id?: string;
  entity_ref?: string | null;
  status?: string | null;
  step_kind?: string | null;
  step_seq?: number | null;
  amount_xaf?: number | string | null;
  /** The chain's name, or the decision's own words when it is decided on the record. */
  workflow_name?: string | null;
  created_at?: string | null;
  leave_kind?: string | null;
  leave_employee?: string | null;
  leave_starts?: string | null;
  leave_ends?: string | null;
  /** "Annual leave", and what it costs in that person's working days. */
  leave_type?: string | null;
  leave_days?: number | string | null;
  module_key?: string | null;
  approver_kind?: string | null;
  raised_by_name?: string | null;
  assigned_user_name?: string | null;
  raised_by_me?: boolean | null;
  can_override?: boolean | null;
  assigned_to_me?: boolean | null;
  /** Decided on the record's own screen (a salary advance, a held punch): on
   *  the list so nobody misses it, opened rather than decided here. */
  decided_on_record?: boolean | null;
  /** Where Open goes when the record's type has no page of its own. */
  open_url?: string | null;
  /** What the record calls itself: "Client · Probe SARL · Status: Draft to Active". */
  subject?: string | null;
  /** The same in French, empty on a change asked for before 15795. */
  subject_fr?: string | null;
  /** The record's number or name when the server read it ("SLAS-CST-2026-0004",
   *  "Draft costing for Probe SARL"): workspace.repo REF_NUMBER. */
  entity_label?: string | null;
};
/** Human title + subtitle for an approval row's entity (leave summary, else humanised ref). */
function entityLabel(r: ApprovalTask): { title: string; sub?: string } {
  if (r.leave_employee) {
    // The type and the number of days, not only the word Leave (TIM-18).
    const kind = (r.leave_kind || "leave") === "leave" && r.leave_type ? tr(r.leave_type) : leaveKindLabel(r.leave_kind);
    // "from 03/07/2026 to 05/07/2026": words, never a dash (Control audit A-08).
    const dates = periodText(r.leave_starts, r.leave_ends);
    const days = Number(r.leave_days) > 0 ? daysText(r.leave_days) : "";
    return { title: `${kind} · ${r.leave_employee}`, sub: [dates, days].filter(Boolean).join(", ") || undefined };
  }
  // A master-data change names the record and the change (audit A-05).
  if (r.subject) return { title: localName(r.subject, r.subject_fr), sub: r.raised_by_name ? tv("Raised by {{name}}", { name: r.raised_by_name }) : undefined };
  const raised = r.raised_by_name ? tv("Raised by {{name}}", { name: r.raised_by_name }) : undefined;
  if (r.entity_label) return { title: recordLabel(r.entity_label), sub: raised };
  return { title: refTitle(r.entity_ref), sub: raised };
}

/** A leave or mission request opens in its own dialog; an advance has a screen. */
const opensHere = (r: ApprovalTask) => Boolean(r.leave_employee) && r.leave_kind !== "salary_advance" && !r.decided_on_record;

/**
 * A record's type and its own reference, never a piece of its id (E2E-24):
 * "Costing b9ed1e9e" told nobody which costing. A reference that is a
 * number or code ("dossier:SLAS-OPS-2026-0001") is kept; an id is not, and the
 * row's link opens the record itself.
 */
function refTitle(ref?: string | null): string {
  if (!ref) return "";
  const i = ref.indexOf(":");
  const id = i === -1 ? "" : ref.slice(i + 1);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)) return humanizeRef(ref);
  return recordKind(ref);
}

export function ApprovalsPage() {
  const { rows, error, loading, reload } = useList<ApprovalTask>(
    "/approvals?status=PENDING",
  );
  const [busy, setBusy] = React.useState<string | null>(null);
  const [actError, setActError] = React.useState<string | null>(null);
  const [decide, decideDialogs] = useDecideApproval();
  /* A leave request opens here, read through the approval itself: a line
     manager needs no Leave permission to see what they are deciding (TIM-18). */
  const [leaveTask, setLeaveTask] = React.useState<string | null>(null);
  const list = rows || [];
  const idOf = (r: ApprovalTask) => String(r.approval_task_id || r.id || "");
  // `?focus=<approval id>`: arriving from a row in My Space's Awaiting Me
  // (B-06), the approval is scrolled to and ringed.
  const { focusId } = useFocusRow(rows);
  // Acting is gated per TASK on the module that owns the record (`approve`
  // there, for Validate as well), falling back to MOD-67 for a task with no
  // module: approval-permission.js on the server.
  const can = useCan("MOD-67");

  async function act(r: ApprovalTask, action: DecideAction) {
    const id = idOf(r);
    if (!id) return;
    setBusy(id + action);
    // Refusals (SELF_APPROVAL, NOT_ELIGIBLE, WRONG_ACTION_FOR_STEP) are
    // explanations a person reads next to the row, not a modal to dismiss.
    try {
      if (await decide(r, action)) {
        setActError(null);
        reload();
      }
    } catch (e) {
      setActError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const columns: Column<ApprovalTask>[] = [
    {
      key: "entity_ref",
      label: trc("Item", "approval"),
      render: (r) => {
        const { title, sub } = entityLabel(r);
        // The item's name opens the record being approved, for whoever may
        // open it; for anyone else the words stay and the link goes.
        const target = entityRoute.linkFor(r.entity_ref ?? null);
        return (
          <div className="min-w-0">
            <div className="font-medium text-foreground">
              {opensHere(r) ? (
                <button type="button" className="text-left hover:underline" onClick={() => setLeaveTask(idOf(r))}>
                  {title}
                </button>
              ) : target ? (
                <AccessLink to={target.url} whenDenied="text" className="hover:underline">
                  {title}
                </AccessLink>
              ) : (
                title
              )}
            </div>
            {sub && <div className="num micro">{sub}</div>}
          </div>
        );
      },
    },
    {
      key: "workflow",
      label: tr("Approval Chain"),
      render: (r) => (
        <span className="text-muted-foreground">{r.decided_on_record ? serverWords(r.workflow_name) : chainName(r.workflow_name)}</span>
      ),
    },
    {
      key: "stage",
      label: tr("Stage"),
      render: (r) =>
        r.decided_on_record ? (
          <Pill tone="blue">{tr("On Its Screen")}</Pill>
        ) : r.step_kind ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <Pill tone="blue">
              {enumLabel(r.step_kind, "step")}
              {r.step_seq ? ` · ${r.step_seq}` : ""}
            </Pill>
            {r.approver_kind === "LINE_MANAGER" && (
              <Pill tone="mute">
                {r.assigned_to_me ? tr("You, as Line Manager") : tr("Line Manager")}
              </Pill>
            )}
          </span>
        ) : null,
    },
    {
      key: "raised_by",
      label: trc("Raised By", "approval"),
      render: (r) =>
        r.raised_by_me ? (
          <Pill tone="warn">{tr("You")}</Pill>
        ) : (
          <span className="text-muted-foreground">{r.raised_by_name || ""}</span>
        ),
    },
    {
      key: "amount",
      label: tr("Amount · XAF"),
      className: "num text-right",
      render: (r) => money(r.amount_xaf),
    },
    { key: "created", label: tr("Waiting Since"), render: (r) => dateFmt(r.created_at) },
    {
      key: "_a",
      label: "",
      render: (r) => {
        const id = idOf(r);
        // Decided where its evidence and rules are (owner, 10/12/2026): the row
        // opens the record. AccessLink draws nothing for someone who cannot.
        if (r.decided_on_record) {
          const target = r.open_url ? { url: r.open_url } : entityRoute.linkFor(r.entity_ref ?? null);
          if (!target) return null;
          return (
            <RowActions>
              <AccessLink
                to={target.url}
                className="btn-surface inline-flex h-8 items-center rounded-lg px-3 text-[13px] no-underline"
              >
                {tr("Open")}
              </AccessLink>
            </RowActions>
          );
        }
        // A step the chain gave this person by name (their report's line
        // manager) is theirs whatever their grants; the server agrees.
        if (!r.assigned_to_me && !can("approve", r.module_key || "MOD-67")) return null;
        return (
          <RowActions>
            {r.step_kind === "VALIDATE" && (
              <Button
                size="sm"
                variant="outline"
                loading={busy === id + "validate"}
                onClick={() => act(r, "validate")}
              >
                {tr("Validate")}
              </Button>
            )}
            <Button
              size="sm"
              loading={busy === id + "approve"}
              onClick={() => act(r, "approve")}
            >
              {tr("Approve")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              loading={busy === id + "reject"}
              onClick={() => act(r, "reject")}
            >
              {tr("Reject")}
            </Button>
          </RowActions>
        );
      },
    },
  ];

  return (
    <section className={pageShell.wide}>
      {decideDialogs}
      {leaveTask && (
        <LeaveRequestDialog source={{ taskId: leaveTask }} onClose={() => setLeaveTask(null)} onDecided={reload} />
      )}
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={tr("Approvals")}
        description={tr(
          "Everything waiting on your decision: approval chains, decided here, and requests decided on their own screen, which Open takes you to.",
        )}
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label={tr("Pending")} value={num(list.length)} />
        <KpiTile
          label={tr("To Validate")}
          value={num(list.filter((r) => r.step_kind === "VALIDATE").length)}
        />
        <KpiTile
          label={tr("To Approve")}
          value={num(list.filter((r) => r.step_kind === "APPROVE" || r.decided_on_record).length)}
        />
      </KpiRow>
      {actError && (
        <div className="mb-4">
          <ErrorState message={actError} />
        </div>
      )}
      <DataList
        columns={columns}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => idOf(r)}
        highlightRowKey={focusId}
        empty={{
          title: tr("Nothing awaiting you"),
        }}
      />
    </section>
  );
}
