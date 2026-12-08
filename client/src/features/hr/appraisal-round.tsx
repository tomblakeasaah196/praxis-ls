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
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { Checkbox, RadioGroup } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { ErrorState, EmptyState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { EmployeePicker } from "@/components/employee-picker";
import { useResource, errMsg } from "@/lib/use-resource";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";
import { SOURCE_LABEL, SOURCES } from "./appraisal-sources";

/* ── Starting a round ────────────────────────────────────────────────────── */

type Mode = "all" | "departments" | "people";

export function NewRoundDialog({ onClose, onStarted }: { onClose: () => void; onStarted: () => void }) {
  const [name, setName] = React.useState("");
  const [starts, setStarts] = React.useState("");
  const [ends, setEnds] = React.useState("");
  const [mode, setMode] = React.useState<Mode>("all");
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
    setBusy(true);
    setError(null);
    try {
      const scope: api.RoundScope =
        mode === "departments"
          ? { mode, departments }
          : mode === "people"
            ? { mode, employee_ids: people.map((p) => p.id) }
            : { mode };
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
    const missing = done.without_targets;
    return (
      <Modal open onClose={onClose} title={tr("Round Started")}>
        <div className="space-y-3">
          <Callout tone="ok" title={done.cycle.name}>
            {done.with_targets === 1
              ? tr("1 person can now rate themselves.")
              : tv("{{n}} people can now rate themselves.", { n: done.with_targets })}
          </Callout>
          {missing.length > 0 && (
            <Callout tone="warn" title={tr("No template for some people")}>
              {missing
                .slice(0, 8)
                .map((m) => m.full_name)
                .join(", ")}
              {missing.length > 8 ? `, +${missing.length - 8}` : ""}
              {". "}
              {tr("Add a default template, or add their targets from the round.")}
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
      description={tr(
        "Each person's targets are copied from the template for their job title, then everyone is told to rate themselves.",
      )}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Round Name")} required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="H1 2026 Review" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Period Starts")} required>
            <DateField value={starts} onChange={setStarts} />
          </Field>
          <Field label={tr("Period Ends")} required>
            <DateField value={ends} onChange={setEnds} min={starts || undefined} />
          </Field>
        </div>

        <Field label={tr("Who Is In It")} required>
          <RadioGroup
            aria-label={tr("Who Is In It")}
            layout="inline"
            value={mode}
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
            {tr("Start Round")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── Templates ───────────────────────────────────────────────────────────── */

type Line = { metric: string; target: string; weight: string; source: string; scale?: number };
const blank = (): Line => ({ metric: "", target: "", weight: "", source: "" });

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
  const [lines, setLines] = React.useState<Line[]>(
    template?.lines?.length
      ? template.lines.map((l) => ({
          metric: l.metric,
          target: l.target_value == null ? "" : String(l.target_value),
          weight: l.weight == null ? "" : String(l.weight),
          source: l.auto_source || "",
          scale: l.scale_max == null ? undefined : Number(l.scale_max),
        }))
      : [blank()],
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const set = (i: number, patch: Partial<Line>) => setLines((cur) => cur.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const kept = lines.filter((l) => l.metric.trim());
  const total = kept.reduce((n, l) => n + (Number(l.weight) || 0), 0);
  const ready = name.trim() !== "" && (isDefault || title.trim() !== "") && kept.length > 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body: api.KpiTemplateInput = {
      name: name.trim(),
      job_title: isDefault ? null : title.trim(),
      is_default: isDefault,
      lines: kept.map((l) => ({
        metric: l.metric.trim(),
        target_value: l.target === "" ? null : Number(l.target),
        weight: l.weight === "" ? null : Number(l.weight),
        auto_source: (l.source || null) as api.KpiSource | null,
        ...(l.scale ? { scale_max: l.scale } : {}),
      })),
    };
    try {
      if (template) await api.updateKpiTemplate(template.kpi_template_id, body);
      else await api.createKpiTemplate(body);
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={template ? tr("Edit Template") : tr("New Template")}>
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Template Name")} required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Drivers" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Job Title")} required={!isDefault}>
            <Input
              value={isDefault ? "" : title}
              disabled={isDefault}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Driver"
            />
          </Field>
          <div className="flex items-end pb-2">
            <Checkbox
              label={tr("Default for everyone else")}
              checked={isDefault}
              onCheckedChange={setIsDefault}
              about={tr("Used for anyone whose job title has no template of its own.")}
            />
          </div>
        </div>

        <div className="space-y-2">
          <p className="micro">{tr("KPIs")}</p>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_5rem_4.5rem_minmax(0,9rem)_auto] items-center gap-2">
              <Input
                aria-label={`${tr("KPI")} ${i + 1}`}
                value={l.metric}
                onChange={(e) => set(i, { metric: e.target.value })}
                placeholder={tr("Metric")}
              />
              <Input
                aria-label={tr("Target")}
                type="number"
                className="num text-right"
                value={l.target}
                onChange={(e) => set(i, { target: e.target.value })}
                placeholder={tr("Target")}
              />
              <Input
                aria-label={tr("Weight")}
                type="number"
                min="0"
                max="100"
                className="num text-right"
                value={l.weight}
                onChange={(e) => set(i, { weight: e.target.value })}
                placeholder="%"
              />
              <Select
                aria-label={tr("Scored From")}
                value={l.source}
                onChange={(e) => set(i, { source: e.target.value })}
              >
                <option value="">{tr("Set by hand")}</option>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {tr(SOURCE_LABEL[s])}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                className="px-1 text-muted-foreground hover:text-foreground"
                aria-label={`${tr("Remove")} ${tr("KPI")} ${i + 1}`}
                onClick={() => setLines((cur) => (cur.length === 1 ? [blank()] : cur.filter((_, j) => j !== i)))}
              >
                ✕
              </button>
            </div>
          ))}
          <div className="flex items-center justify-between">
            <Button type="button" size="sm" variant="outline" onClick={() => setLines((cur) => [...cur, blank()])}>
              {tr("Add KPI")}
            </Button>
            {kept.length > 0 && total !== 100 && (
              <span className="text-xs text-[rgb(var(--warn))]">
                {tv("Weights total {{n}}%, not 100%", { n: total })}
              </span>
            )}
          </div>
        </div>

        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!ready || busy}>
            {tr("Save Template")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function TemplatesDialog({ onClose }: { onClose: () => void }) {
  const list = useResource(() => api.kpiTemplates(), []);
  // Templates are written under `edit` on appraisals (MOD-13), all three routes.
  const can = useCan("MOD-13");
  const [editing, setEditing] = React.useState<api.KpiTemplate | "new" | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const [error, setError] = React.useState<string | null>(null);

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
      list.reload();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  const rows = list.data || [];
  return (
    <Modal
      open
      onClose={onClose}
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
                    <span className="text-sm font-semibold text-foreground">{t.name}</span>
                    {t.is_default ? <Pill tone="blue">{tr("Default")}</Pill> : <Pill tone="mute">{t.job_title}</Pill>}
                  </div>
                  <p className="text-xs text-muted-foreground">{t.lines.map((l) => l.metric).join(", ") || "—"}</p>
                </div>
                {can("edit") && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditing(t)}>
                      {tr("Edit")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void remove(t)}>
                      {tr("Delete")}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {error && <ErrorState message={error} />}
      </div>
      {editing && (
        <TemplateForm
          template={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={list.reload}
        />
      )}
    </Modal>
  );
}
