/**
 * Control › Roles: the role list, and one page per role
 * (`?role=<id>`) that holds everything about it (owner decisions of 4 Dec
 * 2026; SmartLS tracker I-01, I-03).
 *
 * A role page shows, in this order: what the role can do (the access editor,
 * by family or by module), what it cannot see (its hidden fields, which were
 * the Field Visibility tab), and its Control Tower band. The permission matrix
 * that used to be the only way to set access, one tick per click, is gone:
 * giving a role a family is one choice, and everything is Give All.
 *
 * No code field. The code is made from the name by the server and never
 * changes (I-03); the screen never shows it. Before, the CEO had to invent an
 * uppercase key for every role, and an `edit` grant could rename a role's code
 * to CEO, which is the bypass.
 *
 * New Role can Start From an existing role, which copies its access and hidden
 * fields: the starter roles are the templates.
 */

import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { tr, trc, tv } from "@/lib/i18n";
import { roleName } from "@/lib/names";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/ui/skeleton";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Pill } from "@/components/ui/pill";
import { useList, errMsg } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { StatusTotals } from "@/components/status-totals";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useCan } from "@/lib/route-access";
import { tokenStore } from "@/lib/token-store";
import {
  copyRoleAccess,
  fetchRoleRows,
  setRoleLevel,
  type AccessRow,
} from "@/lib/access-api";
import { AccessEditor } from "./access-editor";
import { RoleHiddenFields } from "./field-visibility";
import { RoleKpiPanel } from "./role-kpi-panel";
import { type Role, ConfirmDelete, shell } from "./shared";

const CRUMB = <HubCrumb area="Control" to="/control" />;

/**
 * Roles are LIVE in Test mode too (E2E-06). Like logins, roles and their
 * access live in the live schema only: the sandbox has no copy, so a tick
 * made "to test" in Test mode changes what people can do in the LIVE company
 * at once. The Users screen says so for logins; this says it for roles, on
 * the list and on every role, before anything is changed.
 */
export function LiveRolesNotice({ className }: { className?: string }) {
  if (tokenStore.getEnv() === "live") return null;
  return (
    <div className={className}>
      <Callout tone="warn" title={tr("Roles Are Always Live")}>
        {tr(
          "You are in Test mode, but roles are always live. A change here changes what people can do in the LIVE company straight away.",
        )}
      </Callout>
    </div>
  );
}
const isCeoRole = (r: Role) => String(r.code).toUpperCase() === "CEO";

