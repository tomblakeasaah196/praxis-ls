/**
 * Starting an appraisal round, and the KPI templates that fill it.
 *
 * Until now nothing in the product could create a round or a KPI target, so a
 * new tenant saw an empty list with no way in. The flow here is deliberately
 * short (owner, 5 Dec 2026): pick a name, the period and who is in it; each
 * person's targets are copied from the template for their job title (or the
 * default), and each person is told to rate themselves.
 *
 * Changing a template later never touches a round already started: the round
 * holds its own copies, so what an employee was told their targets were stays
 * what they were.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { kpiName } from "./kpi-names";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { Checkbox, RadioGroup } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { ErrorState, EmptyState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { EmployeePicker } from "@/components/employee-picker";
import { JobTitleSelect } from "@/components/job-title-select";
import { useResource, errMsg } from "@/lib/use-resource";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";
import { blankLine, targetOf, toDraft, toInput, weightTotal, type LineDraft } from "./appraisal-sources";
import { KpiLineRow } from "./appraisal-kpi-line";

/** Where a template came from, in words. */
const ORIGIN_LABEL: Record<string, string> = {
  library: "From the Role Library",
  ai: "Drafted by AI",
  seed: "Built In",
};

/* ── Starting a round ────────────────────────────────────────────────────── */

type Mode = "all" | "departments" | "people";

