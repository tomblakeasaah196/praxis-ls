/**
 * A dossier's milestone chain — the operational view of one file.
 *
 * WHAT THE OLD VERSION SHOWED: a label, one date and a status pill. The engine
 * behind it now distinguishes the date the client was COMMITTED to from the
 * date we actually FORECAST, tracks health against the commitment, records who
 * a slip is attributed to, and can report that an SLA is already unreachable.
 * None of that was visible, so the one question this screen exists to answer —
 * "is this file going to be late, and whose fault is it" — could not be.
 *
 * TWO DATES, NOT THREE. The commitment leads because it is what was promised;
 * the forecast appears beside it ONLY when the two disagree, with the gap
 * spelled out ("4 days later"). Baseline is deliberately absent — it is the
 * yardstick for variance analytics, not something an ops user acts on, and a
 * third date on every row would bury the two that matter.
 *
 * THE BANNERS ARE THE POINT. A chain whose anchor has not landed is provisional
 * and says so; a chain forecast to miss its SLA says that at the top rather
 * than leaving someone to infer it from a row halfway down.
 *
 * A REFUSAL IS READ WHERE THE BUTTON IS. It used to be drawn under the last of
 * twenty stages, where nobody who pressed the button on the third one saw it.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { PlusIcon } from "@/components/ui/icons";
import { InfoHint } from "@/components/ui/info-hint";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { dateFmt } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";
import { CommittedDate } from "./committed-date";
import { InsertStageDialog, PublicDetailsDialog, ReopenDialog } from "./milestone-dialogs";
import { advanceLabel, dayGap, forecastLine, healthLabel, proofName, stageName, workingTime } from "./milestone-words";
import { StageQuestionsThread, StageQuestionsToggle } from "./stage-questions";
import { useStageQuestions } from "./stage-questions-data";

type Milestone = api.MilestoneInstance;
/** The window open on a stage. */
type Open = { window: "reopen" | "public" | "insert"; milestone: Milestone };

/** `at` when it is the whole chain that was asked for, not one stage. */
const WHOLE_CHAIN = "all";

