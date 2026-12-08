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
 */
import * as React from "react";
import { StageQuestionsThread, StageQuestionsToggle } from "./stage-questions";
import { useStageQuestions } from "./stage-questions-data";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { InfoHint } from "@/components/ui/info-hint";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { errMsg, useResource } from "@/lib/use-resource";
import { dateFmt } from "@/lib/format";
import * as api from "@/lib/operations-api";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import { useCan } from "@/lib/route-access";
import { stageLabel } from "@/lib/stage-name";
import { CommittedDate } from "./committed-date";

/**
 * A stage's name in the reader's language.
 *
 * `label_fr` is an alias of `label`, the chain's French name (see
 * milestone.repo listByDossier), and `label_en` its English one. This screen read
 * `label_fr || label || code` everywhere, so an English reader saw "Ordre de
 * transport reçu" beside a column of English everything else (08/12/2026).
 */
const nameOf = (m: Pick<api.MilestoneInstance, "label" | "label_fr" | "label_en" | "code">) =>
  stageLabel(m.label_fr ?? m.label, m.label_en) || m.code || "";

/** Whole days between two ISO dates — how a user reads a slip. */
function dayGap(a?: string | null, b?: string | null) {
  if (!a || !b) return 0;
  const ms =
    new Date(String(b).slice(0, 10)).getTime() -
    new Date(String(a).slice(0, 10)).getTime();
  return Math.round(ms / 86400000);
}

const gapLabel = (n: number) =>
  n === 0
    ? ""
    : `${Math.abs(n)} ${Math.abs(n) === 1 ? "day" : "days"} ${n > 0 ? "later" : "earlier"}`;

