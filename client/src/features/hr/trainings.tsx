/**
 * Trainings (MOD-18 / 0702) — sessions that happen, and certificates that lapse.
 *
 * ── WHY THIS SCREEN WAS DARK ───────────────────────────────────────────────
 *
 * Every request under it returned 403 FEATURE_DISABLED, because
 * `middleware/feature-gate.js` reads a MISSING `feature_state` row the same way
 * it reads one set to 'off' — and a tenant that was never re-projected after
 * seed 9111 has no row at all. The message said the feature was off for this
 * tenant, so an administrator went to the console, saw it enabled, and had
 * nowhere else to look. 0702 backfills the row; this screen now says which of
 * the two things happened rather than printing a red box.
 *
 * ── WHAT CHANGED BESIDES THAT ──────────────────────────────────────────────
 *
 * A training used to be a title, a DATE and a tick box. It now has a start and
 * an end, a mode, a join link, a capacity, and a live state. The trainer ticks
 * who came (owner's decision, 22/12/2026): nobody "joins" a session here, so
 * nothing else could say it.
 *
 * ── LAYOUT ─────────────────────────────────────────────────────────────────
 *
 * Desktop-first and vertical: the list and the open session sit side by side on
 * a laptop (`xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)]`) so that opening a
 * session does not cover the list you are working down, and the detail pane
 * scrolls inside its own height rather than growing the page. Below `xl` the
 * detail becomes a sheet, because side-by-side at 900px gives both halves too
 * little to be useful.
 */
import { useListFilters } from "@/lib/use-list-filters";
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { DepartmentSelect } from "@/components/department-select";
import { JobTitleSelect } from "@/components/job-title-select";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { useRegister } from "@/lib/use-register";
import { useResource, errMsg, isFeatureDisabled } from "@/lib/use-resource";
import { Pagination } from "@/components/ui/pagination";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { dateTimeFmt, dateFmt, enumLabel, labelOf } from "@/lib/format";
import { cn } from "@/lib/cn";
import { fromLocalInput, toLocalInput } from "@/lib/local-input";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";
import { TrainingViews } from "./section-view-switch";
import { STATUS_TONE, MODE_LABEL, sessionPath } from "./training-shared";
import { useDepartmentByName } from "./use-department-by-name";
import { useNavigate } from "react-router-dom";
import { useUrlTab } from "@/lib/use-url-tab";
import { pressTab } from "@/lib/pressed-tab";

const shell = pageShell.wide;

/** The four compliance states, in the order somebody would act on them.
 *  EXPIRING is `warn` and not `ok`: it is the only one where doing something
 *  now still prevents a lapse, so it has to catch the eye. */
const COMPLIANCE_TONE: Record<api.ComplianceStatus, Tone> = {
  CURRENT: "ok",
  EXPIRING: "warn",
  EXPIRED: "bad",
  NEVER: "orange",
};
const COMPLIANCE_LABEL: Record<api.ComplianceStatus, string> = {
  CURRENT: "Current",
  EXPIRING: "Expiring",
  EXPIRED: "Expired",
  NEVER: "Never Held",
};

const num = (v: unknown) => (v == null ? 0 : Number(v) || 0);

/* ══ The meeting recorder (10708) ══════════════════════════════════════════ */

/** How long each uploaded slice is. Short enough that one slice is a small
 *  payload (~75 KB of Opus) and a stalled upload costs one slice, long enough
 *  that Whisper gets real sentences rather than fragments. */
const SLICE_MS = 25_000;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error("read failed"));
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(blob);
  });
}

/**
 * Record the whole meeting, from just before it starts.
 *
 * ── WHY NOT HOLD-TO-TALK ──────────────────────────────────────────────────
 *
 * The vacancy wizard's `VoiceInput` is press-and-hold, capped at two minutes —
 * right for an answer, wrong for a meeting. This is a toggle: press once
 * before the session opens, the whole thing is recorded, press again when it
 * ends. The stream is sliced every 25 s and each slice is transcribed and
 * APPENDED to the session's running transcript, so the minutes drafter gets
 * the entire meeting as its source — the AI then picks out the points that
 * matter instead of a facilitator's memory of them.
 *
 * ── FAILURE IS SAID, NOT SWALLOWED ────────────────────────────────────────
 *
 * No microphone permission, a slice the provider could not transcribe — both
 * surface as a visible line, because a recording that silently drops its
 * middle is worse than none: the facilitator believes the record is complete.
 */
