/**
 * Appraisals › Succession Plans (`?view=succession`): who takes over a role,
 * from whom, and how ready they are.
 *
 * Its own file since 22 Dec 2026, out of the talent pool: a plan could be added
 * and then never changed or removed, and went on naming a successor who had
 * left the company (PAY-24).
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Pill } from "@/components/ui/pill";
import { UpdatedOn } from "@/components/list-order";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { EmployeePicker } from "@/components/employee-picker";
import { errMsg } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { READINESS, readinessMeta } from "./sops";
import { PagedView } from "./my-hr-paged";
import { useRefreshPaths } from "./my-hr-paged-state";

type Plan = {
  succession_plan_id: string;
  role_title?: string | null;
  incumbent_id?: string | null;
  successor_id?: string | null;
  incumbent_name?: string | null;
  successor_name?: string | null;
  incumbent_left?: boolean;
  successor_left?: boolean;
  readiness?: string | null;
  notes?: string | null;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};

type Person = { id: string; name: string } | null;

/** One person: found by searching, then shown where the search was. */
function PersonField({
  id,
  label,
  placeholder,
  person,
  exclude,
  onChange,
}: {
  id: string;
  label: string;
  placeholder: string;
  person: Person;
  exclude?: string;
  onChange: (p: Person) => void;
}) {
  if (!person) {
    return (
      <EmployeePicker
        id={id}
        label={label}
        placeholder={placeholder}
        exclude={exclude ? new Set([exclude]) : undefined}
        onPick={(e) => onChange({ id: e.employee_id, name: e.full_name || e.employee_id })}
      />
    );
  }
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={label}>
      <span className="micro">{label}</span>
      <div className="flex h-10 items-center justify-between gap-2 rounded-[10px] border border-input bg-background px-3 text-[13px]">
        <span className="truncate text-foreground">{person.name}</span>
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>
          {tr("Change")}
        </Button>
      </div>
    </div>
  );
}

const chosen = (id?: string | null, name?: string | null): Person => (id ? { id, name: name || id } : null);

