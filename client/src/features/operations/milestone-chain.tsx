/**
 * The milestones of one file: what is done, what is next, and when.
 *
 * ONE LINE A STAGE (owner, 25/12/2026: "very less complexed"). A stage says its
 * name, its share of the time and one date in one word, Done, Estimated, Promised
 * or Late, with the two buttons used every day. The rest is behind its menu.
 *
 * WHAT IS LATE IS SAID ONCE, above the list, with by how much. The stages waiting
 * behind it carry no mark of their own: fourteen orange rows hid the one that
 * mattered.
 *
 * A REFUSAL IS READ WHERE THE BUTTON IS. It used to be drawn under the last of
 * twenty stages, where nobody who pressed the button on the third one saw it.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { CheckIcon } from "@/components/ui/icons";
import { MoreMenu } from "@/components/ui/more-menu";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { cn } from "@/lib/cn";
import { dateFmt, num } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";
import { CommittedDate } from "./committed-date";
import { CompleteDialog, NoteDialog, PublicDetailsDialog, ReopenDialog, ShowToClient, TakeOffDialog } from "./milestone-dialogs";
import { MilestoneDocumentDialog } from "./milestone-document";
import { FreeDaysDialog } from "./milestone-free-days";
import { AddStageDialog, EditStageDialog } from "./milestone-stage-form";
import { advanceLabel, documentName, lateDays, neighbours, proofName, stageName, wayBackLine, whenLine, workingTime } from "./milestone-words";
import { StageQuestionsThread, StageQuestionsToggle } from "./stage-questions";
import { useStageQuestions } from "./stage-questions-data";

type Milestone = api.MilestoneInstance;
/** The window open on a stage. */
type Window = "reopen" | "public" | "note" | "days" | "edit" | "before" | "after" | "off" | "document" | "complete";
type Open = { window: Window; milestone: Milestone };

/** `at` when it is the whole chain that was asked for, not one stage. */
const WHOLE_CHAIN = "all";

/** The last one of most chains: it is done by completing the file itself. */
const closesWithFile = (m: Milestone) => m.auto_advance_on_event === "dossier.completed";
/** Its document, or null: what the company calls it. */
const wantedDocument = (m: Milestone) =>
  m.required_document ? localName(m.required_document.name_en, m.required_document.name_fr) || proofName(m.required_document.code) : null;

