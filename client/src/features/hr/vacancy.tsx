/**
 * Vacancies — recruitment kanban (replaces the CRUD table). Pick a vacancy to
 * work its applicant pipeline across stages (Applied → Shortlisted → Interviewed
 * → Hired), with Reject / Talent-pool outcomes. The vacancy head has its own
 * DRAFT → OPEN → CLOSED lifecycle.
 */
import { pageShell } from "@/lib/layout";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { isDesktopNow } from "@/lib/use-media-query";
import { IndexRow } from "@/components/ui/index-row";
import { SortControl } from "@/components/list-order";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FileDrop } from "@/components/ui/file-drop";
import { compressImage } from "@/lib/image-compress";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { Modal, Field } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import {
  DepartmentSelect,
  type DepartmentValue,
} from "@/components/department-select";
import { useListOrder } from "@/lib/list-order";
import { useResource, useListPaged, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { Pagination } from "@/components/ui/pagination";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { tokenStore } from "@/lib/token-store";
import { dateFmt, enumLabel, todayISO, withScheme } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { LoadingRow } from "@/components/ui/states";
import { CriteriaEditor } from "./applicant-drawer";
import { CandidatesList } from "./candidates-list";
import { TemplateEditor } from "./candidate/template-editor";
import { HireDialog } from "./candidate/hire-dialog";
import { reportFailure } from "@/lib/fault-capture";
import { Segmented } from "@/components/ui/segmented";
import { useUrlTab } from "@/lib/use-url-tab";
import { useNavigate } from "react-router-dom";
import { useToast } from "@/components/ui/toast";
import { deleteVacancyPermanently } from "@/lib/candidate-api";
import { VacancyWizard } from "./vacancy-wizard";
import { VacancyEditor } from "./vacancy-editor";
import { useConfirm } from "@/components/ui/use-confirm";
import { RecordDetails } from "@/components/record-details";
import { useCan, useCanMove, useCanUseModule } from "@/lib/route-access";
import { TalentPoolView } from "./talent-pool";
import { transitionActions } from "@praxis/shared";

const shell = pageShell.wide;
const VAC_TONE: Record<string, Tone> = {
  DRAFT: "mute",
  OPEN: "ok",
  PAUSED: "warn",
  CLOSED: "mute",
};
// Mirrors the server's map (vacancy.service). PAUSED is a round trip out of
// OPEN and back; CLOSED is an ending, so nothing leads out of it.
const VAC_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ["OPEN"],
  OPEN: ["PAUSED", "CLOSED"],
  PAUSED: ["OPEN", "CLOSED"],
  CLOSED: [],
};
/** The verb on the button, which is not the state's name: you "pause" a role
 *  to reach PAUSED, and from there the same OPEN target reads "Resume". */
const VAC_LABEL: Record<string, string> = {
  OPEN: "Open",
  PAUSED: "Pause",
  CLOSED: "Close",
};

/**
 * The list filters.
 *
 * "Published" is not a status — it is `public_token != null` on an OPEN role —
 * but it is the question people actually ask ("what is live on the careers page
 * right now?"), so it earns a tab of its own rather than making somebody open
 * each open role to find out.
 */
const FILTERS: {
  key: string;
  label: string;
  /** The server's query for it, and the count it keeps for it. */
  query: { status?: string; published?: string };
  count: keyof api.VacancyBoardCounts;
}[] = [
  { key: "", label: "All", query: {}, count: "all" },
  { key: "DRAFT", label: "Drafts", query: { status: "DRAFT" }, count: "draft" },
  { key: "OPEN", label: "Open", query: { status: "OPEN" }, count: "open" },
  { key: "PUBLISHED", label: "Published", query: { published: "1" }, count: "published" },
  { key: "PAUSED", label: "Paused", query: { status: "PAUSED" }, count: "paused" },
  { key: "CLOSED", label: "Closed", query: { status: "CLOSED" }, count: "closed" },
];

/** Mirrors careers.service + vacancy.service — the same document either way. */
const CV_MAX_BYTES = 8 * 1024 * 1024;

const ORDER = ["APPLIED", "SHORTLISTED", "INTERVIEWED", "HIRED"];
const COLUMNS = [...ORDER, "REJECTED", "TALENT_POOL"];
const COL_LABEL: Record<string, string> = {
  APPLIED: "Applied",
  SHORTLISTED: "Shortlisted",
  INTERVIEWED: "Interviewed",
  HIRED: "Hired",
  REJECTED: "Rejected",
  TALENT_POOL: "Talent Pool",
};

