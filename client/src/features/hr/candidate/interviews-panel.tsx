/**
 * Interviews: booking one, and each panelist's own verdict.
 *
 * Booking writes a calendar event with the panel on it (so the invitation and
 * the hour-before reminder arrive where people already look) and then offers
 * to email the candidate, from the composer, on the Interview Invitation
 * template filled with the date, time, format and place.
 *
 * Feedback is per person and never averaged with anybody else's or with the
 * AI's score: the remarks, a 1 to 5 rating and Hire / No Hire / Unsure sit
 * side by side so disagreement is visible, which is the point of a panel.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Segmented } from "@/components/ui/segmented";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { CalendarIcon, MailIcon } from "@/components/ui/icons";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateTimeFmt } from "@/lib/format";
import { toLocalInput } from "@/lib/local-input";
import * as api from "@/lib/candidate-api";
import { Stars } from "../applicant-drawer";
import { RichEditor, RichView, type RichEditorHandle } from "./rich-text";
import { FORMAT_LABEL, VERDICT_LABEL, VERDICT_TONE, lengthText } from "./stages";

const DURATIONS = [15, 30, 45, 60, 90, 120];

/** A local wall-clock "YYYY-MM-DDTHH:mm" as an instant with this browser's offset. */
function toInstant(local: string): string {
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

const lengthOf = (i: api.Interview) =>
  Math.max(10, Math.round((new Date(i.ends_at).getTime() - new Date(i.starts_at).getTime()) / 60000)) || 45;

export function ScheduleDialog({
  candidate,
  people,
  me,
  interview,
  onClose,
  onScheduled,
}: {
  candidate: api.Candidate;
  people: api.Person[];
  me: string | null;
  /** The booked interview being moved; absent when a new one is booked. */
  interview?: api.Interview;
  onClose: () => void;
  onScheduled: (interview: api.Interview) => void;
}) {
  const [when, setWhen] = React.useState(toLocalInput(interview?.starts_at));
  const [duration, setDuration] = React.useState(interview ? lengthOf(interview) : 45);
  const [format, setFormat] = React.useState<api.InterviewFormat>(interview?.format || "IN_PERSON");
  const [location, setLocation] = React.useState(interview?.location || "");
  const [link, setLink] = React.useState(interview?.meeting_url || "");
  const [panel, setPanel] = React.useState<string[]>(me ? [me] : []);
  const [search, setSearch] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const shown = people
    .filter((p) => p.has_access)
    .filter((p) => !search.trim() || p.full_name.toLowerCase().includes(search.trim().toLowerCase()))
    .slice(0, 40);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const slot = {
        starts_at: toInstant(when),
        duration_minutes: duration,
        format,
        location: format === "IN_PERSON" ? location || null : null,
        meeting_url: format === "VIDEO" ? link || null : null,
      };
      onScheduled(
        interview
          ? await api.updateInterview(candidate.applicant_id, interview.candidate_interview_id, slot)
          : await api.scheduleInterview(candidate.applicant_id, { ...slot, panel_user_ids: panel }),
      );
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={interview ? tr("Reschedule Interview") : tr("Schedule Interview")}
      description={
        interview
          ? tr("The panel's calendars and the reminder move with it, and they are told. The candidate is not: email them the new time next.")
          : tr("Books the interview in each panelist's calendar with a reminder an hour before. You can email the candidate the invitation next.")
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button
            loading={busy}
            disabled={!when || busy || (format === "VIDEO" && !link.trim())}
            onClick={() => void save()}
          >
            {interview ? tr("Reschedule") : tr("Schedule")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
          <Field label={tr("Starts")} required>
            <DateTimeField value={when} onChange={setWhen} />
          </Field>
          <Field label={tr("Length")} htmlFor="int-duration">
            <Select id="int-duration" value={String(duration)} onChange={(e) => setDuration(Number(e.target.value))}>
              {[...new Set([...DURATIONS, duration])].sort((a, b) => a - b).map((m) => (
                <option key={m} value={m}>
                  {lengthText(m)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={tr("Format")}>
          <Segmented
            label={tr("Format")}
            value={format}
            onChange={setFormat}
            options={(Object.keys(FORMAT_LABEL) as api.InterviewFormat[]).map((k) => ({ value: k, label: tr(FORMAT_LABEL[k]) }))}
          />
        </Field>
        {format === "IN_PERSON" && (
          <Field label={tr("Where")} htmlFor="int-where">
            <Input id="int-where" value={location} onChange={(e) => setLocation(e.target.value)} placeholder={tr("Head office, 2nd floor")} />
          </Field>
        )}
        {format === "VIDEO" && (
          <Field label={tr("Meeting Link")} required htmlFor="int-link">
            <Input id="int-link" type="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://meet.google.com/…" />
          </Field>
        )}
        {!interview && <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-foreground">{tr("Panel")}</legend>
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Find a colleague…")} aria-label={tr("Find a colleague")} />
          <div className="max-h-52 space-y-1 overflow-auto rounded-lg border p-2">
            {shown.map((p) => (
              <Checkbox
                key={p.user_id}
                checked={panel.includes(p.user_id)}
                onCheckedChange={(on) => setPanel((cur) => (on ? [...cur, p.user_id] : cur.filter((x) => x !== p.user_id)))}
                label={p.full_name}
              />
            ))}
            {!shown.length && <p className="px-1 text-sm text-muted-foreground">{tr("Nobody matches.")}</p>}
          </div>
        </fieldset>}
        {error && <ErrorState message={error} />}
      </div>
    </Dialog>
  );
}

function FeedbackForm({
  candidateId,
  interview,
  mine,
  onSaved,
}: {
  candidateId: string;
  interview: api.Interview;
  mine: api.Feedback | null;
  onSaved: () => void;
}) {
  const ref = React.useRef<RichEditorHandle>(null);
  const [rating, setRating] = React.useState<number | null>(mine?.rating != null ? Number(mine.rating) : null);
  const [verdict, setVerdict] = React.useState<api.Verdict | "">(mine?.verdict || "");
  const [busy, setBusy] = React.useState(false);
  const toast = useToast();

  async function save() {
    setBusy(true);
    try {
      await api.saveFeedback(candidateId, interview.candidate_interview_id, {
        rating,
        verdict: verdict || null,
        remarks_html: ref.current?.getHtml() || null,
      });
      toast.success(tr("Feedback saved."));
      onSaved();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-dashed p-3">
      <div className="text-sm font-medium text-foreground">{mine ? tr("Your Feedback") : tr("Add Your Feedback")}</div>
      <div className="flex flex-wrap items-center gap-4">
        <Stars name={`fb-${interview.candidate_interview_id}`} value={rating} onChange={setRating} />
        <Segmented
          label={tr("Verdict")}
          value={verdict || "NONE"}
          onChange={(v) => setVerdict(v === "NONE" ? "" : (v as api.Verdict))}
          options={[
            { value: "HIRE", label: tr(VERDICT_LABEL.HIRE) },
            { value: "UNSURE", label: tr(VERDICT_LABEL.UNSURE) },
            { value: "NO_HIRE", label: tr(VERDICT_LABEL.NO_HIRE) },
          ]}
        />
      </div>
      <RichEditor
        ref={ref}
        ariaLabel={tr("Interview remarks")}
        initialHtml={mine?.remarks_html || ""}
        placeholder={tr("What stood out, strengths, concerns, follow-up questions")}
      />
      <div className="flex justify-end">
        <Button size="sm" loading={busy} onClick={() => void save()}>
          {tr("Save Feedback")}
        </Button>
      </div>
    </div>
  );
}

function InterviewCard({
  candidate,
  interview,
  me,
  canEdit,
  onChanged,
  onReschedule,
  onEmailInvite,
}: {
  candidate: api.Candidate;
  interview: api.Interview;
  me: string | null;
  canEdit: boolean;
  onChanged: () => void;
  onReschedule: () => void;
  onEmailInvite?: (interviewId: string) => void;
}) {
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();
  const mine = interview.feedback.find((f) => f.user_id === me) || null;
  const others = interview.feedback.filter((f) => f.user_id !== me);
  const where = interview.format === "VIDEO" ? interview.meeting_url : interview.location;
  const past = new Date(interview.ends_at).getTime() < Date.now();

  async function setStatus(status: api.Interview["status"]) {
    if (status === "CANCELLED") {
      const ok = await confirm({
        title: tr("Cancel this interview?"),
        body: tr("It leaves the panel's calendars with its reminder, and they are told. The candidate is not: write to them yourself."),
        confirmLabel: tr("Cancel Interview"),
        cancelLabel: tr("Keep It"),
        destructive: true,
      });
      if (!ok) return;
    }
    try {
      await api.updateInterview(candidate.applicant_id, interview.candidate_interview_id, { status });
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <li className="space-y-3 rounded-xl border bg-card p-4">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">{dateTimeFmt(interview.starts_at)}</span>
            <Pill tone="mute">{tr(FORMAT_LABEL[interview.format])}</Pill>
            {interview.status !== "SCHEDULED" && (
              <Pill tone={interview.status === "DONE" ? "ok" : "bad"}>
                {interview.status === "DONE" ? trc("Held", "interview") : tr("Cancelled")}
              </Pill>
            )}
            {interview.invite_sent && <Pill tone="blue">{tr("Invite Sent")}</Pill>}
          </div>
          {where && (
            <p className="mt-1 truncate text-sm text-muted-foreground">
              {interview.format === "VIDEO" ? (
                <a href={where} target="_blank" rel="noopener noreferrer" className="text-primary-ink underline">
                  {where}
                </a>
              ) : (
                where
              )}
            </p>
          )}
          {interview.panel_names.length > 0 && (
            <p className="mt-0.5 text-sm text-muted-foreground">
              {tv("Panel: {{names}}", { names: interview.panel_names.filter(Boolean).join(", ") })}
            </p>
          )}
        </div>
        {canEdit && interview.status === "SCHEDULED" && (
          <div className="flex flex-wrap gap-2">
            {onEmailInvite && (
              <Button size="sm" variant="outline" icon={<MailIcon width={16} height={16} />} onClick={() => onEmailInvite(interview.candidate_interview_id)}>
                {interview.invite_sent ? tr("Email Again") : tr("Email Invite")}
              </Button>
            )}
            {past && (
              <Button size="sm" variant="outline" onClick={() => void setStatus("DONE")}>
                {tr("Mark Held")}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onReschedule}>
              {tr("Reschedule")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void setStatus("CANCELLED")}>
              {tr("Cancel Interview")}
            </Button>
          </div>
        )}
      </div>

      {others.length > 0 && (
        <ul className="space-y-2">
          {others.map((f) => (
            <li key={f.candidate_interview_feedback_id} className="rounded-lg bg-muted/40 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-foreground">{f.user_name || tr("A panelist")}</span>
                {f.verdict && <Pill tone={VERDICT_TONE[f.verdict]}>{tr(VERDICT_LABEL[f.verdict])}</Pill>}
                {f.rating != null && <span className="num text-sm text-muted-foreground">{Number(f.rating)}/5</span>}
              </div>
              {f.remarks_html && <RichView html={f.remarks_html} className="mt-1" />}
            </li>
          ))}
        </ul>
      )}
      {canEdit && interview.status !== "CANCELLED" && (
        <FeedbackForm candidateId={candidate.applicant_id} interview={interview} mine={mine} onSaved={onChanged} />
      )}
      {!canEdit && mine && (
        <div className="rounded-lg bg-muted/40 p-3">
          <span className="text-sm font-medium text-foreground">{tr("Your Feedback")}</span>
          {mine.remarks_html && <RichView html={mine.remarks_html} className="mt-1" />}
        </div>
      )}
    </li>
  );
}

export function InterviewsPanel({
  candidate,
  canEdit,
  me,
  reloadKey,
  onSchedule,
  onEmailInvite,
  onCandidateChanged,
}: {
  candidate: api.Candidate;
  canEdit: boolean;
  me: string | null;
  /** Bumped by the page after it books one, so this list refetches. */
  reloadKey: number;
  onSchedule: () => void;
  /** Absent when the reader cannot send mail: the button is then not drawn. */
  onEmailInvite?: (interviewId: string) => void;
  /** Marking one held or giving a verdict can move the candidate to
   *  Interviewed (REC-03), so the page refetches the candidate too. */
  onCandidateChanged?: () => void;
}) {
  const list = useResource(() => api.listInterviews(candidate.applicant_id), [candidate.applicant_id, reloadKey]);
  const rows = list.data || [];
  const [moving, setMoving] = React.useState<api.Interview | null>(null);
  const toast = useToast();
  return (
    <div className="space-y-3">
      {moving && (
        <ScheduleDialog
          candidate={candidate}
          people={[]}
          me={me}
          interview={moving}
          onClose={() => setMoving(null)}
          onScheduled={() => {
            setMoving(null);
            toast.success(
              onEmailInvite
                ? tr("Interview moved. Email the candidate the new time.")
                : tr("Interview moved. Ask a colleague who can send email to give the candidate the new time."),
            );
            list.reload();
            onCandidateChanged?.();
          }}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{tr("Interviews")}</h2>
        {canEdit && (
          <Button size="sm" variant="outline" icon={<CalendarIcon width={16} height={16} />} onClick={onSchedule}>
            {tr("Schedule Interview")}
          </Button>
        )}
      </div>
      {list.loading && <LoadingRow />}
      {list.error && <ErrorState message={list.error} />}
      {!list.loading && !list.error && rows.length === 0 && (
        <EmptyState
          title={tr("No interviews yet")}
          action={canEdit ? <Button size="sm" variant="outline" onClick={onSchedule}>{tr("Schedule Interview")}</Button> : undefined}
        />
      )}
      <ul className="space-y-3">
        {rows.map((i) => (
          <InterviewCard
            key={i.candidate_interview_id}
            candidate={candidate}
            interview={i}
            me={me}
            canEdit={canEdit}
            onChanged={() => {
              list.reload();
              onCandidateChanged?.();
            }}
            onReschedule={() => setMoving(i)}
            onEmailInvite={onEmailInvite}
          />
        ))}
      </ul>
    </div>
  );
}