export function MilestoneChain({
  dossierId,
  clientId = null,
  compact = false,
  closed = false,
  onChanged,
}: {
  dossierId: string;
  /** The file's client: with it, each stage shows the client's questions (1.7). */
  clientId?: string | null;
  compact?: boolean;
  /** The file is completed or cancelled: what was not done stays not done, and
   *  only a late document can still be added. */
  closed?: boolean;
  /** The chain moved: the file around it shows its step and its progress. */
  onChanged?: () => void;
}) {
  // Every change to a file's chain is MOD-31 `edit` on /milestones.
  const mayChange = useCan("MOD-31")("edit") && !compact;
  const mayEdit = mayChange && !closed;
  const chain = useResource(() => api.milestonesByDossier(dossierId), [dossierId]);
  const off = useResource(() => api.stagesTakenOff(dossierId), [dossierId]);
  // The client's questions per stage (tenant review 29 Sep 2026, item 1.7).
  const questions = useStageQuestions(compact ? null : clientId, dossierId);
  const owners = useMilestoneOwners();
  const [openQuestions, setOpenQuestions] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<Open | null>(null);
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const [busyAt, setBusyAt] = React.useState<string | null>(null);
  const [refusal, setRefusal] = React.useState<{ at: string; message: string } | null>(null);
  // The delivery line re-reads whenever the chain does.
  const [reloadKey, setReloadKey] = React.useState(0);
  const { reload: reloadChain } = chain;
  const { reload: reloadOff } = off;
  const reload = React.useCallback(() => {
    reloadChain();
    reloadOff();
    setReloadKey((k) => k + 1);
    onChanged?.();
  }, [reloadChain, reloadOff, onChanged]);

  async function run(at: string, act: () => Promise<unknown>) {
    setBusyAt(at);
    setRefusal(null);
    try {
      await act();
      reload();
    } catch (e) {
      setRefusal({ at, message: errMsg(e) });
    } finally {
      setBusyAt(null);
    }
  }

  function advance(m: Milestone) {
    const to = api.nextMilestoneStatus(m.status);
    if (!to) return;
    // With its document on the file, the milestone is completed with it. Without,
    // the window asks for it, or why there is none. Either way it asks whether the
    // client reads the document and the next one starts, and with nothing to ask
    // there is no window.
    if (to === "DONE" && m.required_document && !m.document) setOpen({ window: "document", milestone: m });
    else if (to === "DONE" && (api.documentToShow(m) || api.startsNext(chain.data || [], m))) setOpen({ window: "complete", milestone: m });
    else void run(m.milestone_instance_id, () => api.advanceMilestone(m.milestone_instance_id, { to }));
  }

  if (chain.loading && !chain.data) return <SkeletonTable rows={5} cols={4} />;
  if (chain.error) return <ErrorState message={chain.error} />;

  const rows = chain.data || [];
  if (!rows.length) {
    return (
      <EmptyState
        title={tr("No milestone chain yet")}
        hint={tr("A file gets its chain from its service type when it is opened. This one has no service type, or its service type has no chain.")}
      />
    );
  }

  const done = rows.filter((r) => r.status === "DONE").length;
  const missed = closed ? undefined : rows.find((r) => r.health === "BREACH_FORECAST");
  const late = closed ? [] : rows.filter((r) => r.health === "DELAYED");
  const gone = off.data || [];
  const close = () => setOpen(null);

  return (
    <div className="space-y-3">
      {!compact && <CommittedDate dossierId={dossierId} canEdit={mayEdit} onChanged={reloadChain} reloadKey={reloadKey} />}
      {missed && (
        <Callout tone="bad" title={tr("The promised date has passed")}>
          {tv("{{stage}} was promised for {{date}} and is now expected on {{expected}}. The promise has not moved: Change Date records a new one.", {
            stage: stageName(missed),
            date: dateFmt(missed.planned_due),
            expected: dateFmt(missed.forecast_due),
          })}
        </Callout>
      )}

      <div className="flex items-center justify-between gap-2">
        <p className="micro">
          {tv("{{done}} of {{total}} stages complete", { done, total: rows.length })}
          {late.map((m) => (
            <span key={m.milestone_instance_id} className="text-[rgb(var(--bad))]">
              {" · "}
              {lateLine(m)}
            </span>
          ))}
        </p>
        {mayEdit && (
          <MoreMenu label={tr("All the Stages")} disabled={busyAt === WHOLE_CHAIN}>
            <DropdownItem onSelect={() => void run(WHOLE_CHAIN, () => api.recalculateMilestones(dossierId))}>
              {tr("Work Out the Dates Again")}
            </DropdownItem>
          </MoreMenu>
        )}
      </div>
      {refusal?.at === WHOLE_CHAIN && <ErrorState message={refusal.message} />}

      <ol className="space-y-1.5">
        {rows.map((m) => {
          const id = m.milestone_instance_id;
          const name = stageName(m);
          const undone = m.status !== "DONE";
          const wanted = wantedDocument(m);
          const paper = m.document;
          const lacking = !undone && wanted && !paper;
          const overran = !undone && !!m.attributed_to && Number(m.variance_hours) > 0;
          const when = whenLine(m, { closed });
          const facts = [
            overran && tv("{{time}} late, charged to {{owner}}", { time: workingTime(m.variance_hours), owner: owners.label(m.attributed_to) }),
            m.reopen_reason && tv("Reopened: {{reason}}", { reason: m.reopen_reason }),
            undone && !closed && wanted && !paper && tv("Document expected: {{document}}", { document: wanted }),
            undone && !closed && wayBackLine(m),
            undone && !closed && closesWithFile(m) && tr("Completed by itself when the file is completed"),
          ].filter(Boolean);
          // A stage made internal keeps what was written for the client, and the client reads none of it.
          const shared = m.is_client_visible ? [m.public_location, m.public_stage_reference].filter(Boolean) : [];
          const note = m.public_progress_note || m.team_note;
          return (
            <li key={id} className="rounded-md border border-border px-3 py-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-1.5">
                  <StageMark status={closed && undone ? null : m.status} />
                  <span className={cn("text-sm text-foreground", m.status === "IN_PROGRESS" && !closed && "font-medium")}>{name}</span>
                  {!m.is_client_visible && <Pill tone="mute">{tr("Internal")}</Pill>}
                  {questions.enabled && (
                    <StageQuestionsToggle
                      count={questions.byStage.get(id)}
                      open={openQuestions === id}
                      onToggle={() => setOpenQuestions((cur) => (cur === id ? null : id))}
                    />
                  )}
                </div>
                <span className="micro num w-10 shrink-0 text-right">{Number(m.weight) > 0 && tv("{{n}} %", { n: num(m.weight) })}</span>
                <span className={cn("micro w-40 shrink-0", when.late && "text-[rgb(var(--bad))]")}>{when.text}</span>
                {lacking && mayChange && (
                  <Button size="sm" variant="outline" onClick={() => setOpen({ window: "document", milestone: m })}>
                    {tr("Add the Document")}
                  </Button>
                )}
                {mayEdit && (
                  <StageActions
                    milestone={m}
                    name={name}
                    place={neighbours(rows, m)}
                    busy={busyAt === id}
                    onAdvance={() => advance(m)}
                    onMove={(afterId) => void run(id, () => api.moveStage(id, afterId))}
                    onOpen={(window) => setOpen({ window, milestone: m })}
                  />
                )}
              </div>

              {facts.length > 0 && <p className="micro">{facts.join(" · ")}</p>}
              {paper && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <button
                    type="button"
                    className="micro block max-w-full truncate text-left text-primary-ink underline underline-offset-2"
                    onClick={() => setPreview({ doc_id: paper.doc_id, title: paper.name || wanted || tr("Document"), filename: paper.name })}
                  >
                    {tv("Document: {{name}}", { name: documentName(paper) || wanted || "" })}
                  </button>
                  {/* On a closed file too: what was shown by mistake can still be taken back. */}
                  {paper.linked && m.is_client_visible && mayChange && (
                    <ShowToClient
                      checked={!!m.document_shown_to_client}
                      onChange={(shown) => void run(id, () => api.showMilestoneDocument(id, shown))}
                    />
                  )}
                </div>
              )}
              {lacking && (
                <p className="micro text-[rgb(var(--bad))]">
                  {m.evidence_missing_reason
                    ? tv("Done without its document, {{document}}: {{reason}}", { document: wanted, reason: m.evidence_missing_reason })
                    : tv("Done without its document: {{document}}", { document: wanted })}
                </p>
              )}
              {note && (
                <p className="mt-1 whitespace-pre-line text-sm text-foreground">
                  {note} {m.is_client_visible && m.public_progress_note && <Pill tone="blue">{tr("The client sees this")}</Pill>}
                </p>
              )}
              {shared.length > 0 && <p className="micro mt-1">{tv("Public tracking: {{details}}", { details: shared.join(" · ") })}</p>}
              {refusal?.at === id && (
                <div className="mt-2">
                  <ErrorState message={refusal.message} />
                </div>
              )}
              {questions.enabled && clientId && openQuestions === id && (
                <StageQuestionsThread
                  clientId={clientId}
                  dossierId={dossierId}
                  milestoneId={id}
                  stageLabel={name || tr("this stage")}
                  onChanged={questions.reload}
                />
              )}
            </li>
          );
        })}
      </ol>

      {gone.length > 0 && (
        <section aria-label={tr("Taken Off This File")} className="space-y-1.5 border-t border-border pt-3">
          <p className="micro">
            {gone.length === 1 ? tr("1 stage taken off this file") : tv("{{n}} stages taken off this file", { n: num(gone.length) })}
          </p>
          <ul className="space-y-1.5">
            {gone.map((g) => (
              <li key={g.milestone_instance_id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="micro min-w-0 flex-1 basis-56">
                  <span className="text-foreground">{stageName(g)}</span>
                  {": "}
                  {[g.reason, g.taken_off_by_name, dateFmt(g.taken_off_at)].filter(Boolean).join(" · ")}
                </p>
                {mayEdit && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busyAt === g.milestone_instance_id}
                    onClick={() => void run(g.milestone_instance_id, () => api.putStageBack(g.milestone_instance_id))}
                  >
                    {tr("Put Back")}
                  </Button>
                )}
                {refusal?.at === g.milestone_instance_id && <ErrorState message={refusal.message} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
      {open?.window === "document" && (
        <MilestoneDocumentDialog milestone={open.milestone} next={api.startsNext(rows, open.milestone)} onClose={close} onDone={reload} />
      )}
      {open?.window === "complete" && (
        <CompleteDialog milestone={open.milestone} next={api.startsNext(rows, open.milestone)} onClose={close} onDone={reload} />
      )}
      {open?.window === "reopen" && <ReopenDialog milestone={open.milestone} onClose={close} onDone={reload} />}
      {open?.window === "public" && <PublicDetailsDialog milestone={open.milestone} onClose={close} onDone={reload} />}
      {open?.window === "note" && <NoteDialog milestone={open.milestone} onClose={close} onDone={reload} />}
      {open?.window === "days" && <FreeDaysDialog milestone={open.milestone} onClose={close} onDone={reload} />}
      {open?.window === "off" && <TakeOffDialog milestone={open.milestone} onClose={close} onDone={reload} />}
      {open?.window === "edit" && <EditStageDialog milestone={open.milestone} chain={rows} onClose={close} onDone={reload} />}
      {(open?.window === "before" || open?.window === "after") && (
        <AddStageDialog dossierId={dossierId} beside={open.milestone} before={open.window === "before"} chain={rows} onClose={close} onDone={reload} />
      )}
    </div>
  );
}

/** "Late: Duties paid, by 2 days". */
function lateLine(m: Milestone) {
  const n = lateDays(m);
  const stage = stageName(m);
  if (n < 1) return tv("Late: {{stage}}", { stage });
  return n === 1 ? tv("Late: {{stage}}, by 1 day", { stage }) : tv("Late: {{stage}}, by {{n}} days", { stage, n: num(n) });
}

/** Done, under way, or still to come: read before the name, and said aloud. */
function StageMark({ status }: { status: string | null }) {
  const [label, look] =
    status === "DONE"
      ? [tr("Done"), "border-transparent bg-[rgb(var(--ok))] text-white"]
      : status === "IN_PROGRESS"
        ? [tr("In Progress"), "border-primary bg-primary/20"]
        : status === "BLOCKED"
          ? [tr("Blocked"), "border-[rgb(var(--bad))]"]
          : [tr("To Do"), "border-border"];
  return (
    <span role="img" aria-label={label} title={label} className={cn("grid h-4 w-4 shrink-0 place-items-center rounded-full border", look)}>
      {status === "DONE" && <CheckIcon width={11} height={11} />}
    </span>
  );
}

function StageActions({
  milestone: m,
  name,
  place,
  busy,
  onAdvance,
  onMove,
  onOpen,
}: {
  milestone: Milestone;
  name: string;
  place: ReturnType<typeof neighbours>;
  busy: boolean;
  onAdvance: () => void;
  /** Right after this stage, or first when null. */
  onMove: (afterId: string | null) => void;
  onOpen: (window: Window) => void;
}) {
  const undone = m.status !== "DONE";
  return (
    <div className="ml-auto flex items-center gap-1">
      {undone && m.way_back?.days === null && (
        <Button size="sm" variant="outline" onClick={() => onOpen("days")}>
          {tr("Add the Days")}
        </Button>
      )}
      {api.nextMilestoneStatus(m.status) && !closesWithFile(m) && (
        <Button size="sm" variant="outline" loading={busy} onClick={onAdvance}>
          {advanceLabel(m.status)}
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={() => onOpen("note")}>
        {tr("Note")}
      </Button>
      <MoreMenu label={tv("More for {{stage}}", { stage: name })} disabled={busy}>
        {undone && m.way_back && <DropdownItem onSelect={() => onOpen("days")}>{tr("Days of the Shipping Line")}</DropdownItem>}
        {undone && <DropdownItem onSelect={() => onOpen("edit")}>{tr("Edit Name and Share")}</DropdownItem>}
        {place.up !== undefined && <DropdownItem onSelect={() => onMove(place.up ?? null)}>{tr("Move Up")}</DropdownItem>}
        {place.down !== undefined && <DropdownItem onSelect={() => onMove(place.down ?? null)}>{tr("Move Down")}</DropdownItem>}
        <DropdownItem onSelect={() => onOpen("before")}>{tr("Add a Stage Before")}</DropdownItem>
        <DropdownItem onSelect={() => onOpen("after")}>{tr("Add a Stage After")}</DropdownItem>
        {m.is_client_visible && <DropdownItem onSelect={() => onOpen("public")}>{tr("Public Details")}</DropdownItem>}
        {!undone && <DropdownItem onSelect={() => onOpen("reopen")}>{tr("Reopen")}</DropdownItem>}
        {undone && !m.is_target_lock && (
          <>
            <DropdownSeparator />
            <DropdownItem destructive onSelect={() => onOpen("off")}>
              {tr("Take Off This File")}
            </DropdownItem>
          </>
        )}
      </MoreMenu>
    </div>
  );
}