/** Reopening is governed — a reason is required, so it gets its own dialog. */
function ReopenDialog({
  milestone,
  onClose,
  onDone,
}: {
  milestone: api.MilestoneInstance;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api.reopenMilestone(milestone.milestone_instance_id, reason.trim());
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Reopen ${nameOf(milestone)}`}
      description="Completing a stage freezes its dates and records how late it ran. Reopening discards that measurement and re-forecasts everything after it, so it is recorded with a reason."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            loading={busy}
            disabled={busy || reason.trim().length < 3}
          >
            Reopen
          </Button>
        </>
      }
    >
      <Field label="Why Is This Being Reopened?" required>
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Marked complete on the wrong file"
        />
      </Field>
      {error && <p className="text-sm text-[rgb(var(--bad))]">{error}</p>}
    </Modal>
  );
}

/** Client-safe copy for the anonymous F14 timeline — never an internal cause note. */
function PublicDetailsDialog({
  milestone,
  onClose,
  onDone,
}: {
  milestone: api.MilestoneInstance;
  onClose: () => void;
  onDone: () => void;
}) {
  const [location, setLocation] = React.useState(milestone.public_location || "");
  const [reference, setReference] = React.useState(milestone.public_stage_reference || "");
  const [note, setNote] = React.useState(milestone.public_progress_note || "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api.updateMilestonePublicDetails(milestone.milestone_instance_id, {
        public_location: location,
        public_stage_reference: reference,
        public_progress_note: note,
      });
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const label = nameOf(milestone);
  return (
    <Modal
      open
      onClose={onClose}
      title={`Public tracking · ${label}`}
      description="Only this client-safe copy is shown on anonymous shipment tracking. Internal health, delay attribution and cause notes remain private."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>{tr("Cancel")}</Button>
          <Button onClick={submit} loading={busy} disabled={busy}>Save public details</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={tr("Location")} hint="Current client-facing place for this stage (maximum 200 characters).">
          <Input maxLength={200} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Port of Douala" />
        </Field>
        <Field label="Stage Reference" hint="Operational reference safe to share with the client (maximum 120 characters).">
          <Input maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="BL MEDU1234567" />
        </Field>
        <Field label="Progress Note" hint={`${note.length}/1000 characters · do not copy internal exception commentary.`}>
          <Textarea maxLength={1000} rows={4} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Cargo discharged and awaiting terminal release." />
        </Field>
        {error && <p className="text-sm text-[rgb(var(--bad))]">{error}</p>}
      </div>
    </Modal>
  );
}

/** Insert a stage between two existing ones — the "a problem came up" case. */
function InsertDialog({
  dossierId,
  afterSeq,
  afterLabel,
  onClose,
  onDone,
}: {
  dossierId: string;
  afterSeq: number;
  afterLabel: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [code, setCode] = React.useState("");
  const [label, setLabel] = React.useState("");
  const [owner, setOwner] = React.useState<api.OwnerTier>("INTERNAL");
  const owners = useMilestoneOwners();
  const [hours, setHours] = React.useState("8");
  const [visible, setVisible] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api.addDossierMilestone(dossierId, {
        after_seq: afterSeq,
        code: code.trim().toUpperCase(),
        label: label.trim(),
        owner_tier: owner,
        min_duration_hours: Number(hours) || 0,
        is_client_visible: visible,
      });
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Insert a stage after ${afterLabel}`}
      description="For something this file needs that the template did not anticipate. Everything after it is re-forecast."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            loading={busy}
            disabled={busy || !code.trim() || !label.trim()}
          >
            Insert stage
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={tr("Code")} required>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="CUSTOMS_QUERY"
          />
        </Field>
        <Field label={tr("Label")} required>
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Réserve douanière à lever"
          />
        </Field>
        <Field label={tr("Owner")} hint="Who a delay on this stage is attributed to.">
          <Select
            value={owner}
            onChange={(e) => setOwner(e.target.value as api.OwnerTier)}
          >
            {/* The tenant's registry (14400), not a hardcoded five — meeting 7,
                01:57:20. An ad-hoc stage inserted into a live chain picks from the
                same list the template editor does. */}
            {owners.optionsWith(owner).map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Minimum Duration (Hours)"
          hint="The floor this stage cannot be compressed below."
        >
          <Input
            value={hours}
            onChange={(e) => setHours(e.target.value.replace(/[^0-9]/g, ""))}
            className="num"
          />
        </Field>
        <Checkbox
          checked={visible}
          onCheckedChange={setVisible}
          label="Visible to the client on the portal"
        />
        {error && <p className="text-sm text-[rgb(var(--bad))]">{error}</p>}
      </div>
    </Modal>
  );
}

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
  const can = useCan("MOD-31");
  const chain = useResource(
    () => api.milestonesByDossier(dossierId),
    [dossierId],
  );
  // The client's questions per stage (tenant review 29 Sep 2026, item 1.7).
  const questions = useStageQuestions(compact ? null : clientId, dossierId);
  const [openQuestions, setOpenQuestions] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // The committed-date strip re-reads whenever the chain does: an advance or a
  // re-forecast can move the forecast it shows.
  const [reloadKey, setReloadKey] = React.useState(0);
  const reload = React.useCallback(() => {
    chain.reload();
    setReloadKey((k) => k + 1);
  }, [chain]);
  const [reopening, setReopening] =
    React.useState<api.MilestoneInstance | null>(null);
  const [inserting, setInserting] =
    React.useState<api.MilestoneInstance | null>(null);
  const [editingPublic, setEditingPublic] =
    React.useState<api.MilestoneInstance | null>(null);

  const rows = React.useMemo(() => chain.data || [], [chain.data]);
  // The owner registry, for every label this chain renders (14400).
  const owners = useMilestoneOwners();

  async function advance(m: api.MilestoneInstance) {
    const to = api.nextMilestoneStatus(m.status);
    if (!to) return;
    setBusyId(m.milestone_instance_id);
    setError(null);
    try {
      await api.advanceMilestone(m.milestone_instance_id, { to });
      reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  async function recalc() {
    setBusyId("all");
    setError(null);
    try {
      await api.recalculateMilestones(dossierId);
      reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  if (chain.loading) return <SkeletonTable rows={5} cols={4} />;
  if (chain.error) return <ErrorState message={chain.error} />;
  if (!rows.length) {
    return (
      <EmptyState
        title="No milestone chain yet"
        hint="A chain is seeded from the service type's active template when the file is opened. This file has no service type, or that type has no template."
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
        <CommittedDate
          dossierId={dossierId}
          canEdit={can("edit")}
          onChanged={chain.reload}
          reloadKey={reloadKey}
        />
      )}
      {breaching && (
        <Callout tone="bad" title="Forecast to miss the committed date">
          What remains will not fit before the SLA date even at each
          stage&apos;s minimum duration. The commitment is unchanged. This is
          the warning that it is now at risk.
        </Callout>
      )}
      {provisional && !breaching && (
        <Callout tone="info" title="Schedule is provisional">
          Dates after {anchor ? nameOf(anchor) : ""} are
          estimates until it actually happens; the rest of the chain
          re-forecasts from the real event.
        </Callout>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="micro">
          {done} of {rows.length} complete
        </span>
        {!compact && can("edit") && (
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              onClick={recalc}
              loading={busyId === "all"}
            >
              Re-forecast
            </Button>
            <InfoHint label="About Re-forecast">
              Recalculates the forecast of every open stage from today&apos;s
              real dates. It never changes the committed date; use Change Date
              for that.
            </InfoHint>
          </div>
        )}
      </div>

      <ol className="space-y-1.5">
        {rows.map((m) => {
          const label = nameOf(m);
          const committed = m.planned_due || m.due_date;
          const forecast = m.forecast_due;
          const slip = dayGap(committed, forecast);
          const next = api.nextMilestoneStatus(m.status);
          return (
            <li
              key={m.milestone_instance_id}
              className="rounded-md border border-border px-3 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm text-foreground">{label}</span>
                    {m.is_target_lock && <Pill tone="orange">{tr("SLA")}</Pill>}
                    {m.is_anchor && <Pill tone="blue">anchor</Pill>}
                    {m.is_ad_hoc && <Pill tone="mute">added</Pill>}
                    {!m.is_client_visible && <Pill tone="mute">internal</Pill>}
                    {questions.enabled ? (
                      <StageQuestionsToggle
                        count={questions.byStage.get(m.milestone_instance_id)}
                        open={openQuestions === m.milestone_instance_id}
                        onToggle={() =>
                          setOpenQuestions((cur) => (cur === m.milestone_instance_id ? null : m.milestone_instance_id))
                        }
                      />
                    ) : null}
                  </div>
                  <span className="micro">
                    {owners.label(m.owner_tier)}
                    {m.status === "DONE" &&
                    m.attributed_to &&
                    m.variance_hours != null &&
                    m.variance_hours > 0
                      ? ` · ${Math.round(m.variance_hours)}h late, charged to ${owners.label(m.attributed_to)}`
                      : ""}
                    {m.reopen_reason ? ` · reopened: ${m.reopen_reason}` : ""}
                  </span>
                  {(m.public_location || m.public_stage_reference || m.public_progress_note) && (
                    <p className="micro mt-1">
                      Public: {[m.public_location, m.public_stage_reference, m.public_progress_note]
                        .filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <div className="micro">{dateFmt(committed)}</div>
                    {/* The forecast appears only when it disagrees with the promise —
                        two identical dates on every row is noise. */}
                    {slip !== 0 && (
                      <div
                        className={`micro ${slip > 0 ? "text-[rgb(var(--bad))]" : ""}`}
                      >
                        forecast {dateFmt(forecast)} · {gapLabel(slip)}
                      </div>
                    )}
                  </div>
                  <Pill tone={api.milestoneHealthTone(m.health || m.status)}>
                    {api.MILESTONE_HEALTH_LABEL[String(m.health || m.status)] ||
                      m.status}
                  </Pill>
                  {!compact && can("edit") && (
                    <div className="flex items-center gap-1">
                      {next && (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={busyId === m.milestone_instance_id}
                          onClick={() => advance(m)}
                        >
                          {api.milestoneAdvanceLabel(m.status)}
                        </Button>
                      )}
                      {m.status === "DONE" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setReopening(m)}
                        >
                          Reopen
                        </Button>
                      )}
                      {m.is_client_visible && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditingPublic(m)}
                        >
                          Public details
                        </Button>
                      )}
                      <button
                        type="button"
                        onClick={() => setInserting(m)}
                        aria-label={`Insert a stage after ${label}`}
                        className="px-1 text-muted-foreground hover:text-foreground"
                      >
                        +
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {questions.enabled && clientId && openQuestions === m.milestone_instance_id ? (
                <StageQuestionsThread
                  clientId={clientId}
                  dossierId={dossierId}
                  milestoneId={m.milestone_instance_id}
                  stageLabel={label || tr("this stage")}
                  onChanged={questions.reload}
                />
              ) : null}
            </li>
          );
        })}
      </ol>

      {error && <ErrorState message={error} />}

      {reopening && (
        <ReopenDialog
          milestone={reopening}
          onClose={() => setReopening(null)}
          onDone={reload}
        />
      )}
      {editingPublic && (
        <PublicDetailsDialog
          milestone={editingPublic}
          onClose={() => setEditingPublic(null)}
          onDone={reload}
        />
      )}
      {inserting && (
        <InsertDialog
          dossierId={dossierId}
          afterSeq={Number(inserting.stage_seq || 0)}
          afterLabel={nameOf(inserting) || "this stage"}
          onClose={() => setInserting(null)}
          onDone={reload}
        />
      )}
    </div>
  );
}
