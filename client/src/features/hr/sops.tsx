/**
 * HR — standard operating procedures, and the onboarding checklists that run
 * against them.
 *
 * ── WHAT AN SOP IS NOW (0704 / 10708) ─────────────────────────────────────
 *
 * A procedure is a DOCUMENT, not a title row. The New Procedure form collects the
 * facts the company knows — scope, owning role, effective date, the purpose in
 * the company's own words, and the steps they already have — and the AI writes
 * the prose AROUND those facts: standard sections (Purpose, Scope,
 * Responsibilities, Procedure, Records, Compliance), plain professional
 * English, never a clause the company didn't state. This is what a lateness
 * deduction is justified against, so a rule a model invented is one the
 * company never agreed and the system would then charge people for.
 *
 * Clicking any procedure in the list opens the generated document itself.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";

import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { InfoHint } from "@/components/ui/info-hint";
import { ActivePill, Pill, type Tone } from "@/components/ui/pill";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { DocButton } from "@/components/doc-button";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { HouseRulesView } from "./house-rules";
import { OnboardingView } from "./onboarding";
import { useListPaged, useResource, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { Pagination } from "@/components/ui/pagination";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { Markdown } from "@/components/markdown";
import { dateFmt, todayISO } from "@/lib/format";
import { num } from "@/lib/format";
import { shell } from "./shared";
import { useConfirm } from "@/components/ui/use-confirm";
import { Callout } from "@/components/ui/callout";
import { FormattedText } from "./formatted-text";
import { DepartmentSelect, type DepartmentValue } from "@/components/department-select";
import { JobTitleSelect } from "@/components/job-title-select";
import { type TrainingView } from "./section-views";
import { TrainingViews } from "./section-view-switch";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";
import { useDepartmentByName } from "./use-department-by-name";

export const READINESS: { value: string; label: string; tone: Tone }[] = [
  { value: "ready_now", label: "Ready now", tone: "ok" },
  { value: "1_2_years", label: "1 to 2 years", tone: "warn" },
  { value: "3_plus_years", label: "3+ years", tone: "mute" },
];
export const readinessMeta = (v?: string | null) =>
  READINESS.find((r) => r.value === v);

export const eyebrow = <HubCrumb area="People & HR" to="/hr" />;

const SCOPE_LABEL: Record<string, string> = {
  COMPANY: "All staff",
  DEPARTMENT: "One department",
  OPERATIONS: "Whoever performs the task",
};

/* ── The drafting input, shared by the new-SOP form and the redraft ─────── */

/** The facts the model is ALLOWED to use. One line per step; the model
 *  orders and expands them rather than inventing a process it has never
 *  seen. */
function DraftFactsFields({
  f,
  set,
}: {
  f: {
    purpose: string;
    steps: string;
  };
  set: (k: "purpose" | "steps", v: string) => void;
}) {
  return (
    <>
      <Field
        label={tr("Purpose")}
        about={tr("What this procedure is for, in the company's own words. This is the substance the document is written from.")}
      >
        <textarea
          className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm"
          rows={3}
          value={f.purpose}
          onChange={(e) => set("purpose", e.target.value)}
          placeholder={tr("Every container arriving at the Douala depot must be photographed, weighed and checked against the manifest before it is cleared for delivery.")}
        />
      </Field>
      <Field
        label={tr("Steps You Already Know")}
        about={tr("One per line. The AI orders and expands them. It does not invent a process it has never seen.")}
      >
        <textarea
          className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm"
          rows={5}
          value={f.steps}
          onChange={(e) => set("steps", e.target.value)}
          placeholder={tr("Receive the manifest from the shipping line")}
        />
      </Field>
    </>
  );
}

/** What a procedure is, apart from its text. Shared by New Procedure and Edit
 *  Details so a value set at creation can always be put right (HIR-22). */
type Details = {
  title: string;
  category: string;
  scope: string;
  owner_role: string;
  effective_on: string;
};

