/**
 * Onboarding — checklists with dates and owners, and the templates they are
 * raised from (0703).
 *
 * ── WHAT THIS REPLACES ─────────────────────────────────────────────────────
 *
 * A list of strings and a tick box, retyped for every hire. Nothing could be
 * late, because nothing had a date. Nothing had an owner, so every item read as
 * the HR administrator's job while IT issued the laptop and Finance opened the
 * payroll record. And nothing raised one — hiring provisioned an employee row
 * and stopped, leaving the checklist to whoever remembered.
 *
 * ── THE TWO THINGS THIS SCREEN SAYS THAT THE OLD ONE COULD NOT ─────────────
 *
 * WHAT IS LATE. Overdue items are counted on the card and named in the drawer,
 * and the board sorts by them, so the checklist with a statutory registration
 * three days late is the first one you see rather than the one buried at
 * position nine.
 *
 * WHY COMPLETE IS REFUSED, BEFORE IT IS PRESSED. Mandatory items block
 * completion; the server names them. Showing the blockers up front matters
 * because a gate you discover by being rejected is a gate you work around.
 *
 * ── LAYOUT ─────────────────────────────────────────────────────────────────
 *
 * Desktop-first: the board is a three-up grid on a laptop and the drawer is a
 * tall modal that scrolls internally, so a twelve-item checklist is read
 * without the page growing. Templates live behind a toggle on the same screen
 * rather than a new route — they are the same subject, and a separate tab would
 * mean leaving the checklist you were looking at to see the list it came from.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Pagination } from "@/components/ui/pagination";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { EmployeePicker } from "@/components/employee-picker";
import { useResource, errMsg } from "@/lib/use-resource";
import { num, dateFmt, todayISO } from "@/lib/format";
import { cn } from "@/lib/cn";
import * as api from "@/lib/hr-api";
import { reportActionError } from "@/lib/action-error";
import { usePrompt } from "@/components/ui/use-prompt";
import { useCan } from "@/lib/route-access";

/** Five states, not a boolean `is_late`. DUE_SOON is the only one where acting
 *  now still prevents lateness, and UNDATED is its own thing — an item nobody
 *  dated never appears in a chase list, so it must be visible AS undated rather
 *  than silently filed under fine. */
const STATE_TONE: Record<string, Tone> = {
  DONE: "ok",
  OVERDUE: "bad",
  DUE_SOON: "warn",
  PENDING: "mute",
  UNDATED: "orange",
};
const STATE_LABEL: Record<string, string> = {
  DONE: "Done",
  OVERDUE: "Overdue",
  DUE_SOON: "Due Soon",
  PENDING: "Scheduled",
  UNDATED: "No Date",
};

/** "day -7" reads as nothing to most people; "7 days before they start" reads
 *  as a plan. The template stores the offset; this is how it is spoken. */
function offsetLabel(days: number): string {
  const n = Number(days) || 0;
  if (n === 0) return "First day";
  if (n < 0) return `${Math.abs(n)} day${Math.abs(n) === 1 ? "" : "s"} before`;
  return `Day ${n}`;
}

/* ══ New checklist ═════════════════════════════════════════════════════════ */

function NewChecklistForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const templates = useResource(() => api.listOnboardingTemplates(), []);
  const [employeeId, setEmployeeId] = React.useState("");
  const [employeeName, setEmployeeName] = React.useState("");
  const [templateId, setTemplateId] = React.useState("");
  const [startsOn, setStartsOn] = React.useState(todayISO());
  const [itemsText, setItemsText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const tpl = (templates.data || []).find((t) => t.onboarding_template_id === templateId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createChecklist({
        employee_id: employeeId || undefined,
        template_id: templateId || undefined,
        starts_on: startsOn || null,
        items: itemsText.split("\n").map((x) => x.trim()).filter(Boolean),
      });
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
      title={tr("New Onboarding Checklist")}
      description={tr("Pick a template and a start date. Every due date is worked out from it.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        {/* Was a <Select> over an unpaginated /employees call the API caps at 50
            rows, so the fifty-first employee onwards could not be given a
            checklist at all. */}
        <EmployeePicker
          id="onboarding-employee"
          label={employeeName ? tv("Employee: {{name}}", { name: employeeName }) : tr("Employee")}
          onPick={(e) => {
            setEmployeeId(e.employee_id);
            setEmployeeName(e.full_name || e.employee_id);
          }}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Template")} about={tr("Leave it on None to build the list by hand.")}>
            <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">{tr("None")}</option>
              {(templates.data || []).map((t) => (
                <option key={t.onboarding_template_id} value={t.onboarding_template_id}>
                  {t.name} ({t.item_count ?? 0} items)
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Start Date")} about={tr("Every due date is an offset from this.")}>
            <DateField value={startsOn} onChange={setStartsOn} />
          </Field>
        </div>
        {tpl && !startsOn && (
          <Callout tone="warn" title={tr("No start date")}>
            {tr("The template's items will be raised without dates, so nothing can be chased. Set a start date, or reschedule the checklist later.")}
          </Callout>
        )}
        <Field label={tr("Extra Steps")} about={tr("For anything the template does not cover.")}>
          <textarea
            className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm"
            rows={3}
            placeholder={tr("One per line")}
            value={itemsText}
            onChange={(e) => setItemsText(e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy}>
            {tr("Create")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ══ One checklist ═════════════════════════════════════════════════════════ */

function ChecklistDrawer({
  id,
  onClose,
  onChanged,
}: {
  id: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const detail = useResource(() => api.getChecklist(id), [id]);
  // Ticking, adding, rescheduling and completing are all `edit` on MOD-16.
  const can = useCan("MOD-16");
  const canEdit = can("edit");
  const [newItem, setNewItem] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [prompt, promptDialog] = usePrompt();
  const c = detail.data;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      detail.reload();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={c?.employee_name ? tv("Onboarding · {{name}}", { name: c.employee_name }) : tr("Onboarding Checklist")}
      description={
        c
          ? `${c.progress.done}/${c.progress.total} done${c.starts_on ? ` · starts ${dateFmt(c.starts_on)}` : ""}${c.template_name ? ` · ${c.template_name}` : ""}`
          : undefined
      }
    >
      {promptDialog}
      {detail.error ? (
        <ErrorState message={detail.error} />
      ) : !c ? (
        <LoadingRow />
      ) : (
        <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto">
          {c.progress.overdue > 0 && (
            <Callout tone="bad" title={`${c.progress.overdue} item${c.progress.overdue === 1 ? "" : "s"} overdue`}>
              {tr("Past their date and not done.")}
            </Callout>
          )}
          {/* The refusal, stated before the button is pressed. */}
          {c.blockers.length > 0 && c.status !== "COMPLETED" && (
            <Callout tone="warn" title={tr("Cannot be completed yet")}>
              These must be done first: {c.blockers.map((b) => b.label).join("; ")}.
            </Callout>
          )}

          <div className="space-y-1.5">
            {c.items.length === 0 ? (
              <p className="micro">{tr("No items yet. Add the first step below.")}</p>
            ) : (
              c.items.map((item) => (
                <div
                  key={item.onboarding_item_id}
                  className="flex items-start gap-3 rounded-lg border bg-card px-3 py-2 text-sm"
                >
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={!!item.is_done}
                    aria-label={item.label}
                    disabled={!canEdit || busy === item.onboarding_item_id || c.status === "COMPLETED"}
                    onChange={() =>
                      run(item.onboarding_item_id, () =>
                        api.updateChecklistItem(item.onboarding_item_id, { is_done: !item.is_done }),
                      )
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={item.is_done ? "text-muted-foreground line-through" : "text-foreground"}>
                        {item.label}
                      </span>
                      {item.is_mandatory && <Pill tone="orange">{tr("Required")}</Pill>}
                      {item.state && item.state !== "DONE" && (
                        <Pill tone={STATE_TONE[item.state] || "mute"}>{STATE_LABEL[item.state]}</Pill>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {item.due_on ? tv("Due {{date}}", { date: dateFmt(item.due_on) }) : tr("No date")}
                      {item.owner_role ? ` · ${item.owner_role}` : ""}
                      {item.sop_title ? ` · ${item.sop_title}` : ""}
                      {/* Who ticked it. `done_at` records that it happened and
                          not who, and for a statutory registration that is the
                          question asked afterwards. */}
                      {item.is_done && item.done_by_name ? ` · done by ${item.done_by_name}` : ""}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>

          {c.status !== "COMPLETED" && canEdit && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newItem.trim()) return;
                run("add", async () => {
                  await api.addChecklistItem(id, { label: newItem.trim() });
                  setNewItem("");
                });
              }}
            >
              <Input value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder={tr("Add a step…")} />
              <Button type="submit" loading={busy === "add"} disabled={!newItem.trim()}>
                {tr("Add")}
              </Button>
            </form>
          )}

          {error && <ErrorState message={error} />}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <Pill tone={c.status === "COMPLETED" ? "ok" : "warn"}>
              {c.status === "COMPLETED" ? tr("Completed") : tr("In Progress")}
            </Pill>
            {c.status !== "COMPLETED" && canEdit && (
              <div className="flex gap-2">
                {/* Rescheduling is an ACT: silently re-dating a checklist
                    somebody is working through turns a task they did yesterday
                    into one that is overdue tomorrow. */}
                {c.onboarding_template_id && (
                  <Button
                    variant="outline"
                    loading={busy === "resched"}
                    onClick={() => {
                      // Was a text prompt asking the user to type YYYY-MM-DD.
                      // `type: "date"` gives the platform date picker and makes
                      // the format the control's problem rather than a person's.
                      void (async () => {
                        const next = await prompt({
                          title: tr("Change the start date"),
                          description:
                            "Every task in the checklist shifts to keep its offset from day one.",
                          label: tr("New Start Date"),
                          type: "date",
                          defaultValue: c.starts_on || todayISO(),
                          confirmLabel: tr("Reschedule Checklist"),
                          validate: (v) =>
                            /^\d{4}-\d{2}-\d{2}$/.test(v) ? null : "Pick a date.",
                        });
                        if (next) run("resched", () => api.rescheduleChecklist(id, next));
                      })();
                    }}
                  >
                    {tr("Change Start Date")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  loading={busy === "complete"}
                  disabled={c.blockers.length > 0}
                  onClick={() =>
                    run("complete", () => api.completeChecklist(id)).catch(reportActionError)
                  }
                >
                  {tr("Mark Complete")}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ══ Templates ═════════════════════════════════════════════════════════════ */

function TemplateDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const detail = useResource(() => api.getOnboardingTemplate(id), [id]);
  // Every template write (switch, steps) is `approve` on MOD-16.
  const can = useCan("MOD-16");
  const canApprove = can("approve");
  const [f, setF] = React.useState({ label: "", due_days: "0", owner_role: "", is_mandatory: false });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const t = detail.data;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      detail.reload();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={t?.name || tr("Template")}
      description={
        t
          ? [t.department, t.job_title].filter(Boolean).join(" · ") || "Applies to every new hire"
          : undefined
      }
    >
      {detail.error ? (
        <ErrorState message={detail.error} />
      ) : !t ? (
        <LoadingRow />
      ) : (
        <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto">
          {!t.is_active && (
            <Callout
              tone="info"
              title={tr("Not active")}
              action={
                <InfoHint label={tr("About inactive templates")}>
                  {tr("Turn it on once the owner roles match your own org chart.")}
                </InfoHint>
              }
            >
              {tr("Never picked when a hire is onboarded.")}
            </Callout>
          )}
          {canApprove && (
            <div className="flex justify-end">
              <Button
                size="sm"
                variant="outline"
                loading={busy === "toggle"}
                onClick={() => run("toggle", () => api.updateOnboardingTemplate(id, { is_active: !t.is_active }))}
              >
                {t.is_active ? tr("Deactivate") : tr("Activate")}
              </Button>
            </div>
          )}

          <div className="space-y-1.5">
            {t.items.length === 0 ? (
              <p className="micro">{tr("No steps yet.")}</p>
            ) : (
              t.items.map((i) => (
                <div key={i.onboarding_template_item_id} className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-foreground">{i.label}</span>
                      {i.is_mandatory && <Pill tone="orange">{tr("Required")}</Pill>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {offsetLabel(i.due_days)}
                      {i.owner_role ? ` · ${i.owner_role}` : ""}
                      {i.sop_title ? ` · ${i.sop_title}` : ""}
                    </p>
                  </div>
                  {canApprove && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy === i.onboarding_template_item_id}
                      onClick={() =>
                        run(i.onboarding_template_item_id, () =>
                          api.removeOnboardingTemplateItem(i.onboarding_template_item_id),
                        )
                      }
                    >
                      {tr("Remove")}
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>

          {canApprove && (
            <form
              className="grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-[1fr_7rem_9rem_auto] sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                if (!f.label.trim()) return;
                run("add", async () => {
                  await api.addOnboardingTemplateItem(id, {
                    label: f.label.trim(),
                    due_days: Number(f.due_days) || 0,
                    owner_role: f.owner_role || null,
                    is_mandatory: f.is_mandatory,
                  });
                  setF({ label: "", due_days: "0", owner_role: "", is_mandatory: false });
                });
              }}
            >
              <Field label={tr("Step")}>
                <Input value={f.label} onChange={(e) => setF((s) => ({ ...s, label: e.target.value }))} />
              </Field>
              <Field label={tr("Day")} hint={tr("Negative = before")}>
                <Input
                  type="number"
                  className="num text-right"
                  value={f.due_days}
                  onChange={(e) => setF((s) => ({ ...s, due_days: e.target.value }))}
                />
              </Field>
              <Field label={tr("Owner Role")}>
                <Input
                  value={f.owner_role}
                  placeholder={tr("HR, IT, Finance…")}
                  onChange={(e) => setF((s) => ({ ...s, owner_role: e.target.value }))}
                />
              </Field>
              <div className="flex items-center gap-3 pb-2">
                <label className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={f.is_mandatory}
                    onChange={(e) => setF((s) => ({ ...s, is_mandatory: e.target.checked }))}
                  />
                  {tr("Required")}
                </label>
                <Button type="submit" size="sm" loading={busy === "add"} disabled={!f.label.trim()}>
                  {tr("Add")}
                </Button>
              </div>
            </form>
          )}
          {error && <ErrorState message={error} />}
        </div>
      )}
    </Modal>
  );
}

function NewTemplateForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = React.useState({ name: "", department: "", job_title: "" });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Onboarding Template")}
      description={tr("Leave department and job title blank to cover every new hire. It is created inactive: add its steps, then activate it. The most specific matching template wins when somebody is hired.")}
    >
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api.createOnboardingTemplate({
              name: f.name,
              department: f.department || null,
              job_title: f.job_title || null,
              // Created inactive: a template that starts raising real checklists
              // against real people the moment it is saved changes somebody's
              // week before anybody has read it.
              is_active: false,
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
        <Field label={tr("Name")} required>
          <Input value={f.name} onChange={(e) => setF((s) => ({ ...s, name: e.target.value }))} placeholder={tr("Warehouse new starter")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Department")}>
            <Input value={f.department} onChange={(e) => setF((s) => ({ ...s, department: e.target.value }))} />
          </Field>
          <Field label={tr("Job Title")}>
            <Input value={f.job_title} onChange={(e) => setF((s) => ({ ...s, job_title: e.target.value }))} />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!f.name || busy}>
            {tr("Create")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ══ The view ══════════════════════════════════════════════════════════════ */

export function OnboardingView() {
  const can = useCan("MOD-16");
  const board = useResource(() => api.listChecklists(), []);
  const templates = useResource(() => api.listOnboardingTemplates(true), []);
  const [tab, setTab] = React.useState<"checklists" | "templates">("checklists");
  const [creating, setCreating] = React.useState(false);
  const [newTemplate, setNewTemplate] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [openTemplate, setOpenTemplate] = React.useState<string | null>(null);

  const list = board.data || [];
  const openCount = list.filter((c) => c.status !== "COMPLETED").length;
  const overdue = list.reduce((a, c) => a + (c.overdue_items || 0), 0);
  /* Both boards arrive whole (the server returns every checklist and every
     template, and says so loudly if it ever cannot), and the four figures above
     are counted over all of them. So a board pages and searches the complete
     set, twenty-five cards at a time. */
  const [term, setTerm] = React.useState("");
  const [cpage, setCPage] = React.useState(0);
  const [tpage, setTPage] = React.useState(0);
  React.useEffect(() => {
    setCPage(0);
    setTPage(0);
  }, [term, tab]);
  const needle = term.trim().toLowerCase();
  const hit = (...vals: Array<string | null | undefined>) =>
    !needle || vals.some((v) => String(v || "").toLowerCase().includes(needle));
  const checklists = list.filter((c) => hit(c.employee_name, c.template_name, c.department, c.job_title));
  const templateRows = (templates.data || []).filter((t) => hit(t.name, t.department, t.job_title));

  return (
    <>
      <KpiRow>
        <KpiTile label={tr("Checklists")} value={num(list.length)} />
        <KpiTile label={tr("In Progress")} value={num(openCount)} />
        {/* The number nobody could see before. It is what turns a set of
            checklists into a queue somebody works. */}
        <KpiTile label={tr("Overdue Items")} value={num(overdue)} />
        <KpiTile label={tr("Completed")} value={num(list.length - openCount)} />
      </KpiRow>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <button type="button" className={cn("chip", tab === "checklists" && "on")} onClick={() => setTab("checklists")}>
            {tr("Checklists")}
          </button>
          <button type="button" className={cn("chip", tab === "templates" && "on")} onClick={() => setTab("templates")}>
            {tr("Templates")}
          </button>
        </div>
        <Input
          className="max-w-xs"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tab === "templates" ? tr("Search templates") : tr("Search checklists")}
          aria-label={tab === "templates" ? tr("Search templates") : tr("Search checklists")}
        />
        {/* Two grants on one button: the server asks `approve` for a template
            and `create` for a checklist, so the button asks the same. */}
        {can(tab === "templates" ? "approve" : "create") && (
          <Button onClick={() => (tab === "templates" ? setNewTemplate(true) : setCreating(true))}>
            {tab === "templates" ? tr("New Template") : tr("New Checklist")}
          </Button>
        )}
      </div>

      {tab === "templates" ? (
        templates.error ? (
          <ErrorState message={templates.error} />
        ) : (templates.data || []).length === 0 ? (
          <EmptyState
            title={tr("No onboarding templates")}
            action={can("approve") && <Button variant="outline" onClick={() => setNewTemplate(true)}>{tr("New Template")}</Button>}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {templateRows.length === 0 && <p className="micro sm:col-span-2 lg:col-span-3">{tr("No template matches that.")}</p>}
            {templateRows.slice(tpage * PAGE_SIZE, (tpage + 1) * PAGE_SIZE).map((t) => (
              <button
                key={t.onboarding_template_id}
                onClick={() => setOpenTemplate(t.onboarding_template_id)}
                className="lux-card p-4 text-left transition-[border-color,box-shadow] duration-150 hover:border-[color-mix(in_srgb,var(--primary)_40%,transparent)] hover:shadow-[var(--shadow-m)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-medium text-foreground">{t.name}</div>
                  <Pill tone={t.is_active ? "ok" : "mute"}>{t.is_active ? tr("Active") : tr("Inactive")}</Pill>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {[t.department, t.job_title].filter(Boolean).join(" · ") || tr("Every new hire")}
                </p>
                <p className="mt-1 num text-xs text-muted-foreground">{t.item_count ?? 0} steps</p>
              </button>
            ))}
          </div>
        )
      ) : board.error ? (
        <ErrorState message={board.error} />
      ) : list.length === 0 ? (
        <EmptyState title={tr("No onboarding checklists")} hint={tr("Hiring an applicant raises one automatically.")} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {checklists.length === 0 && <p className="micro sm:col-span-2 lg:col-span-3">{tr("No checklist matches that.")}</p>}
          {checklists.slice(cpage * PAGE_SIZE, (cpage + 1) * PAGE_SIZE).map((c) => {
            const pct = c.total_items ? Math.round((c.done_items / c.total_items) * 100) : 0;
            return (
              <button
                key={c.onboarding_checklist_id}
                onClick={() => setOpenId(c.onboarding_checklist_id)}
                className="lux-card p-4 text-left transition-[border-color,box-shadow] duration-150 hover:border-[color-mix(in_srgb,var(--primary)_40%,transparent)] hover:shadow-[var(--shadow-m)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">{c.employee_name || tr("Unassigned")}</div>
                    {c.starts_on && <p className="num text-xs text-muted-foreground">Starts {dateFmt(c.starts_on)}</p>}
                  </div>
                  {c.overdue_items ? (
                    <Pill tone="bad">{c.overdue_items} overdue</Pill>
                  ) : (
                    <Pill tone={c.status === "COMPLETED" ? "ok" : "warn"}>
                      {c.status === "COMPLETED" ? tr("Completed") : tr("In Progress")}
                    </Pill>
                  )}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <span className="h-1.5 flex-1 rounded-full bg-[rgb(var(--ink)/0.08)]">
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                  </span>
                  <span className="num text-xs text-muted-foreground">
                    {c.done_items}/{c.total_items}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {tab === "templates" ? (
        <Pagination page={tpage} pageSize={PAGE_SIZE} total={templateRows.length} onPageChange={setTPage} />
      ) : (
        <Pagination page={cpage} pageSize={PAGE_SIZE} total={checklists.length} onPageChange={setCPage} />
      )}
      {creating && <NewChecklistForm onClose={() => setCreating(false)} onSaved={board.reload} />}
      {newTemplate && <NewTemplateForm onClose={() => setNewTemplate(false)} onSaved={templates.reload} />}
      {openId && <ChecklistDrawer id={openId} onClose={() => setOpenId(null)} onChanged={board.reload} />}
      {openTemplate && (
        <TemplateDrawer id={openTemplate} onClose={() => setOpenTemplate(null)} onChanged={templates.reload} />
      )}
    </>
  );
}

export default OnboardingView;