export function MilestoneChain({
  dossierId,
  clientId = null,
  compact = false,
}: {
  dossierId: string;
  /** The file's client — with it, each stage shows the client's questions (1.7). */
  clientId?: string | null;
  compact?: boolean;
}) {
  // Every change to a file's chain (advance, reopen, re-forecast, public
  // details, a stage inserted) is MOD-31 `edit` on /milestones.
  const mayEdit = useCan("MOD-31")("edit") && !compact;
  const chain = useResource(() => api.milestonesByDossier(dossierId), [dossierId]);
  // The client's questions per stage (tenant review 29 Sep 2026, item 1.7).
  const questions = useStageQuestions(compact ? null : clientId, dossierId);
  const owners = useMilestoneOwners();
  const [openQuestions, setOpenQuestions] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<Open | null>(null);
  const [busyAt, setBusyAt] = React.useState<string | null>(null);
  const [refusal, setRefusal] = React.useState<{ at: string; message: string } | null>(null);
  // The committed-date strip re-reads whenever the chain does: an advance or a
  // re-forecast can move the forecast it shows.
  const [reloadKey, setReloadKey] = React.useState(0);
  const { reload: reloadChain } = chain;
  const reload = React.useCallback(() => {
    reloadChain();
    setReloadKey((k) => k + 1);
  }, [reloadChain]);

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
    if (to) void run(m.milestone_instance_id, () => api.advanceMilestone(m.milestone_instance_id, { to }));
  }

  if (chain.loading) return <SkeletonTable rows={5} cols={4} />;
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

  const breaching = rows.some((r) => r.health === "BREACH_FORECAST");
  const anchor = rows.find((r) => r.is_anchor);
  const provisional = !!anchor && anchor.status !== "DONE";
  const done = rows.filter((r) => r.status === "DONE").length;

  return (
    <div className="space-y-3">
      {!compact && (
        <CommittedDate dossierId={dossierId} canEdit={mayEdit} onChanged={reloadChain} reloadKey={reloadKey} />
      )}
      {breaching && (
        <Callout tone="bad" title={tr("Forecast to miss the committed date")}>
          {tr("The stages left do not fit before the date promised to the client, even at their shortest. The promise itself has not moved.")}
        </Callout>
      )}
      {anchor && provisional && !breaching && (
        <Callout tone="info" title={tr("These dates are estimates")}>
          {tv("They count from {{stage}}, which has not happened yet. Once it does, the rest of the chain is forecast again from its real date.", {
            stage: stageName(anchor),
          })}
        </Callout>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="micro">{tv("{{done}} of {{total}} stages complete", { done, total: rows.length })}</span>
        {mayEdit && (
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void run(WHOLE_CHAIN, () => api.recalculateMilestones(dossierId))}
              loading={busyAt === WHOLE_CHAIN}
            >
              {tr("Re-forecast")}
            </Button>
            <InfoHint label={tr("About Re-forecast")}>
              {tr("Works out the expected date of every open stage again, from today. It never moves the date promised to the client: Change Date does that.")}
            </InfoHint>
          </div>
        )}
      </div>
      {refusal?.at === WHOLE_CHAIN && <ErrorState message={refusal.message} />}

      <ol className="space-y-1.5">
        {rows.map((m) => {
          const id = m.milestone_instance_id;
          const name = stageName(m);
          const committed = m.planned_due || m.due_date;
          const slip = dayGap(committed, m.forecast_due);
          const late = m.status === "DONE" && !!m.attributed_to && Number(m.variance_hours) > 0;
          const facts = [
            owners.label(m.owner_tier),
            late && tv("{{time}} late, charged to {{owner}}", { time: workingTime(m.variance_hours), owner: owners.label(m.attributed_to) }),
            m.reopen_reason && tv("Reopened: {{reason}}", { reason: m.reopen_reason }),
            m.status !== "DONE" &&
              m.required_evidence_doc_type &&
              tv("Document expected: {{document}}", { document: proofName(m.required_evidence_doc_type) }),
          ].filter(Boolean);
          const shared = [m.public_location, m.public_stage_reference, m.public_progress_note].filter(Boolean);
          return (
            <li key={id} className="rounded-md border border-border px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1 basis-60">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm text-foreground">{name}</span>
                    {m.is_target_lock && <Pill tone="orange">{tr("SLA")}</Pill>}
                    {m.is_anchor && <Pill tone="blue">{tr("Anchor")}</Pill>}
                    {m.is_ad_hoc && <Pill tone="mute">{trc("Added", "stage")}</Pill>}
                    {!m.is_client_visible && <Pill tone="mute">{tr("Internal")}</Pill>}
                    {questions.enabled && (
                      <StageQuestionsToggle
                        count={questions.byStage.get(id)}
                        open={openQuestions === id}
                        onToggle={() => setOpenQuestions((cur) => (cur === id ? null : id))}
                      />
                    )}
                  </div>
                  <p className="micro">{facts.join(" · ")}</p>
                  {shared.length > 0 && (
                    <p className="micro mt-1">{tv("Public tracking: {{details}}", { details: shared.join(" · ") })}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="sm:text-right">
                    <div className="micro">{dateFmt(committed)}</div>
                    {/* Only when it disagrees with the promise: the same date
                        twice on every row is noise. */}
                    {slip !== 0 && (
                      <div className={cn("micro", slip > 0 && "text-[rgb(var(--bad))]")}>
                        {forecastLine(m.forecast_due, slip)}
                      </div>
                    )}
                  </div>
                  <Pill tone={api.milestoneHealthTone(m.health || m.status)}>{healthLabel(m)}</Pill>
                  {mayEdit && (
                    <StageActions
                      milestone={m}
                      name={name}
                      busy={busyAt === id}
                      onAdvance={() => advance(m)}
                      onOpen={(window) => setOpen({ window, milestone: m })}
                    />
                  )}
                </div>
              </div>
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

      {open?.window === "reopen" && (
        <ReopenDialog milestone={open.milestone} onClose={() => setOpen(null)} onDone={reload} />
      )}
      {open?.window === "public" && (
        <PublicDetailsDialog milestone={open.milestone} onClose={() => setOpen(null)} onDone={reload} />
      )}
      {open?.window === "insert" && (
        <InsertStageDialog
          dossierId={dossierId}
          after={open.milestone}
          codes={rows.map((r) => r.code)}
          onClose={() => setOpen(null)}
          onDone={reload}
        />
      )}
    </div>
  );
}

function StageActions({
  milestone: m,
  name,
  busy,
  onAdvance,
  onOpen,
}: {
  milestone: Milestone;
  name: string;
  busy: boolean;
  onAdvance: () => void;
  onOpen: (window: Open["window"]) => void;
}) {
  const addAfter = tv("Add a stage after {{stage}}", { stage: name });
  return (
    <div className="flex items-center gap-1">
      {api.nextMilestoneStatus(m.status) && (
        <Button size="sm" variant="outline" loading={busy} onClick={onAdvance}>
          {advanceLabel(m.status)}
        </Button>
      )}
      {m.status === "DONE" && (
        <Button size="sm" variant="ghost" onClick={() => onOpen("reopen")}>
          {tr("Reopen")}
        </Button>
      )}
      {m.is_client_visible && (
        <Button size="sm" variant="ghost" onClick={() => onOpen("public")}>
          {tr("Public Details")}
        </Button>
      )}
      <Tooltip content={addAfter}>
        <Button size="icon" variant="ghost" className="h-9 w-9" icon={null} aria-label={addAfter} onClick={() => onOpen("insert")}>
          <PlusIcon width={16} height={16} />
        </Button>
      </Tooltip>
    </div>
  );
}
