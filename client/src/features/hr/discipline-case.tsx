/**
 * One discipline case on its own page: the query, the employee's answer, the
 * sanction, and every decision HR takes on them (APP-51, owner 31/12/2026). It
 * was a panel over the list until then.
 *
 * A case is a query, with the sanction that followed it, or a sanction alone, so
 * its address says which: `/hr/discipline/query-<id>` or `sanction-<id>`.
 */
import * as React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { hrDiscipline } from "@praxis/shared";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { StepBar } from "@/components/ui/workflow";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions, WorksheetHeader, type WorksheetStep } from "@/components/worksheet";
import { tenant } from "@/lib/api-client";
import { approvalTurn, type PendingApproval } from "@/lib/approval-state";
import { num, dateFmt, dateTimeFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { useRecordAct } from "@/lib/use-record-act";
import { useRecordName, type OnNamed } from "@/lib/use-record-name";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useResource } from "@/lib/use-resource";
import {
  DISCIPLINE_LIST,
  SEVERITY_LABEL,
  STAGE_LABEL,
  STAGE_TONE,
  label,
  readCaseRef,
  sevTone,
  type CaseKind,
  type QueryDetail,
  type SanctionDetail,
  type SanctionLite,
  type Stage,
} from "./discipline-cases";
import { CloseQueryDialog, RecordAnswerDialog } from "./discipline-dialogs";
import { SanctionDialog, type SanctionFrom } from "./discipline-forms";
import {
  endEmploymentPath,
  personPath,
  querySubject,
  sanctionApprovalEffect,
  sanctionStatusLabel,
  sanctionStatusTone,
  sanctionTypeLabel,
} from "./discipline-model";
import { LateDays, QueryBody } from "./query-body";
import { writtenByPraxis } from "./written-by-praxis";

/* ── what the page reads ──────────────────────────────────────────────────── */

type Case = {
  query: QueryDetail | null;
  /** The sanction the page is about, when it is about one. */
  own: SanctionDetail | null;
  /** The sanction that counts: itself, or the newest one on the query that was not declined or dropped. */
  live: SanctionLite | null;
  stage: Stage;
};

const VOID = hrDiscipline.VOID_SANCTION_STATUSES as readonly string[];

function readCase(kind: CaseKind, row: QueryDetail | SanctionDetail): Case {
  const query = kind === "query" ? (row as QueryDetail) : null;
  const own = kind === "sanction" ? (row as SanctionDetail) : null;
  const live = own || query?.sanctions.find((s) => !VOID.includes(s.status)) || null;
  const asked = query || (own?.hr_query_id ? { status: "CLOSED" as const } : null);
  return { query, own, live, stage: hrDiscipline.caseStage({ query: asked, sanction: live }) };
}

/** The latest moment one of these queries can still be answered, if any can. */
const answerUntil = (queries: { status: string; response?: string | null; due_at?: string | null }[]) =>
  queries
    .filter((x) => hrDiscipline.stillAnswerable(x))
    .map((x) => x.due_at as string)
    .sort()
    .pop() || null;

/** A suspension or a dismissal waits for its approver on this page, with no approval chain behind it. */
const waitsFor = (live: SanctionLite | null, may: boolean): PendingApproval | null =>
  live?.status === "PENDING_APPROVAL"
    ? { approval_task_id: "", on_record: true, waits_for: tr("the CEO"), may_decide: may, can_override: false }
    : null;

/** The steps of this case: a warning Praxis prepared asked nobody anything, and only a suspension or a dismissal is approved. */
const roadOf = ({ query, own, live, stage }: Case) => [
  ...(query || own?.hr_query_id ? [{ key: "ANSWER", label: tr("Employee's Answer") }] : []),
  { key: "DECISION", label: tr("Decision") },
  ...(stage === "AWAITING_APPROVAL" || (live && hrDiscipline.isSeriousSanction(live.type)) ? [{ key: "APPROVAL", label: tr("Approval") }] : []),
  { key: "OUTCOME", label: tr("Outcome") },
];
const stepOf = (stage: Stage) =>
  stage === "AWAITING_ANSWER" || stage === "OVERDUE" ? "ANSWER" : stage === "TO_DECIDE" ? "DECISION" : stage === "AWAITING_APPROVAL" ? "APPROVAL" : "OUTCOME";

