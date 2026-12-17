/**
 * HR — standard operating procedures, and the onboarding checklists that run
 * against them.
 *
 * ── WHAT AN SOP IS NOW (0704 / 10708) ─────────────────────────────────────
 *
 * A procedure is a DOCUMENT, not a title row. The "New SOP" form collects the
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
import { tr } from "@/lib/i18n";

import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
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
import { dateFmt } from "@/lib/format";
import { num } from "@/lib/format";
import { shell } from "./shared";
import { aiVendorLabel } from "@/lib/ai-vendor";
import { DepartmentSelect, type DepartmentValue } from "@/components/department-select";
import { JobTitleSelect } from "@/components/job-title-select";
import { type TrainingView } from "./section-views";
import { TrainingViews } from "./section-view-switch";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";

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
          className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm font-mono"
          rows={5}
          value={f.steps}
          onChange={(e) => set("steps", e.target.value)}
          placeholder={"1. Receive the manifest from the shipping line\n2. Photograph all six faces of each container\n3. Weigh at the gate and compare with the manifest"}
        />
      </Field>
    </>
  );
}

/* ── New SOP: the facts, then the AI writes the document ────────────────── */

function SopForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (sop: api.SopDocument) => void;
}) {
  const [f, setF] = React.useState({
    title: "",
    category: "",
    version_no: "1",
    scope: "COMPANY",
    owner_role: "",
    effective_on: "",
    purpose: "",
    steps: "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  // Picked from the organigramme, like the employee and vacancy forms (4 Dec
  // 2026): a typed "Warehouse" and "warehouse " were two departments.
  const [dept, setDept] = React.useState<DepartmentValue>({ scope_id: null, department: null });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  /** Create, then — when the company's own words were given — draft the
   *  document with AI. Two calls, one button press: the record exists either
   *  way, so a model outage never loses the procedure. */
  async function submit(e: React.FormEvent, withDraft: boolean) {
    e.preventDefault();
    setBusy(withDraft ? "draft" : "save");
    setError(null);
    try {
      const created = await api.createSop({
        title: f.title,
        category: f.category || undefined,
        version_no: f.version_no === "" ? undefined : Number(f.version_no),
        scope: f.scope as "COMPANY" | "DEPARTMENT" | "OPERATIONS",
        department: f.scope === "DEPARTMENT" ? dept.department?.trim() || undefined : undefined,
        owner_role: f.owner_role.trim() || undefined,
        effective_on: f.effective_on || undefined,
        summary: f.purpose || undefined,
      });
      if (withDraft && (f.purpose.trim() || f.steps.trim())) {
        const drafted = await api.draftSop(created.sop_document_id, {
          purpose: f.purpose,
          steps: f.steps
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
        });
        onSaved(drafted);
      } else {
        onSaved(created);
      }
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  const haveWords = f.purpose.trim().length > 0 || f.steps.trim().length > 0;
  // "One department" with no department is a procedure addressed to nobody.
  const needsDept = f.scope === "DEPARTMENT" && !dept.department?.trim();

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={tr("New SOP")}
      description={tr("State the facts the company knows. The AI writes the professional document around them and never invents policy.")}
    >
      <form className="space-y-4" onSubmit={(e) => submit(e, true)}>
        <Field label={tr("Title")} required>
          <Input
            value={f.title}
            onChange={(e) => set("title", e.target.value)}
            placeholder={tr("Container receiving procedure")}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Category")} about={tr("Keeps the register filterable.")}>
            <Input
              value={f.category}
              onChange={(e) => set("category", e.target.value)}
              placeholder={tr("Warehouse operations")}
            />
          </Field>
          <Field label={tr("Version")}>
            <Input
              type="number"
              className="num text-right"
              value={f.version_no}
              onChange={(e) => set("version_no", e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Applies To")}
            about={tr("Who the document speaks to. Getting this wrong is how a procedure ends up addressed to nobody.")}
          >
            <Select value={f.scope} onChange={(e) => set("scope", e.target.value)}>
              <option value="COMPANY">{tr("All staff")}</option>
              <option value="DEPARTMENT">{tr("One department")}</option>
              <option value="OPERATIONS">{tr("Whoever performs the task")}</option>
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
        <div className="grid gap-4 sm:grid-cols-2">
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
          <Field label={tr("Effective From")}>
            <DateField
              value={f.effective_on}
              onChange={(iso) => set("effective_on", iso)}
            />
          </Field>
        </div>

        <DraftFactsFields
          f={f}
          set={(k, v) => set(k, v)}
        />

        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={!!busy}>
            {tr("Cancel")}
          </Button>
          <Button
            type="button"
            variant="outline"
            loading={busy === "save"}
            disabled={!f.title || needsDept || !!busy}
            onClick={(e) => submit(e, false)}
          >
            {tr("Save Skeleton")}
          </Button>
          <Button
            type="submit"
            loading={busy === "draft"}
            disabled={!f.title || needsDept || !!busy}
          >
            {haveWords ? "Save & Draft with AI" : tr("Save & Open")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── The document itself ────────────────────────────────────────────────── */

function SopDocumentModal({
  sopId,
  onClose,
}: {
  sopId: string;
  onClose: () => void;
}) {
  const q = useResource(() => api.getSop(sopId), [sopId]);
  // On MOD-16: the text and the AI draft are `edit` (PATCH /sops/:id, POST
  // /sops/:id/draft); rendering the PDF is `approve` (POST /sops/:id/render).
  const can = useCan("MOD-16");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [body, setBody] = React.useState("");
  const [facts, setFacts] = React.useState({ purpose: "", steps: "" });
  const [factsOpen, setFactsOpen] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);

  const sop = q.data;

  // Seed the edit box and the drafting facts once the row has loaded, without
  // clobbering anything typed since.
  React.useEffect(() => {
    if (!sop) return;
    setBody((b) => b || sop.body_md || "");
    setFacts((prev) => ({
      purpose: prev.purpose || sop.summary || "",
      steps: prev.steps,
    }));
  }, [sop]);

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

  if (q.loading) return (
    <Modal open onClose={onClose} title={tr("Procedure")}>
      <p className="py-8 text-center micro">{tr("Loading…")}</p>
    </Modal>
  );
  if (q.error || !sop) return (
    <Modal open onClose={onClose} title={tr("Procedure")}>
      <ErrorState message={q.error || tr("Not found")} />
    </Modal>
  );

  const hasBody = !!(sop.body_md && sop.body_md.trim());

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={sop.title || tr("Procedure")}
      description={[
        sop.category,
        `v${num(sop.version_no)}`,
        sop.scope && SCOPE_LABEL[sop.scope],
        sop.owner_role,
        sop.effective_on && `effective ${dateFmt(sop.effective_on)}`,
      ]
        .filter(Boolean)
        .join(" · ")}
      headerRight={
        <div className="flex items-center gap-2">
          {sop.is_active === false && <Pill tone="mute">{tr("Archived")}</Pill>}
          {hasBody && (
            <Pill tone={sop.ai_generated ? "blue" : "mute"}>
              {sop.ai_generated ? `Drafted by ${aiVendorLabel(sop.ai_model)}` : tr("Skeleton: written by hand or from the template")}
            </Pill>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {error && <ErrorState message={error} />}
        {note && (
          <p className="rounded-lg border border-[rgb(var(--ok))/40] bg-[rgb(var(--ok)/0.08)] px-3 py-2 text-sm">
            {note}
          </p>
        )}

        {editing ? (
          <div className="space-y-2">
            <label className="micro" htmlFor="sop-body">
              {tr("Document Text (Markdown)")}
            </label>
            <textarea
              id="sop-body"
              className="h-[52vh] w-full resize-y rounded-lg border bg-background px-3 py-2 font-mono text-sm leading-relaxed"
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setEditing(false)}>
                {tr("Cancel")}
              </Button>
              <Button
                loading={busy === "save"}
                onClick={() =>
                  run("save", async () => {
                    await api.updateSop(sopId, { body_md: body });
                    setEditing(false);
                  })
                }
              >
                {tr("Save Text")}
              </Button>
            </div>
          </div>
        ) : hasBody ? (
          <div className="max-h-[56vh] overflow-y-auto rounded-lg border bg-muted/20 p-5">
            {/* The professional document, rendered. This IS the SOP. */}
            <Markdown text={sop.body_md || ""} />
          </div>
        ) : (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center">
            <div className="flex items-center justify-center gap-1.5">
              <p className="text-sm text-foreground">{tr("No document yet.")}</p>
              {can("edit") && (
                <InfoHint label={tr("About writing the document")}>
                  {tr("State the purpose and the steps the company already knows, and the AI writes the professional document around them. Or paste the text you have with Write Text.")}
                </InfoHint>
              )}
            </div>
            {can("edit") && (
              <>
                <div className="mt-3 flex justify-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                    {tr("Write Text")}
                  </Button>
                  <Button size="sm" onClick={() => setFactsOpen(true)}>
                    {tr("Draft with AI")}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {/* The drafting input — the company's own words, only ever its own. */}
        {factsOpen && (
          <div className="space-y-3 rounded-lg border p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <p className="micro">{tr("What the AI Is Allowed to Use")}</p>
                <InfoHint label={tr("About the drafting input")}>
                  The document states only what is written here. Thin material
                  gets a &ldquo;To be completed:&rdquo; line, never a clause the
                  company didn&apos;t agree.
                </InfoHint>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setFactsOpen(false)}>
                {tr("Close")}
              </Button>
            </div>
            <DraftFactsFields f={facts} set={(k, v) => setFacts((s) => ({ ...s, [k]: v }))} />
            <div className="flex justify-end">
              <Button
                loading={busy === "draft"}
                onClick={() =>
                  run("draft", async () => {
                    await api.draftSop(sopId, {
                      purpose: facts.purpose,
                      steps: facts.steps
                        .split("\n")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    });
                    setFactsOpen(false);
                  })
                }
              >
                {hasBody ? "Re-draft with AI" : "Draft with AI"}
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          {hasBody && !editing && can("edit") && (
            <Button variant="outline" onClick={() => setEditing(true)}>
              {tr("Edit Text")}
            </Button>
          )}
          {hasBody && !editing && can("edit") && (
            <Button
              variant="outline"
              loading={busy === "facts"}
              onClick={() => setFactsOpen((v) => !v)}
            >
              {tr("Drafting Input")}
            </Button>
          )}
          {hasBody && !sop.pdf_vault_id && can("approve") && (
            <Button
              variant="outline"
              loading={busy === "render"}
              onClick={() =>
                run("render", async () => {
                  await api.renderSopPdf(sopId);
                  setNote("PDF rendered and filed. Use “View PDF” to print it.");
                })
              }
            >
              {tr("Render PDF")}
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
            {r.ai_generated ? `AI · ${aiVendorLabel(r.ai_model)}` : tr("Written")}
          </Pill>
        ) : (
          <span className="text-xs text-muted-foreground">{tr("Skeleton: not drafted yet")}</span>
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
            {tr("Read")}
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
          hint={`${total - activeCount} archived`}
        />
        <KpiTile
          label={tr("Drafted")}
          value={num(summary.data?.drafted ?? 0)}
          hint={tr("Have a document in them")}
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
        {can("create") && <Button onClick={() => setCreating(true)}>{tr("New SOP")}</Button>}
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
          title: search || cat !== "ALL" ? "No SOP matches that" : "No SOPs",
          hint: search || cat !== "ALL" ? "Try a word from the title or another category." : "Add your first procedure document.",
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
