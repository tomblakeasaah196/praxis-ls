/**
 * The Review window: one approval, opened to be decided (owner decision D10,
 * 31/12/2026; APP-52, SIG-26).
 *
 * Approve used to stand on the row, beside a title and an amount: nobody saw the
 * paper they were putting their name to. This shows the paper as it prints, the
 * facts beside it, and what changed since the last version. The answer is at the
 * bottom, and after it the next one waiting opens ("2 of 5"), so a morning's
 * approvals are read in one go.
 *
 * ── ONE WINDOW FOR EVERY KIND ───────────────────────────────────────────────
 *
 *   a printed paper      the PDF of its View button, and the same facts
 *   a leave request      what whoever decides it reads (`LeaveRequestFacts`)
 *   anything else        what the server knows of the record (`entity_facts`)
 *   decided on its page  the same, and a link to that page in place of the
 *                        answer: a held punch has its photo there, a salary
 *                        advance its signature (services/workflow/decisions.js)
 *
 * It opens from Control > Approvals and from Awaiting Me on Today. What it reads
 * is `GET /approvals/:id/review`, which answers whoever the approval is for.
 *
 * ── NOTHING IS APPROVED BY A SECOND ENTER ───────────────────────────────────
 *
 * When the next one opens, the focus goes to the top of it and the answer is not
 * there until it has been read from the server.
 */
import * as React from "react";
import { entityRoute, orderWithoutRequest } from "@praxis/shared";
import { DocumentPreview } from "@/components/document-preview";
import { DocumentFacts, FactList, FactRow } from "@/components/document-facts";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { ArrowLeftIcon, ArrowRightIcon } from "@/components/ui/icons";
import { InfoHint } from "@/components/ui/info-hint";
import { SkeletonTable } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { Corrected, VersionChanges } from "@/features/costing/costing-changes";
import { LeaveRequestFacts } from "@/features/hr/leave-request-facts";
import { tenant } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import type { CostingCorrection, CostingMoves } from "@/lib/costing-api";
import * as documents from "@/lib/document-api";
import { dateFmt, enumLabel, money } from "@/lib/format";
import { leaveForApproval, type LeaveRequest } from "@/lib/hr-api";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import { chainName } from "@/lib/names";
import type { RecordFacts } from "@/lib/record-label";
import { serverWords } from "@/lib/server-words";
import { errMsg, useResource } from "@/lib/use-resource";
import { approvalRecord, type ApprovalRecord } from "./approval-words";
import { useDecideApproval, type DecideAction } from "./use-decide-approval";

type ChangedLine = { what: "ADDED" | "CHANGED" | "REMOVED"; label: string; from: number | null; to: number | null };

/** What is new since the last version: src/modules/workflow/approval-changes.js. */
export type ApprovalChanges = {
  version?: number | null;
  reason?: string | null;
  by?: string | null;
  at?: string | null;
  shown?: "IN_FORCE";
  amount?: { from: number; to: number; currency: string };
  currency?: { from: string; to: string };
  lines?: ChangedLine[];
  more?: number;
  unchanged?: number;
  /** The next version of a costing, in place of the four above: what its own page says of it. */
  costing?: CostingMoves;
};

/** `GET /approvals/:id/review`: src/modules/workflow/approval-review.js. */
export type ReviewedApproval = ApprovalRecord & {
  approval_task_id: string;
  status: string;
  step_kind?: string | null;
  step_seq?: number | null;
  workflow_name?: string | null;
  created_at?: string | null;
  acted_at?: string | null;
  raised_by_me?: boolean;
  can_override?: boolean;
  decided_on_record?: boolean;
  open_url?: string | null;
  paper: { doc_type: string; id: string } | null;
  paper_hidden: boolean;
  may_decide: boolean;
  changes: ApprovalChanges | null;
  refused: { by?: string | null; at?: string | null; note?: string | null } | null;
  /** What its author changed since that refusal: a costing sent again (CST-39). */
  corrected?: CostingCorrection | null;
  signature: { missing: boolean } | null;
};

