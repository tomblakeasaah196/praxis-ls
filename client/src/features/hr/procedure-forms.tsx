/**
 * The forms of a procedure: a new one, its details, its next version, and the
 * company's own words the AI draft is written from.
 */
import * as React from "react";
import { DepartmentSelect, type DepartmentValue } from "@/components/department-select";
import { JobTitleSelect } from "@/components/job-title-select";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { num, todayISO } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { SCOPE_LABEL, stepLines } from "./procedure-words";
import { useDepartmentByName } from "./use-department-by-name";

/* ── The drafting input, shared by the new-SOP form and the redraft ─────── */

/** The facts the model is ALLOWED to use. One line per step; the model
 *  orders and expands them rather than inventing a process it has never
 *  seen. */
export function DraftFactsFields({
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

/* ── New procedure: the facts, then the AI writes the document ──────────── */

export function SopForm({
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
    } catch (err) {
      setError(errMsg(err));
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
export function SopDetailsForm({ sop, onClose, onSaved }: { sop: api.SopDocument; onClose: () => void; onSaved: () => void }) {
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
export function NewVersionForm({ sop, onClose, onStarted }: { sop: api.SopDocument; onClose: () => void; onStarted: (id: string) => void }) {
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