export function MeetingRecorder({
  trainingId,
  canRecord,
  onChunk,
}: {
  trainingId: string;
  canRecord: boolean;
  /** Called with each transcribed slice, newest text appended locally. */
  onChunk: (text: string) => void;
}) {
  const [recording, setRecording] = React.useState(false);
  const [elapsed, setElapsed] = React.useState(0);
  const [sent, setSent] = React.useState(0);
  const [queued, setQueued] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const queueRef = React.useRef<Blob[]>([]);
  const pumpingRef = React.useRef(false);
  const startedAtRef = React.useRef(0);
  const timerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);

  // Release the microphone if the panel unmounts mid-recording — the browser's
  // recording indicator must never stay lit on a screen with no control on it.
  React.useEffect(
    () => () => {
      if (timerRef.current) clearInterval(timerRef.current);
      recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  /** Upload the queue, one slice at a time, in order. */
  async function pump() {
    if (pumpingRef.current) return;
    pumpingRef.current = true;
    try {
      while (queueRef.current.length) {
        const blob = queueRef.current.shift();
        if (!blob) continue;
        setQueued((n) => Math.max(0, n - 1));
        try {
          const dataUrl = await blobToDataUrl(blob);
          const { text } = await api.dictateTraining(trainingId, dataUrl);
          if (text) onChunk(text);
        } catch (e) {
          setError(
            e instanceof Error
              ? e.message
              : tr("One part could not be written down. The rest is still being sent."),
          );
        }
        setSent((n) => n + 1);
      }
    } finally {
      pumpingRef.current = false;
    }
  }

  async function start() {
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError(tr("No microphone access. Allow the microphone and try again."));
      return;
    }
    // Prefer Opus webm; fall back to whatever this browser records in.
    const mime =
      MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
    const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    recorderRef.current = rec;
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size) {
        queueRef.current.push(e.data);
        setQueued((n) => n + 1);
        void pump();
      }
    };
    // The last slice arrives after stop() and before this, so the microphone
    // goes off only once nothing is left to hear. It used to stay lit until
    // the person left the page (HIR-26).
    rec.onstop = () => stream.getTracks().forEach((t) => t.stop());
    rec.start(SLICE_MS);
    setRecording(true);
    startedAtRef.current = Date.now();
    setElapsed(0);
    timerRef.current = setInterval(
      () => setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000)),
      1000,
    );
  }

  function stop() {
    // `stop()` fires one final dataavailable with the remainder of the slice.
    recorderRef.current?.stop();
    if (timerRef.current) clearInterval(timerRef.current);
    setRecording(false);
  }

  const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const ss = String(elapsed % 60).padStart(2, "0");

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={recording ? "default" : "outline"}
          disabled={!canRecord}
          title={
            canRecord
              ? recording
                ? tr("Stop Recording")
                : tr("Record the whole meeting: press just before it starts, stop when it ends")
              : tr("A cancelled session cannot be recorded")
          }
          onClick={recording ? stop : () => void start()}
          className={recording ? "animate-pulse" : ""}
        >
          {/* The mic, lit while live. */}
          <svg
            viewBox="0 0 24 24"
            width={14}
            height={14}
            aria-hidden
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            className="mr-1.5"
          >
            <rect x="9" y="3" width="6" height="11" rx="3" fill={recording ? "currentColor" : "none"} />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </svg>
          {recording ? tr("Stop Recording") : tr("Record Meeting")}
        </Button>
        {recording && (
          <span className="micro text-[rgb(var(--bad))]">
            {mm}:{ss} · {tv("{{n}} written down", { n: String(sent) })}
            {queued > 0 ? ` · ${tv("{{n}} being sent", { n: String(queued) })}` : ""}
          </span>
        )}
        {!recording && sent > 0 && (
          <span className="micro text-muted-foreground">
            {tr("The recording is written down. Praxis AI drafts the minutes from it.")}
          </span>
        )}
      </div>
      {error && <span className="text-xs text-[rgb(var(--bad))]">{error}</span>}
    </div>
  );
}

