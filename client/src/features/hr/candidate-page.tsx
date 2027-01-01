/**
 * The candidate page (owner request, 1 Dec 2026). Replaces the applicant
 * drawer: a 512px dialog could hold a score and a scorecard, and nothing else
 * a hiring decision is made from.
 *
 * ── LAYOUT ──────────────────────────────────────────────────────────────────
 *
 * Desktop: the CV on the left, pinned while the right column scrolls, so a
 * recruiter reads the document and writes about it at the same time. Phone:
 * one column, and the CV becomes the first section of the strip.
 *
 * ── A PAGE AT EVERY WIDTH, DELIBERATELY ─────────────────────────────────────
 *
 * Not `<Record360Page>`, which hands a phone back to a sheet over the list.
 * The owner asked for a full page everywhere, and a colleague who opened this
 * from an @mention (a fourteen-day view, no recruitment grant) HAS no list to
 * be handed back to. The header is the shared `<Record360Header>`.
 *
 * ── WHO SEES WHAT ───────────────────────────────────────────────────────────
 *
 * The server decides (`access: "grant"` for a mention's view). A grant reads:
 * every write control is drawn only for `module` access with the matching
 * MOD-11 action, and the server refuses a write from a grant regardless.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { tr, tv } from "@/lib/i18n";
import { pageShell } from "@/lib/layout";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { SectionTabs } from "@/components/ui/section-tabs";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { AccessLink } from "@/components/ui/access-link";
import { Record360Header } from "@/components/record-360";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { CalendarIcon, MailIcon, SparklesIcon } from "@/components/ui/icons";
import { useResource, errMsg } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { useIsDesktop } from "@/lib/use-media-query";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { useAuth } from "@/app/auth/auth-context";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import * as api from "@/lib/candidate-api";
import { BACK } from "@/lib/page-place";
import { listVacancies, scoreApplicant } from "@/lib/hr-api";
import { scoreBasis, scoreBasisHint } from "./score-basis";
import { FilePreview } from "./candidate/file-preview";
import { NotesPanel } from "./candidate/notes-panel";
import { InterviewsPanel, ScheduleDialog } from "./candidate/interviews-panel";
import { DocumentsPanel, RequestDialog, UploadLinkDialog } from "./candidate/documents-panel";
import { MailPanel, EmailStarter } from "./candidate/mail-panel";
import { HireDialog } from "./candidate/hire-dialog";
import { useComposer } from "./candidate/use-composer";
import { OverviewPanel, TimelinePanel } from "./candidate/overview-panel";
import { STAGE_LABEL, STAGE_TONE, initials } from "./candidate/stages";

const TABS = ["overview", "cv", "notes", "interviews", "mail", "documents", "timeline"] as const;
type Tab = (typeof TABS)[number];

function CvColumn({ candidate }: { candidate: api.Candidate }) {
  const loadPreview = React.useCallback(() => api.cvPreview(candidate.applicant_id), [candidate.applicant_id]);
  if (!candidate.cv_vault_id) {
    return <EmptyState title={tr("No CV on this application")} hint={tr("Ask for one with Request Documents.")} />;
  }
  return (
    <FilePreview
      path={api.cvPath(candidate.applicant_id)}
      loadPreview={loadPreview}
      filename={`CV ${candidate.full_name}`}
      title={tv("{{name}}'s CV", { name: candidate.full_name })}
      openLabel={tr("Open the CV")}
    />
  );
}

/** The hire dialog with the candidate's own role read for it: the page carries
 *  the role's title and not its company or its type of contract. */
function HireCandidate({ candidate, onClose, onHired }: { candidate: api.Candidate; onClose: () => void; onHired: () => void }) {
  const roles = useResource(() => (candidate.vacancy_id ? listVacancies() : Promise.resolve([])), [candidate.vacancy_id]);
  const role = React.useMemo(() => {
    if (!candidate.vacancy_id || roles.loading) return null;
    return (roles.data || []).find((v) => v.vacancy_id === candidate.vacancy_id) || { title: candidate.vacancy_title };
  }, [candidate.vacancy_id, candidate.vacancy_title, roles.data, roles.loading]);
  return (
    <HireDialog
      name={candidate.full_name}
      role={role}
      loadingRole={Boolean(candidate.vacancy_id) && roles.loading}
      hire={(fields) => api.setCandidateStatus(candidate.applicant_id, "HIRED", fields)}
      onClose={onClose}
      onHired={onHired}
    />
  );
}

