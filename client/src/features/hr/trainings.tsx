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
 * an end, a mode, a join link, a capacity, and a live state — and closing a
 * session derives who attended from who actually joined, rather than asking a
 * facilitator to remember twenty names.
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
import { pageShell } from "@/lib/layout";
import { tr } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { DepartmentSelect, type DepartmentValue } from "@/components/department-select";
import { JobTitleSelect } from "@/components/job-title-select";
import { useResource, useListPaged, errMsg, isFeatureDisabled } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { Pagination } from "@/components/ui/pagination";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { dateTimeFmt, dateFmt, enumLabel } from "@/lib/format";
import { cn } from "@/lib/cn";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";
import { TrainingViews } from "./section-view-switch";
import { STATUS_TONE, MODE_LABEL, sessionPath } from "./training-shared";
import { useNavigate } from "react-router-dom";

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

/** `datetime-local` wants "YYYY-MM-DDTHH:mm" in LOCAL time; the API speaks ISO
 *  in UTC. Both directions live here so the two conversions cannot drift. */
function toLocalInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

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
              : "One slice could not be transcribed. The rest are still being sent.",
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
      setError("No microphone access. Allow the microphone permission and try again.");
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
                ? "Stop recording"
                : "Record the whole meeting: press just before it starts, stop when it ends"
              : "A cancelled session cannot be recorded"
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
            {mm}:{ss} · {sent} slice{sent === 1 ? "" : "s"} transcribed
            {queued > 0 ? ` · ${queued} uploading` : ""}
          </span>
        )}
        {!recording && sent > 0 && (
          <span className="micro text-muted-foreground">
            {sent} slice{sent === 1 ? "" : "s"} captured. The AI drafts minutes from these.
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
  onSaved: () => void;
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

  async function submit(e: React.FormEvent) {
    e.preventDefault();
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
      if (training) await api.updateTraining(training.training_id, body);
      else await api.createTraining(body);
      onSaved();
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
          <Field label={tr("Ends")}>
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
          <Field label={tr("Satisfies Requirement")} about={tr("Sets the certificate expiry when one is issued.")}>
            <Select value={f.training_requirement_id} onChange={(e) => set("training_requirement_id", e.target.value)}>
              <option value="">{tr("None")}</option>
              {requirements.map((r) => (
                <option key={r.training_requirement_id} value={r.training_requirement_id}>
                  {r.title}
                  {r.valid_months ? ` (valid ${r.valid_months} months)` : ""}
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
          <Button type="submit" loading={busy} disabled={!f.title || !reachable || busy}>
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

function RequirementForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = React.useState({ title: "", job_title: "", valid_months: "", warn_days: "30" });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  // Picked, not typed (4 Dec 2026): the rule matches the employee's own
  // department and job title, so a spelling the roster does not use covers
  // nobody, silently. The department's NAME is what is stored and compared.
  const [dept, setDept] = React.useState<DepartmentValue>({ scope_id: null, department: null });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Requirement")}
      description={tr("A rule about a role: who must hold this qualification, and how long a pass lasts.")}
    >
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api.createTrainingRequirement({
              title: f.title,
              department: dept.department?.trim() || null,
              job_title: f.job_title.trim() || null,
              valid_months: f.valid_months ? Number(f.valid_months) : null,
              warn_days: f.warn_days ? Number(f.warn_days) : 30,
            });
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
          <Button type="submit" loading={busy} disabled={!f.title || busy}>
            {tr("Create")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CompliancePanel() {
  const can = useCan("MOD-18");
  const reqs = useResource(() => api.listTrainingRequirements(), []);
  const [picked, setPicked] = React.useState<string>("");
  const [creating, setCreating] = React.useState(false);
  const rows = reqs.data || [];
  const active = picked || rows[0]?.training_requirement_id || "";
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

  if (reqs.error) return <ErrorState message={reqs.error} />;

  return (
    <div className="flex flex-col gap-4">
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
              </option>
            ))}
          </Select>
        </div>
        {can("create") && (
          <Button variant="outline" onClick={() => setCreating(true)}>
            {tr("New Requirement")}
          </Button>
        )}
      </div>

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
                <p className="micro">{COMPLIANCE_LABEL[k]}</p>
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
                      <Pill tone={COMPLIANCE_TONE[p.status]}>{COMPLIANCE_LABEL[p.status]}</Pill>
                      {p.days_remaining != null && p.status === "EXPIRING" && (
                        <span className="micro">{p.days_remaining} d</span>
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
              title: term ? "Nobody matches that" : "Nobody is covered by this requirement",
              hint: term ? "Try a name, a job title or a department." : undefined,
            }}
          />
          <Pagination page={cpage} pageSize={PAGE_SIZE} total={people.length} onPageChange={setCPage} />
        </>
      ) : null}

      {creating && <RequirementForm onClose={() => setCreating(false)} onSaved={reqs.reload} />}
    </div>
  );
}

/* ══ Page ══════════════════════════════════════════════════════════════════ */

export function TrainingsPage() {
  const can = useCan("MOD-18");
  /* The sessions are read a page at a time and searched on the server: the
     list was the newest fifty, silently. */
  const [term, setTerm] = React.useState("");
  const [page, setPage] = React.useState(0);
  const search = useDebounced(term.trim(), 300);
  React.useEffect(() => setPage(0), [search]);
  const trainings = useListPaged<api.Training>("/trainings", { page, pageSize: PAGE_SIZE, q: search });
  const requirements = useResource(() => api.listTrainingRequirements(), []);
  const [tab, setTab] = React.useState<"sessions" | "compliance">("sessions");
  const [editing, setEditing] = React.useState<api.Training | null | undefined>(undefined);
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
            {t.mode ? MODE_LABEL[t.mode] || t.mode : ""}
            {t.location ? ` · ${t.location}` : ""}
            {t.requirement_title ? ` · ${t.requirement_title}` : ""}
          </p>
        </div>
      ),
    },
    {
      key: "when",
      label: tr("When"),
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
      label: tr("Roster"),
      render: (t) => (
        <span className="num text-muted-foreground">
          {num(t.attended_count)}/{num(t.booked_count)}
          {t.capacity ? ` of ${t.capacity}` : ""}
        </span>
      ),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (t) => <Pill tone={STATUS_TONE[t.status] || "mute"}>{enumLabel(t.status)}</Pill>,
    },
    {
      key: "_a",
      label: "",
      render: (t) => (
        <div className="flex justify-end gap-2">
          {can("edit") && t.status === "SCHEDULED" && (
            <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setEditing(t); }}>
              {tr("Edit")}
            </Button>
          )}
          <Button
            size="sm"
            variant={t.status === "LIVE" ? "default" : "outline"}
            onClick={(e) => {
              e.stopPropagation();
              navigate(sessionPath(t.training_id));
            }}
          >
            {t.status === "LIVE" ? tr("Open Live") : tr("Open")}
          </Button>
        </div>
      ),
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
        action={can("create") && <Button onClick={() => setEditing(null)}>{tr("Schedule Training")}</Button>}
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
          <div className="flex gap-2">
            <button type="button" className={cn("chip", tab === "sessions" && "on")} onClick={() => setTab("sessions")}>
              {tr("Sessions")}
            </button>
            <button type="button" className={cn("chip", tab === "compliance" && "on")} onClick={() => setTab("compliance")}>
              {tr("Who Is Current")}
            </button>
          </div>

          {tab === "compliance" ? (
            <CompliancePanel />
          ) : (
            /* A session opens on its own page: its details and every
               participant (owner, 4 Dec 2026). */
            <div className="space-y-3">
              <Input
                className="max-w-xs"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder={tr("Search sessions")}
                aria-label={tr("Search sessions")}
              />
              <DataList
                columns={cols}
                rows={trainings.rows}
                error={trainings.error}
                loading={trainings.loading}
                rowKey={(t) => t.training_id}
                onRowClick={(t) => navigate(sessionPath(t.training_id))}
                empty={{
                  title: search ? "No session matches that" : "No trainings",
                  hint: search ? "Try a word from the title." : "Schedule a session to get started.",
                }}
              />
              <Pagination page={trainings.page} pageSize={trainings.pageSize} total={trainings.total} onPageChange={setPage} />
            </div>
          )}
        </>
      )}

      {editing !== undefined && (
        <ScheduleForm
          training={editing}
          requirements={requirements.data || []}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            trainings.reload();
            requirements.reload();
          }}
        />
      )}
    </section>
  );
}

export default TrainingsPage;
