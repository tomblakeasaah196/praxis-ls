/**
 * Who the candidate is, what the AI made of them, what the interviewers made
 * of them, and what is due next.
 *
 * The AI assessment and the interview scorecard are the drawer's own blocks,
 * reused rather than copied: the rules they enforce (a provisional score says
 * so loudly; the AI's number and the interviewers' stars are never added
 * together) live in one place, applicant-drawer.tsx.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Panel } from "@/components/ui/panel";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { AccessLink } from "@/components/ui/access-link";
import { useToast } from "@/components/ui/toast";
import { RecordDetails } from "@/components/record-details";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateFmt, dateTimeFmt, withScheme } from "@/lib/format";
import * as api from "@/lib/candidate-api";
import type { Applicant } from "@/lib/hr-api";
import { Assessment, Scorecard } from "../applicant-drawer";
import { STAGE_LABEL, STAGE_TONE, salaryText, sourceLabel, yearsText } from "./stages";
import { timelineText } from "./timeline-words";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="micro">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

function Followups({ candidateId, canEdit }: { candidateId: string; canEdit: boolean }) {
  const list = useResource(() => api.listCandidateFollowups(candidateId), [candidateId]);
  const [due, setDue] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const toast = useToast();
  const open = (list.data || []).filter((t) => t.status !== "DONE" && t.status !== "CANCELLED");

  async function add() {
    setBusy(true);
    try {
      await api.addFollowup(candidateId, { due_on: due, note: note.trim() });
      toast.success(tv("We'll remind you on {{date}}.", { date: dateFmt(due) }));
      setDue("");
      setNote("");
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  async function done(taskId: string) {
    try {
      await api.completeFollowup(candidateId, taskId);
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <Panel title={tr("My Follow-Ups")}>
      {list.loading && <LoadingRow />}
      {list.error && <ErrorState message={list.error} />}
      {open.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {open.map((t) => (
            <li key={t.task_id} className="flex items-start justify-between gap-2 rounded-md bg-muted/40 px-3 py-2">
              <div className="min-w-0">
                <span className="block text-sm text-foreground">{t.description || t.title}</span>
                {t.due_at && <span className="micro normal-case">{dateFmt(t.due_at)}</span>}
              </div>
              {canEdit && (
                <Button size="sm" variant="ghost" onClick={() => void done(t.task_id)}>
                  {tr("Done")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="grid gap-2 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
          <Field label={tr("On")}>
            <DateField value={due} onChange={setDue} min={new Date().toISOString().slice(0, 10)} />
          </Field>
          <Field label={tr("Remind Me To")} htmlFor="fu-note">
            <Input id="fu-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={tr("Call about the start date")} />
          </Field>
          <Button size="sm" loading={busy} disabled={!due || !note.trim() || busy} onClick={() => void add()}>
            {tr("Set Reminder")}
          </Button>
        </div>
      )}
    </Panel>
  );
}

export function OverviewPanel({
  candidate,
  canEdit,
  onChanged,
}: {
  candidate: api.Candidate;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [local, setLocal] = React.useState(candidate);
  React.useEffect(() => setLocal(candidate), [candidate]);
  const asApplicant = local as unknown as Applicant;
  const portfolio = local.portfolio_url ? withScheme(local.portfolio_url) : null;

  return (
    <div className="space-y-4">
      <Panel title={tr("Profile")}>
        <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Fact label={tr("Email")}>
            {local.email ? <a className="text-primary-ink underline" href={`mailto:${local.email}`}>{local.email}</a> : tr("Not given")}
          </Fact>
          <Fact label={tr("Phone")}>
            {local.phone ? <a className="text-primary-ink underline" href={`tel:${local.phone.replace(/\s+/g, "")}`}>{local.phone}</a> : tr("Not given")}
          </Fact>
          <Fact label={tr("Experience")}>
            {yearsText(local.experience_years) ? tv("{{n}} years", { n: yearsText(local.experience_years) as string }) : tr("Not given")}
          </Fact>
          <Fact label={tr("Expected Salary")}>
            {salaryText(local.expected_salary, local.vacancy_currency) || tr("Not given")}
          </Fact>
          <Fact label={tr("Applied")}>{local.applied_at ? dateFmt(local.applied_at) : tr("Unknown")}</Fact>
          <Fact label={tr("Source")}>{local.source ? tr(sourceLabel(local.source)) : tr("Unknown")}</Fact>
          {local.address && <Fact label={tr("Address")}>{local.address}</Fact>}
          {portfolio && (
            <Fact label={tr("Portfolio")}>
              <a className="text-primary-ink underline" href={portfolio} target="_blank" rel="noopener noreferrer">
                {local.portfolio_url}
              </a>
            </Fact>
          )}
        </dl>
        {(local.skills || []).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1">
            {(local.skills || []).map((s) => (
              <Pill key={s} tone="mute">{s}</Pill>
            ))}
          </div>
        )}
      </Panel>

      {local.cover_note && (
        <Panel title={tr("Covering Note")}>
          <p className="whitespace-pre-wrap text-sm text-muted-foreground">{local.cover_note}</p>
        </Panel>
      )}

      {/* A person's own reminders, so it needs the recruitment grant: a
          colleague on a mention's fourteen-day view has nothing here. */}
      {local.access === "module" && <Followups candidateId={local.applicant_id} canEdit={canEdit} />}

      {/* Readable by anyone with the recruitment grant, as it was in the drawer.
          A mention's fourteen-day view reads the CV and the notes, not the
          machine's opinion of the person. Score with AI itself is in the page
          header (REC-01), so the block carries no button here. An open
          application shows it once it has been scored against a role. */}
      {(local.vacancy_id || typeof local.ai_score === "number") && local.access === "module" && (
        <Assessment
          applicant={asApplicant}
          withButton={false}
          onScored={(next) => {
            setLocal((c) => ({ ...c, ...(next as unknown as Partial<api.Candidate>) }));
            onChanged();
          }}
        />
      )}
      {local.vacancy_id && canEdit && (
        <Scorecard
          applicant={asApplicant}
          onRated={(overall) => {
            setLocal((c) => ({ ...c, rating: overall }));
            onChanged();
          }}
        />
      )}

      {local.other_applications_list.length > 0 && (
        <Panel title={tr("Other Applications")}>
          <ul className="divide-y">
            {local.other_applications_list.map((o) => (
              <li key={o.applicant_id} className="flex items-center justify-between gap-2 py-2">
                <AccessLink to={`/hr/candidates/${o.applicant_id}`} className="min-w-0 truncate text-sm text-primary-ink underline">
                  {o.vacancy_title || tr("Open application")}
                </AccessLink>
                <span className="flex shrink-0 items-center gap-2">
                  {o.applied_at && <span className="micro normal-case">{dateFmt(o.applied_at)}</span>}
                  <Pill tone={STAGE_TONE[o.status]}>{tr(STAGE_LABEL[o.status])}</Pill>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <RecordDetails kind="applicant" id={local.applicant_id} readWith={local} />
    </div>
  );
}

const KIND_GLYPH: Record<string, string> = {
  applied: "✦",
  stage: "→",
  note: "✎",
  mention: "@",
  interview: "◷",
  feedback: "★",
  document: "▤",
  request: "⇪",
  score: "%",
  followup: "⏰",
};

export function TimelinePanel({ candidateId, reloadKey }: { candidateId: string; reloadKey: number }) {
  const list = useResource(() => api.timeline(candidateId), [candidateId, reloadKey]);
  const rows = list.data || [];
  return (
    <div className="space-y-3">
      <h2 className="text-sm font-semibold text-foreground">{tr("Timeline")}</h2>
      {list.loading && <LoadingRow />}
      {list.error && <ErrorState message={list.error} />}
      <ol className="relative space-y-0 border-l pl-5">
        {rows.map((a) => (
          <li key={a.candidate_activity_id} className="relative pb-4 last:pb-0">
            <span
              aria-hidden
              className="absolute -left-[1.95rem] grid h-6 w-6 place-items-center rounded-full border bg-card text-xs text-muted-foreground"
            >
              {KIND_GLYPH[a.kind] || "•"}
            </span>
            <p className="text-sm text-foreground">{timelineText(a.summary)}</p>
            <p className="micro normal-case">
              {dateTimeFmt(a.at)}
              {a.actor_name ? ` · ${a.actor_name}` : ""}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}