/** Whose record it is, by what it is. A client's, unless its kind says otherwise. */
const WHO: Record<string, string> = {
  supplier_invoice: "Supplier",
  purchase_order: "Supplier",
  goods_received: "Supplier",
  purchase_request: "Department",
  cash_request: "Beneficiary",
  regie_advance: "Holder",
  bank_authorisation: "Bank",
  reconciliation: "Account",
  cash_count: "Cash Box",
  debt_engagement: "Lender",
  debt_repayment: "Lender",
  debt_change: "Lender",
  payroll_run: "Company",
  tax_declaration: "Company",
  salary_advance_request: "Employee",
  trip_sheet: "Vehicle",
  work_order: "Vehicle",
  cycle_count_sheet: "Location",
};

const kindOf = (ref?: string | null) => String(ref || "").split(":")[0];

function Block({ title, about, children }: { title: string; about?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line p-4">
      <div className="mb-3 flex items-center gap-1.5">
        <h3 className="micro">{title}</h3>
        {about && (
          <InfoHint label={tv("About {{title}}", { title })} side="bottom">
            {about}
          </InfoHint>
        )}
      </div>
      {children}
    </section>
  );
}

/** Who asked, since when, and at which step it stands. */
function Asked({ task }: { task: ReviewedApproval }) {
  const chain = task.decided_on_record ? serverWords(task.workflow_name) : chainName(task.workflow_name);
  return (
    <Block title={tr("This Request")}>
      <FactList>
        <FactRow label={trc("Raised By", "approval")}>{task.raised_by_me ? tr("You") : task.raised_by_name || tr("Not recorded")}</FactRow>
        <FactRow label={tr("Waiting Since")} figure>{dateFmt(task.created_at)}</FactRow>
        {chain && <FactRow label={tr("Approval Chain")}>{chain}</FactRow>}
        {task.step_kind && (
          <FactRow label={tr("Stage")}>
            {enumLabel(task.step_kind, "step")}
            {task.step_seq ? ` · ${task.step_seq}` : ""}
          </FactRow>
        )}
      </FactList>
    </Block>
  );
}

/** What the server knows of a record whose paper is not shown. */
function RecordBlock({ task }: { task: ReviewedApproval }) {
  const facts: RecordFacts = task.entity_facts || {};
  const noRequest = orderWithoutRequest.said(facts.no_request, facts.no_request_note, screenLang());
  const worth = facts.amount !== undefined ? money(facts.amount, facts.currency) : Number(task.amount_xaf) ? money(task.amount_xaf, "XAF") : null;
  const rows: [string, React.ReactNode, boolean?][] = [
    [tr("Number"), facts.number],
    [tr(WHO[kindOf(task.entity_ref)] || "Client"), facts.who],
    [tr("File"), facts.file],
    [tr("From"), facts.from],
    [tr("To"), facts.to],
    [tr("Amount"), worth, true],
    [tr("Date"), facts.on && dateFmt(facts.on), true],
    [tr("Until"), facts.until && facts.until !== facts.on && dateFmt(facts.until), true],
    [tr("Due"), facts.due && dateFmt(facts.due), true],
    [tr("Purchase Request"), facts.request || noRequest],
    [tr("Why It Differs from the Quotation"), facts.off_quotation],
  ];
  const said = rows.filter(([, value]) => value);
  if (!said.length) return null;
  return (
    <Block title={tr("Details")}>
      <FactList>
        {said.map(([label, value, figure]) => (
          <FactRow key={label} label={label} figure={figure}>
            {value}
          </FactRow>
        ))}
      </FactList>
    </Block>
  );
}

const CHANGE_WORD: Record<ChangedLine["what"], string> = { ADDED: "Added", CHANGED: "Changed", REMOVED: "Removed" };