/* ── what can be done ─────────────────────────────────────────────────────── */

function CaseActions({ row, onChanged }: { row: Case; onChanged: () => void }) {
  const { query, own, live, stage } = row;
  const can = useCan("MOD-71");
  const canEmployees = useCan("MOD-02");
  const canOpen = useCanOpenRoute();
  const navigate = useNavigate();
  const toast = useToast();
  const { act, busy, dialog } = useRecordAct(onChanged);
  const [confirm, confirmNode] = useConfirm();
  const [prompt, promptNode] = usePrompt();
  const [asking, setAsking] = React.useState<"close" | "answer" | null>(null);
  const [sanctioning, setSanctioning] = React.useState<SanctionFrom | null>(null);

  const person = (query || own) as QueryDetail | SanctionDetail;
  const employeeName = person.employee_name || tr("Employee");
  const employeeId = person.employee_id;
  const decidable = Boolean(query && query.status !== "CLOSED" && !live);
  const basis = own?.basis || [];
  const dismissed = live?.status === "ACTIVE" && live.type === "DISMISSAL";

  /** A decision taken in its own window: say so, and read the case again. */
  function decided(done: string) {
    toast.success(done);
    onChanged();
  }

  async function drop(s: SanctionLite) {
    const note = await prompt({
      title: tr("Drop this warning?"),
      description: tr("The employee is not told and nothing goes on their file. The next lateness queries count from the beginning."),
      label: tr("Reason"),
      multiline: true,
      validate: (v) => (hrDiscipline.sanctionDrop.safeParse({ note: v }).success ? null : tr("Say why, in a few words.")),
      confirmLabel: tr("Drop Warning"),
      cancelLabel: tr("Go Back"),
    });
    if (note === null) return;
    await act(() => tenant(`/hr/sanctions/${s.hr_sanction_id}/drop`, { method: "POST", body: { note } }), { done: tr("Warning dropped") });
  }

  /** Approve asks once, and Reject asks why: the two answers of whoever may approve. */
  async function decide(s: SanctionLite, yes: boolean) {
    if (yes) {
      const ok = await confirm({
        title: tv("Approve this {{type}}?", { type: sanctionTypeLabel(s.type).toLowerCase() }),
        body:
          s.type === "DISMISSAL"
            ? tr("It goes on their file and they are told in My HR. Their employment ends with End Employment, on their page.")
            : sanctionApprovalEffect(s.effective_date),
        confirmLabel: tr("Approve"),
        cancelLabel: tr("Go Back"),
        destructive: s.type === "DISMISSAL",
      });
      if (!ok) return;
      await tenant(`/hr/sanctions/${s.hr_sanction_id}/approve`, { method: "POST", body: {} });
      toast.success(tr("Sanction approved"));
      return;
    }
    const note = await prompt({
      title: tr("Reject this sanction?"),
      description: tr("HR is told, and the query opens again so a different decision can be taken."),
      label: tr("Reason"),
      multiline: true,
      validate: (v) => (v.trim() ? null : tr("Say why it is rejected")),
      confirmLabel: tr("Reject Sanction"),
      cancelLabel: tr("Go Back"),
    });
    if (note === null) return;
    await tenant(`/hr/sanctions/${s.hr_sanction_id}/reject`, { method: "POST", body: { note } });
    toast.success(tr("Sanction rejected"));
  }

  const lift = (s: SanctionLite) =>
    void act(() => tenant(`/hr/sanctions/${s.hr_sanction_id}/lift`, { method: "POST", body: {} }), {
      ask: {
        title: tr("Lift this sanction now?"),
        body: tr("It ends today, cannot be put back in force, and the employee is told. It stays on their file as lifted."),
        confirmLabel: tr("Lift Sanction"),
        cancelLabel: tr("Keep It"),
        destructive: true,
      },
      done: tr("Sanction lifted"),
    });

  const mayClose = decidable && can("edit");
  const close = { label: tr("Close Without Sanction"), onSelect: () => setAsking("close") };
  let next: WorksheetStep | null = null;
  if (decidable && can("create")) {
    const asked = query as QueryDetail;
    next = {
      label: tr("Sanction"),
      // They can still answer: offered, but not as the step to take now.
      quiet: stage === "AWAITING_ANSWER",
      onSelect: () =>
        setSanctioning({
          employeeId,
          employeeName,
          queryId: asked.hr_query_id,
          reason: asked.subject,
          about: querySubject(asked.subject, asked.details),
          answered: Boolean(asked.response),
          answerUntil: answerUntil([asked]),
        }),
    };
  } else if (mayClose) next = { ...close, quiet: stage === "AWAITING_ANSWER" };
  else if (own?.status === "PROPOSED" && can("create"))
    next = {
      label: tr("Review and Issue"),
      onSelect: () =>
        setSanctioning({
          employeeId,
          employeeName,
          queryId: null,
          preparedId: own.hr_sanction_id,
          reason: own.reason,
          about: tr("Issue it as it is, change the words, or choose another sanction."),
          answered: basis.every((b) => Boolean(b.response)),
          answerUntil: answerUntil(basis),
        }),
    };
  // Done once they have left: their file is behind the dots then.
  else if (dismissed && !person.employee_left && canEmployees("edit"))
    next = { label: tr("End Employment"), onSelect: () => navigate(endEmploymentPath(employeeId)) };

  return (
    <WorksheetActions
      menuLabel={tr("Case actions")}
      approval={waitsFor(live, can("approve"))}
      onDecide={(action) => decide(live as SanctionLite, action !== "reject")}
      next={next}
      more={[
        mayClose && can("create") && close,
        decidable && query?.status === "OPEN" && can("edit") && { label: tr("Record Their Answer"), onSelect: () => setAsking("answer") },
        dismissed && person.employee_left && canOpen("/hr/employees") && { label: tr("Open the Person's File"), onSelect: () => navigate(personPath(employeeId)) },
      ]}
      destructive={[
        own?.status === "PROPOSED" && can("create") && { label: tr("Drop Warning"), onSelect: () => void drop(own) },
        live?.status === "ACTIVE" && can("edit") && { label: tr("Lift Sanction"), onSelect: () => lift(live) },
      ]}
      busy={busy}
      onChanged={onChanged}
    >
      {dialog}
      {confirmNode}
      {promptNode}
      {asking === "close" && query ? (
        <CloseQueryDialog queryId={query.hr_query_id} deduction={query.deduction} onClose={() => setAsking(null)} onDone={() => decided(tr("Query closed"))} />
      ) : null}
      {asking === "answer" && query ? (
        <RecordAnswerDialog queryId={query.hr_query_id} raisedOn={query.created_at} onClose={() => setAsking(null)} onDone={() => decided(tr("Answer recorded"))} />
      ) : null}
      {sanctioning ? (
        <SanctionDialog
          from={sanctioning}
          onClose={() => setSanctioning(null)}
          onSaved={(saved) => {
            setSanctioning(null);
            decided(tr("Sanction recorded"));
            // A dismissal is only half done here: the last day, the login and the
            // contract are End Employment, on the person's page (TIM-16).
            if (saved.type === "DISMISSAL" && saved.status === "ACTIVE" && canEmployees("edit")) navigate(endEmploymentPath(saved.employee_id));
          }}
        />
      ) : null}
    </WorksheetActions>
  );
}