export function NewRoundDialog({ onClose, onStarted }: { onClose: () => void; onStarted: () => void }) {
  const [name, setName] = React.useState("");
  const [starts, setStarts] = React.useState("");
  const [ends, setEnds] = React.useState("");
  // Nobody is chosen for HR: the round tells everyone in it at once (PAY-46).
  const [mode, setMode] = React.useState<Mode | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const [departments, setDepartments] = React.useState<string[]>([]);
  const [people, setPeople] = React.useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<api.StartedRound | null>(null);
  const deptList = useResource(() => api.roundDepartments(), []);

  const ready =
    name.trim() !== "" &&
    starts !== "" &&
    ends !== "" &&
    (mode === "all" || (mode === "departments" && departments.length > 0) || (mode === "people" && people.length > 0));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!mode) return;
    setBusy(true);
    setError(null);
    try {
      const scope: api.RoundScope =
        mode === "departments"
          ? { mode, departments }
          : mode === "people"
            ? { mode, employee_ids: people.map((p) => p.id) }
            : { mode };
      const reach = await api.roundReach(scope);
      const without = reach.people - reach.told;
      // Nobody in scope is the server's refusal to give, not a question to ask.
      const ok = !reach.people || await confirm({
        title: reach.told === 1 ? tr("1 person will be told. Start?") : tv("{{n}} people will be told. Start?", { n: reach.told }),
        body: [
          tr("Each one is asked to rate themselves now."),
          without === 1 ? tr("1 person in it has no Praxis account and will not be told.") : "",
          without > 1 ? tv("{{n}} people in it have no Praxis account and will not be told.", { n: without }) : "",
        ]
          .filter(Boolean)
          .join(" "),
        confirmLabel: tr("Start Round"),
      });
      if (!ok) return;
      const out = await api.startAppraisalRound({ name: name.trim(), starts_on: starts, ends_on: ends, scope });
      setDone(out);
      onStarted();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const added = done.roles_added || [];
    const byDefault = done.by_default || [];
    return (
      <Modal open onClose={onClose} title={tr("Round Started")}>
        <div className="space-y-3">
          <Callout tone="ok" title={done.cycle.name}>
            {done.with_targets === 1
              ? tr("1 person can now rate themselves.")
              : tv("{{n}} people can now rate themselves.", { n: done.with_targets })}{" "}
            {done.notified != null && done.notified !== done.with_targets
              ? tv("{{n}} of them were told. The others have no Praxis account.", { n: done.notified })
              : null}
          </Callout>
          {added.length > 0 && (
            <Callout tone="info" title={tr("Templates added for new roles")}>
              {added.map((a) => a.job_title).join(", ")}
              {". "}
              {tr("Check them in KPI Templates. You can change anyone's KPIs while the round is open.")}
            </Callout>
          )}
          {byDefault.length > 0 && (
            <Callout tone="info" title={tr("On the company default")}>
              {byDefault
                .slice(0, 8)
                .map((m) => m.full_name)
                .join(", ")}
              {byDefault.length > 8 ? `, +${byDefault.length - 8}` : ""}
              {". "}
              {tr("They have no job title, or their role has no template.")}
            </Callout>
          )}
          <div className="flex justify-end pt-2">
            <Button onClick={onClose}>{tr("Done")}</Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Round")}
      description={tr("Everyone in it is told to rate themselves.")}
    >
      {confirmDialog}
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Round Name")} required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("H1 2026 Review")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Period Starts")} required>
            <DateField value={starts} onChange={setStarts} />
          </Field>
          <Field label={tr("Period Ends")} required>
            <DateField value={ends} onChange={setEnds} min={starts || undefined} />
          </Field>
        </div>

        <Field
          label={tr("Who Is In It")}
          required
          about={tr("Each person's targets are copied from the template for their job title. A role with no template gets one from the role library first.")}
          aboutLabel={tr("About who is in a round")}
        >
          <RadioGroup
            aria-label={tr("Who Is In It")}
            layout="inline"
            value={mode ?? ""}
            onValueChange={(v) => setMode(v as Mode)}
            options={[
              { value: "all", label: tr("Everyone") },
              { value: "departments", label: tr("Some Departments") },
              { value: "people", label: tr("Picked People") },
            ]}
          />
        </Field>

        {mode === "departments" && (
          <div className="flex flex-col gap-2">
            {(deptList.data || []).map((d) => (
              <Checkbox
                key={d.department}
                label={`${d.department} (${d.people})`}
                checked={departments.includes(d.department)}
                onCheckedChange={(on) =>
                  setDepartments((cur) => (on ? [...cur, d.department] : cur.filter((x) => x !== d.department)))
                }
              />
            ))}
            {!deptList.loading && !(deptList.data || []).length && (
              <p className="text-sm text-muted-foreground">{tr("No employee has a department yet.")}</p>
            )}
          </div>
        )}

        {mode === "people" && (
          <div className="space-y-2">
            <EmployeePicker
              id="round-people"
              label={tr("Add Person")}
              exclude={new Set(people.map((p) => p.id))}
              onPick={(emp) => setPeople((cur) => [...cur, { id: emp.employee_id, name: emp.full_name || emp.employee_id }])}
            />
            <div className="flex flex-wrap gap-2">
              {people.map((p) => (
                <Pill key={p.id} tone="blue">
                  {p.name}
                  <button
                    type="button"
                    className="ml-1 text-xs"
                    aria-label={`${tr("Remove")} ${p.name}`}
                    onClick={() => setPeople((cur) => cur.filter((x) => x.id !== p.id))}
                  >
                    ✕
                  </button>
                </Pill>
              ))}
            </div>
          </div>
        )}

        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!ready || busy}>
            {busy ? tr("Starting the round…") : tr("Start Round")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── Templates ───────────────────────────────────────────────────────────── */

function TemplateForm({
  template,
  onClose,
  onSaved,
}: {
  template: api.KpiTemplate | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = React.useState(template?.name || "");
  const [title, setTitle] = React.useState(template?.job_title || "");
  const [isDefault, setIsDefault] = React.useState(Boolean(template?.is_default));
  const [lines, setLines] = React.useState<LineDraft[]>(
    template?.lines?.length ? template.lines.map(toDraft) : [blankLine()],
  );
  // Set when the lines came from Draft with AI, until HR saves or starts over.
  const [origin, setOrigin] = React.useState<api.KpiTemplateDraft["origin"] | null>(null);
  const [busy, setBusy] = React.useState<"save" | "draft" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  const set = (i: number, patch: Partial<LineDraft>) =>
    setLines((cur) => cur.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const kept = lines.filter((l) => l.metric.trim());
  const total = weightTotal(lines);
  const ready = name.trim() !== "" && (isDefault || title.trim() !== "") && kept.length > 0 && total === 100;
  // The company default stays the default: it is what stops a round skipping anyone.
  const lockedDefault = Boolean(template?.is_default);

  async function draft() {
    if (kept.length) {
      const ok = await confirm({
        title: tr("Replace these KPIs with a draft?"),
        body: tr("The KPIs typed here are replaced. Nothing is saved until you press Save Template."),
        confirmLabel: tr("Draft with AI"),
      });
      if (!ok) return;
    }
    setBusy("draft");
    setError(null);
    try {
      const out = await api.draftKpiTemplate(title.trim());
      setLines(out.lines.length ? out.lines.map(toDraft) : [blankLine()]);
      if (!name.trim()) setName(out.name);
      setOrigin(out.origin);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setError(null);
    const body: api.KpiTemplateInput = {
      name: name.trim(),
      job_title: isDefault ? null : title.trim(),
      is_default: isDefault,
      ...(origin ? { origin } : {}),
      lines: kept.map(toInput),
    };
    try {
      if (template) await api.updateKpiTemplate(template.kpi_template_id, body);
      else await api.createKpiTemplate(body);
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open onClose={onClose} size="xl" title={template ? tr("Edit Template") : tr("New Template")}>
      {confirmDialog}
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Job Title")} required={!isDefault}>
            {isDefault ? (
              <Input value="" disabled aria-label={tr("Job Title")} placeholder={tr("Everyone else")} />
            ) : (
              <JobTitleSelect id="kpi-template-title" value={title} onChange={setTitle} emptyLabel={tr("Choose a job title")} />
            )}
          </Field>
          <Field label={tr("Template Name")} required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Drivers")} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Checkbox
            label={tr("Default for everyone else")}
            checked={isDefault}
            disabled={lockedDefault}
            onCheckedChange={setIsDefault}
            about={tr("Used for anyone whose job title has no template of its own.")}
          />
          {!isDefault && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={busy === "draft"}
              disabled={title.trim() === "" || !!busy}
              onClick={() => void draft()}
            >
              {tr("Draft with AI")}
            </Button>
          )}
        </div>

        {origin && (
          <Callout tone="info" title={origin === "ai" ? tr("Drafted by AI") : tr("From the Role Library")}>
            {tr("Check each KPI and change what does not fit, then press Save Template. Nothing is saved until you do.")}
          </Callout>
        )}

        <div className="space-y-2">
          <p className="micro">{tr("KPIs")}</p>
          {lines.map((l, i) => (
            <KpiLineRow
              key={i}
              line={l}
              index={i}
              onChange={(patch) => set(i, patch)}
              onRemove={() => setLines((cur) => (cur.length === 1 ? [blankLine()] : cur.filter((_, j) => j !== i)))}
            />
          ))}
          <div className="flex items-center justify-between">
            <Button type="button" size="sm" variant="outline" onClick={() => setLines((cur) => [...cur, blankLine()])}>
              {tr("Add KPI")}
            </Button>
            {kept.length > 0 && (
              <span className={total === 100 ? "text-xs text-muted-foreground" : "text-xs text-[rgb(var(--warn))]"}>
                {total === 100 ? tr("Weights total 100%") : tv("Weights total {{n}}%, not 100%", { n: total })}
              </span>
            )}
          </div>
        </div>

        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={!!busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy === "save"} disabled={!ready || !!busy}>
            {tr("Save Template")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function TemplatesDialog({ onClose }: { onClose: () => void }) {
  const list = useResource(() => api.kpiTemplates(), []);
  const missing = useResource(() => api.kpiMissingRoles(), []);
  // Templates are written under `edit` on appraisals (MOD-13), all three routes.
  const can = useCan("MOD-13");
  const [editing, setEditing] = React.useState<api.KpiTemplate | "new" | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const [error, setError] = React.useState<string | null>(null);
  const [filling, setFilling] = React.useState(false);
  const [filled, setFilled] = React.useState<string | null>(null);

  const reload = () => {
    list.reload();
    missing.reload();
  };

  async function remove(t: api.KpiTemplate) {
    const ok = await confirm({
      title: tr("Delete this template?"),
      body: tr("Rounds already started keep their targets."),
      confirmLabel: tr("Delete Template"),
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    try {
      await api.deleteKpiTemplate(t.kpi_template_id);
      reload();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  async function fill() {
    setFilling(true);
    setError(null);
    setFilled(null);
    try {
      const out = await api.fillKpiRoles();
      setFilled(
        out.added.length
          ? tv("Added: {{roles}}.", { roles: out.added.map((a) => a.job_title).join(", ") })
          : tv("No template was added: the role library has none for {{roles}} and Praxis AI could not draft them. Add them with New Template.", {
              roles: (out.unfilled.length ? out.unfilled : roles).join(", "),
            }),
      );
      reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setFilling(false);
    }
  }

  const rows = list.data || [];
  const roles = missing.data || [];
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={tr("KPI Templates")}
      description={tr("A template is the set of KPIs a round gives everyone with that job title.")}
    >
      {confirmDialog}
      <div className="space-y-3">
        {can("edit") && (
          <div className="flex justify-end">
            <Button size="sm" onClick={() => setEditing("new")}>
              {tr("New Template")}
            </Button>
          </div>
        )}
        {roles.length > 0 && (
          <Callout
            tone="info"
            title={roles.length === 1 ? tr("1 role has no template") : tv("{{n}} roles have no template", { n: roles.length })}
          >
            {roles.join(", ")}
            {". "}
            {tr("Starting a round fills them from the role library.")}
            {can("edit") && (
              <span className="mt-2 block">
                <Button size="sm" variant="outline" loading={filling} disabled={filling} onClick={() => void fill()}>
                  {tr("Fill Now")}
                </Button>
              </span>
            )}
          </Callout>
        )}
        {filled && <Callout tone="ok">{filled}</Callout>}
        {list.error ? (
          <ErrorState message={list.error} />
        ) : !rows.length && !list.loading ? (
          <EmptyState title={tr("No templates yet")} />
        ) : (
          <div className="flex flex-col gap-2">
            {rows.map((t) => (
              <div key={t.kpi_template_id} className="lux-card flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">{t.name === "Company Default" ? trc("Company Default", "template") : t.name}</span>
                    {t.is_default ? <Pill tone="blue">{tr("Default")}</Pill> : <Pill tone="mute">{t.job_title}</Pill>}
                    {t.origin && ORIGIN_LABEL[t.origin] && <Pill tone="mute">{tr(ORIGIN_LABEL[t.origin])}</Pill>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t.lines
                      .map((l) => {
                        const target = l.kind === "text" ? null : targetOf(l);
                        return target ? `${kpiName(l.metric)} (${target})` : kpiName(l.metric);
                      })
                      .join(", ")}
                  </p>
                </div>
                {can("edit") && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditing(t)}>
                      {tr("Edit")}
                    </Button>
                    {!t.is_default && (
                      <Button size="sm" variant="outline" onClick={() => void remove(t)}>
                        {tr("Delete")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {error && <ErrorState message={error} />}
      </div>
      {editing && (
        <TemplateForm template={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={reload} />
      )}
    </Modal>
  );
}
