/**
 * Governance: the approver's own queue.
 *
 * Split out of `features/governance/pages.tsx` in Phase 4 (audit F7). The row has
 * one button, Review, and a click on the row does the same (owner decision D10,
 * 31/12/2026): it opens the paper and its facts, with the answer under them
 * (`approval-review.tsx`). Nothing is decided from the list any more.
 */

import { pageShell } from "@/lib/layout";
import { tr, trc } from "@/lib/i18n";
import { chainName } from "@/lib/names";
import type { RecordFacts } from "@/lib/record-label";
import { serverWords } from "@/lib/server-words";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { StateTiles } from "@/components/state-tiles";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Pill } from "@/components/ui/pill";
import { useList } from "@/lib/use-resource";
import { amount, dateFmt, enumLabel } from "@/lib/format";
import { useListFilters } from "@/lib/use-list-filters";
import { ApprovalReview } from "./approval-review";
import { approvalRecord } from "./approval-words";
import { answerable, useOpenApproval } from "./use-open-approval";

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
  /** Whose money record it is, how much and of what day (INV-05). */
  entity_facts?: RecordFacts | null;
};

const idOf = (r: ApprovalTask) => String(r.approval_task_id || r.id || "");
const stepOf = (r: ApprovalTask) => (r.step_kind === "VALIDATE" ? "VALIDATE" : "APPROVE");

/** Everything the row says, as it is read: what a person types is looked for in it. */
const wordsOf = (r: ApprovalTask) => {
  const { title, sub, why } = approvalRecord(r);
  return [title, sub, why, r.raised_by_name, chainName(r.workflow_name)].filter(Boolean).join(" ").toLowerCase();
};

export function ApprovalsPage() {
  const { rows, error, loading, reload } = useList<ApprovalTask>(
    "/approvals?status=PENDING",
  );
  // Every approval that waits is here, never a first page of them (owner,
  // 10/12/2026), so the list is searched and counted where it is.
  const find = useListFilters(["step"]);
  const { q: asked, step } = find.asked;
  const shown = React.useMemo(() => {
    const words = (asked || "").toLowerCase().split(/\s+/).filter(Boolean);
    return (rows || []).filter((r) => (!step || stepOf(r) === step) && words.every((w) => wordsOf(r).includes(w)));
  }, [rows, asked, step]);
  const review = useOpenApproval(rows, idOf);

  const columns: Column<ApprovalTask>[] = [
    {
      key: "entity_ref",
      label: trc("Item", "approval"),
      className: "min-w-[15rem]",
      render: (r) => {
        // Who asked has a column of its own.
        const { title, sub, why } = approvalRecord({ ...r, raised_by_name: null });
        return (
          <div className="min-w-0">
            <div className="font-medium text-foreground">{title}</div>
            {sub && <div className="num micro">{sub}</div>}
            {/* Up to 2,000 characters may be written: the whole of it is in the Review window. */}
            {why && <div className="micro mt-0.5 line-clamp-3 max-w-prose break-words">{why}</div>}
          </div>
        );
      },
    },
    {
      key: "workflow",
      label: tr("Approval Chain"),
      render: (r) => (
        <div className="flex flex-col items-start gap-1">
          <span className="text-muted-foreground">{r.decided_on_record ? serverWords(r.workflow_name) : chainName(r.workflow_name)}</span>
          {r.decided_on_record ? (
            <Pill tone="blue">{tr("On Its Screen")}</Pill>
          ) : r.step_kind ? (
            <span className="flex flex-wrap items-center gap-1.5">
              <Pill tone="blue">
                {enumLabel(r.step_kind, "step")}
                {r.step_seq ? ` · ${r.step_seq}` : ""}
              </Pill>
              {r.approver_kind === "LINE_MANAGER" && (
                <Pill tone="mute">{r.assigned_to_me ? tr("You, as Line Manager") : tr("Line Manager")}</Pill>
              )}
            </span>
          ) : null}
        </div>
      ),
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
      // The heading names the currency: said again in each cell, it broke the figure over two lines.
      render: (r) => amount(r.amount_xaf, "XAF"),
    },
    { key: "created", label: tr("Waiting Since"), render: (r) => dateFmt(r.created_at) },
  ];

  return (
    <section className={pageShell.wide}>
      {review.id && rows && (
        <ApprovalReview id={review.id} queue={answerable(shown).map(idOf)} onGo={review.go} onClose={review.close} onDecided={reload} />
      )}
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={tr("Approvals")}
        description={tr(
          "Everything waiting for your answer. Review opens the paper and its facts, with Approve and Reject under them.",
        )}
      />
      <HubTabs />
      <StateTiles
        value={step}
        onPick={(value) => find.set("step", value)}
        tiles={[
          { value: "", label: tr("Pending"), count: rows?.length },
          { value: "VALIDATE", label: tr("To Validate"), count: rows?.filter((r) => stepOf(r) === "VALIDATE").length },
          { value: "APPROVE", label: tr("To Approve"), count: rows?.filter((r) => stepOf(r) === "APPROVE").length },
        ]}
      />
      <div className="mb-4">
        <SearchField
          {...find.search}
          label={tr("Search approvals")}
          placeholder={tr("Search by number, client or who asked…")}
          className="sm:max-w-sm"
        />
      </div>
      <DataList
        columns={columns}
        rows={rows && shown}
        error={error}
        loading={loading}
        rowKey={idOf}
        onRowClick={review.open}
        rowAction={(r) => (
          <Button size="sm" variant="outline" onClick={() => review.open(r)}>
            {trc("Review", "approval")}
          </Button>
        )}
        highlightRowKey={review.id}
        empty={
          find.narrowed
            ? { title: tr("No Matching Approvals"), action: <Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button> }
            : { title: tr("Nothing awaiting you") }
        }
      />
    </section>
  );
}