const detailsOf = (sop?: api.SopDocument): Details => ({
  title: sop?.title || "",
  category: sop?.category || "",
  scope: sop?.scope || "COMPANY",
  owner_role: sop?.owner_role || "",
  effective_on: sop?.effective_on ? String(sop.effective_on).slice(0, 10) : "",
});

function DetailsFields({
  f,
  set,
  dept,
  setDept,
}: {
  f: Details;
  set: (k: keyof Details, v: string) => void;
  dept: DepartmentValue;
  setDept: (v: DepartmentValue) => void;
}) {
  return (
    <>
      <Field label={tr("Title")} required htmlFor="sop-title">
        <Input
          id="sop-title"
          value={f.title}
          onChange={(e) => set("title", e.target.value)}
          placeholder={tr("Container receiving procedure")}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Category")} htmlFor="sop-category" about={tr("Keeps the register filterable.")}>
          <Input
            id="sop-category"
            value={f.category}
            maxLength={120}
            onChange={(e) => set("category", e.target.value)}
            placeholder={tr("Warehouse operations")}
          />
        </Field>
        <Field label={tr("Effective From")}>
          <DateField value={f.effective_on} onChange={(iso) => set("effective_on", iso)} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={tr("Applies To")}
          htmlFor="sop-scope"
          about={tr("Who the document speaks to. Getting this wrong is how a procedure ends up addressed to nobody.")}
        >
          <Select id="sop-scope" value={f.scope} onChange={(e) => set("scope", e.target.value)}>
            {Object.entries(SCOPE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {tr(label)}
              </option>
            ))}
          </Select>
        </Field>
        {f.scope === "DEPARTMENT" && (
          <Field label={tr("Department")} required htmlFor="sop-department">
            <DepartmentSelect
              id="sop-department"
              value={dept}
              onChange={(v) => {
                setDept(v);
                set("owner_role", "");
              }}
            />
          </Field>
        )}
      </div>
      <Field
        label={tr("Owned By")}
        about={tr("The role that keeps this procedure up to date: a role, never a person's name, so it survives a resignation.")}
        htmlFor="sop-owner"
      >
        <JobTitleSelect
          id="sop-owner"
          value={f.owner_role}
          department={f.scope === "DEPARTMENT" ? dept.department : null}
          emptyLabel={tr("No owner yet")}
          onChange={(v) => set("owner_role", v)}
        />
      </Field>
    </>
  );
}

/** "One department" with no department is a procedure addressed to nobody. */
const detailsReady = (f: Details, dept: DepartmentValue) =>
  f.title.trim() !== "" && (f.scope !== "DEPARTMENT" || Boolean(dept.department?.trim()));

const stepLines = (text: string) =>
  text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

/* ── New procedure: the facts, then the AI writes the document ──────────── */

function SopForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (sop: api.SopDocument) => void;
}) {
  const [f, setF] = React.useState<Details>(detailsOf());
  const [facts, setFacts] = React.useState({ purpose: "", steps: "" });
  // Picked from the organigramme, like the employee and vacancy forms (4 Dec
  // 2026): a typed "Warehouse" and "warehouse " were two departments.
  const [dept, setDept] = React.useState<DepartmentValue>({ scope_id: null, department: null });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const haveWords = facts.purpose.trim().length > 0 || facts.steps.trim().length > 0;

  /** Create, then — when the company's own words were given — draft the
   *  document with AI. Two calls, one button press: the record exists either
   *  way, so a model outage never loses the procedure. */
  async function submit(e: React.FormEvent, withDraft: boolean) {
    e.preventDefault();
    if (!detailsReady(f, dept)) return;
    setBusy(withDraft ? "draft" : "save");
    setError(null);
    try {
      const created = await api.createSop({
        title: f.title.trim(),
        category: f.category.trim() || undefined,
        scope: f.scope as "COMPANY" | "DEPARTMENT" | "OPERATIONS",
        department: f.scope === "DEPARTMENT" ? dept.department?.trim() || undefined : undefined,
        owner_role: f.owner_role.trim() || undefined,
        effective_on: f.effective_on || undefined,
        summary: facts.purpose || undefined,
      });
      onSaved(
        withDraft && haveWords
          ? await api.draftSop(created.sop_document_id, { purpose: facts.purpose, steps: stepLines(facts.steps) })
          : created,
      );
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={tr("New Procedure")}
      description={tr("Write what the company knows. Praxis AI writes the document around it and never adds a rule of its own.")}
    >
      <form className="space-y-4" onSubmit={(e) => submit(e, haveWords)}>
        <DetailsFields f={f} set={(k, v) => setF((s) => ({ ...s, [k]: v }))} dept={dept} setDept={setDept} />
        <DraftFactsFields f={facts} set={(k, v) => setFacts((s) => ({ ...s, [k]: v }))} />

        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={!!busy}>
            {tr("Cancel")}
          </Button>
          {haveWords && (
            <Button
              type="button"
              variant="outline"
              loading={busy === "save"}
              disabled={!detailsReady(f, dept) || !!busy}
              onClick={(e) => submit(e, false)}
            >
              {tr("Save Without Drafting")}
            </Button>
          )}
          <Button type="submit" loading={busy === "draft" || (!haveWords && busy === "save")} disabled={!detailsReady(f, dept) || !!busy}>
            {haveWords ? tr("Save and Draft with AI") : tr("Save and Open")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Rename it, move it to another department, change its owner or its date. */
function SopDetailsForm({ sop, onClose, onSaved }: { sop: api.SopDocument; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = React.useState<Details>(detailsOf(sop));
  const { value: dept, setValue: setDept, ready } = useDepartmentByName(sop.department);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!detailsReady(f, dept)) return;
    setBusy(true);
    setError(null);
    try {
      await api.updateSop(sop.sop_document_id, {
        title: f.title.trim(),
        category: f.category.trim() || null,
        scope: f.scope as api.SopDocument["scope"],
        department: f.scope === "DEPARTMENT" ? dept.department?.trim() || null : null,
        owner_role: f.owner_role.trim() || null,
        effective_on: f.effective_on || null,
      });
      onSaved();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} size="lg" title={tr("Edit Details")}>
      {!ready ? <LoadingRow /> : <form className="space-y-4" onSubmit={(e) => void save(e)}>
        <DetailsFields f={f} set={(k, v) => setF((s) => ({ ...s, [k]: v }))} dept={dept} setDept={setDept} />
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!detailsReady(f, dept) || busy}>
            {tr("Save")}
          </Button>
        </div>
      </form>}
    </Modal>
  );
}

/** Start the next version. It opens with the words in force, so nothing staff
 *  must follow changes until somebody edits it. */
function NewVersionForm({ sop, onClose, onStarted }: { sop: api.SopDocument; onClose: () => void; onStarted: (id: string) => void }) {
  const [from, setFrom] = React.useState(todayISO());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const next = Math.max(...(sop.versions || []).map((v) => v.version_no), sop.version_no || 1) + 1;
  async function start(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onStarted((await api.startSopVersion(sop.sop_document_id, { effective_on: from || null })).sop_document_id);
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Version")}
      description={tv("Version {{next}} starts with the same text and details, for you to change. Version {{n}} is archived with its PDF, and the house rules and onboarding tasks that use this procedure follow to the new version.", { next: num(next), n: num(sop.version_no) })}
    >
      <form className="space-y-4" onSubmit={(e) => void start(e)}>
        <Field label={tr("Effective From")}>
          <DateField value={from} onChange={setFrom} />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {tv("Start Version {{n}}", { n: num(next) })}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── The document itself ────────────────────────────────────────────────── */

export function SopDocumentModal({
  sopId: openedId,
  onClose,
}: {
  sopId: string;
  onClose: () => void;
}) {
  /** The version being read. It starts on the one that was opened. */
  const [sopId, setSopId] = React.useState(openedId);
  React.useEffect(() => setSopId(openedId), [openedId]);
  // Read again each time: starting a version archives the one it replaces, and
  // the copy of that one kept from a moment ago still says it is in force.
  const q = useResource(() => api.getSop(sopId), [sopId], { fresh: true });
  // On MOD-16: the text and the AI draft are `edit` (PATCH /sops/:id, POST
  // /sops/:id/draft); rendering the PDF is `approve` (POST /sops/:id/render);
  // archiving is `delete` (DELETE /sops/:id).
  const can = useCan("MOD-16");
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  /** The text being written, from what is saved NOW. Null while reading: the
   *  box used to keep what it held at first, so after a redraft it opened the
   *  old text and Save put it back over the new one (HIR-04). */
  const [draft, setDraft] = React.useState<{ from: string; md: string } | null>(null);
  const [facts, setFacts] = React.useState<{ purpose: string; steps: string } | null>(null);
  const [details, setDetails] = React.useState(false);
  const [versioning, setVersioning] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);

  const sop = q.data;

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await fn();
      await q.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  /** Leaving a text half written asks first. */
  async function leaveText(then: () => void) {
    if (draft && draft.md !== draft.from) {
      const ok = await confirm({
        title: tr("Leave without saving?"),
        body: tr("What you changed in the text will be lost."),
        confirmLabel: tr("Leave Without Saving"),
        cancelLabel: tr("Keep Writing"),
        destructive: true,
      });
      if (!ok) return;
    }
    then();
  }

  function readVersion(id: string) {
    setFacts(null);
    setNote(null);
    setError(null);
    setSopId(id);
  }

  if (!sop) return (
    <Modal open onClose={onClose} title={tr("Procedure")}>
      {q.loading ? (
        <p className="py-8 text-center micro">{tr("Loading…")}</p>
      ) : (
        <ErrorState message={q.error || tr("Not found")} />
      )}
    </Modal>
  );

  const hasBody = !!(sop.body_md && sop.body_md.trim());
  const active = sop.is_active !== false;
  const canWrite = active && can("edit");
  /** Signed, its words are changed in the next version (SIG-08). */
  const canReword = canWrite && !sop.signed;
  const versions = sop.versions || [];

  async function redraft() {
    if (!facts) return;
    if (hasBody) {
      const ok = await confirm({
        title: tr("Replace the text with a new draft?"),
        body: tr("Praxis AI reads the text you have and what is written here, then writes a new one in its place. Anything changed by hand can be lost."),
        confirmLabel: tr("Replace the Text"),
        cancelLabel: tr("Keep My Text"),
        destructive: true,
      });
      if (!ok) return;
    }
    await run("draft", async () => {
      await api.draftSop(sopId, { purpose: facts.purpose, steps: stepLines(facts.steps), replace: hasBody || undefined });
      setFacts(null);
    });
  }

  async function archive() {
    const ok = await confirm({
      title: tr("Archive this procedure?"),
      body: tr("It is no longer in force, and stays in the register marked Archived. You can bring it back at any time."),
      confirmLabel: tr("Archive"),
      cancelLabel: tr("Keep It Active"),
    });
    if (ok) await run("archive", async () => void (await api.archiveSop(sopId)));
  }

  return (
    <Modal
      open
      onClose={() => void leaveText(onClose)}
      size="xl"
      title={sop.title || tr("Procedure")}
      description={[
        sop.doc_number,
        sop.category,
        tv("Version {{n}}", { n: num(sop.version_no) }),
        sop.scope === "DEPARTMENT" && sop.department ? sop.department : sop.scope && tr(SCOPE_LABEL[sop.scope]),
        sop.owner_role,
        sop.effective_on && tv("In force from {{date}}", { date: dateFmt(sop.effective_on) }),
      ]
        .filter(Boolean)
        .join(" · ")}
      headerRight={
        <div className="flex items-center gap-2">
          {!active && <Pill tone="mute">{tr("Archived")}</Pill>}
          {sop.signed && <Pill tone="ok">{tr("Signed")}</Pill>}
          {hasBody && (
            <Pill tone={sop.ai_generated ? "blue" : "mute"}>
              {sop.ai_generated ? tr("Drafted by Praxis AI") : tr("Written by Hand")}
            </Pill>
          )}
        </div>
      }
    >
      {confirmDialog}
      {details && (
        <SopDetailsForm
          sop={sop}
          onClose={() => setDetails(false)}
          onSaved={() => {
            setDetails(false);
            void q.reload();
          }}
        />
      )}
      {versioning && (
        <NewVersionForm
          sop={sop}
          onClose={() => setVersioning(false)}
          onStarted={(id) => {
            setVersioning(false);
            readVersion(id);
          }}
        />
      )}
      <div className="space-y-4">
        {error && <ErrorState message={error} />}
        {note && <Callout tone="ok">{note}</Callout>}
        {!draft && versions.length > 1 && (
          <div className="chips" role="group" aria-label={tr("Versions")}>
            {versions.map((v) => (
              <button
                key={v.sop_document_id}
                type="button"
                className={`chip ${v.sop_document_id === sop.sop_document_id ? "on" : ""}`}
                aria-pressed={v.sop_document_id === sop.sop_document_id}
                onClick={() => readVersion(v.sop_document_id)}
              >
                {tv("Version {{n}}", { n: num(v.version_no) })}
                {v.is_active && ` · ${tr("In Force")}`}
              </button>
            ))}
          </div>
        )}
        {sop.pdf_is_stale && !draft && (
          <Callout
            tone="warn"
            title={tr("The filed PDF is out of date")}
            action={
              can("approve") ? (
                <Button
                  size="sm"
                  variant="outline"
                  loading={busy === "render"}
                  onClick={() =>
                    void run("render", async () => {
                      await api.renderSopPdf(sopId);
                      setNote(tr("The PDF is up to date again."));
                    })
                  }
                >
                  {tr("Make It Again")}
                </Button>
              ) : undefined
            }
          >
            {tr("The procedure changed after it was made.")}
          </Callout>
        )}

        {draft ? (
          <div className="space-y-3">
            <FormattedText
              initialMd={draft.from}
              onChange={(md) => setDraft((d) => (d ? { ...d, md } : d))}
              ariaLabel={tr("Procedure text")}
              placeholder={tr("Write the procedure here.")}
              className="h-[52vh]"
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => void leaveText(() => setDraft(null))} disabled={busy === "save"}>
                {tr("Cancel")}
              </Button>
              <Button
                loading={busy === "save"}
                onClick={() =>
                  void run("save", async () => {
                    // Unchanged is unchanged: opening and saving is not an edit.
                    if (draft.md !== draft.from) await api.updateSop(sopId, { body_md: draft.md });
                    setDraft(null);
                  })
                }
              >
                {tr("Save Text")}
              </Button>
            </div>
          </div>
        ) : hasBody ? (
          <div className="max-h-[56vh] overflow-y-auto rounded-lg border bg-muted/20 p-5">
            {/* The professional document, rendered. This IS the procedure. */}
            <Markdown text={sop.body_md || ""} />
          </div>
        ) : (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center">
            <div className="flex items-center justify-center gap-1.5">
              <p className="text-sm text-foreground">{tr("No document yet.")}</p>
              {canWrite && (
                <InfoHint label={tr("About writing the document")}>
                  {tr("Give the purpose and the steps the company already knows, and Praxis AI writes the document around them. Or type the text yourself with Write Text.")}
                </InfoHint>
              )}
            </div>
            {canWrite && (
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <Button size="sm" variant="outline" onClick={() => setDraft({ from: "", md: "" })}>
                  {tr("Write Text")}
                </Button>
                {!facts && (
                  <Button size="sm" onClick={() => setFacts({ purpose: sop.summary || "", steps: "" })}>
                    {tr("Draft with AI")}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {/* The company's own words, and only ever its own. */}
        {facts && !draft && (
          <div className="space-y-3 rounded-lg border p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <p className="micro">{tr("What Praxis AI Is Allowed to Use")}</p>
                <InfoHint label={tr("About what the AI may use")}>
                  {tr("The document says only what is written here and in the text you already have. Where something is missing it says so, and never adds a rule the company did not agree.")}
                </InfoHint>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setFacts(null)}>
                {tr("Close")}
              </Button>
            </div>
            <DraftFactsFields f={facts} set={(k, v) => setFacts((s) => (s ? { ...s, [k]: v } : s))} />
            <div className="flex justify-end">
              <Button loading={busy === "draft"} onClick={() => void redraft()}>
                {hasBody ? tr("Redraft with AI") : tr("Draft with AI")}
              </Button>
            </div>
          </div>
        )}

        {!draft && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
            {active && can("delete") && (
              <Button variant="ghost" className="sm:mr-auto" loading={busy === "archive"} onClick={() => void archive()}>
                {tr("Archive")}
              </Button>
            )}
            {!active && can("edit") && (
              <Button
                variant="outline"
                loading={busy === "restore"}
                onClick={() => void run("restore", async () => void (await api.updateSop(sopId, { is_active: true })))}
              >
                {tr("Restore")}
              </Button>
            )}
            {canWrite && (
              <Button variant="outline" onClick={() => setDetails(true)}>
                {tr("Edit Details")}
              </Button>
            )}
            {hasBody && canReword && (
              <Button variant="outline" onClick={() => setDraft({ from: sop.body_md || "", md: sop.body_md || "" })}>
                {tr("Edit Text")}
              </Button>
            )}
            {hasBody && canReword && !facts && (
              <Button variant="outline" onClick={() => setFacts({ purpose: sop.summary || "", steps: "" })}>
                {tr("Redraft with AI")}
              </Button>
            )}
            {hasBody && canWrite && (
              <Button variant="outline" onClick={() => setVersioning(true)}>
                {tr("New Version")}
              </Button>
            )}
            {hasBody && !sop.pdf_vault_id && can("approve") && (
              <Button
                variant="outline"
                loading={busy === "render"}
                onClick={() =>
                  void run("render", async () => {
                    await api.renderSopPdf(sopId);
                    setNote(tr("The PDF is made and filed. Open it with View PDF."));
                  })
                }
              >
                {tr("Make PDF")}
              </Button>
            )}
            {sop.pdf_vault_id && (
              <DocButton
                docType="SOP_DOCUMENT"
                id={sopId}
                title={sop.title || tr("Procedure")}
                label={tr("View PDF")}
              />
            )}
            <Button variant="outline" onClick={onClose}>
              {tr("Close")}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* Procedures — the versioned SOP document register (with category filter). */
function ProceduresView() {
  /* A page at a time, searched and filtered by category on the server: the
     register was the first fifty procedures, silently, and the figures and the
     category chips were counted from them. They come from `/sops/summary` now. */
  // A new procedure is POST /sops, `create` on MOD-16.
  const can = useCan("MOD-16");
  const [creating, setCreating] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [cat, setCat] = React.useState("ALL");
  const [term, setTerm] = React.useState("");
  const [page, setPage] = React.useState(0);
  const search = useDebounced(term.trim(), 300);
  React.useEffect(() => setPage(0), [search, cat]);
  const paged = useListPaged<api.SopDocument>("/sops", {
    page,
    pageSize: PAGE_SIZE,
    q: search,
    category: cat === "ALL" ? undefined : cat,
  });
  const { rows, error, loading } = paged;
  const summary = useResource(() => api.sopSummary(), []);
  const reload = React.useCallback(() => {
    paged.reload();
    summary.reload();
  }, [paged, summary]);
  const total = summary.data?.total ?? 0;
  const activeCount = summary.data?.active ?? 0;
  const categories = summary.data?.categories ?? [];
  const filtered = rows || [];
  const cols: Column<api.SopDocument>[] = [
    {
      key: "doc_number",
      label: tr("Number"),
      render: (r) => <span className="num text-muted-foreground">{r.doc_number || ""}</span>,
    },
    {
      key: "title",
      label: tr("Title"),
      render: (r) => (
        <span className="font-medium text-foreground">{r.title || ""}</span>
      ),
    },
    {
      key: "category",
      label: tr("Category"),
      render: (r) => (
        <span className="text-muted-foreground">{r.category || ""}</span>
      ),
    },
    {
      key: "version_no",
      label: tr("Version"),
      className: "num text-right",
      render: (r) => num(r.version_no),
    },
    {
      key: "document",
      label: tr("Document"),
      // The row says whether the professional document exists yet — the one
      // thing a title row could never tell you (10708).
      render: (r) =>
        r.body_md ? (
          <Pill tone={r.ai_generated ? "blue" : "mute"}>
            {r.ai_generated ? tr("Drafted by Praxis AI") : tr("Written")}
          </Pill>
        ) : (
          <span className="text-xs text-muted-foreground">{tr("Not written yet")}</span>
        ),
    },
    {
      key: "is_active",
      label: tr("Status"),
      render: (r) => <ActivePill active={r.is_active !== false} />,
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end">
          {/* Opening the list row reads the AI-generated document itself. */}
          <Button size="sm" variant="ghost" onClick={() => setOpenId(r.sop_document_id)}>
            {tr("Open")}
          </Button>
        </div>
      ),
    },
  ];
  return (
    <>
      <KpiRow>
        <KpiTile label={tr("Procedures")} value={num(total)} />
        <KpiTile
          label={tr("Active")}
          value={num(activeCount)}
          hint={tv("{{n}} archived", { n: num(total - activeCount) })}
        />
        <KpiTile
          label={tr("Written")}
          value={num(summary.data?.drafted ?? 0)}
        />
        <KpiTile label={tr("Categories")} value={num(categories.length)} />
      </KpiRow>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        {categories.length > 1 ? (
          <div className="chips">
            {["ALL", ...categories].map((c) => (
              <button
                key={c}
                onClick={() => setCat(c)}
                className={`chip ${cat === c ? "on" : ""}`}
              >
                {c === "ALL" ? tr("All") : c}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        {can("create") && <Button onClick={() => setCreating(true)}>{tr("New Procedure")}</Button>}
      </div>
      <div className="mb-3">
        <Input
          className="max-w-xs"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tr("Search procedures")}
          aria-label={tr("Search procedures")}
        />
      </div>
      <DataList
        columns={cols}
        rows={loading ? null : filtered}
        error={error}
        loading={loading}
        rowKey={(r) => r.sop_document_id}
        // The whole row opens the document — the register's reason to exist.
        onRowClick={(r) => setOpenId(r.sop_document_id)}
        empty={{
          title: search || cat !== "ALL" ? tr("No procedure matches that") : tr("No procedures yet"),
          hint: search || cat !== "ALL" ? tr("Try a word from the title or another category.") : tr("Add your first procedure."),
        }}
      />
      <Pagination page={paged.page} pageSize={paged.pageSize} total={paged.total} onPageChange={setPage} />
      {creating && (
        <SopForm
          onClose={() => setCreating(false)}
          onSaved={(sop) => {
            reload();
            // Straight from the form into the document the AI just wrote.
            setOpenId(sop.sop_document_id);
          }}
        />
      )}
      {openId && (
        <SopDocumentModal
          sopId={openId}
          onClose={() => {
            setOpenId(null);
            reload();
          }}
        />
      )}
    </>
  );
}

/* Onboarding lives in ./onboarding (0703) — checklists gained templates,
 * due dates, owners and a completion guard, which is more than fits beside the
 * SOP documents it used to share a file with. */

/** The three SOP views of Training & SOPs. The view comes from the URL
 *  (`?view=`, section-views.tsx): until 4 Dec 2026 this page kept it in local
 *  state behind chips, so nothing on it could be linked to. The header names
 *  the tab, as the ribbon does (UX-01); the view switch under it names the
 *  view, so the title no longer repeats it. */
export function SopsPage({ view }: { view: Exclude<TrainingView, "trainings"> }) {
  return (
    <section className={shell}>
      <PageHeader
        eyebrow={eyebrow}
        title={tr("Training & SOPs")}
        description={tr("Standard operating procedures, onboarding checklists for new hires, and the house rules the system enforces.")}
      />
      <HubTabs />{" "}
      <TrainingViews />
      {view === "procedures" ? (
        <ProceduresView />
      ) : view === "onboarding" ? (
        <OnboardingView />
      ) : (
        /* The clauses the system enforces. Beside the documents rather than in
           attendance settings, because a lateness deduction IS a clause; see
           house-rules.tsx. */
        <HouseRulesView />
      )}
    </section>
  );
}

/* ── Talent pool — candidate reference list ── */