/* ── what it says ─────────────────────────────────────────────────────────── */

function SanctionCard({ s }: { s: SanctionLite }) {
  // Never took effect, so it has no dates to show.
  const undecided = s.status === "PROPOSED" || s.status === "DROPPED";
  return (
    <div className="rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={s.status === "ACTIVE" ? "bad" : "mute"}>{sanctionTypeLabel(s.type)}</Pill>
        <Pill tone={sanctionStatusTone(s.status, s.effective_date)}>{sanctionStatusLabel(s.status, s.effective_date)}</Pill>
        {!undecided && (
          <span className="num text-muted-foreground">
            {s.end_date
              ? tv("{{from}} to {{to}}", { from: dateFmt(s.effective_date), to: dateFmt(s.end_date) })
              : dateFmt(s.effective_date)}
          </span>
        )}
      </div>
      <p className="mt-2 whitespace-pre-line break-words">{writtenByPraxis(s.reason)}</p>
      {s.query_unanswered && !undecided && <p className="hint mt-1">{tr("No answer had come when this was decided.")}</p>}
      {s.early_reason && (
        <p className="hint mt-1">{tv("Decided before the answer deadline: {{reason}}", { reason: s.early_reason })}</p>
      )}
      {s.decision_note && (
        <p className="hint mt-1">
          {s.status === "DROPPED"
            ? tv("Why it was dropped: {{note}}", { note: s.decision_note })
            : tv("Approver's note: {{note}}", { note: s.decision_note })}
        </p>
      )}
    </div>
  );
}