function Changes({ changes }: { changes: ApprovalChanges }) {
  const currency = changes.amount?.currency || "XAF";
  return (
    <Block
      title={changes.version ? tv("Changed in Version {{n}}", { n: changes.version }) : tr("What Changed")}
      about={
        changes.costing
          ? tr("Compared with the costing approved before. The total is its planned cost. The amount of a line is before VAT.")
          : changes.amount && tr("Compared with the version before. The amounts are before tax.")
      }
    >
      <div className="space-y-3 text-sm">
        {changes.shown === "IN_FORCE" && (
          <p className="text-muted-foreground">{tr("The paper shows the version approved before. The new one replaces it once you approve.")}</p>
        )}
        {changes.reason && (
          <div>
            <p className="break-words text-foreground">{changes.reason}</p>
            {changes.by && (
              <p className="micro mt-0.5">{[changes.by, changes.at ? dateFmt(changes.at) : null].filter(Boolean).join(", ")}</p>
            )}
          </div>
        )}
        {changes.currency && (
          <p>{tv("Now in {{to}}, it was in {{from}}.", changes.currency)}</p>
        )}
        {changes.costing && <VersionChanges next={changes.costing} />}
        {changes.amount && (
          <FactList>
            <FactRow label={tr("Total Before")} figure>{money(changes.amount.from, currency)}</FactRow>
            <FactRow label={tr("Total Now")} figure>
              <strong>{money(changes.amount.to, currency)}</strong>
            </FactRow>
          </FactList>
        )}
        {!!changes.lines?.length && (
          <ul className="divide-y divide-line border-t border-line">
            {changes.lines.map((l, i) => (
              <li key={`${l.what}-${l.label}-${i}`} className="py-2">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 break-words">{l.label}</span>
                  <span className="micro shrink-0">{trc(CHANGE_WORD[l.what], "line")}</span>
                </div>
                <div className="num text-muted-foreground">
                  {l.from !== null && <s>{money(l.from, currency)}</s>}
                  {l.from !== null && l.to !== null && " "}
                  {l.to !== null && <span className="text-foreground">{money(l.to, currency)}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {!!changes.more && <p className="micro">{tv("And {{n}} more.", { n: changes.more })}</p>}
        {!!changes.unchanged && <p className="micro">{tv("{{n}} other lines did not change.", { n: changes.unchanged })}</p>}
      </div>
    </Block>
  );
}

/** The facts of the paper, as its own page has them. */
function PaperFacts({ paper }: { paper: NonNullable<ReviewedApproval["paper"]> }) {
  const view = useResource(() => documents.getDocumentView(paper.doc_type, paper.id, null), [paper.doc_type, paper.id]);
  if (view.error) return <ErrorState message={view.error} />;
  if (!view.data) return <SkeletonTable cols={2} rows={4} />;
  if (!view.data.facts.length) return null;
  return (
    <Block title={tr("Details")}>
      <DocumentFacts facts={view.data.facts} />
    </Block>
  );
}

function LeaveBlock({ taskId }: { taskId: string }) {
  const leave = useResource<LeaveRequest>(() => leaveForApproval(taskId), [taskId], { fresh: true });
  if (leave.error) return <ErrorState message={leave.error} />;
  if (!leave.data) return <SkeletonTable cols={2} rows={4} />;
  return <LeaveRequestFacts request={leave.data} source={{ taskId }} />;
}

/** A leave or a mission is read through its approval. An advance has a screen of its own. */
const isLeaveRequest = (t: ReviewedApproval) => kindOf(t.entity_ref) === "leave_allowance" && t.leave_kind !== "salary_advance";

export function ApprovalReview({
  id,
  queue,
  onGo,
  onClose,
  onDecided,
}: {
  /** The approval that is open. */
  id: string;
  /** Every approval waiting, in the order of the list it was opened from. */
  queue: string[];
  /** Another one opens in this window. Not a step of the back arrow: Back leaves the window. */
  onGo: (id: string) => void;
  onClose: () => void;
  /** One was answered: the list behind is read again. */
  onDecided: () => void;
}) {
  const toast = useToast();
  const [decide, decideDialogs] = useDecideApproval();
  const q = useResource<ReviewedApproval>(() => tenant<ReviewedApproval>(`/approvals/${encodeURIComponent(id)}/review`), [id], { fresh: true });
  // The answer to the one before is not shown as this one's while it loads.
  const task = q.data && q.data.approval_task_id === id ? q.data : null;
  const [busy, setBusy] = React.useState<DecideAction | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  // The list behind shrinks as its items are answered. "2 of 5" counts the five
  // there were when the window opened, so it never says "2 of 2" after "2 of 5".
  const [order] = React.useState(queue);
  const [answered, setAnswered] = React.useState<ReadonlySet<string>>(new Set());
  const at = order.indexOf(id);
  const next = (done: ReadonlySet<string>) =>
    [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].find((other) => other !== id && !done.has(other));

  const top = React.useRef<HTMLDivElement>(null);
  const first = React.useRef(true);
  React.useEffect(() => {
    setError(null);
    if (first.current) first.current = false;
    else top.current?.focus();
  }, [id]);

  // On a phone the facts are read further down: why it was refused comes into view.
  const notices = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (error) notices.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);

  async function answer(action: DecideAction) {
    if (!task) return;
    setBusy(action);
    setError(null);
    try {
      if (!(await decide(task, action))) return;
      const done = new Set(answered).add(id);
      setAnswered(done);
      onDecided();
      const following = next(done);
      if (following) onGo(following);
      else {
        toast.success(tr("Nothing else is waiting for you."));
        onClose();
      }
    } catch (e) {
      // SELF_APPROVAL, NOT_ELIGIBLE, a balance that would be overdrawn: an
      // explanation to read beside what it is about.
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  // Who asked is said under "This Request".
  const { title, sub } = task ? approvalRecord({ ...task, raised_by_name: null }) : { title: tr("Approval"), sub: undefined };
  const yes: DecideAction = task?.step_kind === "VALIDATE" ? "validate" : "approve";
  const page = task?.open_url || entityRoute.linkFor(task?.entity_ref ?? null)?.url || null;
  const paper = task?.paper || null;
  const unsigned = !!task?.signature?.missing && task.may_decide;

  const step = (label: string, to: string | undefined, icon: React.ReactNode) => (
    <Button variant="ghost" size="sm" aria-label={label} title={label} disabled={!to || !!busy} onClick={() => to && onGo(to)}>
      {icon}
    </Button>
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      wrapTitle
      size={paper ? "wide" : "lg"}
      // The paper and the facts scroll each on their own, inside a window as tall as the screen allows.
      bodyClassName={paper ? "flex flex-col p-0 lg:overflow-hidden" : undefined}
      footer={
        <>
          {at >= 0 && order.length > 1 && (
            // On its own line on a phone, where the answer takes the width.
            <div className="mr-auto flex items-center gap-1 max-sm:w-full max-sm:justify-between">
              {step(tr("Previous Approval"), order[at - 1], <ArrowLeftIcon width={16} height={16} />)}
              <span className="num whitespace-nowrap text-sm text-muted-foreground" aria-live="polite">
                {tv("{{n}} of {{total}}", { n: at + 1, total: order.length })}
              </span>
              {step(tr("Next Approval"), order[at + 1], <ArrowRightIcon width={16} height={16} />)}
            </div>
          )}
          {task &&
            (task.may_decide ? (
              // @access:open the server says who may answer it: `may_decide`
              <>
                <Button variant="outline" disabled={!!busy} loading={busy === "reject"} onClick={() => void answer("reject")}>
                  {tr("Reject")}
                </Button>
                <Button disabled={!!busy} loading={busy === yes} onClick={() => void answer(yes)}>
                  {yes === "validate" ? tr("Validate") : tr("Approve")}
                </Button>
              </>
            ) : (
              <NoAnswer task={task} page={page} />
            ))}
        </>
      }
    >
      {decideDialogs}
      <div
        ref={top}
        tabIndex={-1}
        className={cn("outline-none", paper && "grid lg:h-[100dvh] lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_minmax(0,1fr)]")}
      >
        {q.error ? (
          <div className="p-6">
            <ErrorState
              message={q.error}
              action={
                <Button variant="outline" size="sm" onClick={q.reload}>
                  {tr("Try Again")}
                </Button>
              }
            />
          </div>
        ) : !task ? (
          <SkeletonTable cols={2} rows={6} />
        ) : (
          <>
            {/* Before the paper, so that on a phone it is read before the answer is in reach. */}
            {(error || unsigned) && (
              <div ref={notices} className={cn("flex min-w-0 flex-col gap-4", paper ? "border-line p-4 max-lg:border-b lg:col-start-2 lg:row-start-1 lg:border-l lg:pb-0" : "mb-4")}>
                {error && <ErrorState message={error} />}
                {unsigned && (
                  <Callout tone="warn" title={tr("You Have No Signature Image")}>
                    <p>{tr("Your approval signs this paper. Until you add your signature, only your name is printed on it.")}</p>
                    <AccessLink to="/workspace/my-signature" className="mt-1 inline-block font-semibold underline underline-offset-4">
                      {tr("Add My Signature")}
                    </AccessLink>
                  </Callout>
                )}
              </div>
            )}
            {paper && (
              <div className="min-h-0 min-w-0 lg:col-start-1 lg:row-span-2 lg:row-start-1">
                <DocumentPreview
                  key={`${paper.doc_type}:${paper.id}`}
                  load={(signal) => documents.fetchDocumentPdf(paper.doc_type, paper.id, null, signal)}
                  stamp={task.approval_task_id}
                  title={title}
                  className="h-[56dvh] lg:h-full"
                />
              </div>
            )}
            <aside
              aria-label={tr("What Is Asked")}
              className={cn("flex min-w-0 flex-col gap-4", paper && "border-line p-4 max-lg:border-t lg:col-start-2 lg:row-start-2 lg:overflow-y-auto lg:border-l")}
            >
              {task.paper_hidden && (
                <Callout tone="info" title={tr("The Paper Is Not Shown")}>
                  {tr("You may answer this request, but your access does not include the paper itself.")}
                </Callout>
              )}
              {task.refused && (
                <Callout tone="warn" title={tr("Refused Before")}>
                  <p>
                    {task.refused.by
                      ? tv("Refused by {{name}} on {{date}}.", { name: task.refused.by, date: dateFmt(task.refused.at) })
                      : tv("Refused on {{date}}.", { date: dateFmt(task.refused.at) })}
                  </p>
                  {task.refused.note && <p className="mt-1 break-words">{task.refused.note}</p>}
                </Callout>
              )}
              {task.corrected && (
                <Block
                  title={tr("Changed Since It Was Refused")}
                  about={tr("Compared with the costing as it was refused. The total is its planned cost. The amount of a line is before VAT.")}
                >
                  <Corrected since={task.corrected} />
                </Block>
              )}
              {task.changes && <Changes changes={task.changes} />}
              {paper ? <PaperFacts paper={paper} /> : isLeaveRequest(task) ? <LeaveBlock taskId={id} /> : <RecordBlock task={task} />}
              {!paper && !task.entity_facts && !isLeaveRequest(task) && sub && <p className="text-sm text-muted-foreground">{sub}</p>}
              <Asked task={task} />
              {page && !task.decided_on_record && (
                <AccessLink to={page} className="self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                  {tr("Open Record")}
                </AccessLink>
              )}
            </aside>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Why there is no Approve here, and what there is instead. */
function NoAnswer({ task, page }: { task: ReviewedApproval; page: string | null }) {
  if (task.status !== "PENDING") {
    return (
      <p className="text-sm text-muted-foreground">
        {tv("Already answered on {{date}}: {{answer}}.", { date: dateFmt(task.acted_at), answer: enumLabel(task.status) })}
      </p>
    );
  }
  if (task.decided_on_record) {
    return (
      <>
        <p className="mr-auto text-sm text-muted-foreground">{tr("It is answered on its own page.")}</p>
        {page && (
          <AccessLink
            to={page}
            className="btn-primary inline-flex h-9 items-center rounded-lg px-4 text-sm font-semibold no-underline"
          >
            {tr("Open to Answer")}
          </AccessLink>
        )}
      </>
    );
  }
  return (
    <p className="text-sm text-muted-foreground">
      {task.raised_by_me ? tr("You asked for this, so somebody else answers it.") : tr("Your role may read this request. Another role answers it.")}
    </p>
  );
}