function RoleForm({
  role,
  roles,
  onClose,
  onSaved,
}: {
  role: Role | null;
  roles: Role[];
  onClose: () => void;
  onSaved: (saved: Role) => void;
}) {
  const editing = !!role;
  const can = useCan("MOD-67");
  const [name, setName] = React.useState(role?.name || "");
  const [description, setDescription] = React.useState(role?.description || "");
  const [isLineManager, setIsLineManager] = React.useState(!!role?.is_line_manager);
  const [fromRoleId, setFromRoleId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      name,
      description: description || null,
      is_line_manager: isLineManager,
      ...(!editing && fromRoleId ? { from_role_id: fromRoleId } : {}),
    };
    try {
      const saved =
        editing && role
          ? await tenant<Role>(`/roles/${role.role_id}`, { method: "PATCH", body })
          : await tenant<Role>("/roles", { method: "POST", body });
      onSaved(saved);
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
      title={editing ? tr("Edit Role") : tr("New Role")}
      description={
        editing
          ? tr("A role is a job area. Everyone who holds it gets its access.")
          : tr("A role is a job area. Everyone who holds it gets its access. A new role does not see salaries: you can show them under Hidden Fields, on the role's page.")
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Name")} required>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr("Finance & treasury")}
          />
        </Field>
        <Field label={tr("Description")}>
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={tr("What this role is responsible for")}
          />
        </Field>
        {/* Copying a role's access is a grant write, which the API gates on
            `approve`; offer it only to those who hold that. */}
        {!editing && can("approve") && (
          <Field
            label={tr("Start From")}
            about={tr("Copies that role's access and hidden fields. Salaries start hidden, unless that role has a rule that shows them. Change anything afterwards.")}
          >
            <Select value={fromRoleId} onChange={(e) => setFromRoleId(e.target.value)}>
              <option value="">{tr("An empty role")}</option>
              {roles
                .filter((r) => !isCeoRole(r))
                .map((r) => (
                  <option key={r.role_id} value={r.role_id}>
                    {roleName(r.name)}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        <Checkbox
          checked={isLineManager}
          onCheckedChange={setIsLineManager}
          label={tr("Line Manager")}
          about={tr(
            "People who hold this role are offered as validators of a costing. An approval chain's Line Manager step does not use it: it asks the requester's own manager, from Reports To on their employee record, whatever role that manager holds.",
          )}
        />
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy || !name.trim()}>
            {editing ? tr("Save Changes") : tr("Create Role")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RolePage({
  role,
  roles,
  onBack,
  onChanged,
}: {
  role: Role;
  roles: Role[];
  onBack: () => void;
  onChanged: () => void;
}) {
  const can = useCan("MOD-67");
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [rows, setRows] = React.useState<AccessRow[] | null>(null);
  const [loadErr, setLoadErr] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [copyFrom, setCopyFrom] = React.useState("");
  const ceo = isCeoRole(role);

  const load = React.useCallback(() => {
    setLoadErr(null);
    fetchRoleRows(role.role_id)
      .then(setRows)
      .catch((e) => setLoadErr(errMsg(e)));
  }, [role.role_id]);
  React.useEffect(load, [load]);

  async function copy() {
    const from = roles.find((r) => r.role_id === copyFrom);
    if (!from) return;
    const ok = await confirm({
      title: tr("Replace this role's access with a copy?"),
      body: tv("Everything this role can do and every hidden field becomes the same as {{name}}.", { name: roleName(from.name) }),
      confirmLabel: tr("Copy Access"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await copyRoleAccess(from.role_id, role.role_id);
      toast.success(tr("Access copied."));
      setCopyFrom("");
      load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  const ceoRows = React.useMemo(
    () => (rows || []).map((r) => ({ ...r, level: "full" as const })),
    [rows],
  );

  return (
    <section className={shell}>
      {confirmDialog}
      <PageHeader
        eyebrow={CRUMB}
        title={roleName(role.name)}
        description={role.description || undefined}
        action={
          <div className="flex gap-2">
            <Button variant="outline" onClick={onBack}>
              {tr("All Roles")}
            </Button>
            {can("edit") && !ceo && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                {tr("Edit Role")}
              </Button>
            )}
            {/* A starter role can be copied, never deleted. */}
            {can("delete") && !role.is_system && (
              <MoreMenu label={tv("Role Actions: {{name}}", { name: roleName(role.name) })}>
                <DropdownItem destructive onSelect={() => setDeleting(true)}>
                  {tr("Delete")}
                </DropdownItem>
              </MoreMenu>
            )}
          </div>
        }
      />
      <HubTabs />
      <div className="space-y-8">
        <LiveRolesNotice />
        {ceo && (
          <Callout tone="info" title={tr("Always Full Access")}>
            {tr("The CEO passes every check, so this role cannot be limited.")}
          </Callout>
        )}

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold">{tr("Access")}</h2>
            {!ceo && can("approve") && (
              <div className="flex items-center gap-2">
                <Select
                  aria-label={tr("Copy access from")}
                  value={copyFrom}
                  onChange={(e) => setCopyFrom(e.target.value)}
                  className="h-9 w-56"
                >
                  <option value="">{tr("Copy access from…")}</option>
                  {roles
                    .filter((r) => r.role_id !== role.role_id && !isCeoRole(r))
                    .map((r) => (
                      <option key={r.role_id} value={r.role_id}>
                        {roleName(r.name)}
                      </option>
                    ))}
                </Select>
                <Button size="sm" variant="outline" disabled={!copyFrom} onClick={copy}>
                  {tr("Copy")}
                </Button>
              </div>
            )}
          </div>
          {/* Control audit R-02: a Super Admin can make a role but not set its
              access (D3), so the page says who can, rather than leaving an
              empty role with no way forward. */}
          {!ceo && !can("approve") && (
            <Callout tone="info" title={tr("Read Only")}>
              {tr("Only the CEO, or a role allowed to approve on Users & Roles, changes what a role can do. You can give this role to people in Users.")}
            </Callout>
          )}
          {loadErr ? (
            <ErrorState message={loadErr} />
          ) : !rows ? (
            <PageSkeleton rows={6} cols={2} />
          ) : (
            <AccessEditor
              subject={roleName(role.name)}
              rows={ceo ? ceoRows : rows}
              readOnly={ceo || !can("approve")}
              onSet={async (target, level) => {
                await setRoleLevel(role.role_id, target, level);
                load();
              }}
            />
          )}
        </section>

        {!ceo && <RoleHiddenFields role={role} />}

        <section className="space-y-3">
          <h2 className="text-base font-semibold">{tr("Control Tower Band")}</h2>
          <RoleKpiPanel roleId={role.role_id} />
        </section>
      </div>
      {editing && (
        <RoleForm
          role={role}
          roles={roles}
          onClose={() => setEditing(false)}
          onSaved={onChanged}
        />
      )}
      {deleting && (
        <ConfirmDelete
          title={tr("Delete Role")}
          what={roleName(role.name)}
          path={`/roles/${role.role_id}`}
          onClose={() => setDeleting(false)}
          onDone={() => {
            onChanged();
            onBack();
          }}
        />
      )}
    </section>
  );
}

export function RolesPage() {
  const can = useCan("MOD-67");
  const [params, setParams] = useSearchParams();
  const { rows, error, loading, reload } = useList<Role>("/roles");
  const [creating, setCreating] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [origin, setOrigin] = React.useState("");
  const all = React.useMemo(() => rows || [], [rows]);
  const openId = params.get("role");
  const open = openId ? all.find((r) => r.role_id === openId) : null;

  const openRole = (id: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (id) n.set("role", id);
        else n.delete("role");
        return n;
      },
      { replace: false },
    );

  if (openId && open) {
    return <RolePage role={open} roles={all} onBack={() => openRole(null)} onChanged={reload} />;
  }

  const columns: Column<Role>[] = [
    {
      key: "name",
      label: tr("Role"),
      render: (r) => <span className="font-medium text-foreground">{roleName(r.name)}</span>,
    },
    {
      key: "description",
      label: tr("Description"),
      render: (r) => <span className="text-muted-foreground">{r.description || ""}</span>,
    },
    {
      key: "is_system",
      label: tr("Origin"),
      render: (r) =>
        r.is_system ? <Pill tone="mute">{tr("Starter")}</Pill> : <Pill tone="ok">{tr("Yours")}</Pill>,
    },
  ];

  // Every role is here (the server sends them whole, for the pickers), so the
  // search and the totals are this screen's own.
  const word = q.trim().toLowerCase();
  const found = all.filter((r) =>
    [r.name, roleName(r.name), r.description].some((t) => String(t || "").toLowerCase().includes(word)),
  );
  const isStarter = (r: Role) => Boolean(r.is_system);
  const figures = {
    all: found.length,
    starter: found.filter(isStarter).length,
    yours: found.filter((r) => !isStarter(r)).length,
  };
  const shown = found.filter((r) => !origin || isStarter(r) === (origin === "STARTER"));

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={CRUMB}
        title={tr("Roles")}
        description={tr("A role holds access; people get roles. Starter roles can be copied but not deleted.")}
        action={can("create") && <Button onClick={() => setCreating(true)}>{tr("New Role")}</Button>}
      />
      <HubTabs />
      <LiveRolesNotice className="mb-4" />
      <StatusTotals
        of={{ figures: rows && figures }}
        value={origin}
        onChange={setOrigin}
        totals={[
          ["", tr("Roles")],
          ["STARTER", trc("Starter", "roles")],
          ["YOURS", trc("Yours", "roles")],
        ]}
      />
      <div className="mb-3 flex justify-end">
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label={tr("Search roles")}
          placeholder={tr("Search roles")}
          className="w-full max-w-xs"
        />
      </div>
      <DataList
        columns={columns}
        rows={rows && shown}
        error={error}
        loading={loading}
        rowKey={(r) => r.role_id}
        onRowClick={(r) => openRole(r.role_id)}
        empty={word || origin ? { title: tr("No role matches") } : { title: tr("No roles yet") }}
      />
      {creating && (
        <RoleForm
          role={null}
          roles={all}
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            reload();
            if (saved?.role_id) openRole(saved.role_id);
          }}
        />
      )}
    </section>
  );
}
