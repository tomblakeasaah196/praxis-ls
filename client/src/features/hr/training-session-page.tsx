/**
 * One training session on its own page: /hr/training/sessions/:trainingId.
 *
 * Until 4 Dec 2026 a session opened in a narrow panel beside the list, which
 * showed names and a tick and nothing else. The owner's words: "Click each
 * session opens a page and gives us details about the session and all the
 * participants". So this page carries, in order:
 *
 *   1. what the session IS: when, how long (planned and actual), where or the
 *      link, who runs it, how many places, and the qualification it gives;
 *   2. EVERY participant with their department, their role, whether they came
 *      and until when the pass it gives is good. The trainer ticks who came
 *      (owner, 22 Dec 2026): there is no Join button, and a page that said
 *      attendance was being recorded from who joins recorded nobody. Booking is
 *      by person, or a whole department or role at once (the pickers the owner
 *      asked for), and a booking made by mistake can be taken off again before
 *      it is evidence;
 *   3. the notes, the recording and the minutes the AI drafts from them.
 */
import * as React from "react";
import { Link, useParams } from "react-router-dom";
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { NoteBox, NoteText } from "@/components/note-box";
import { Field, Modal } from "@/components/ui/modal";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Pill } from "@/components/ui/pill";
import { StepBar } from "@/components/ui/workflow";
import { Panel } from "@/components/ui/panel";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { AccessLink } from "@/components/ui/access-link";
import { EmployeePicker } from "@/components/employee-picker";
import { DepartmentSelect, type DepartmentValue } from "@/components/department-select";
import { JobTitleSelect } from "@/components/job-title-select";
import { Markdown } from "@/components/markdown";
import { useConfirm, type ConfirmOptions } from "@/components/ui/use-confirm";
import { RecordDetails } from "@/components/record-details";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet/worksheet-actions";
import { useResource, errMsg } from "@/lib/use-resource";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { dateTimeFmt, dateFmt, enumLabel, labelOf } from "@/lib/format";
import { normTitle } from "@/lib/job-titles";
import { toLocalInput } from "@/lib/local-input";
import { cn } from "@/lib/cn";
import * as api from "@/lib/hr-api";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";
import { MeetingRecorder, ScheduleForm } from "./trainings";
import { useTrainingsAsLeft } from "./section-views";
import { STATUS_TONE, MODE_LABEL, durationLabel } from "./training-shared";
import { BACK } from "@/lib/page-place";
import { serverWords } from "@/lib/server-words";

/* ── 1. What the session is ─────────────────────────────────────────────── */

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{tr(label)}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </>
  );
}

function SessionDetails({ t }: { t: api.TrainingDetail }) {
  const cap = t.capacity_state;
  const booked = (t.attendees || []).length;
  return (
    <Panel title={tr("Session Details")}>
      <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-2 text-sm">
        <Detail label={tr("Starts")}>{t.starts_at ? dateTimeFmt(t.starts_at) : tr("Not scheduled")}</Detail>
        <Detail label={tr("Ends")}>{t.ends_at ? dateTimeFmt(t.ends_at) : ""}</Detail>
        <Detail label={tr("Planned")}>{durationLabel(t.planned_minutes) || ""}</Detail>
        {(t.opened_at || t.closed_at) && (
          <Detail label={tr("Actually Ran")}>
            {t.opened_at ? dateTimeFmt(t.opened_at) : "?"}
            {" "}
            {t.closed_at ? tv("to {{date}}", { date: dateTimeFmt(t.closed_at) }) : tr("(still open)")}
            {t.actual_minutes != null ? ` · ${durationLabel(t.actual_minutes)}` : ""}
          </Detail>
        )}
        <Detail label={tr("Mode")}>{t.mode ? labelOf(MODE_LABEL, t.mode) : ""}</Detail>
        {t.location && <Detail label={tr("Location")}>{t.location}</Detail>}
        {t.join_url && (
          <Detail label={tr("Session Link")}>
            {t.join_state?.can_join ? (
              <a className="break-all text-primary-ink underline-offset-2 hover:underline" href={t.join_url} target="_blank" rel="noreferrer noopener">
                {tr("Open the session link")}
              </a>
            ) : (
              <span className="text-muted-foreground">{serverWords(t.join_state?.message) || t.join_url}</span>
            )}
          </Detail>
        )}
        <Detail label={tr("Facilitator")}>{t.facilitator_name || t.facilitator || ""}</Detail>
        <Detail label={tr("Places")}>
          {cap?.capacity
            ? tv("{{n}} of {{total}} places booked", { n: String(booked), total: String(cap.capacity) })
            : tv("{{n}} booked", { n: String(booked) })}
          {cap?.is_over && <Pill tone="warn" className="ml-2">{tr("Over capacity")}</Pill>}
        </Detail>
        <Detail label={tr("Qualification")}>
          {t.requirement_title ? (
            <>
              {t.requirement_title}
              {" · "}
              {t.requirement_valid_months
                ? tv("valid {{n}} months", { n: String(t.requirement_valid_months) })
                : tr("never lapses")}
            </>
          ) : (
            <span className="text-muted-foreground">{tr("None: this session gives no certificate")}</span>
          )}
        </Detail>
      </dl>
      {t.description && (
        <div className="mt-4 border-t pt-3 text-sm">
          <Markdown text={t.description} />
        </div>
      )}
    </Panel>
  );
}