/* ══ Schedule form ═════════════════════════════════════════════════════════ */

export function ScheduleForm({
  training,
  requirements,
  onClose,
  onSaved,
}: {
  training?: api.Training | null;
  requirements: api.TrainingRequirement[];
  onClose: () => void;
  onSaved: (saved: api.Training) => void;
}) {
  const [f, setF] = React.useState({
    title: training?.title || "",
    description: training?.description || "",
    starts_at: toLocalInput(training?.starts_at),
    ends_at: toLocalInput(training?.ends_at),
    mode: (training?.mode || "IN_PERSON") as "IN_PERSON" | "ONLINE" | "HYBRID",
    location: training?.location || "",
    join_url: training?.join_url || "",
    capacity: training?.capacity == null ? "" : String(training.capacity),
    facilitator: training?.facilitator || "",
    training_requirement_id: training?.training_requirement_id || "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Mirrors the server's `assertReachable`. Stated on the form because being
  // told at 09:00 on the day that nobody can get in is the failure this
  // prevents — not being told at save time.
  const needsLink = f.mode === "ONLINE" || f.mode === "HYBRID";
  const needsRoom = f.mode === "IN_PERSON" || f.mode === "HYBRID";
  const reachable = (!needsLink || !!f.join_url.trim()) && (!needsRoom || !!f.location.trim());
  // Said under the box, before it is saved: the refusal used to come back as
  // "a value violates a domain constraint" (HIR-36, 47).
  const endError =
    f.ends_at && !f.starts_at
      ? tr("Give the start as well.")
      : f.ends_at && f.starts_at && new Date(f.ends_at).getTime() <= new Date(f.starts_at).getTime()
        ? tr("The end must be after the start.")
        : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (endError) return;
    setBusy(true);
    setError(null);
    const body: api.TrainingInput = {
      title: f.title,
      description: f.description || null,
      starts_at: fromLocalInput(f.starts_at),
      ends_at: fromLocalInput(f.ends_at),
      mode: f.mode,
      location: f.location || null,
      join_url: f.join_url || null,
      capacity: f.capacity ? Number(f.capacity) : null,
      facilitator: f.facilitator || null,
      training_requirement_id: f.training_requirement_id || null,
    };
    try {
      const saved = training ? await api.updateTraining(training.training_id, body) : await api.createTraining(body);
      onSaved(saved);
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
      size="lg"
      title={training ? tr("Edit Session") : tr("Schedule Training")}
      description={tr("A session has a time, a way in and, optionally, the qualification it satisfies.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Title")} required>
          <Input value={f.title} onChange={(e) => set("title", e.target.value)} placeholder={tr("Forklift safety")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Starts")} hint={tr("Local time.")}>
            <DateTimeField value={f.starts_at} onChange={(iso) => set("starts_at", iso)} />
          </Field>
          <Field label={tr("Ends")} error={endError || undefined}>
            <DateTimeField value={f.ends_at} onChange={(iso) => set("ends_at", iso)} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Mode")}>
            <Select value={f.mode} onChange={(e) => set("mode", e.target.value)}>
              <option value="IN_PERSON">{tr("In Person")}</option>
              <option value="ONLINE">{tr("Online")}</option>
              <option value="HYBRID">{tr("Hybrid")}</option>
            </Select>
          </Field>
          <Field label={tr("Capacity")}>
            <Input
              type="number"
              min="1"
              placeholder={tr("No limit")}
              className="num text-right"
              value={f.capacity}
              onChange={(e) => set("capacity", e.target.value)}
            />
          </Field>
        </div>
        {needsRoom && (
          <Field label={tr("Location")} required>
            <Input value={f.location} onChange={(e) => set("location", e.target.value)} placeholder={tr("Training room, Douala depot")} />
          </Field>
        )}
        {needsLink && (
          <Field label={tr("Join Link")} required about={tr("Attendees join from here. The link opens 15 minutes before the start.")}>
            <Input
              type="url"
              value={f.join_url}
              onChange={(e) => set("join_url", e.target.value)}
              placeholder="https://meet.example.com/forklift"
            />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Facilitator")}>
            <Input value={f.facilitator} onChange={(e) => set("facilitator", e.target.value)} placeholder={tr("External trainer or staff name")} />
          </Field>
          <Field label={tr("Satisfies Requirement")} about={tr("Everybody marked as attended holds it from the day of the session, for as long as the requirement says.")}>
            <Select value={f.training_requirement_id} onChange={(e) => set("training_requirement_id", e.target.value)}>
              <option value="">{tr("None")}</option>
              {requirements.filter((r) => r.is_active !== false || r.training_requirement_id === f.training_requirement_id).map((r) => (
                <option key={r.training_requirement_id} value={r.training_requirement_id}>
                  {r.title}
                  {r.valid_months ? ` (${tv("valid {{n}} months", { n: String(r.valid_months) })})` : ""}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={tr("Description")}>
          <textarea
            className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm"
            rows={3}
            value={f.description}
            onChange={(e) => set("description", e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!f.title || !reachable || !!endError || busy}>
            {training ? tr("Save") : tr("Schedule")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ══ The open session ══════════════════════════════════════════════════════ */

/* The session itself (roster, details, notes and minutes) is its own page
 * since 4 Dec 2026: training-session-page.tsx, at /hr/training/sessions/:id. */

/* ══ Requirements & compliance ═════════════════════════════════════════════ */

function RequirementForm({
  requirement,
  onClose,
  onSaved,
}: {
  /** The one being corrected; absent when one is added (HIR-23). */
  requirement?: api.TrainingRequirement;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState({
    title: requirement?.title || "",
    job_title: requirement?.job_title || "",
    valid_months: requirement?.valid_months ? String(requirement.valid_months) : "",
    warn_days: String(requirement?.warn_days ?? 30),
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  // Picked, not typed (4 Dec 2026): the rule matches the employee's own
  // department and job title, so a spelling the roster does not use covers
  // nobody, silently. The department's NAME is what is stored and compared.
  const { value: dept, setValue: setDept, ready } = useDepartmentByName(requirement?.department);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <Modal
      open
      onClose={onClose}
      title={requirement ? tr("Edit Requirement") : tr("New Requirement")}
      description={tr("A rule about a role: who must hold this qualification, and how long a pass lasts.")}
    >
      {!ready ? <LoadingRow /> : <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const body = {
              title: f.title.trim(),
              department: dept.department?.trim() || null,
              job_title: f.job_title.trim() || null,
              valid_months: f.valid_months ? Number(f.valid_months) : null,
              warn_days: f.warn_days ? Number(f.warn_days) : 30,
            };
            if (requirement) await api.updateTrainingRequirement(requirement.training_requirement_id, body);
            else await api.createTrainingRequirement(body);
            onSaved();
            onClose();
          } catch (err) {
            setError(errMsg(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label={tr("Title")} required>
          <Input value={f.title} onChange={(e) => set("title", e.target.value)} placeholder={tr("Manual handling")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Department")} about={tr("Leave it on All departments to cover everybody.")} htmlFor="req-department">
            <DepartmentSelect
              id="req-department"
              value={dept}
              placeholder={tr("All departments")}
              onChange={(v) => {
                setDept(v);
                // A role picked for another department may not exist in this one.
                set("job_title", "");
              }}
            />
          </Field>
          <Field label={tr("Role")} about={tr("The job titles on staff records in that department. Leave it on Every role to cover the whole department.")} htmlFor="req-role">
            <JobTitleSelect
              id="req-role"
              value={f.job_title}
              department={dept.department}
              emptyLabel={tr("Every role")}
              onChange={(v) => set("job_title", v)}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Valid for (Months)")} about={tr("Leave it blank for a qualification that never lapses, such as an induction.")}>
            <Input type="number" min="1" className="num text-right" placeholder={tr("Never lapses")} value={f.valid_months} onChange={(e) => set("valid_months", e.target.value)} />
          </Field>
          <Field label={tr("Warn (Days Before)")} about={tr("How much notice you need to book a refresher before a pass lapses.")}>
            <Input type="number" min="0" className="num text-right" value={f.warn_days} onChange={(e) => set("warn_days", e.target.value)} />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!f.title.trim() || busy}>
            {requirement ? tr("Save") : tr("Create")}
          </Button>
        </div>
      </form>}
    </Modal>
  );
}

function CompliancePanel() {
  const can = useCan("MOD-18");
  // The ones turned off come too, marked, or turning one off by mistake would
  // have no way back.
  const reqs = useResource(() => api.listTrainingRequirements(true), []);
  const [picked, setPicked] = React.useState<string>("");
  const [creating, setCreating] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [switching, setSwitching] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const rows = React.useMemo(
    () => [...(reqs.data || [])].sort((a, b) => Number(b.is_active !== false) - Number(a.is_active !== false)),
    [reqs.data],
  );
  const active = picked || rows[0]?.training_requirement_id || "";
  const current = rows.find((r) => r.training_requirement_id === active);
  const isOff = current?.is_active === false;
  const compliance = useResource(
    () => (active ? api.getTrainingCompliance(active) : Promise.resolve(null)),
    [active],
  );
  const c = compliance.data;
  /* Everyone the requirement covers arrives at once (the status of each is
     worked out together, and the counts above are over all of them), so the
     table pages and searches that complete list rather than asking again. */
  const [term, setTerm] = React.useState("");
  const [cpage, setCPage] = React.useState(0);
  React.useEffect(() => setCPage(0), [active, term]);
  const people = React.useMemo(() => {
    const needle = term.trim().toLowerCase();
    const all = c?.people || [];
    return needle
      ? all.filter((p) => [p.full_name, p.job_title, p.department].some((v) => String(v || "").toLowerCase().includes(needle)))
      : all;
  }, [c, term]);

  async function turn(on: boolean) {
    if (!current) return;
    if (!on) {
      const ok = await confirm({
        title: tv("Turn off {{title}}?", { title: current.title }),
        body: tr("Nobody is asked for it any more and it cannot be chosen for a session. What people passed stays on record, and you can turn it on again."),
        confirmLabel: tr("Turn Off"),
        cancelLabel: tr("Keep It On"),
      });
      if (!ok) return;
    }
    setSwitching(true);
    setError(null);
    try {
      await api.updateTrainingRequirement(current.training_requirement_id, { is_active: on });
      setPicked(current.training_requirement_id);
      await reqs.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSwitching(false);
    }
  }

  if (reqs.error) return <ErrorState message={reqs.error} />;

  return (
    <div className="flex flex-col gap-4">
      {confirmDialog}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-[16rem] flex-1">
          <label className="micro" htmlFor="req-pick">
            {tr("Requirement")}
          </label>
          <Select id="req-pick" value={active} onChange={(e) => setPicked(e.target.value)}>
            {rows.map((r) => (
              <option key={r.training_requirement_id} value={r.training_requirement_id}>
                {r.title}
                {[r.department, r.job_title].filter(Boolean).map((x) => ` · ${x}`).join("")}
                {r.is_active === false ? ` (${tr("off")})` : ""}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-wrap gap-2">
          {current && can("edit") && (
            <>
              <Button variant="outline" onClick={() => setEditing(true)}>
                {tr("Edit")}
              </Button>
              <Button variant="outline" loading={switching} onClick={() => void turn(isOff)}>
                {isOff ? tr("Turn On") : tr("Turn Off")}
              </Button>
            </>
          )}
          {can("create") && (
            <Button variant="outline" onClick={() => setCreating(true)}>
              {tr("New Requirement")}
            </Button>
          )}
        </div>
      </div>
      {error && <ErrorState message={error} />}
      {isOff && (
        <Callout tone="info" title={tr("This requirement is off")}>
          {tr("Nobody is asked for it. The table shows who passed it.")}
        </Callout>
      )}

      {rows.length === 0 ? (
        <EmptyState
          title={tr("No training requirements")}
          action={can("create") && <Button variant="outline" onClick={() => setCreating(true)}>{tr("New Requirement")}</Button>}
        />
      ) : compliance.loading ? (
        <p className="micro">{tr("Working out who is current…")}</p>
      ) : compliance.error ? (
        <ErrorState message={compliance.error} />
      ) : c ? (
        <>
          {/* Named counts rather than a percentage. "4 expired" is actionable;
              "87% compliant" is a number for a slide. */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(Object.keys(COMPLIANCE_LABEL) as api.ComplianceStatus[]).map((k) => (
              <div key={k} className="lux-card p-3">
                <p className="micro">{trc(COMPLIANCE_LABEL[k], "pass")}</p>
                <p className="num text-xl text-foreground">{c.counts[k] ?? 0}</p>
              </div>
            ))}
          </div>
          <Input
            className="max-w-xs"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder={tr("Search staff")}
            aria-label={tr("Search staff")}
          />
          <DataList
            columns={
              [
                {
                  key: "name",
                  label: tr("Employee"),
                  render: (p) => <span className="font-medium text-foreground">{p.full_name || ""}</span>,
                },
                { key: "role", label: tr("Role"), render: (p) => <span className="text-muted-foreground">{p.job_title || ""}</span> },
                {
                  key: "last",
                  label: tr("Last Passed"),
                  render: (p) => (
                    <span className="num text-muted-foreground">{p.attended_on ? dateFmt(p.attended_on) : ""}</span>
                  ),
                },
                {
                  key: "exp",
                  label: tr("Expires"),
                  render: (p) => (
                    <span className="num text-muted-foreground">{p.expires_on ? dateFmt(p.expires_on) : ""}</span>
                  ),
                },
                {
                  key: "status",
                  label: tr("Status"),
                  render: (p) => (
                    <span className="flex items-center gap-2">
                      <Pill tone={COMPLIANCE_TONE[p.status]}>{trc(COMPLIANCE_LABEL[p.status], "pass")}</Pill>
                      {p.days_remaining != null && p.status === "EXPIRING" && (
                        <span className="micro">{p.days_remaining === 1 ? tr("1 day left") : tv("{{n}} days left", { n: String(p.days_remaining) })}</span>
                      )}
                    </span>
                  ),
                },
              ] as Column<api.TrainingCompliance["people"][number]>[]
            }
            rows={people.slice(cpage * PAGE_SIZE, (cpage + 1) * PAGE_SIZE)}
            error={compliance.error}
            loading={compliance.loading}
            rowKey={(p) => p.employee_id}
            empty={{
              title: term ? tr("Nobody matches that") : tr("Nobody is covered by this requirement"),
              hint: term ? tr("Try a name, a job title or a department.") : undefined,
            }}
          />
          <Pagination page={cpage} pageSize={PAGE_SIZE} total={people.length} onPageChange={setCPage} />
        </>
      ) : null}

      {creating && <RequirementForm onClose={() => setCreating(false)} onSaved={reqs.reload} />}
      {editing && current && (
        <RequirementForm
          requirement={current}
          onClose={() => setEditing(false)}
          onSaved={() => {
            void reqs.reload();
            // A shorter validity changes who is current, at once.
            void compliance.reload();
          }}
        />
      )}
    </div>
  );
}

/* ══ Page ══════════════════════════════════════════════════════════════════ */

export function TrainingsPage() {
  const can = useCan("MOD-18");
  /* The sessions are read a page at a time and searched on the server: the
     list was the newest fifty, silently. */
  const find = useListFilters(["status"]);
  const trainings = useRegister<api.Training>("/trainings", find.asked, { opensBy: "-starts_at", pageSize: PAGE_SIZE, bringForward: false, pageInAddress: true });
  const requirements = useResource(() => api.listTrainingRequirements(), []);
  const [tab, setTab] = useUrlTab(["sessions", "compliance"] as const, "sessions");
  const tabs = [
    { value: "sessions" as const, label: tr("Sessions") },
    { value: "compliance" as const, label: tr("Who Is Current") },
  ];
  const [creating, setCreating] = React.useState(false);
  const navigate = useNavigate();

  // THE dark-screen case. The backend has always sent the discriminator and the
  // screen used to throw it away — the difference between "the tenant does not
  // have this" and "you do not have the grant" sends an administrator to two
  // completely different places, and one of them is the wrong one.
  const gated = isFeatureDisabled(trainings.errorCode);

  const cols: Column<api.Training>[] = [
    {
      key: "title",
      label: tr("Session"),
      render: (t) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-foreground">{t.title || ""}</p>
          <p className="truncate text-xs text-muted-foreground">
            {t.mode ? labelOf(MODE_LABEL, t.mode) : ""}
            {t.location ? ` · ${t.location}` : ""}
            {t.requirement_title ? ` · ${t.requirement_title}` : ""}
          </p>
        </div>
      ),
    },
    {
      key: "when",
      label: tr("When"),
      sort: "starts_at",
      render: (t) => (
        <span className="num text-muted-foreground">{t.starts_at ? dateTimeFmt(t.starts_at) : ""}</span>
      ),
    },
    {
      key: "fac",
      label: tr("Facilitator"),
      render: (t) => <span className="text-muted-foreground">{t.facilitator || t.facilitator_name || ""}</span>,
    },
    {
      key: "roster",
      label: tr("Participants"),
      render: (t) => (
        <span className="num text-muted-foreground">
          {t.status === "DONE"
            ? tv("{{n}} of {{total}} came", { n: String(num(t.attended_count)), total: String(num(t.booked_count)) })
            : t.capacity
              ? tv("{{n}} of {{total}} places", { n: String(num(t.booked_count)), total: String(t.capacity) })
              : tv("{{n}} booked", { n: String(num(t.booked_count)) })}
        </span>
      ),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (t) => <Pill tone={STATUS_TONE[t.status] || "mute"}>{enumLabel(t.status, "session")}</Pill>,
    },
  ];

  return (
    // pb-10: the hub's own frame leaves no breathing room under the last row,
    // so the page's final table (compliance) sat flush against the viewport
    // edge — the one screen in the hub where content touched the bottom.
    <section className={cn(shell, "pb-10")}>
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Training & SOPs")}
        description={tr("Schedule sessions, run them, and see who holds a current qualification.")}
        action={can("create") && <Button onClick={() => setCreating(true)}>{tr("Schedule Training")}</Button>}
      />
      <HubTabs />
      <TrainingViews />

      {gated ? (
        <Callout
          tone="warn"
          title={tr("Training is not enabled for this workspace")}
          action={
            <InfoHint label={tr("About Training being off")}>
              {tr("This is not a permissions problem, so a role change will not help.")}
            </InfoHint>
          }
        >
          {tr("An administrator can switch it on in the platform console.")}
        </Callout>
      ) : (
        <>
          <div className="mb-3 flex gap-2">
            {tabs.map((t) => (
              <button
                key={t.value}
                type="button"
                className={cn("chip", tab === t.value && "on")}
                onClick={() => pressTab(tabs, tab, t.value, () => setTab(t.value))}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === "compliance" ? (
            <CompliancePanel />
          ) : (
            /* A session opens on its own page: its details, every participant
               and every action (owner, 4 and 31 Dec 2026). The row has no button. */
            <div className="space-y-3">
              <StateTiles
                value={find.asked.status}
                onPick={(status) => find.set("status", status)}
                tiles={[
                  { value: "", label: tr("Sessions"), count: trainings.figure("all") },
                  { value: "SCHEDULED", label: trc("Scheduled", "sessions"), count: trainings.figure("scheduled"), tone: "info" },
                  { value: "LIVE", label: trc("Live", "session"), count: trainings.figure("live"), tone: "ok" },
                  { value: "DONE", label: trc("Done", "sessions"), count: trainings.figure("done") },
                  { value: "CANCELLED", label: trc("Cancelled", "sessions"), count: trainings.figure("cancelled"), tone: "bad" },
                ]}
              />
              <SearchField {...find.search} label={tr("Search sessions")} placeholder={tr("Search by title…")} className="sm:max-w-sm" />
              <DataList
                {...trainings.table}
                columns={cols}
                rowKey={(t) => t.training_id}
                onRowClick={(t) => navigate(sessionPath(t.training_id))}
                empty={{
                  title: find.narrowed ? tr("No session matches that") : tr("No trainings"),
                  hint: find.asked.q ? tr("Try a word from the title.") : find.narrowed ? undefined : tr("Schedule a session to get started."),
                }}
              />
            </div>
          )}
        </>
      )}

      {creating && (
        <ScheduleForm
          requirements={requirements.data || []}
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            trainings.reload();
            navigate(sessionPath(saved.training_id));
          }}
        />
      )}
    </section>
  );
}

export default TrainingsPage;