function PlanForm({ plan, onClose, onSaved }: { plan: Plan | null; onClose: () => void; onSaved: () => void }) {
  const [role, setRole] = React.useState(plan?.role_title || "");
  const [incumbent, setIncumbent] = React.useState<Person>(chosen(plan?.incumbent_id, plan?.incumbent_name));
  const [successor, setSuccessor] = React.useState<Person>(chosen(plan?.successor_id, plan?.successor_name));
  const [readiness, setReadiness] = React.useState(plan ? plan.readiness || "" : "1_2_years");
  const [notes, setNotes] = React.useState(plan?.notes || "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    // An edit can empty a box, so it sends null where a new plan leaves it out.
    const none = plan ? null : undefined;
    const body = {
      role_title: role.trim(),
      incumbent_id: incumbent?.id ?? none,
      successor_id: successor?.id ?? none,
      readiness: readiness || none,
      notes: notes.trim() || none,
    };
    try {
      if (plan) await tenant(`/succession/${plan.succession_plan_id}`, { method: "PATCH", body });
      else await tenant("/succession", { method: "POST", body });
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
      title={plan ? tr("Edit Succession Plan") : tr("New Succession Plan")}
      description={tr("Name a role's successor and how ready they are.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Role")} required>
          <Input value={role} onChange={(e) => setRole(e.target.value)} placeholder={tr("Head of Operations")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <PersonField
            id="succession-incumbent"
            label={tr("Incumbent")}
            placeholder={tr("Search for the current holder…")}
            person={incumbent}
            exclude={successor?.id}
            onChange={setIncumbent}
          />
          <PersonField
            id="succession-successor"
            label={tr("Successor")}
            placeholder={tr("Search for the successor…")}
            person={successor}
            exclude={incumbent?.id}
            onChange={setSuccessor}
          />
        </div>
        <Field label={tr("Readiness")}>
          <Select value={readiness} onChange={(e) => setReadiness(e.target.value)}>
            {!readiness && <option value="">{tr("Not set")}</option>}
            {READINESS.map((r) => (
              <option key={r.value} value={r.value}>
                {tr(r.label)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Notes")}>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!role.trim() || busy}>
            {plan ? tr("Save Plan") : tr("Add Plan")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PersonLine({ label, name, left, strong }: { label: string; name?: string | null; left?: boolean; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="micro">{label}</span>
      <span className={strong ? "font-medium text-foreground" : "text-muted-foreground"}>
        {name || <span className="text-muted-foreground">{tr("Nobody yet")}</span>}
        {name && left ? (
          <Pill tone="bad" className="ml-1.5">
            {tr("Left")}
          </Pill>
        ) : null}
      </span>
    </div>
  );
}

export function SuccessionPanel() {
  const open = useCanUseModule("MOD-19");
  const can = useCan("MOD-19");
  const refresh = useRefreshPaths();
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [editing, setEditing] = React.useState<Plan | "new" | null>(null);
  const [readiness, setReadiness] = React.useState("");
  if (!open) return null;

  async function remove(p: Plan) {
    const ok = await confirm({
      title: tv("Remove the plan for {{role}}?", { role: p.role_title || tr("this role") }),
      body: tr("Nobody is told, and the people in it are not affected."),
      confirmLabel: tr("Remove Plan"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await tenant(`/succession/${p.succession_plan_id}`, { method: "DELETE" });
      toast.success(tr("The plan is removed"));
      refresh("/succession");
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <>
      {confirmDialog}
      <PagedView<Plan>
        path="/succession"
        searchLabel={tr("Search succession plans")}
        extra={{ readiness: readiness || undefined }}
        opensBy="name"
        also={[{ by: "name", label: tr("Role"), as: "name" }]}
        empty={tr("No succession plans yet")}
        emptyFiltered={tr("No plan matches that.")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label={tr("Readiness")}
              value={readiness}
              onChange={(e) => setReadiness(e.target.value)}
              className="w-auto"
            >
              <option value="">{tr("All Readiness")}</option>
              {READINESS.map((r) => (
                <option key={r.value} value={r.value}>
                  {tr(r.label)}
                </option>
              ))}
            </Select>
            {can("create") && <Button onClick={() => setEditing("new")}>{tr("New Plan")}</Button>}
          </div>
        }
      >
        {(plans) => (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {plans.map((p) => {
              const rm = readinessMeta(p.readiness);
              return (
                <div key={p.succession_plan_id} className="lux-card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">{p.role_title || ""}</div>
                      <UpdatedOn at={p.changed_at} />
                    </div>
                    <div className="flex items-center gap-1">
                      {rm && <Pill tone={rm.tone}>{tr(rm.label)}</Pill>}
                      {(can("edit") || can("delete")) && (
                        <MoreMenu label={tv("Actions for {{name}}", { name: p.role_title || tr("this role") })}>
                          {can("edit") && <DropdownItem onSelect={() => setEditing(p)}>{tr("Edit")}</DropdownItem>}
                          {can("delete") && (
                            <DropdownItem destructive onSelect={() => void remove(p)}>
                              {tr("Remove Plan")}
                            </DropdownItem>
                          )}
                        </MoreMenu>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 space-y-1 text-sm">
                    <PersonLine label={tr("Incumbent")} name={p.incumbent_name} left={p.incumbent_left} />
                    <PersonLine label={tr("Successor")} name={p.successor_name} left={p.successor_left} strong />
                  </div>
                  {p.notes && <p className="mt-2 text-xs text-muted-foreground">{p.notes}</p>}
                </div>
              );
            })}
          </div>
        )}
      </PagedView>
      {editing && (
        <PlanForm
          plan={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => refresh("/succession")}
        />
      )}
    </>
  );
}
