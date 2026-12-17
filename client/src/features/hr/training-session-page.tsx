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
 *   2. EVERY participant with their department, role, when they joined and
 *      left, how long they were in, whether attendance was observed or ticked,
 *      and the certificate it earned. Booking is by person, or a whole
 *      department or role at once (the pickers the owner asked for), and a
 *      booking made by mistake can be taken off again before it is evidence;
 *   3. the notes, the recording and the minutes the AI drafts from them.
 */
import * as React from "react";
import { Link, useParams } from "react-router-dom";
import { pageShell } from "@/lib/layout";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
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
import { useConfirm } from "@/components/ui/use-confirm";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateTimeFmt, dateFmt, enumLabel } from "@/lib/format";
import { normTitle } from "@/lib/job-titles";
import { aiVendorLabel } from "@/lib/ai-vendor";
import { cn } from "@/lib/cn";
import * as api from "@/lib/hr-api";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";
import { MeetingRecorder, ScheduleForm } from "./trainings";
import { STATUS_TONE, MODE_LABEL, minutesBetween, durationLabel } from "./training-shared";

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
            {t.closed_at ? ` to ${dateTimeFmt(t.closed_at)}` : ` ${tr("(still open)")}`}
            {t.actual_minutes != null ? ` · ${durationLabel(t.actual_minutes)}` : ""}
          </Detail>
        )}
        <Detail label={tr("Mode")}>{t.mode ? MODE_LABEL[t.mode] || enumLabel(t.mode) : ""}</Detail>
        {t.location && <Detail label={tr("Location")}>{t.location}</Detail>}
        {t.join_url && (
          <Detail label={tr("Session Link")}>
            {t.join_state?.can_join ? (
              <a className="break-all text-primary-ink underline-offset-2 hover:underline" href={t.join_url} target="_blank" rel="noreferrer noopener">
                {tr("Open the session link")}
              </a>
            ) : (
              <span className="text-muted-foreground">{t.join_state?.message || t.join_url}</span>
            )}
          </Detail>
        )}
        <Detail label={tr("Facilitator")}>{t.facilitator_name || t.facilitator || ""}</Detail>
        <Detail label={tr("Places")}>
          <span className="num">{booked}</span> {tr("booked")}
          {cap?.capacity ? ` ${tr("of")} ${cap.capacity}` : ""}
          {cap?.is_over && <Pill tone="warn" className="ml-2">{tr("Over capacity")}</Pill>}
        </Detail>
        <Detail label={tr("Qualification")}>
          {t.requirement_title ? (
            <>
              {t.requirement_title}
              {t.requirement_valid_months
                ? ` · ${tr("valid")} ${t.requirement_valid_months} ${tr("months")}`
                : ` · ${tr("never lapses")}`}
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
  const staff = useResource(() => api.listEmployees(), []);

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
      body:
        `${take.length} ${take.length === 1 ? tr("person") : tr("people")} (${group}) ${tr("will be added to the roster.")}` +
        (left > 0 ? ` ${left} ${tr("more do not fit in the places left.")}` : ""),
      confirmLabel: `${tr("Book")} ${take.length}`,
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
        text:
          `${tr("Booked")} ${added}.` +
          (left > 0 ? ` ${left} ${tr("did not fit: raise the capacity or schedule another session.")}` : ""),
      });
      setRole("");
    } catch (err) {
      setResult({ tone: "warn", text: `${tr("Booked")} ${added}, ${tr("then stopped:")} ${errMsg(err)}` });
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
            ? `${tr("Book")} ${room === Infinity ? matches.length : Math.min(matches.length, room)}`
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
  const observed = roster.filter((a) => a.attended && a.attendance_observed).length;
  const certified = roster.filter((a) => a.certificate_expires_on || a.certificate_issued_on).length;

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
      key: "joined",
      label: tr("Joined"),
      render: (a) => <span className="num text-muted-foreground">{a.joined_at ? dateTimeFmt(a.joined_at) : ""}</span>,
    },
    {
      key: "left",
      label: tr("Left"),
      render: (a) => <span className="num text-muted-foreground">{a.left_at ? dateTimeFmt(a.left_at) : ""}</span>,
    },
    {
      key: "time",
      label: tr("Time In"),
      className: "num text-right",
      render: (a) => durationLabel(minutesBetween(a.joined_at, a.left_at || t.closed_at)) || "",
    },
    {
      key: "attendance",
      label: tr("Attendance"),
      // Observed and asserted are different kinds of evidence, and the
      // appraisal scorer treats them differently, so the row says which.
      render: (a) =>
        a.attended ? (
          <Pill tone="ok">{a.attendance_observed ? tr("Observed") : tr("Marked")}</Pill>
        ) : (
          <Pill tone="mute">{t.status === "DONE" ? tr("No evidence") : tr("Booked")}</Pill>
        ),
    },
    {
      key: "cert",
      label: tr("Certificate Expires"),
      render: (a) =>
        a.certificate_expires_on ? (
          <span className="num text-muted-foreground">{a.certificate_expires_on ? dateFmt(a.certificate_expires_on) : ""}</span>
        ) : a.certificate_issued_on ? (
          <span className="text-muted-foreground">{tr("Never lapses")}</span>
        ) : null,
    },
    {
      key: "_a",
      label: "",
      render: (a) =>
        canEdit && t.status !== "CANCELLED" ? (
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant={a.attended ? "default" : "outline"}
              loading={busy === a.training_attendance_id}
              disabled={!!busy}
              onClick={() =>
                run(a.training_attendance_id, () =>
                  api.setTrainingAttendee(t.training_id, a.training_attendance_id, { attended: !a.attended }),
                )
              }
            >
              {a.attended ? tr("Attended") : tr("Mark Attended")}
            </Button>
            {open && !a.attended && (
              <Button
                size="sm"
                variant="ghost"
                disabled={!!busy}
                onClick={async () => {
                  const ok = await confirm({
                    title: tr("Remove from this session?"),
                    body: `${a.employee_name || tr("This person")} ${tr("comes off the roster and frees a place. You can book them again later.")}`,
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
      subtitle={`${roster.length} ${tr("booked")}${cap?.capacity ? ` ${tr("of")} ${cap.capacity}` : ""} · ${attended} ${tr("attended")} (${observed} ${tr("observed")}) · ${certified} ${tr("certificates")}`}
    >
      <div className="flex flex-col gap-3">
        {t.status === "LIVE" && (
          <Callout
            tone="info"
            title={tr("Session is open")}
            action={
              <InfoHint label={tr("About ending the session")}>
                {tr("Ending the session marks those people attended and leaves everyone it has no evidence for exactly as they are. It never marks anybody absent.")}
              </InfoHint>
            }
          >
            {tr("Attendance is being recorded from who joins.")}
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
              {tr("Transcript")} ({words} {tr("words")})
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
                {n.body}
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
            <Input
              value={note}
              aria-label={tr("Add a note")}
              onChange={(e) => setNote(e.target.value)}
              placeholder={tr("What was covered…")}
            />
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
                {t.ai_model && t.ai_model !== "notes" ? `${tr("Drafted by")} ${aiVendorLabel(t.ai_model)}` : tr("Your notes, filed as they are")}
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

/* ── The page ───────────────────────────────────────────────────────────── */

export function TrainingSessionPage() {
  const { trainingId = "" } = useParams();
  const can = useCan("MOD-18");
  const mayMove = useCanMove("MOD-18", transitionActions.trainingStatus);
  const session = useResource(() => api.getTraining(trainingId), [trainingId]);
  const requirements = useResource(() => api.listTrainingRequirements(), []);
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const t = session.data;

  async function move(status: string) {
    if (status === "CANCELLED") {
      const ok = await confirm({
        title: tr("Cancel this session?"),
        body: tr("Everyone booked stays on the record, but the session can no longer be started, and nobody can earn its certificate from it."),
        confirmLabel: tr("Cancel the Session"),
        cancelLabel: tr("Keep It"),
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy(status);
    setError(null);
    try {
      await api.setTrainingStatus(trainingId, status);
      await session.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const back = (
    <div className="text-sm">
      <Link to="/hr/training" className="text-muted-foreground hover:text-foreground">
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
  return (
    <section className={`${pageShell.wide} space-y-4 pb-10`}>
      {back}
      <PageHeader
        title={t.title || tr("Training Session")}
        description={tr("A training session: its details, everybody booked on it and what happened, with the minutes.")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={STATUS_TONE[t.status] || "mute"}>{enumLabel(t.status)}</Pill>
            {t.status === "SCHEDULED" && mayMove("LIVE") && (
              <Button loading={busy === "LIVE"} disabled={!!busy} onClick={() => move("LIVE")}>
                {tr("Start Session")}
              </Button>
            )}
            {(t.status === "SCHEDULED" || live) && mayMove("DONE") && (
              <Button variant={live ? "default" : "outline"} loading={busy === "DONE"} disabled={!!busy} onClick={() => move("DONE")}>
                {tr("End & Settle Attendance")}
              </Button>
            )}
            {canEdit && t.status === "SCHEDULED" && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                {tr("Edit")}
              </Button>
            )}
            {(t.status === "SCHEDULED" || live) && mayMove("CANCELLED") && (
              <Button variant="ghost" loading={busy === "CANCELLED"} disabled={!!busy} onClick={() => move("CANCELLED")}>
                {tr("Cancel Session")}
              </Button>
            )}
          </div>
        }
      />
      {error && <ErrorState message={error} />}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="min-w-0 space-y-4">
          <Participants t={t} canEdit={canEdit} onChanged={session.reload} />
        </div>
        <div className="min-w-0 space-y-4">
          <SessionDetails t={t} />
          <NotesAndMinutes t={t} canEdit={canEdit} onChanged={session.reload} />
        </div>
      </div>
      {editing && (
        <ScheduleForm
          training={t}
          requirements={requirements.data || []}
          onClose={() => setEditing(false)}
          onSaved={() => session.reload()}
        />
      )}
      {confirmDialog}
    </section>
  );
}

export default TrainingSessionPage;