/** A wrong or missing email used to be final: the page said to add it and no
 *  screen could (HIR-20). */
function DetailsDialog({ candidate, onClose, onSaved }: { candidate: api.Candidate; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = React.useState({
    full_name: candidate.full_name || "",
    email: candidate.email || "",
    phone: candidate.phone || "",
    address: candidate.address || "",
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.updateCandidateDetails(candidate.applicant_id, {
        full_name: f.full_name.trim(),
        email: f.email.trim() || null,
        phone: f.phone.trim() || null,
        address: f.address.trim() || null,
      });
      onSaved();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Edit Contact Details")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" form="candidate-details" loading={busy} disabled={!f.full_name.trim() || busy}>
            {tr("Save")}
          </Button>
        </>
      }
    >
      <form id="candidate-details" className="space-y-4" onSubmit={(e) => void save(e)}>
        <Field label={tr("Full Name")} required htmlFor="cd-name">
          <Input id="cd-name" value={f.full_name} maxLength={200} onChange={(e) => set("full_name", e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Email")} htmlFor="cd-email">
            <Input id="cd-email" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} />
          </Field>
          <Field label={tr("Phone")} htmlFor="cd-phone">
            <Input id="cd-phone" type="tel" value={f.phone} maxLength={40} onChange={(e) => set("phone", e.target.value)} />
          </Field>
        </div>
        <Field label={tr("Address")} htmlFor="cd-address">
          <Input id="cd-address" value={f.address} maxLength={400} onChange={(e) => set("address", e.target.value)} />
        </Field>
        {error && <ErrorState message={error} />}
      </form>
    </Dialog>
  );
}

/**
 * An open application (talent pool, no role) is scored/**
 * An open application (talent pool, no role) is scored against a role the
 * recruiter picks (owner's decision, 17/12/2026, REC-01). The candidate stays
 * where they are; the score names the role it was measured against.
 */
function ScoreRoleDialog({
  candidate,
  onClose,
  onScore,
}: {
  candidate: api.Candidate;
  onClose: () => void;
  onScore: (vacancyId: string) => Promise<void>;
}) {
  const roles = useResource(() => listVacancies(), []);
  const open = (roles.data || []).filter((v) => v.status === "OPEN");
  const [picked, setPicked] = React.useState(candidate.ai_breakdown?.against_vacancy_id || "");
  const [busy, setBusy] = React.useState(false);
  const chosen = picked || open[0]?.vacancy_id || "";
  async function score() {
    if (!chosen) return;
    setBusy(true);
    try {
      await onScore(chosen);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Score Against a Role")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button loading={busy} disabled={!chosen} onClick={() => void score()}>
            {tr("Score with AI")}
          </Button>
        </>
      }
    >
      {roles.loading && <LoadingRow />}
      {roles.error && <ErrorState message={roles.error} />}
      {roles.data && open.length === 0 ? (
        <EmptyState title={tr("No open roles to score against. Open a vacancy first.")} />
      ) : (
        roles.data && (
          <Field
            label={tr("Role")}
            about={tr("This is an open application, so it has no role of its own. Pick the role to score the CV against.")}
          >
            <Select value={chosen} onChange={(e) => setPicked(e.target.value)}>
              {open.map((v) => (
                <option key={v.vacancy_id} value={v.vacancy_id}>
                  {v.title || tr("Untitled role")}
                </option>
              ))}
            </Select>
          </Field>
        )
      )}
    </Dialog>
  );
}

export function CandidatePage() {
  const { applicantId = "" } = useParams<{ applicantId: string }>();
  const isDesktop = useIsDesktop();
  const can = useCan("MOD-11");
  const canMail = useCan("MOD-72");
  const canOpen = useCanOpenRoute();
  const mailVisible = canOpen("/comms/mail");
  const { user } = useAuth();
  const me = user?.user_id || null;
  const toast = useToast();

  const res = useResource(() => api.getCandidate(applicantId), [applicantId]);
  const candidate = res.data;
  const viaGrant = candidate?.access === "grant";
  const canEdit = !viaGrant && can("edit");
  const people = useResource(
    () => (candidate && !viaGrant ? api.listPeople() : Promise.resolve([] as api.Person[])),
    [candidate?.applicant_id, viaGrant],
  );
  const interviews = useResource(
    () => (candidate ? api.listInterviews(applicantId) : Promise.resolve([] as api.Interview[])),
    [candidate?.applicant_id],
  );

  const [tab, setTab] = useUrlTab<Tab>(TABS, "overview");
  // A desktop shows the CV in its own column, so a ?tab=cv link lands on Overview.
  const activeTab: Tab = isDesktop && tab === "cv" ? "overview" : tab;
  const [bump, setBump] = React.useState(0);
  const refresh = () => {
    setBump((n) => n + 1);
    res.reload();
    interviews.reload();
  };

  const [dialog, setDialog] = React.useState<
    | null
    | { kind: "email"; key?: string; interviewId?: string | null }
    | { kind: "schedule" }
    | { kind: "request" }
    | { kind: "link"; url: string }
    | { kind: "hire" }
    | { kind: "details" }
    | { kind: "score-role" }
  >(null);
  const [confirm, confirmDialog] = useConfirm();
  const [scoring, setScoring] = React.useState(false);
  const [pendingInvite, setPendingInvite] = React.useState<string | null>(null);
  const composer = useComposer(applicantId, () => {
    if (pendingInvite) {
      void api.updateInterview(applicantId, pendingInvite, { invite_sent: true }).then(() => interviews.reload());
      setPendingInvite(null);
    }
    toast.success(tr("Email sent."));
    setBump((n) => n + 1);
  });

  if (res.loading && !candidate) {
    return (
      <section className={`${pageShell.wide} space-y-4`}>
        <LoadingRow label={tr("Opening the candidate…")} />
      </section>
    );
  }
  if (res.error || !candidate) {
    return (
      <section className={`${pageShell.wide} space-y-4`}>
        <ErrorState message={res.error || tr("This candidate could not be found.")} />
      </section>
    );
  }

  async function move(status: api.Stage) {
    if (!candidate || status === candidate.status) return;
    if (status === "HIRED") return setDialog({ kind: "hire" });
    if (candidate.status === "HIRED") {
      const ok = await confirm({
        title: tv("Take {{name}} out of Hired?", { name: candidate.full_name }),
        body: tr("Their employee record is kept, so nothing is lost. If they are not joining after all, end their employment from their employee page."),
        confirmLabel: tr("Take Out of Hired"),
        cancelLabel: tr("Keep Hired"),
      });
      if (!ok) return;
    }
    try {
      await api.setCandidateStatus(candidate.applicant_id, status);
      toast.success(tv("Moved to {{stage}}.", { stage: tr(STAGE_LABEL[status]) }));
      refresh();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  /**
   * Score with AI, one click from the header (REC-01): the candidate's own
   * role, or for an open application the role picked in ScoreRoleDialog.
   */
  async function scoreWith(vacancyId: string) {
    if (!candidate) return;
    setScoring(true);
    try {
      const row = await scoreApplicant(vacancyId, candidate.applicant_id);
      setDialog(null);
      toast.success(
        typeof row?.ai_score === "number"
          ? tv("Scored: {{n}}% match.", { n: String(row.ai_score) })
          : tr("Scored."),
      );
      refresh();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setScoring(false);
    }
  }
  const scoreNow = () =>
    candidate.vacancy_id ? void scoreWith(candidate.vacancy_id) : setDialog({ kind: "score-role" });

  const list = interviews.data || [];
  const upcoming = list
    .filter((i) => i.status === "SCHEDULED" && new Date(i.starts_at).getTime() >= Date.now())
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  const verdicts = list.flatMap((i) => i.feedback).filter((f) => f.verdict);
  const hireVotes = verdicts.filter((f) => f.verdict === "HIRE").length;
  const ratings = list.flatMap((i) => i.feedback).map((f) => (f.rating == null ? null : Number(f.rating))).filter((n): n is number => n != null);
  const panelAvg = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;
  const canWrite = canEdit && canMail("create");

  const tabs = [
    { value: "overview" as const, label: tr("Overview") },
    ...(!isDesktop ? [{ value: "cv" as const, label: tr("CV") }] : []),
    { value: "notes" as const, label: tr("Notes"), count: candidate.note_count || undefined },
    { value: "interviews" as const, label: tr("Interviews"), count: list.length || undefined },
    ...(mailVisible ? [{ value: "mail" as const, label: tr("Mail") }] : []),
    { value: "documents" as const, label: tr("Documents"), count: candidate.document_count || undefined },
    { value: "timeline" as const, label: tr("Timeline") },
  ];

  const body = (
    <>
      {activeTab === "overview" && <OverviewPanel candidate={candidate} canEdit={canEdit} onChanged={refresh} />}
      {activeTab === "cv" && <CvColumn candidate={candidate} />}
      {activeTab === "notes" && (
        <NotesPanel candidate={candidate} canEdit={canEdit} people={people.data || []} me={me} />
      )}
      {activeTab === "interviews" && (
        <InterviewsPanel
          candidate={candidate}
          canEdit={canEdit}
          me={me}
          reloadKey={bump}
          onSchedule={() => setDialog({ kind: "schedule" })}
          onEmailInvite={canWrite ? (interviewId) => setDialog({ kind: "email", key: "interview_invite", interviewId }) : undefined}
          onCandidateChanged={() => {
            res.reload();
            interviews.reload();
          }}
        />
      )}
      {activeTab === "mail" && (
        <MailPanel candidate={candidate} canEdit={canEdit} onWrite={() => setDialog({ kind: "email" })} />
      )}
      {activeTab === "documents" && (
        <DocumentsPanel candidate={candidate} canEdit={canEdit} reloadKey={bump} onRequest={() => setDialog({ kind: "request" })} />
      )}
      {activeTab === "timeline" && <TimelinePanel candidateId={candidate.applicant_id} reloadKey={bump} />}
    </>
  );

  return (
    <section className={`${pageShell.wide} space-y-4`}>
      <div className="micro">
        <AccessLink to="/hr/recruitment?view=list" state={BACK} className="text-muted-foreground hover:text-foreground">
          ← {tr("Candidates")}
        </AccessLink>
      </div>

      {viaGrant && (
        <Callout tone="info" title={tr("Shared with you")}>
          {candidate.granted_until
            ? tv("A colleague mentioned you on this candidate. You can view it until {{date}}.", { date: dateFmt(candidate.granted_until) })
            : tr("A colleague mentioned you on this candidate.")}
        </Callout>
      )}

      <Record360Header
        title={candidate.full_name}
        pills={
          <>
            <Pill tone={STAGE_TONE[candidate.status]}>{tr(STAGE_LABEL[candidate.status])}</Pill>
            {upcoming && <Pill tone="blue">{tr("Interview Booked")}</Pill>}
            {candidate.other_applications > 0 && (
              <Pill tone="blue">{tv("{{n}} other applications", { n: String(candidate.other_applications) })}</Pill>
            )}
          </>
        }
        meta={[
          candidate.vacancy_title || tr("Open application"),
          candidate.email,
          candidate.phone,
          candidate.applied_at ? tv("Applied {{date}}", { date: dateFmt(candidate.applied_at) }) : null,
        ]}
        actions={
          canEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              <span
                aria-hidden
                className="hidden h-10 w-10 place-items-center rounded-full bg-secondary text-sm font-semibold text-muted-foreground sm:grid"
              >
                {initials(candidate.full_name)}
              </span>
              <Select
                aria-label={tr("Stage")}
                value={candidate.status}
                onChange={(e) => void move(e.target.value as api.Stage)}
                className="h-9 w-auto"
              >
                {api.STAGES.map((s) => (
                  <option key={s} value={s}>
                    {tr(STAGE_LABEL[s])}
                  </option>
                ))}
              </Select>
              {canWrite && (
                <Button size="sm" variant="outline" icon={<MailIcon width={16} height={16} />} disabled={!candidate.email} onClick={() => setDialog({ kind: "email" })}>
                  {tr("Email")}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                icon={<SparklesIcon width={16} height={16} />}
                loading={scoring}
                onClick={scoreNow}
              >
                {tr("Score with AI")}
              </Button>
              <Button size="sm" icon={<CalendarIcon width={16} height={16} />} onClick={() => setDialog({ kind: "schedule" })}>
                {tr("Schedule Interview")}
              </Button>
              <MoreMenu label={tr("More actions")}>
                <DropdownItem onSelect={() => setDialog({ kind: "details" })}>{tr("Edit Contact Details")}</DropdownItem>
                <DropdownItem onSelect={() => setDialog({ kind: "request" })}>{tr("Request Documents")}</DropdownItem>
                <DropdownItem onSelect={() => setTab("notes")}>{tr("Add Note")}</DropdownItem>
                <DropdownItem onSelect={() => setTab("overview")}>{tr("Set Follow-Up")}</DropdownItem>
              </MoreMenu>
            </div>
          ) : undefined
        }
      />

      <KpiRow stack>
        <KpiTile
          label={tr("AI Match")}
          value={typeof candidate.ai_score === "number" ? `${candidate.ai_provisional === false ? "" : "~"}${candidate.ai_score}%` : tr("Not scored")}
          hint={scoreBasisHint(candidate)}
          tone={scoreBasis(candidate) === "full" ? "accent" : "warn"}
        />
        <KpiTile
          label={tr("Scorecard")}
          value={candidate.rating != null ? `${Number(candidate.rating).toFixed(1)}/5` : tr("Not rated")}
        />
        <KpiTile
          label={tr("Panel")}
          value={verdicts.length ? tv("{{yes}} of {{n}} Hire", { yes: String(hireVotes), n: String(verdicts.length) }) : tr("No verdicts")}
          hint={panelAvg != null ? tv("Average {{r}}/5", { r: panelAvg.toFixed(1) }) : undefined}
          tone={verdicts.length && hireVotes === verdicts.length ? "ok" : verdicts.some((f) => f.verdict === "NO_HIRE") ? "warn" : undefined}
          onClick={() => setTab("interviews")}
        />
        <KpiTile
          label={tr("Next Interview")}
          value={upcoming ? dateTimeFmt(upcoming.starts_at) : tr("None booked")}
          onClick={() => setTab("interviews")}
        />
        <KpiTile label={tr("Documents")} value={String(candidate.document_count)} onClick={() => setTab("documents")} />
      </KpiRow>

      {isDesktop ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <aside className="self-start rounded-xl border bg-card p-4 lg:sticky lg:top-4" aria-label={tr("CV")}>
            <CvColumn candidate={candidate} />
          </aside>
          <div className="min-w-0 space-y-4">
            <SectionTabs tabs={tabs} value={activeTab} onChange={setTab} label={tr("Candidate sections")} />
            {body}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <SectionTabs tabs={tabs} value={activeTab} onChange={setTab} label={tr("Candidate sections")} sticky />
          <div className={cn(activeTab === "cv" && "rounded-xl border bg-card p-3")}>{body}</div>
        </div>
      )}

      {dialog?.kind === "email" && (
        <EmailStarter
          candidate={candidate}
          initialKey={dialog.key || "blank"}
          interviewId={dialog.interviewId || null}
          onClose={() => {
            setDialog(null);
            setPendingInvite(null);
          }}
          onReady={(email) => {
            setDialog(null);
            // The server names the interview an invitation describes (the one
            // passed, or the next booked one from the Mail tab) and nothing
            // for any other template, so only a sent invitation marks one.
            setPendingInvite(email.interview_id ?? null);
            composer.open(email);
          }}
        />
      )}
      {dialog?.kind === "schedule" && (
        <ScheduleDialog
          candidate={candidate}
          people={people.data || []}
          me={me}
          onClose={() => setDialog(null)}
          onScheduled={(row) => {
            toast.success(tr("Interview booked in the panel's calendars."));
            refresh();
            if (canWrite && candidate.email) {
              setDialog({ kind: "email", key: "interview_invite", interviewId: row.candidate_interview_id });
            } else {
              setDialog(null);
            }
          }}
        />
      )}
      {dialog?.kind === "request" && (
        <RequestDialog
          candidate={candidate}
          canMail={canWrite}
          onClose={() => setDialog(null)}
          onCreated={(email, uploadUrl) => {
            setBump((n) => n + 1);
            if (canWrite) {
              setDialog(null);
              setPendingInvite(null);
              composer.open(email, { copiesHint: tr("People in copy open the same link and can send papers too.") });
            } else setDialog({ kind: "link", url: uploadUrl });
          }}
        />
      )}
      {dialog?.kind === "link" && <UploadLinkDialog url={dialog.url} onClose={() => setDialog(null)} />}
      {dialog?.kind === "hire" && (
        <HireCandidate candidate={candidate} onClose={() => setDialog(null)} onHired={refresh} />
      )}
      {dialog?.kind === "details" && (
        <DetailsDialog
          candidate={candidate}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            toast.success(tr("Contact details saved."));
            refresh();
          }}
        />
      )}
      {confirmDialog}
      {dialog?.kind === "score-role" && (
        <ScoreRoleDialog candidate={candidate} onClose={() => setDialog(null)} onScore={scoreWith} />
      )}
      {composer.element}
    </section>
  );
}

export default CandidatePage;