function AddApplicantForm({
  vacancyId,
  vacancyCurrency,
  onClose,
  onSaved,
}: {
  vacancyId: string;
  /** The role's own currency, so "desired salary" is not a bare number. */
  vacancyCurrency?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState({
    full_name: "",
    email: "",
    phone: "",
    address: "",
    skills: "",
    experience_years: "",
    expected_salary: "",
    portfolio_url: "",
    cover_note: "",
    source: "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v));
  // The CV takes the same road as one uploaded to the careers page: read to a
  // base64 data URL here, sniffed and size-capped by the vault server-side.
  // Without it a referral can never be scored on more than the typed fields,
  // while an online applicant is read in full.
  const [cv, setCv] = React.useState<File | null>(null);
  /**
   * The CV rides inside the applicant payload rather than going up on its own,
   * so the percentage here is that one request's — which is the honest number,
   * because the CV is nearly all of its weight.
   */
  const [cvProgress, setCvProgress] = React.useState<number | null>(null);
  const [cvDone, setCvDone] = React.useState(false);
  const [cvError, setCvError] = React.useState<string | null>(null);
  const readDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onerror = () => reject(new Error(tr("Couldn't read that file.")));
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(file);
    });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // Compressed before it is encoded: a CV photographed on a phone is
      // routinely 8-12 MB, and "document" keeps its source format so the
      // recruiter opens the kind of file they expect.
      const prepared = cv ? (await compressImage(cv, "document")).file : null;
      const cvDataUrl = prepared ? await readDataUrl(prepared) : undefined;
      if (cv) {
        setCvProgress(0);
        setCvDone(false);
      }
      await api.addApplicant(
        vacancyId,
        {
          cv_data_url: cvDataUrl,
          cv_filename: cv?.name,
          full_name: f.full_name,
          email: f.email || undefined,
          phone: f.phone || undefined,
          address: f.address || undefined,
          // The scorer matches these by substring, so blanks would be scored as a
          // required skill nobody can meet.
          skills: f.skills
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
          experience_years: num(f.experience_years),
          expected_salary: num(f.expected_salary),
          portfolio_url: withScheme(f.portfolio_url) || undefined,
          cover_note: f.cover_note || undefined,
          source: f.source || undefined,
        },
        cv ? setCvProgress : undefined,
      );
      if (cv) {
        setCvProgress(100);
        setCvDone(true);
      }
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
      title={tr("Add Applicant")}
      size="lg"
      description={tr("Add a candidate to this vacancy's pipeline. The more you fill in, the more the AI score has to read.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Full Name")} required>
          <Input
            value={f.full_name}
            onChange={(e) => set("full_name", e.target.value)}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Email")}>
            <Input
              type="email"
              value={f.email}
              onChange={(e) => set("email", e.target.value)}
            />
          </Field>
          <Field label={tr("Phone")}>
            <Input
              value={f.phone}
              onChange={(e) => set("phone", e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Address")}>
            <Input
              value={f.address}
              onChange={(e) => set("address", e.target.value)}
            />
          </Field>
          <Field
            label={tr("Source")}
          >
            <Input
              list="applicant-sources"
              placeholder={tr("Referral, walk-in, LinkedIn")}
              value={f.source}
              onChange={(e) => set("source", e.target.value)}
            />
          </Field>
        </div>
        {/* Suggestions, not a fixed list: `source` is free text and the public
            form stamps its own value ("careers"), so a select would either drop
            what somebody typed or quietly disagree with the careers page. */}
        <datalist id="applicant-sources">
          {[
            "Referral",
            "Walk-in",
            "LinkedIn",
            "Agency",
            "Jobberman",
            "Instagram",
          ].map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("Years of Experience")}>
            <Input
              type="number"
              min={0}
              step="0.5"
              inputMode="decimal"
              value={f.experience_years}
              onChange={(e) => set("experience_years", e.target.value)}
            />
          </Field>
          <Field
            label={vacancyCurrency ? tv("Desired Salary ({{currency}})", { currency: vacancyCurrency }) : tr("Desired Salary")}
          >
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              value={f.expected_salary}
              onChange={(e) => set("expected_salary", e.target.value)}
            />
          </Field>
          <Field label={tr("Portfolio Link")}>
            <Input
              type="url"
              placeholder="linkedin.com/in/them"
              value={f.portfolio_url}
              onChange={(e) => set("portfolio_url", e.target.value)}
              // Same repair as the public form: a pasted LinkedIn address has
              // no scheme, and both `type="url"` and the server's validator
              // refuse it without one.
              onBlur={(e) => set("portfolio_url", withScheme(e.target.value))}
            />
          </Field>
        </div>
        <Field
          label={tr("Skills")}
          about={tr("The AI score matches these against the role's required skills.")}
        >
          <Input
            placeholder={tr("Comma separated")}
            value={f.skills}
            onChange={(e) => set("skills", e.target.value)}
          />
        </Field>
        <FileDrop
          file={cv}
          uploadProgress={cvProgress}
          uploadSuccess={cvDone}
          onPick={(picked) => {
            // Refused here as well as server-side, because the alternative is
            // reading an 80 MB file into memory to be told no afterwards.
            if (picked && picked.size > CV_MAX_BYTES) {
              setCvError(tr("That file is over 8 MB. Send a smaller file."));
              return;
            }
            setCvError(null);
            setCvProgress(null);
            setCvDone(false);
            setCv(picked);
          }}
          accept="application/pdf,image/png,image/jpeg,.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          label="CV"
          hint={tr("PDF, Word or a photo, up to 8 MB.")}
          error={cvError}
          disabled={busy}
        />
        <Field
          label={tr("Cover Note")}
          about={tr("Anything they sent or said. The AI reads it alongside the CV.")}
        >
          <Textarea
            rows={4}
            value={f.cover_note}
            onChange={(e) => set("cover_note", e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!f.full_name || busy}>
            {tr("Add")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function NewVacancyForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (v: api.Vacancy) => void;
}) {
  const [f, setF] = React.useState({ title: "", description: "" });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  // Department is a scope (0490). It carries onto the employee record at hire,
  // so picking a real node here is what puts the new starter in the right part
  // of the organigramme instead of copying a typed string.
  const [dept, setDept] = React.useState<DepartmentValue>({
    scope_id: null,
    department: null,
  });
  // Who is hiring. Asked here for the same reason the interview asks it: the
  // vacancy is what carries `entity_id` to the employee record at hire, and a
  // vacancy attached to no company is the link in that chain that breaks (its
  // emails read "the Driver position at ."). With one company the server fills
  // it by itself; with several it is a question that must be answered.
  const entities = useResource(() => api.hiringEntities(), []);
  const choices = entities.data || [];
  const [entityId, setEntityId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const v = await api.createVacancy({
        title: f.title,
        scope_id: dept.scope_id || undefined,
        department: dept.department || undefined,
        description: f.description || undefined,
        entity_id: entityId || undefined,
      });
      onSaved(v);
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
      title={tr("New Vacancy")}
      description={tr("It is saved as a draft. Nobody outside sees it until you open the role and publish it.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Title")} required>
          <Input
            value={f.title}
            onChange={(e) => set("title", e.target.value)}
            placeholder={tr("Driver, heavy goods")}
          />
        </Field>
        {choices.length > 1 && (
          <Field
            label={tr("Company")}
            required
            about={tr("Which company is hiring. Its name is in every email to the candidates, and it sets the currency of the salary.")}
          >
            <Select
              value={entityId}
              onValueChange={setEntityId}
              placeholder={tr("Choose the hiring company…")}
              options={choices.map((c) => ({
                value: c.entity_id,
                label: c.name,
                hint: c.currency ? tv("Salaries in {{currency}}", { currency: c.currency }) : undefined,
              }))}
            />
          </Field>
        )}
        <Field
          label={tr("Department")}
          about={tr("From your organisation chart: People & HR › Organisation.")}
          htmlFor="vacancy-filter-department"
        >
          <DepartmentSelect id="vacancy-filter-department" value={dept} onChange={setDept} placeholder={tr("None")} />
        </Field>
        <Field label={tr("Description")}>
          <Input
            value={f.description}
            onChange={(e) => set("description", e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!f.title.trim() || busy || entities.loading || (choices.length > 1 && !entityId)}>
            {tr("Create Draft")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** How far the background re-scoring is, then how it ended. The failures are
 *  said out loud: "12 scored" with three silently missing is how a shortlist
 *  gets trusted more than it should be. */
function ScoreRunNote({ run }: { run: api.ScoreRun }) {
  const done = run.scored + run.failed;
  if (run.status === "RUNNING") {
    return (
      <div className="rounded-xl border bg-card p-4" role="status">
        <p className="text-sm font-medium text-foreground">
          {tv("Scoring with AI: {{done}} of {{total}}", { done: String(done), total: String(run.total) })}
        </p>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300"
            style={{ width: `${run.total ? Math.min(100, Math.round((done / run.total) * 100)) : 0}%` }}
          />
        </div>
        <p className="mt-2 micro normal-case text-muted-foreground">{tr("You can leave this page. The scores change as they come in.")}</p>
      </div>
    );
  }
  const counts = run.failed
    ? tv("{{scored}} of {{total}} scored, {{failed}} failed. A failed one keeps the score it had.", { scored: String(run.scored), total: String(run.total), failed: String(run.failed) })
    : tv("{{scored}} of {{total}} scored.", { scored: String(run.scored), total: String(run.total) });
  if (run.status === "STOPPED") {
    return (
      <Callout tone="warn" title={run.stop_reason === "ai_paused" ? tr("Praxis AI is paused") : tr("Re-scoring was interrupted")}>
        {counts} {tr("Start it again later to finish.")}
      </Callout>
    );
  }
  return (
    <Callout tone={run.failed ? "warn" : "info"} title={tr("Re-scored")}>
      {counts}
    </Callout>
  );
}

function Pipeline({
  vacancy: initial,
  onChanged,
  onDeleted,
  onEdit,
  careersBase,
}: {
  vacancy: api.Vacancy;
  onChanged: () => void;
  /** The vacancy was deleted for good: the page drops it from the list. */
  onDeleted: () => void;
  /** Opens the advert itself. The kanban shows a title and a pipeline; the
   *  description a candidate reads is only reachable through here. */
  onEdit: () => void;
  /** The careers page's origin, resolved by the server and passed down from the
   *  list so switching roles costs no round trip. "" until it has loaded, or
   *  for good if the tenant has no host on file. */
  careersBase: string;
}) {
  // A status move asks for a different grant per target state. The map is the
  // one the route mounts, so only the moves this role may make are offered.
  const mayMove = useCanMove("MOD-11", transitionActions.vacancyStatus);
  const can = useCan("MOD-11");
  const navigate = useNavigate();
  const toast = useToast();
  const [vacancy, setVacancy] = React.useState(initial);
  React.useEffect(() => setVacancy(initial), [initial]);
  const applicants = useResource(
    () => api.listApplicants(vacancy.vacancy_id),
    [vacancy.vacancy_id],
  );
  const [adding, setAdding] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [run, setRun] = React.useState<api.ScoreRun | null>(null);
  const [criteriaOpen, setCriteriaOpen] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();

  const paused = vacancy.status === "PAUSED";
  /**
   * A careers link minted in Test opens for anybody who has it.
   *
   * The server finds the token in either environment, shows the advert with a
   * TEST mark and files an application where the role lives: in Test. This
   * banner used to say the opposite, that a candidate would be refused
   * (HIR-19), so somebody could send the link round believing it harmless.
   */
  const inSandbox = tokenStore.getEnv() === "sandbox";
  /**
   * NOT `window.location.origin`, which is what this used to be.
   *
   * That origin is the WORKSPACE host the staff app is served on. A tenant who
   * brought their own domain has their careers page there instead, so the
   * recruiter was being handed `smartls.praxisls.com/careers/…` to paste into a
   * job board while their careers page was at `smartls.cm`. The link worked —
   * the workspace host still answers `/careers/*` — which is what made it
   * expensive: nothing failed, and the company's internal ERP hostname went out
   * on the advert, on the job board and into every candidate's address bar.
   *
   * `careersBase` is resolved server-side from the same registry row that
   * decides where the site is actually served (`GET /vacancies/careers-link`).
   * Empty until it loads, and empty for good if the tenant has no host on file
   * — in both cases the link is not rendered, because a guessed one is worse.
   */
  const publicUrl =
    vacancy.public_token && careersBase
      ? `${careersBase}/careers/${encodeURIComponent(vacancy.public_token)}`
      : null;

  async function togglePublish() {
    const next = !vacancy.public_token;
    if (!next) {
      const ok = await confirm({
        title: tr("Unpublish this role?"),
        body: tr("The careers link stops working immediately, and re-publishing creates a different link: anyone holding the old one will not be able to apply again."),
        confirmLabel: tr("Unpublish Role"),
        cancelLabel: tr("Keep Published"),
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy("publish");
    setError(null);
    try {
      setVacancy(await api.setVacancyPublished(vacancy.vacancy_id, next));
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function copyLink() {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(tr("Couldn't copy. Select the link and copy it by hand."));
    }
  }

  /**
   * Re-score All, in the background (15660). The run belongs to the role, not
   * to this page: leaving and coming back finds it still going, so it is looked
   * up on opening and followed while it moves.
   */
  React.useEffect(() => {
    let live = true;
    setRun(null);
    api
      .scoreRun(vacancy.vacancy_id)
      .then((r) => {
        if (live && r?.status === "RUNNING") setRun(r);
      })
      // The board works without knowing about a run, so nothing is shown.
      .catch((e) => reportFailure(e, { where: "vacancy.scoreRun" }));
    return () => {
      live = false;
    };
  }, [vacancy.vacancy_id]);
  const reloadApplicants = applicants.reload;
  React.useEffect(() => {
    if (run?.status !== "RUNNING") return;
    const timer = setTimeout(async () => {
      try {
        const next = await api.scoreRun(run.vacancy_id);
        if (next && next.status !== "RUNNING") reloadApplicants();
        setRun(next);
      } catch {
        // One missed look is not the end of the run: ask again.
        setRun({ ...run });
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [run, reloadApplicants]);

  async function rescoreAll() {
    const n = toScore;
    const ok = await confirm({
      title: tr("Re-score everyone with AI?"),
      body:
        n === 1
          ? tr("Praxis AI reads 1 application again, against the advert and your criteria as they are now. It uses your AI allowance.")
          : tv("Praxis AI reads {{n}} applications again, one after the other, against the advert and your criteria as they are now. It takes about {{m}} min and uses your AI allowance. You can leave this page while it works.", { n: String(n), m: String(Math.max(1, Math.ceil(n / 5))) }),
      confirmLabel: tr("Re-score Everyone"),
      cancelLabel: tr("Keep Current Scores"),
    });
    if (!ok) return;
    setBusy("score-all");
    setError(null);
    try {
      setRun(await api.startScoreRun(vacancy.vacancy_id));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Delete for good (owner request, 1 Dec 2026). Offered only where the server
   * allows it: a DRAFT, or a role nobody applied to. Anything else can only be
   * closed, and the button is simply not drawn.
   */
  const applicantCount = (applicants.data || []).length;
  const toScore = (applicants.data || []).filter((a) => a.status !== "HIRED" && a.status !== "REJECTED").length;
  const deletable =
    !applicants.loading &&
    !applicants.error &&
    (vacancy.status === "DRAFT" || applicantCount === 0);
  async function deleteForGood() {
    const ok = await confirm({
      title: tr("Delete this vacancy for good?"),
      body:
        applicantCount > 0
          ? tv(
              "{{title}} and its {{n}} hand-added applicants are deleted permanently and will not appear anywhere again, including the recycle bin. This cannot be undone.",
              { title: vacancy.title || tr("This vacancy"), n: String(applicantCount) },
            )
          : tv(
              "{{title}} is deleted permanently and will not appear anywhere again, including the recycle bin. This cannot be undone.",
              { title: vacancy.title || tr("This vacancy") },
            ),
      confirmLabel: tr("Delete Permanently"),
      cancelLabel: tr("Keep Vacancy"),
      destructive: true,
    });
    if (!ok) return;
    setBusy("delete");
    setError(null);
    try {
      await deleteVacancyPermanently(vacancy.vacancy_id);
      toast.success(tr("Vacancy deleted."));
      onDeleted();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function vacStatus(status: string) {
    // Closed is an ending (no transition leads out of it), so it is asked.
    if (status === "CLOSED") {
      const ok = await confirm({
        title: tv("Close {{role}}?", { role: vacancy.title || tr("this role") }),
        body: tr("The advert comes down and nobody else can apply or be added. The candidates and their files stay. A closed role cannot be reopened: to stop for a while, pause it."),
        confirmLabel: tr("Close the Role"),
        cancelLabel: tr("Keep It Open"),
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy("vac:" + status);
    setError(null);
    try {
      setVacancy(await api.setVacancyStatus(vacancy.vacancy_id, status));
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  /** The candidate being hired: the board opens the same dialog the candidate
   *  page does, because a hire needs a start date and a company (HIR-11). */
  const [hiring, setHiring] = React.useState<api.Applicant | null>(null);
  async function move(a: api.Applicant, status: string) {
    if (status === "HIRED") return setHiring(a);
    // Out of Hired: the employee record is not undone with it, and that has to
    // be said before, not found out at the next payroll (HIR-03).
    if (a.status === "HIRED") {
      const ok = await confirm({
        title: tv("Take {{name}} out of Hired?", { name: a.full_name }),
        body: tr("Their employee record is kept, so nothing is lost. If they are not joining after all, end their employment from their employee page."),
        confirmLabel: tr("Take Out of Hired"),
        cancelLabel: tr("Keep Hired"),
      });
      if (!ok) return;
    }
    setBusy(a.applicant_id);
    setError(null);
    try {
      await api.setApplicantStatus(vacancy.vacancy_id, a.applicant_id, status);
      applicants.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const byStatus = React.useMemo(() => {
    const m: Record<string, api.Applicant[]> = {};
    COLUMNS.forEach((c) => {
      m[c] = [];
    });
    (applicants.data || []).forEach((a) => {
      (m[a.status] || (m[a.status] = [])).push(a);
    });
    return m;
  }, [applicants.data]);

  /** Past its closing date, candidates are already turned away while the board
   *  read Open and Live (HIR-18). The day itself is still open. */
  const applicationsClosed = vacancy.status === "OPEN" && Boolean(vacancy.closes_on) && String(vacancy.closes_on) < todayISO();
  const hiredCount = byStatus.HIRED?.length || 0;
  const filled = vacancy.status !== "CLOSED" && vacancy.status !== "DRAFT" && hiredCount > 0 && hiredCount >= Math.max(1, Number(vacancy.headcount) || 1);

  function cardActions(a: api.Applicant) {
    // Moving an applicant is PATCH /vacancies/:id/applicants/:applicantId, `edit` on MOD-11.
    if (!can("edit")) return null;
    // A finished hire offers no Reject and no Pool: both read as an ordinary
    // step and left an employee behind.
    if (a.status === "HIRED")
      return (
        <Button size="sm" variant="ghost" loading={busy === a.applicant_id} onClick={() => void move(a, "INTERVIEWED")}>
          {tr("Take Out of Hired")}
        </Button>
      );
    const i = ORDER.indexOf(a.status);
    if (i === -1)
      return (
        <Button
          size="sm"
          variant="outline"
          loading={busy === a.applicant_id}
          onClick={() => move(a, "APPLIED")}
        >
          {tr("Reopen")}
        </Button>
      );
    const next = ORDER[i + 1];
    return (
      <div className="flex flex-wrap gap-1">
        {next && (
          <Button
            size="sm"
            loading={busy === a.applicant_id}
            onClick={() => move(a, next)}
          >
            {next === "HIRED" ? tr("Hire…") : tv("Move to {{stage}}", { stage: tr(COL_LABEL[next]) })}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={busy === a.applicant_id}
          onClick={() => move(a, "REJECTED")}
        >
          {tr("Reject")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy === a.applicant_id}
          onClick={() => move(a, "TALENT_POOL")}
        >
          {tr("Pool")}
        </Button>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-card p-5">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-semibold text-foreground">
              {vacancy.title || tr("Vacancy")}
            </h3>
            <Pill tone={VAC_TONE[vacancy.status] || "mute"}>
              {enumLabel(vacancy.status)}
            </Pill>
            {applicationsClosed && <Pill tone="warn">{tr("Closed to Applications")}</Pill>}
          </div>
          {vacancy.department && (
            <p className="mt-1 text-sm text-muted-foreground">
              {vacancy.department}
            </p>
          )}
          {vacancy.closes_on && vacancy.status !== "CLOSED" && (
            <p className="mt-1 text-sm text-muted-foreground">
              {applicationsClosed
                ? tv("Closed to applications since {{date}}. Change the closing date in Edit Advert to take more.", { date: dateFmt(vacancy.closes_on) })
                : tv("Open to applications until {{date}}.", { date: dateFmt(vacancy.closes_on) })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {/* Outline like the rest: the page has one main action (New Vacancy,
              UX-01). On a DRAFT the label says the job, "Review Draft". */}
          {can("edit") ? (
            <Button
              size="sm"
              variant="outline"
              onClick={onEdit}
            >
              {vacancy.status === "DRAFT" ? tr("Review Draft") : tr("Edit Advert")}
            </Button>
          ) : (
            /* A reader still reads the advert: the same editor, read-only. */
            <Button size="sm" variant="outline" onClick={onEdit}>
              {tr("View Advert")}
            </Button>
          )}
          {(VAC_TRANSITIONS[vacancy.status] || []).filter(mayMove).map((s) => (
            <Button
              key={s}
              size="sm"
              variant="outline"
              loading={busy === "vac:" + s}
              onClick={() => vacStatus(s)}
            >
              {tr(VAC_LABEL[s] || s)}
            </Button>
          ))}
          {/* Publishing is only offered on an OPEN role — the server refuses
              otherwise, and an enabled button that always fails is worse than
              no button. */}
          {/* POST /vacancies/:id/publish is `approve` on MOD-11. */}
          {vacancy.status === "OPEN" && can("approve") && (
            <Button
              size="sm"
              variant="outline"
              loading={busy === "publish"}
              onClick={togglePublish}
            >
              {vacancy.public_token
                ? tr("Unpublish")
                : inSandbox
                  ? tr("Publish to Careers (Test)")
                  : tr("Publish to Careers")}
            </Button>
          )}
          {/* After the criteria or the advert change, the scores on this board
              were taken against a different version of the role. This is the
              only way to make them comparable again without opening every
              candidate. */}
          {can("edit") && (
            <Button
              size="sm"
              variant="outline"
              loading={busy === "score-all"}
              disabled={Boolean(busy) || run?.status === "RUNNING" || toScore === 0}
              onClick={() => void rescoreAll()}
            >
              {tr("Re-score All with AI")}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setCriteriaOpen(true)}
          >
            {tr("Scoring Criteria")}
          </Button>
          {can("edit") && vacancy.status !== "CLOSED" && (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              {tr("Add Applicant")}
            </Button>
          )}
          {can("delete") && deletable && (
            <Button
              size="sm"
              variant="ghost"
              loading={busy === "delete"}
              disabled={Boolean(busy)}
              onClick={() => void deleteForGood()}
            >
              {tr("Delete Permanently")}
            </Button>
          )}
        </div>
      </div>

      {publicUrl && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2">
          {/* A paused role keeps its token but its page 404s, so the banner must
              not keep saying "Live" — that is how somebody carries on sharing a
              link that turns candidates away. */}
          <Pill tone={paused || inSandbox || applicationsClosed ? "warn" : "ok"}>
            {inSandbox ? tr("Test Only") : paused ? tr("Paused") : applicationsClosed ? tr("Closed to Applications") : tr("Live")}
          </Pill>
          <code className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {publicUrl}
          </code>
          <Button size="sm" variant="outline" onClick={copyLink}>
            {copied ? tr("Copied") : tr("Copy Link")}
          </Button>
        </div>
      )}
      {paused && (
        <div className="flex items-center gap-1.5">
          <p className="micro">{tr("Not accepting applications.")}</p>
          <InfoHint label={tr("About a paused role")}>
            {tr("The link above is kept. Reopening the role makes it work again, unchanged.")}
          </InfoHint>
        </div>
      )}
      {inSandbox && publicUrl && (
        <Callout
          tone="warn"
          title={tr("This is a Test link")}
          action={
            <InfoHint label={tr("About links published in Test")}>
              {tr("The advert carries a TEST mark and is not on your careers page. An application sent from it stays in Test, where nobody works, and the person receives no email.")}
            </InfoHint>
          }
        >
          {tr("Anyone with the link can open it and apply, into Test. To advertise the role, publish it from Live.")}
        </Callout>
      )}

      {filled && (
        <Callout
          tone="ok"
          title={tr("All positions are filled")}
          action={
            (VAC_TRANSITIONS[vacancy.status] || []).includes("CLOSED") && mayMove("CLOSED") ? (
              <Button size="sm" variant="outline" loading={busy === "vac:CLOSED"} onClick={() => void vacStatus("CLOSED")}>
                {tr("Close the Role")}
              </Button>
            ) : undefined
          }
        >
          {tv("{{hired}} hired for {{n}} planned. The role still takes applications until you close it.", { hired: String(hiredCount), n: String(Math.max(1, Number(vacancy.headcount) || 1)) })}
        </Callout>
      )}
      {error && <ErrorState message={error} />}
      {run && <ScoreRunNote run={run} />}

      <div className="flex gap-3 overflow-x-auto pb-2">
        {COLUMNS.map((col) => (
          <div key={col} className="w-56 shrink-0">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-sm font-medium text-foreground">
                {tr(COL_LABEL[col])}
              </span>
              <span className="micro">{byStatus[col]?.length || 0}</span>
            </div>
            <div className="max-h-[62vh] space-y-2 overflow-y-auto rounded-lg border bg-muted/30 p-2 min-h-24">
              {applicants.loading ? (
                <LoadingRow />
              ) : (
                (byStatus[col] || []).map((a) => (
                  <div
                    key={a.applicant_id}
                    className="rounded-md border bg-card p-3"
                  >
                    {/* The name opens the panel. The card stays a div rather than
                      becoming a button, because it also contains the stage
                      buttons — nesting those inside a button is invalid markup
                      and makes the whole card one confused tab stop. */}
                    <button
                      type="button"
                      onClick={() => navigate(`/hr/candidates/${encodeURIComponent(a.applicant_id)}`)}
                      className="block w-full truncate text-left text-sm font-medium text-foreground hover:underline"
                    >
                      {a.full_name}
                    </button>
                    {(a.email || a.phone) && (
                      <div className="mt-0.5 micro truncate">
                        {a.email || a.phone}
                      </div>
                    )}
                    <div className="mt-1.5 flex items-center gap-1.5">
                      {typeof a.ai_score === "number" && (
                        // Provisional scores are muted and marked with a tilde.
                        // The same number means two different things in this
                        // column and the card is where a recruiter skims fastest,
                        // so the distinction has to survive at this size.
                        <Pill tone={a.ai_provisional === false ? "ok" : "mute"}>
                          {a.ai_provisional === false ? "" : "~"}
                          {a.ai_score}
                        </Pill>
                      )}
                      {a.rating != null && (
                        <span className="micro">
                          ★ {Number(a.rating).toFixed(1)}
                        </span>
                      )}
                      {a.cv_vault_id && <span className="micro">{tr("CV")}</span>}
                    </div>
                    {a.next_interview_at && (
                      <div className="mt-1.5">
                        <Pill tone="blue">{tv("Interview Booked, {{date}}", { date: dateFmt(a.next_interview_at) })}</Pill>
                      </div>
                    )}
                    {can("edit") && <div className="mt-2">{cardActions(a)}</div>}
                  </div>
                ))
              )}
            </div>
          </div>
        ))}
      </div>

      <RecordDetails kind="vacancy" id={vacancy.vacancy_id} readWith={[vacancy, applicants.data]} />

      {/* Behind a click, not under the board. It is a setup step somebody
          performs once per role and then reads never — sitting open under the
          pipeline it was permanent furniture between a recruiter and the
          candidates they came to look at. */}
      {criteriaOpen && (
        <Modal
          open
          size="lg"
          onClose={() => setCriteriaOpen(false)}
          title={tr("Scoring Criteria")}
          description={tr("What the AI weighs beyond the job description, for every candidate on this role.")}
          footer={
            <Button variant="outline" onClick={() => setCriteriaOpen(false)}>
              {tr("Done")}
            </Button>
          }
        >
          <CriteriaEditor vacancyId={vacancy.vacancy_id} />
        </Modal>
      )}

      {hiring && (
        <HireDialog
          name={hiring.full_name}
          role={vacancy}
          hire={(fields) => api.setApplicantStatus(vacancy.vacancy_id, hiring.applicant_id, "HIRED", fields)}
          onClose={() => setHiring(null)}
          onHired={applicants.reload}
        />
      )}

      {adding && (
        <AddApplicantForm
          vacancyId={vacancy.vacancy_id}
          vacancyCurrency={vacancy.salary_currency}
          onClose={() => setAdding(false)}
          onSaved={applicants.reload}
        />
      )}
    </div>
  );
}

/** The views of the page. `?view=list` is a deep link to the candidates, and
 *  `?view=pool` to the talent pool, which was a tab of its own until the lean
 *  round of 4 Dec 2026 (the old /hr/talent-pool redirects here). */
const VIEW_TABS = ["board", "list", "pool"] as const;
type View = (typeof VIEW_TABS)[number];
/** The query parameter, named once: `?view=`, not the hub's `?tab=`. */
const VIEW_PARAM = "view";

export function VacanciesPage() {
  const can = useCan("MOD-11");
  // The talent pool is MOD-19: offered only to someone who holds it.
  const poolOpen = useCanUseModule("MOD-19");
  const [rawView, setView] = useUrlTab<View>(VIEW_TABS, "board", VIEW_PARAM);
  const view: View = rawView === "pool" && !poolOpen ? "board" : rawView;
  const [roleFilter, setRoleFilter] = React.useState("");
  const [templatesOpen, setTemplatesOpen] = React.useState(false);
  /*
   * The board is read a page at a time. It used to fetch the whole list (which
   * the server cut at 50, silently) and filter it in the browser, so a tenant
   * with a fifty-first role could not open it. Status, search and the counts on
   * the filter chips are the server's; the Candidates view and the consider
   * dialog still want every role for a picker, so that is its own read.
   */
  const [filter, setFilter] = React.useState("");
  const [term, setTerm] = React.useState("");
  const [page, setPage] = React.useState(0);
  const q = useDebounced(term.trim(), 300);
  React.useEffect(() => setPage(0), [q, filter]);
  const chip = FILTERS.find((x) => x.key === filter) || FILTERS[0];
  const { sort, ...order } = useListOrder("/vacancies", "-created_at", {
    also: [{ by: "name", label: tr("Title"), as: "name" }],
    restart: () => setPage(0),
  });
  const vacancies = useListPaged<api.Vacancy>("/vacancies", {
    page,
    pageSize: PAGE_SIZE,
    q,
    ...chip.query,
    sort,
  });
  const counts = useResource(() => api.vacancyBoardCounts(), []);
  const roles = useResource(() => api.listVacancies(), []);
  const refresh = React.useCallback(() => {
    vacancies.reload();
    counts.reload();
    roles.reload();
  }, [vacancies, counts, roles]);
  /* Once for the screen, not once per role: it is a fact about the tenant, not
     about the vacancy, and a recruiter clicks through a list of them. */
  const careers = useResource(() => api.getCareersLink(), []);
  const [selId, setSelId] = React.useState<string | null>(null);
  // Three ways in, deliberately: the interview (default), the plain form it can
  // be escaped to, and the editor — which the interview lands in, and which is
  // reachable again from the vacancy header afterwards.
  const [creating, setCreating] = React.useState(false);
  const [blankForm, setBlankForm] = React.useState(false);
  const [editing, setEditing] = React.useState<api.Vacancy | null>(null);

  const rows = React.useMemo(() => vacancies.rows || [], [vacancies.rows]);
  /* A role just created may not be on the page in view (the list is newest
     first, and the reader may be on the third page), so it is held here until
     they choose another. */
  const [fresh, setFresh] = React.useState<api.Vacancy | null>(null);
  const selected =
    rows.find((v) => v.vacancy_id === selId) || (fresh && fresh.vacancy_id === selId ? fresh : null);
  React.useEffect(() => {
    // Also re-selects when a filter change hides the current row, so the pane
    // beside the list never sits on a vacancy the list no longer shows.
    //
    // A desktop only. On a phone the vacancy is a full-screen sheet over the
    // list (SplitPane onClose): choosing one unasked would cover the list on
    // arrival — and, since closing clears the selection, reopen the sheet the
    // moment it was closed.
    if (!selected && rows.length && isDesktopNow()) setSelId(rows[0].vacancy_id);
  }, [rows, selected]);

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Recruitment")}
        description={tr("Move applicants through the hiring stages, see every candidate across roles, or go back to the talent pool.")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {can("edit") && (
              <Button variant="outline" onClick={() => setTemplatesOpen(true)}>
                {tr("Email Templates")}
              </Button>
            )}
            {can("create") && <Button onClick={() => setCreating(true)}>{tr("New Vacancy")}</Button>}
          </div>
        }
      />
      <HubTabs />{" "}
      <div className="mb-3 flex items-center justify-between gap-2">
        <Segmented
          label={tr("View")}
          value={view}
          onChange={setView}
          options={[
            { value: "board", label: tr("Board") },
            { value: "list", label: tr("Candidates") },
            ...(poolOpen ? [{ value: "pool" as const, label: tr("Talent Pool") }] : []),
          ]}
        />
      </div>
      {view === "pool" ? (
        <TalentPoolView />
      ) : view === "list" ? (
        <CandidatesList vacancies={roles.data || []} roleFilter={roleFilter} onRoleFilter={setRoleFilter} />
      ) : vacancies.error ? (
        <ErrorState message={vacancies.error} />
      ) : (
        <SplitPane
          storageKey="hr.vacancies"
          label={tr("Vacancy list width")}
          defaultSize={240}
          min={200}
          max={420}
          activeKind={tr("Vacancy")}
          active={!!selected}
          recordKey={selId}
          onClose={() => setSelId(null)}
          sheetTitle={selected ? selected.title || tr("Vacancy") : null}
        >
          <IndexPane>
            <div
              className="flex flex-wrap gap-1"
              role="group"
              aria-label={tr("Filter by status")}
            >
              {FILTERS.map((f) => {
                const on = filter === f.key;
                const n = counts.data?.[f.count] ?? 0;
                return (
                  <button
                    key={f.key || "all"}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setFilter(f.key)}
                    className={`rounded-md border px-2 py-1 text-xs transition-colors ${
                      on
                        ? "border-primary/40 bg-primary/10 text-foreground"
                        : "text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {trc(f.label, "state")}
                    {/* The count is the point of a filter row: it says where the
                        work is before anything is clicked. */}
                    <span className="ml-1 opacity-60">{n}</span>
                  </button>
                );
              })}
            </div>
            <Input
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder={tr("Search roles")}
              aria-label={tr("Search roles")}
            />
            <SortControl order={order} />
            <IndexList>
              {vacancies.loading ? (
                <LoadingRow />
              ) : rows.length === 0 ? (
                <div className="px-3 py-4 micro">
                  {filter || q ? tr("Nothing matches.") : tr("No vacancies.")}
                </div>
              ) : (
                rows.map((v) => (
                  <IndexRow
                    key={v.vacancy_id}
                    selected={v.vacancy_id === selId}
                    onClick={() => {
                      setFresh(null);
                      setSelId(v.vacancy_id);
                    }}
                    changedAt={v.changed_at}
                    className="items-center justify-between gap-2"
                  >
                    <span className="truncate font-medium">
                      {v.title || v.vacancy_id.slice(0, 8)}
                    </span>
                    <Pill tone={VAC_TONE[v.status] || "mute"}>
                      {enumLabel(v.status)}
                    </Pill>
                  </IndexRow>
                ))
              )}
            </IndexList>
            <Pagination
              page={vacancies.page}
              pageSize={vacancies.pageSize}
              total={vacancies.total}
              onPageChange={setPage}
            />
          </IndexPane>
          {selected ? (
            <Pipeline
              vacancy={selected}
              onChanged={refresh}
              onDeleted={() => {
                setSelId(null);
                setFresh(null);
                refresh();
              }}
              onEdit={() => setEditing(selected)}
              careersBase={careers.data?.base || ""}
            />
          ) : (
            <EmptyState
              title={tr("No vacancy selected")}
              hint={tr("Choose a role from the list.")}
            />
          )}
        </SplitPane>
      )}
      {creating && (
        <VacancyWizard
          onClose={() => setCreating(false)}
          onBlankForm={() => {
            setCreating(false);
            setBlankForm(true);
          }}
          // The draft is already saved by the time it gets here, so the editor
          // opens on a real row: closing it loses nothing.
          onDrafted={(v) => {
            setCreating(false);
            refresh();
            setFresh(v);
            setSelId(v.vacancy_id);
            setEditing(v);
          }}
        />
      )}
      {blankForm && (
        <NewVacancyForm
          onClose={() => setBlankForm(false)}
          onSaved={(v) => {
            refresh();
            setFresh(v);
            setSelId(v.vacancy_id);
          }}
        />
      )}
      {editing && (
        <VacancyEditor
          vacancy={editing}
          readOnly={!can("edit")}
          onClose={() => setEditing(null)}
          onSaved={() => refresh()}
        />
      )}
      {templatesOpen && <TemplateEditor onClose={() => setTemplatesOpen(false)} />}
    </section>
  );
}

export default VacanciesPage;