/** The query, from its own record or as the sanction that followed it keeps it. */
function asked({ query, own }: Case) {
  if (query) return { ...query, by: query.issued_by_name, recordedBy: query.answer_recorded_by_name };
  if (!own?.hr_query_id) return null;
  return {
    subject: own.query_subject || "",
    body: own.query_body || "",
    severity: null,
    response: own.query_response,
    responded_at: own.query_responded_at,
    due_at: null,
    created_at: null,
    by: null,
    details: null,
    recordedBy: null,
  };
}

function QueryPanels({ row }: { row: Case }) {
  const q = asked(row);
  if (!q) return null;
  return (
    <>
      <Panel title={tr("Query")}>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{querySubject(q.subject, q.details)}</span>
            {q.severity && <Pill tone={sevTone(q.severity)}>{label(SEVERITY_LABEL, q.severity)}</Pill>}
          </div>
          <QueryBody body={q.body} details={q.details} />
          {(q.created_at || q.due_at) && (
            <p className="num text-xs text-muted-foreground">
              {q.created_at ? tv("Raised {{date}}", { date: dateFmt(q.created_at) }) : ""}
              {q.by ? ` ${tv("by {{name}}", { name: q.by })}` : ""}
              {q.due_at ? `. ${tv("Answer by {{date}}", { date: dateTimeFmt(q.due_at) })}` : ""}
            </p>
          )}
        </div>
      </Panel>
      <Panel title={tr("Employee's Answer")}>
        {q.response ? (
          <div className="rounded-md border-l-2 border-primary bg-muted/40 px-3 py-2 text-sm">
            <p className="whitespace-pre-line break-words">{q.response}</p>
            {q.responded_at && (
              <p className="num mt-1 text-xs text-muted-foreground">
                {q.recordedBy
                  ? tv("Given on {{date}}, written down by {{name}}", { date: dateFmt(q.responded_at), name: q.recordedBy })
                  : dateTimeFmt(q.responded_at)}
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {row.stage === "OVERDUE" ? tr("No answer, and the deadline has passed. You can decide now.") : tr("No answer yet.")}
          </p>
        )}
      </Panel>
    </>
  );
}

/** The lateness queries a warning Praxis prepared rests on. */
function BasisPanel({ own }: { own: SanctionDetail | null }) {
  const basis = own?.basis || [];
  if (!basis.length) return null;
  return (
    <Panel title={tr("Lateness Queries Behind It")}>
      <div className="space-y-3">
        {basis.map((b) => (
          <div key={b.hr_query_id} className="space-y-2 rounded-lg border p-3">
            <p className="text-sm font-semibold">{querySubject(b.subject, b.details)}</p>
            {b.details && <LateDays week={b.details} />}
            {b.response ? (
              <p className="whitespace-pre-line border-l-2 border-primary pl-3 text-sm">{b.response}</p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {hrDiscipline.stillAnswerable(b)
                  ? tv("No answer yet. They have until {{date}}.", { date: dateTimeFmt(b.due_at) })
                  : tr("No answer was given.")}
              </p>
            )}
          </div>
        ))}
      </div>
    </Panel>
  );
}

export function DisciplineCase({
  caseId,
  variant = "page",
  onChanged,
  onNamed,
}: {
  /** "query-<id>" or "sanction-<id>". */
  caseId: string;
  variant?: "page" | "modal";
  onChanged?: () => void;
  onNamed?: OnNamed;
}) {
  const can = useCan("MOD-71");
  const canOpen = useCanOpenRoute();
  const { kind, id } = readCaseRef(caseId) || { kind: "query" as const, id: "" };
  // `fresh`: an answer arrives from My HR, and a decision taken in a window of
  // this page changes what it says: a copy 30 s old still read "To Decide" on
  // TEST (4 Dec 2026). Read again on every open.
  const res = useResource<QueryDetail | SanctionDetail | null>(
    () => (id ? tenant(kind === "query" ? `/hr/queries/${id}` : `/hr/sanctions/${id}`) : Promise.resolve(null)),
    [kind, id],
    { fresh: true },
  );
  const refresh = useRecordRefresh([res.reload], onChanged);

  const data = res.data;
  const row = data ? readCase(kind, data) : null;
  const title = data ? data.employee_name || tr("Employee") : null;
  const about = row?.query
    ? querySubject(row.query.subject, row.query.details)
    : row?.own?.query_subject || (row?.live ? sanctionTypeLabel(row.live.type) : "");
  const line = data ? [about, data.created_at && tv("Raised {{date}}", { date: dateFmt(data.created_at) })] : [];
  useRecordName({ variant, title, line, onNamed });

  if (res.loading && !data) return <SkeletonTable rows={4} cols={2} />;
  if (res.error && !data) return <ErrorState message={res.error} />;
  if (!data || !row) return <EmptyState title={tr("Not found")} hint={tr("This case could not be loaded.")} />;

  const { query, own, live, stage } = row;
  const waiting = waitsFor(live, can("approve"));
  const sanctions: SanctionLite[] = query ? query.sanctions : own ? [own] : [];

  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={title || ""}
        pills={<Pill tone={STAGE_TONE[stage]}>{label(STAGE_LABEL, stage)}</Pill>}
        meta={line}
        actions={<CaseActions row={row} onChanged={refresh} />}
      />

      <StepBar steps={roadOf(row)} current={stepOf(stage)} />

      {waiting ? (
        <Callout tone="info" title={tr("Waiting for Approval")}>
          {approvalTurn(waiting)}
        </Callout>
      ) : null}
      {own?.status === "PROPOSED" ? (
        <Callout tone="info">
          {tv("Praxis prepared this warning after {{n}} lateness queries in 3 months. The employee has not been told: issue it, change it or drop it.", {
            n: num((own.basis || []).length),
          })}
        </Callout>
      ) : null}

      <QueryPanels row={row} />
      <BasisPanel own={own} />
      {sanctions.length > 0 ? (
        <Panel title={tr("Sanction")}>
          <div className="space-y-2">
            {sanctions.map((s) => (
              <SanctionCard key={s.hr_sanction_id} s={s} />
            ))}
          </div>
        </Panel>
      ) : null}
      {query?.status === "CLOSED" && !live ? (
        <Panel title={tr("Outcome")}>
          <p className="text-sm">
            {tr("Closed with no sanction.")}
            {query.closed_at ? ` ${dateFmt(query.closed_at)}` : ""}
            {query.closed_by_name ? `, ${query.closed_by_name}` : ""}
          </p>
          {query.close_note && <p className="hint">{query.close_note}</p>}
        </Panel>
      ) : null}

      {data.employee_id && canOpen("/hr/employees") ? (
        <Record360Rail>
          <Record360Card label={tr("Employee")} value={title || ""} to={personPath(data.employee_id)} />
        </Record360Rail>
      ) : null}

      <RecordDetails kind={query ? "hr_query" : "hr_sanction"} id={id} readWith={data} />
    </div>
  );
}

/** `/hr/discipline/:caseId` */
export function DisciplineCasePage() {
  const { caseId = "" } = useParams();
  return (
    <Record360Page basePath={DISCIPLINE_LIST} backLabel={tr("Discipline")} id={caseId}>
      <DisciplineCase caseId={caseId} />
    </Record360Page>
  );
}