/* ── 2. Everybody on it ─────────────────────────────────────────────────── */

/** Book a whole department, or one role in it, in one go. */
function BookByGroup({
  t,
  disabled,
  onBooked,
}: {
  t: api.TrainingDetail;
  disabled: boolean;
  onBooked: () => void;
}) {
  const [dept, setDept] = React.useState<DepartmentValue>({ scope_id: null, department: null });
  const [role, setRole] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  // Everybody: the first fifty made a "whole department" of whoever happened
  // to be in them (HIR-25).
  const staff = useResource(() => api.listAllEmployees(), []);

  const booked = React.useMemo(
    () => new Set((t.attendees || []).map((a) => a.employee_id || "")),
    [t.attendees],
  );
  const matches = React.useMemo(() => {
    if (!dept.department && !role) return [];
    return (staff.data || []).filter(
      (e) =>
        e.is_active !== false &&
        !booked.has(e.employee_id) &&
        (!dept.department || normTitle(e.department) === normTitle(dept.department)) &&
        (!role || normTitle(e.job_title) === normTitle(role)),
    );
  }, [staff.data, dept.department, role, booked]);
  const room = t.capacity_state?.capacity
    ? Math.max(0, t.capacity_state.capacity - booked.size)
    : Infinity;
  const group = [role, dept.department].filter(Boolean).join(", ");

  async function book() {
    const take = matches.slice(0, room === Infinity ? matches.length : room);
    const left = matches.length - take.length;
    const ok = await confirm({
      title: tr("Book these people?"),
      body: [
        take.length === 1
          ? tv("1 person ({{group}}) is booked and told, with an entry in their calendar.", { group })
          : tv("{{n}} people ({{group}}) are booked and told, with an entry in their calendar.", { n: String(take.length), group }),
        left > 0 && tv("{{n}} more do not fit in the places left.", { n: String(left) }),
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: tv("Book {{n}}", { n: String(take.length) }),
      cancelLabel: tr("Cancel"),
    });
    if (!ok) return;
    setBusy(true);
    setResult(null);
    let added = 0;
    try {
      // One at a time: the server checks capacity on each booking, and a
      // refusal part way through should leave a clear count, not a guess.
      for (const e of take) {
        await api.addTrainingAttendee(t.training_id, e.employee_id);
        added += 1;
      }
      setResult({
        tone: left > 0 ? "warn" : "ok",
        text: [
          tv("{{n}} booked.", { n: String(added) }),
          left > 0 && tv("{{n}} did not fit: raise the capacity or schedule another session.", { n: String(left) }),
        ]
          .filter(Boolean)
          .join(" "),
      });
      setRole("");
    } catch (err) {
      setResult({ tone: "warn", text: tv("{{n}} booked, then it stopped: {{reason}}", { n: String(added), reason: errMsg(err) }) });
    } finally {
      setBusy(false);
      onBooked();
    }
  }

  return (
    <div className="rounded-lg border p-3">
      <p className="mb-2 text-sm font-medium text-foreground">{tr("Book a Department or Role")}</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Field label={tr("Department")} htmlFor="book-department">
          <DepartmentSelect
            id="book-department"
            value={dept}
            placeholder={tr("Any department")}
            onChange={(v) => {
              setDept(v);
              setRole("");
            }}
          />
        </Field>
        <Field label={tr("Role")} htmlFor="book-role">
          <JobTitleSelect
            id="book-role"
            value={role}
            department={dept.department}
            emptyLabel={tr("Every role")}
            onChange={setRole}
          />
        </Field>
        <Button
          variant="outline"
          loading={busy}
          disabled={disabled || busy || matches.length === 0 || room === 0}
          onClick={book}
        >
          {matches.length
            ? tv("Book {{n}}", { n: String(room === Infinity ? matches.length : Math.min(matches.length, room)) })
            : tr("Book")}
        </Button>
      </div>
      {(dept.department || role) && !staff.loading && matches.length === 0 && (
        <p className="micro mt-2">{tr("Everybody in that group is already booked, or nobody holds that role.")}</p>
      )}
      {result && (
        <p className={cn("mt-2 text-sm", result.tone === "warn" ? "text-[rgb(var(--warn))]" : "text-[rgb(var(--ok))]")}>
          {result.text}
        </p>
      )}
      {confirmDialog}
    </div>
  );
}

function Participants({
  t,
  canEdit,
  onChanged,
}: {
  t: api.TrainingDetail;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const roster = t.attendees || [];
  const open = t.status === "SCHEDULED" || t.status === "LIVE";
  const cap = t.capacity_state;
  const attended = roster.filter((a) => a.attended).length;
  // Nobody can be marked present at a session that has not begun: the server
  // refuses it, so the button waits for the start.
  const begun = t.status !== "SCHEDULED" || (Boolean(t.starts_at) && new Date(String(t.starts_at)).getTime() <= Date.now());

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const cols: Column<api.TrainingAttendee>[] = [
    {
      key: "name",
      label: tr("Participant"),
      render: (a) =>
        a.employee_id ? (
          <AccessLink
            whenDenied="text"
            to={`/hr/employees?focus=${encodeURIComponent(a.employee_id)}`}
            className="font-medium text-foreground underline-offset-2 hover:underline"
          >
            {a.employee_name || a.employee_id.slice(0, 8)}
          </AccessLink>
        ) : null,
    },
    { key: "department", label: tr("Department"), render: (a) => <span className="text-muted-foreground">{a.department || ""}</span> },
    { key: "role", label: tr("Role"), render: (a) => <span className="text-muted-foreground">{a.job_title || ""}</span> },
    {
      key: "attendance",
      label: tr("Attendance"),
      render: (a) =>
        a.attended ? (
          <Pill tone="ok">{tr("Attended")}</Pill>
        ) : (
          <Pill tone="mute">{t.status === "DONE" ? tr("Not Marked") : tr("Booked")}</Pill>
        ),
    },
    {
      key: "valid",
      label: tr("Valid Until"),
      render: (a) =>
        !a.attended || !t.training_requirement_id ? null : a.valid_until ? (
          <span className="num text-muted-foreground">{dateFmt(a.valid_until)}</span>
        ) : (
          <span className="text-muted-foreground">{tr("Never lapses")}</span>
        ),
    },
    {
      key: "_a",
      label: "",
      render: (a) =>
        canEdit && t.status !== "CANCELLED" ? (
          <div className="flex justify-end gap-2">
            {begun && (
              <Button
                size="sm"
                variant={a.attended ? "ghost" : "outline"}
                loading={busy === a.training_attendance_id}
                disabled={!!busy}
                onClick={() =>
                  run(a.training_attendance_id, () =>
                    api.setTrainingAttendee(t.training_id, a.training_attendance_id, { attended: !a.attended }),
                  )
                }
              >
                {a.attended ? tr("Undo") : tr("Mark Attended")}
              </Button>
            )}
            {open && !a.attended && (
              <Button
                size="sm"
                variant="ghost"
                disabled={!!busy}
                onClick={async () => {
                  const ok = await confirm({
                    title: tr("Remove from this session?"),
                    body: tv("{{name}} comes off the list and frees a place. You can book them again later.", { name: a.employee_name || tr("This person") }),
                    confirmLabel: tr("Remove from Session"),
                    cancelLabel: tr("Keep Booked"),
                  });
                  if (ok) run(`rm-${a.training_attendance_id}`, () => api.removeTrainingAttendee(t.training_id, a.training_attendance_id));
                }}
              >
                {tr("Remove")}
              </Button>
            )}
          </div>
        ) : null,
    },
  ];

  return (
    <Panel
      title={tr("Participants")}
      subtitle={[
        cap?.capacity
          ? tv("{{n}} of {{total}} places booked", { n: String(roster.length), total: String(cap.capacity) })
          : tv("{{n}} booked", { n: String(roster.length) }),
        begun && tv("{{n}} attended", { n: String(attended) }),
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      <div className="flex flex-col gap-3">
        {t.status === "LIVE" && canEdit && roster.length > 0 && (
          <Callout
            tone="info"
            title={tr("Tick everybody who came")}
            action={
              <InfoHint label={tr("About attendance")}>
                {tr("A pass counts from the day of the session, for as long as the requirement says. Ending the session marks nobody absent: a person you did not tick simply stays not marked.")}
              </InfoHint>
            }
          >
            {tr("Press Mark Attended beside each person. You can still do it after the session ends.")}
          </Callout>
        )}
        <DataList
          columns={cols}
          rows={roster}
          error={null}
          loading={false}
          rowKey={(a) => a.training_attendance_id}
          empty={{ title: tr("Nobody booked yet"), hint: tr("Add a person, or book a whole department or role.") }}
        />
        {error && <ErrorState message={error} />}
        {canEdit && open && (
          <>
            <EmployeePicker
              exclude={new Set(roster.map((a) => a.employee_id || ""))}
              disabled={!!busy || !!cap?.is_full}
              onPick={(e) => run("add", () => api.addTrainingAttendee(t.training_id, e.employee_id))}
            />
            <BookByGroup t={t} disabled={!!busy || !!cap?.is_full} onBooked={onChanged} />
            {cap?.is_full && <p className="micro">{tr("This session is full.")}</p>}
          </>
        )}
      </div>
      {confirmDialog}
    </Panel>
  );
}

/* ── 3. Notes, the recording and the minutes ────────────────────────────── */

function NotesAndMinutes({
  t,
  canEdit,
  onChanged,
}: {
  t: api.TrainingDetail;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Slices transcribed while this page is open (10708). The server's
  // `transcript` only refreshes on reload; these are folded into the display
  // and cleared once a reload shows the server has them.
  const [captured, setCaptured] = React.useState<string[]>([]);
  const serverLen = (t.transcript || "").length;
  const lastServerLen = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (lastServerLen.current === null) {
      lastServerLen.current = serverLen;
      return;
    }
    if (serverLen > lastServerLen.current) {
      lastServerLen.current = serverLen;
      setCaptured([]);
    }
  }, [serverLen]);
  const notes = t.notes || [];
  const transcript = [t.transcript || "", ...captured].filter(Boolean).join("\n");
  const words = transcript.split(/\s+/).filter(Boolean).length;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel title={tr("Notes & Minutes")}>
      <div className="flex flex-col gap-3">
        {canEdit && (
          <MeetingRecorder
            trainingId={t.training_id}
            canRecord={t.status !== "CANCELLED"}
            onChunk={(text) => setCaptured((prev) => [...prev, text])}
          />
        )}
        {words > 0 && (
          <details className="rounded-lg border">
            <summary className="cursor-pointer px-3 py-1.5 text-xs text-muted-foreground">
              {tv("Transcript ({{n}} words)", { n: String(words) })}
            </summary>
            <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap px-3 pb-3 text-xs leading-relaxed text-muted-foreground">
              {transcript}
            </pre>
          </details>
        )}
        {notes.length > 0 && (
          <ul className="space-y-2 rounded-lg border p-3">
            {notes.map((n) => (
              <li key={n.training_note_id} className="text-sm">
                <span className={cn("mr-2 text-xs", n.is_minutes ? "text-[rgb(var(--ok))]" : "text-muted-foreground")}>
                  {n.is_minutes ? tr("Minutes") : tr("Note")}
                </span>
                <NoteText on="training" text={n.body} />
                {(n.author_name || n.created_at) && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    {[n.author_name, n.created_at ? dateTimeFmt(n.created_at) : ""].filter(Boolean).join(" · ")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <div className="flex gap-2">
            <NoteBox on="training" value={note} aria-label={tr("Add a note")} onValueChange={setNote} />
            <Button
              size="sm"
              variant="outline"
              disabled={!note.trim() || !!busy}
              loading={busy === "note"}
              onClick={() =>
                run("note", async () => {
                  await api.addTrainingNote(t.training_id, note.trim(), true);
                  setNote("");
                })
              }
            >
              {tr("Add")}
            </Button>
          </div>
        )}
        {canEdit && (
          <div>
            <Button
              size="sm"
              variant="outline"
              loading={busy === "sum"}
              disabled={(notes.length === 0 && words === 0) || !!busy}
              onClick={() => run("sum", () => api.summariseTraining(t.training_id))}
            >
              {t.ai_summary ? tr("Redraft Minutes") : tr("Draft Minutes with AI")}
            </Button>
          </div>
        )}
        {t.ai_summary && (
          <div className="rounded-lg border p-3">
            <div className="mb-2">
              {/* Which produced it: a raw-notes filing must never be read as a
                  reviewed summary. */}
              <Pill tone={t.ai_model && t.ai_model !== "notes" ? "blue" : "mute"}>
                {t.ai_model && t.ai_model !== "notes" ? tr("Drafted by Praxis AI") : tr("Your notes, filed as they are")}
              </Pill>
            </div>
            <Markdown text={t.ai_summary} />
          </div>
        )}
        {error && <ErrorState message={error} />}
      </div>
    </Panel>
  );
}

/* ── Ending one that was never started here ─────────────────────────────── */

/** Nobody pressed Start on the day, so the page does not know when it ran. It
 *  used to write down this very minute, start and end alike. The planned times
 *  are offered, and the person who was there corrects them. */
function EndDialog({ t, onClose, onEnd }: { t: api.TrainingDetail; onClose: () => void; onEnd: (ran: { opened_at: string; closed_at: string }) => Promise<string | null> }) {
  const [from, setFrom] = React.useState(toLocalInput(t.starts_at));
  const [to, setTo] = React.useState(toLocalInput(t.ends_at && new Date(t.ends_at).getTime() <= Date.now() ? t.ends_at : new Date().toISOString()));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const start = from ? new Date(from).getTime() : NaN;
  const end = to ? new Date(to).getTime() : NaN;
  const wrong = end <= start ? tr("The end must be after the start.") : end > Date.now() + 60_000 ? tr("The session cannot have ended in the future.") : null;
  return (
    <Modal open onClose={onClose} title={tr("When did it take place?")} description={tr("The session was not started here, so say when it really ran. A pass counts from that day.")}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (wrong || Number.isNaN(start) || Number.isNaN(end)) return;
          setBusy(true);
          setError(null);
          void onEnd({ opened_at: new Date(start).toISOString(), closed_at: new Date(end).toISOString() }).then((refusal) => {
            setBusy(false);
            if (refusal) setError(refusal);
          });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Started")} required>
            <DateTimeField value={from} onChange={setFrom} />
          </Field>
          <Field label={tr("Ended")} required error={wrong || undefined}>
            <DateTimeField value={to} onChange={setTo} />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy || !!wrong || !from || !to}>
            {tr("End Session")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── The page ───────────────────────────────────────────────────────────── */

/** What each step asks before it acts: a session never changes state on one press. */
function moveQuestion(to: string): ConfirmOptions {
  if (to === "CANCELLED")
    return {
      title: tr("Cancel this session?"),
      body: tr("Everybody booked is told and it leaves their calendar. The session can no longer be started, and nobody can pass it."),
      confirmLabel: tr("Cancel the Session"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    };
  if (to === "DONE")
    return {
      title: tr("End this session?"),
      body: tr("It closes now, and nobody can be added or taken off afterwards. A person you did not tick stays not marked."),
      confirmLabel: tr("End Session"),
      cancelLabel: tr("Cancel"),
    };
  return {
    title: tr("Start this session?"),
    body: tr("It is live from now, and you can tick who came."),
    confirmLabel: tr("Start Session"),
    cancelLabel: tr("Cancel"),
  };
}

export function TrainingSessionPage() {
  const { trainingId = "" } = useParams();
  const can = useCan("MOD-18");
  const mayMove = useCanMove("MOD-18", transitionActions.trainingStatus);
  const session = useResource(() => api.getTraining(trainingId), [trainingId]);
  const requirements = useResource(() => api.listTrainingRequirements(), []);
  const [editing, setEditing] = React.useState(false);
  const [ending, setEnding] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const t = session.data;
  const list = useTrainingsAsLeft();
  const listsAreOld = useRecordRefresh([]);
  /** The session again, and its list when somebody goes back to it. */
  const reload = () => {
    listsAreOld();
    return session.reload();
  };

  /** Ended after the fact, with its real times. Answers the refusal, if any, so
   *  the dialog can show it beside the times that caused it. */
  async function endAt(ran: { opened_at: string; closed_at: string }): Promise<string | null> {
    try {
      await api.setTrainingStatus(trainingId, "DONE", ran);
      setEnding(false);
      await reload();
      return null;
    } catch (e) {
      return errMsg(e);
    }
  }

  async function move(status: string) {
    if (status === "DONE" && t && !t.opened_at) return setEnding(true);
    if (!(await confirm(moveQuestion(status)))) return;
    setBusy(status);
    setError(null);
    try {
      await api.setTrainingStatus(trainingId, status);
      await reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const back = (
    <div className="text-sm">
      <Link to={list} state={BACK} className="text-muted-foreground hover:text-foreground">
        ‹ {tr("Training & SOPs")}
      </Link>
    </div>
  );

  if (session.loading && !t) {
    return (
      <section className={`${pageShell.wide} space-y-4`}>
        {back}
        <LoadingRow />
      </section>
    );
  }
  if (session.error || !t) {
    return (
      <section className={`${pageShell.wide} space-y-4`}>
        {back}
        <ErrorState message={session.error || tr("This session could not be found.")} />
      </section>
    );
  }

  const canEdit = can("edit");
  const live = t.status === "LIVE";
  const planned = t.status === "SCHEDULED";
  const start: WorksheetStep | null =
    planned && mayMove("LIVE") ? { label: tr("Start Session"), onSelect: () => void move("LIVE"), loading: busy === "LIVE" } : null;
  const end: WorksheetStep | null =
    (planned || live) && mayMove("DONE") ? { label: tr("End Session"), onSelect: () => void move("DONE"), loading: busy === "DONE" } : null;
  // Its time is past and nobody started it here: it is ended, with the times it really ran.
  const over = planned && !!t.ends_at && new Date(t.ends_at).getTime() < Date.now();
  const [next, other] = over && end ? [end, start] : [start || end, start && end];
  return (
    <section className={`${pageShell.wide} space-y-4 pb-10`}>
      {back}
      <PageHeader
        title={t.title || tr("Training Session")}
        description={tr("A training session: its details, everybody booked on it and what happened, with the minutes.")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={STATUS_TONE[t.status] || "mute"}>{enumLabel(t.status, "session")}</Pill>
            <WorksheetActions
              menuLabel={tr("Session actions")}
              next={next}
              change={canEdit && planned ? { kind: "edit", onSelect: () => setEditing(true) } : null}
              more={[other]}
              destructive={[(planned || live) && mayMove("CANCELLED") && { label: tr("Cancel Session"), onSelect: () => void move("CANCELLED") }]}
              busy={!!busy}
              onChanged={() => void reload()}
            />
          </div>
        }
      />
      {t.status === "CANCELLED" ? null : (
        <StepBar steps={["SCHEDULED", "LIVE", "DONE"].map((key) => ({ key, label: enumLabel(key, "session") }))} current={t.status} />
      )}
      {error && <ErrorState message={error} />}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="min-w-0 space-y-4">
          <Participants t={t} canEdit={canEdit} onChanged={reload} />
        </div>
        <div className="min-w-0 space-y-4">
          <SessionDetails t={t} />
          <NotesAndMinutes t={t} canEdit={canEdit} onChanged={reload} />
          <RecordDetails kind="training" id={t.training_id} readWith={t} />
        </div>
      </div>
      {editing && (
        <ScheduleForm
          training={t}
          requirements={requirements.data || []}
          onClose={() => setEditing(false)}
          onSaved={reload}
        />
      )}
      {ending && <EndDialog t={t} onClose={() => setEnding(false)} onEnd={endAt} />}
      {confirmDialog}
    </section>
  );
}

export default TrainingSessionPage;
