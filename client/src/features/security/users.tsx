/**
 * Security — users: create, edit, roles, and the separate password reset.
 *
 * Split out of `features/security/pages.tsx` in Phase 4 (audit F7).
 */

import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { useList, errMsg } from "@/lib/use-resource";
import { useSearchParams } from "react-router-dom";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { num, dateFmt, enumLabel, percentFmt } from "@/lib/format";
import { tenant, ApiError } from "@/lib/api-client";
import { tokenStore } from "@/lib/token-store";
import { EmployeeSelect } from "@/components/employee-select";
import { type EmployeeOption } from "@/lib/employee-search";
import { PasswordRules } from "@/components/password-rules";
import { passwordMeetsPolicy } from "@/lib/password-policy";
import { RowActions } from "@/components/ui/row-actions";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { useShell } from "@/app/layout/shell-context";
import { useConfirm } from "@/components/ui/use-confirm";
import {
  type User,
  type Role,
  statusTone,
  shell,
  LiveUsersNotice,
} from "./shared";
import { useCan } from "@/lib/route-access";
import { PersonPage } from "./person-access";
import { WorkEmailDialog } from "./work-email";
import { RoleChips, sameRoles } from "./role-chips";
import { useAuth } from "@/app/auth/auth-context";

/** What "Provision account" on an employee record hands over: the person to
 *  create the login for, resolved server-side from their employee row. Passed as
 *  props rather than read from the URL inside the form, so the form has one way
 *  of being told who it is for. */
export type ProvisionSeed = {
  employee_id: string;
  full_name: string;
  email: string;
};

function UserForm({
  user,
  roles,
  seed,
  onClose,
  onSaved,
}: {
  user: User | null;
  roles: Role[];
  /** Pre-fill for a login being provisioned from an employee record. */
  seed?: ProvisionSeed | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = !!user;
  const [email, setEmail] = React.useState(user?.email || seed?.email || "");
  const [fullName, setFullName] = React.useState(
    user?.full_name || seed?.full_name || "",
  );
  const [username, setUsername] = React.useState(user?.username || "");
  const [password, setPassword] = React.useState("");
  /*
   * INVITING IS THE DEFAULT, and it is the default for a security reason
   * rather than a convenience one. Typing a password for somebody means the
   * credential is known to two people from the moment it exists, travels over
   * WhatsApp or a sticky note to reach them, and is usually never changed by
   * the person it belongs to. An invitation mails a single-use activation link
   * to the address on the record and the administrator never learns the
   * password at all.
   */
  const [invite, setInvite] = React.useState(true);
  const [status, setStatus] = React.useState(user?.status || "ACTIVE");
  // Roles are chosen here when the account is created AND when it is edited
  // (USR-01, owner 10/12/2026: "Edit User" was where people looked for them).
  // The person's Access page keeps its own picker for the rest of their access.
  // Both draw RoleChips and save through the same PATCH /users/:id, so the
  // server's role rules (no self-change, no granting what you do not hold, the
  // last CEO keeps the role) are the only ones there are.
  const [roleIds, setRoleIds] = React.useState<string[]>([]);
  // What the person holds now, from the detail endpoint (the list omits it).
  // null while loading: until it arrives the roles cannot be shown or saved.
  const [heldRoleIds, setHeldRoleIds] = React.useState<string[] | null>(
    editing ? null : [],
  );
  const { user: me } = useAuth();
  const self = editing && me?.user_id === user?.user_id;
  const ceoRoleIds = React.useMemo(
    () => new Set(roles.filter((r) => r.code === "CEO").map((r) => r.role_id)),
    [roles],
  );
  // The CEO's roles are protected: a CEO passes every check, so the chips
  // would mean nothing, and taking the role away is the one change that can
  // strand a company. Your own roles are someone else's to change.
  const targetIsCeo = editing && (heldRoleIds || []).some((id) => ceoRoleIds.has(id));
  // D1 (Control audit, 15/12/2026): only a CEO changes a CEO's email, username,
  // employee link or status. The server refuses it; the form does not offer it.
  const { access: shellAccess } = useShell();
  const ceoLocked = targetIsCeo && !shellAccess.isCeo;
  const rolesLocked = self || targetIsCeo;
  React.useEffect(() => {
    if (!editing || !user) return;
    let live = true;
    tenant<User>(`/users/${user.user_id}`)
      .then((u) => {
        if (!live) return;
        const ids = u.role_ids || [];
        setHeldRoleIds(ids);
        setRoleIds(ids);
      })
      .catch((e) => live && setError(errMsg(e)));
    return () => {
      live = false;
    };
  }, [editing, user]);
  const [employeeId, setEmployeeId] = React.useState(
    user?.employee_id || seed?.employee_id || "",
  );
  // Live-schema employees only — app_user + its employee FK live in the live
  // schema, so linking must never offer sandbox employees (would 409/EMPLOYEE_NOT_FOUND).
  // In Test mode that makes this list a different length from the staff roster
  // on screen, which reads as a bug unless somebody says so: see `envNote`.
  const employees = useList<EmployeeOption>("/users/employees");
  const inSandbox = tokenStore.getEnv() !== "live";
  // D15: linked to an employee record, a login carries the record's name, and
  // moves only to the record's work email (confirmed from its row, not typed
  // here). The server holds both; the form shows them as read, with where to go.
  const sameRecord = editing && employeeId === (user?.employee_id || "");
  const picked = (employees.rows || []).find((e) => e.employee_id === employeeId);
  const recordName = employeeId
    ? picked?.full_name?.trim() || (sameRecord ? user?.employee_name : seed?.full_name) || null
    : null;
  const shownName = recordName || fullName;
  const emailFromRecord = Boolean(sameRecord && employeeId && user?.work_email);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // The account exists but its invitation did not go (filmed 16/12/2026): the
  // window stays open so the notice is read, and Create User is gone, because a
  // second press would try to create the same person again.
  const [createdUnsent, setCreatedUnsent] = React.useState(false);

  // The list endpoint omits role_ids; the detail endpoint carries them. Current
  // capabilities come from a separate endpoint (identity data, own writer).

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Enter in a field must not create the same person a second time.
    if (createdUnsent) return;
    setBusy(true);
    setError(null);
    try {
      if (editing && user) {
        await tenant(`/users/${user.user_id}`, {
          method: "PATCH",
          body: {
            full_name: shownName,
            email,
            username: username || null,
            employee_id: employeeId || null,
            // Only a real change is sent, and never for a locked person: the
            // same field and the same rules as Save Roles on their page.
            ...(!rolesLocked && heldRoleIds && !sameRoles(roleIds, heldRoleIds)
              ? { role_ids: roleIds }
              : {}),
          },
        });
        // Status is a separate endpoint (audited transition, not a field patch).
        if (status !== user.status) {
          await tenant(`/users/${user.user_id}/status`, {
            method: "POST",
            body: { status },
          });
        }
      } else {
        const created = await tenant<User & { invitation?: { sent?: boolean; error?: string } }>(
          "/users",
          {
            method: "POST",
            body: {
              email,
              full_name: shownName,
              // Exactly one of the two reaches the API. Sending both would let
              // a typed password ride along with an invitation and quietly
              // become a second, unknown way in.
              ...(invite ? { invite: true } : { password }),
              username: username || null,
              employee_id: employeeId || null,
              status,
              role_ids: roleIds,
            },
          },
        );
        // The account is created either way; only the email may have failed.
        // Saying so here is the difference between "they never got it" being
        // discovered now and being discovered on their first day.
        if (invite && created?.invitation && created.invitation.sent === false) {
          setError(
            created.invitation.error ||
              tr("The account was created, but the invitation email could not be sent. Send it again with Send Invitation, in the menu on their row."),
          );
          // The account EXISTS, so the list has to refresh — but the dialog
          // stays open, because closing it would take the only notice that the
          // invitation never went out off the screen with it.
          setCreatedUnsent(true);
          onSaved();
          return;
        }
      }
      onSaved();
      onClose();
    } catch (err) {
      // The maker-checker self-grant block returns a specific 403 message worth
      // showing verbatim (errMsg would otherwise flatten every 403 to a generic line).
      setError(
        err instanceof ApiError && err.code === "SELF_GRANT_FORBIDDEN"
          ? err.message
          : errMsg(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={editing ? tr("Edit User") : tr("New User")}
      description={
        editing
          ? tr("Who this person is and their roles. Extra access, branches and signing authorities are on their page.")
          : invite
            ? tr("They get an email to choose their own password. Roles decide what they can reach.")
            : tr("They sign in with this email and the password you set. Roles decide what they can reach.")
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Full Name")}
            required
            about={recordName ? tr("It comes from their employee record. Change it there, in People & HR, and it changes here.") : undefined}
          >
            <Input
              value={shownName}
              disabled={Boolean(recordName)}
              onChange={(e) => setFullName(e.target.value)}
              // @french:keep a sample name
              placeholder="Amina Ndoumbe"
            />
          </Field>
          <Field
            label={tr("Email")}
            required
            about={emailFromRecord ? tr("They sign in with it. A new one is written as the work email on their employee record, then confirmed on their row in Users.") : undefined}
          >
            <Input
              type="email"
              value={email}
              disabled={ceoLocked || emailFromRecord}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="amina@tenant.cm"
            />
          </Field>
          <Field
            label={tr("Username")}
            about={tr("Email is the sign-in identifier, not this.")}
          >
            <Input
              value={username}
              disabled={ceoLocked}
              onChange={(e) => setUsername(e.target.value)}
              // An example only for a new account: on Edit, an empty username
              // showed "andoumbe" under Serge Ndzana's name, read as his.
              placeholder={editing ? undefined : "andoumbe"}
            />
          </Field>
          <Field label={tr("Status")}>
            <Select value={status} disabled={ceoLocked} onChange={(e) => setStatus(e.target.value)}>
              <option value="ACTIVE">{tr("Active")}</option>
              <option value="SUSPENDED">{tr("Suspended")}</option>
              <option value="LOCKED">{tr("Locked")}</option>
            </Select>
          </Field>
          <Field
            label={tr("Employee")}
            about={tr("Linking a staff record picks up their name and work email.")}
            className="sm:col-span-2"
            // The picker renders a trigger AND a note, so `Field` cannot label
            // it by cloning; it is told the id the trigger carries instead.
            htmlFor="user-employee-link"
          >
            <EmployeeSelect
              id="user-employee-link"
              value={employeeId}
              label={tr("Linked employee")}
              emptyLabel={tr("No Linked Employee")}
              searchPlaceholder={tr("Search name, matricule or email…")}
              employees={employees.rows || []}
              loading={employees.loading}
              error={employees.error}
              selectedLabel={user?.full_name || seed?.full_name || null}
              note={
                inSandbox
                  ? tr(
                      "You are in Test mode, but logins are always live. This is your LIVE staff list, not the sandbox roster the other screens show.",
                    )
                  : null
              }
              onChange={(emp) => {
                setEmployeeId(emp ? emp.employee_id : "");
                if (!emp) return;
                // The name shown is the record's from here on (D15). The one
                // typed is kept, for when the link is taken off again. The
                // address only fills an empty box: overwriting one somebody
                // typed is how a deliberate correction gets silently undone.
                if (!fullName.trim()) setFullName(emp.full_name || "");
                if (!email.trim())
                  setEmail(emp.email || emp.personal_email || "");
              }}
            />
            {/* `app_user.employee_id` carries no unique constraint, so a second
                login for the same person is one click away and nothing else
                would say so. Warned rather than blocked: a shared operations
                account beside a personal one is a real, if rare, arrangement. */}
            {!editing &&
              (employees.rows || []).some(
                (e) => e.employee_id === employeeId && e.has_account,
              ) && (
                <p className="micro mt-1 text-[rgb(var(--warn))]">
                  {tr(
                    "This person already has a login. Creating a second one is allowed but rarely meant: check the list below first.",
                  )}
                </p>
              )}
          </Field>
          {!editing && (
            <div className="space-y-3 sm:col-span-2">
              <Checkbox
                checked={invite}
                onCheckedChange={setInvite}
                label={tr("Email them an invitation to set their own password")}
                hint={tr(
                  "A single-use activation link, valid for 72 hours. Nobody but them ever knows the password.",
                )}
              />
              {!invite && (
                <div>
                  <Field
                    label={tr("Password")}
                    required
                    about={tr("The user should change it after their first sign-in.")}
                  >
                    <Input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                    />
                  </Field>
                  {/* Outside the Field on purpose: `Field` labels its child by
                      cloning it, and a second child turns that into a group
                      wrapper whose <label for> points at nothing. */}
                  <PasswordRules value={password} />
                </div>
              )}
            </div>
          )}
        </div>

        <Field
          label={tr("Roles")}
          /* @prose:keep roles ADD UP; reading this as an intersection grants
             more than was meant. It is the one thing the chip row cannot show. */
          hint={tr("Access is the union of every assigned role's grants.")}
        >
          {roles.length === 0 ? (
            <p className="micro">{tr("No roles defined yet. Create one on the Roles tab.")}</p>
          ) : editing && heldRoleIds === null ? (
            <p className="micro" role="status">{trc("Loading roles…", "access")}</p>
          ) : (
            <RoleChips
              roles={roles}
              value={roleIds}
              onChange={setRoleIds}
              disabled={rolesLocked}
            />
          )}
        </Field>
        {rolesLocked && (
          <Callout tone="info">
            {ceoLocked
              ? tr("Only a CEO changes a CEO's email, username, employee link, status or roles.")
              : targetIsCeo
                ? tr("The CEO passes every check, so their roles are not changed here.")
                : tr("Nobody can change their own roles. Ask another administrator.")}
          </Callout>
        )}
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          {createdUnsent ? (
            <Button type="button" onClick={onClose}>
              {tr("Close")}
            </Button>
          ) : (
          <>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={
              busy ||
              !email ||
              !shownName ||
              // Only when a password is actually being TYPED. This used to read
              // `!editing && password.length < 8`, which is true for every
              // invitation as well — the field is hidden on that path and the
              // password is necessarily "", so the default way of creating a
              // user could not be submitted at all. The length is the server's
              // (12 + complexity), not a second opinion of it.
              (!editing && !invite && !passwordMeetsPolicy(password))
            }
          >
            {editing ? tr("Save Changes") : tr("Create User")}
          </Button>
          </>
          )}
        </div>
      </form>
    </Modal>
  );
}

function PasswordForm({ user, onClose }: { user: User; onClose: () => void }) {
  const [pw, setPw] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await tenant(`/users/${user.user_id}/password`, {
        method: "POST",
        body: { new_password: pw },
      });
      setDone(true);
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
      title={tr("Set Password")}
      description={tv("Replaces the password for {{name}}.", { name: user.email })}
    >
      {done ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-ok/40 bg-ok-fill/10 px-3 py-2 text-sm">
            {tr("Password updated.")}
          </div>
          {/* WHAT SETTING A PASSWORD DOES NOT DO.
            *
            * This was the second half of the Modal's `description`, which
            * renders behind the ⓘ on the title. An administrator setting a
            * password because an account is compromised needs to know that the
            * attacker's existing session is still live, and that is the one
            * sentence they must not have to hover for. It is printed, after
            * the act, next to what to do about it. @prose:keep */}
          <Callout tone="warn" title={tr("Existing Sessions Stay Valid")}>
            {tr("A new password does not sign anyone out. If this is a compromise, revoke the account's sessions as well.")}
          </Callout>
          <div className="flex justify-end">
            <Button onClick={onClose}>{tr("Close")}</Button>
          </div>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={submit}>
          <div>
            <Field label={tr("New Password")} required>
              <Input
                type="password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                placeholder="••••••••••••"
              />
            </Field>
            {/* See the note in UserForm: a second child would cost the input
                its label. */}
            <PasswordRules value={pw} />
          </div>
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
            <Button
              type="submit"
              loading={busy}
              disabled={!passwordMeetsPolicy(pw) || busy}
            >
              {tr("Set Password")}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function UsersPage() {
  const can = useCan("MOD-67");
  const { rows, error, loading, reload } = useList<User>("/users");
  const [confirmReset, resetDialog] = useConfirm();
  const { access: shellAccess } = useShell();
  const { user: me } = useAuth();
  const rolesQ = useList<Role>("/roles");
  const [q, setQ] = React.useState("");
  const [filter, setFilter] = React.useState<string>("ALL");
  // D6: people removed after signing in are archived, and listed only here.
  const archivedView = filter === "ARCHIVED";
  const archivedQ = useList<User>(archivedView ? "/users?archived=1" : null);
  const [form, setForm] = React.useState<{
    user: User | null;
    seed?: ProvisionSeed | null;
  } | null>(null);
  const [pwTarget, setPwTarget] = React.useState<User | null>(null);
  const [mailTarget, setMailTarget] = React.useState<User | null>(null);
  const [inviting, setInviting] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  /*
   * ── THE DEEP LINK FROM AN EMPLOYEE RECORD ────────────────────────────────
   *
   * "Provision account" on somebody's HR dossier arrives here as
   * `/control/users?provision=<employee_id>`, and this resolves it: it asks
   * the employees API who that is and opens the New-user dialog with their name,
   * email and employee link already filled in.
   *
   * Only the ID travels in the URL. Carrying the name and address as query
   * parameters would mean the form trusts whatever the link says a person is
   * called — the record is the source, and reading it here is one request.
   *
   * The parameter is then cleared with `replace`, so Back returns to the
   * employee rather than re-opening this dialog, and a refresh does not
   * resurrect a form the operator has already dealt with.
   */
  const [params, setParams] = useSearchParams();
  const provisionFor = params.get("provision");
  React.useEffect(() => {
    if (!provisionFor) return;
    let live = true;
    tenant<{
      provisioned: boolean;
      accounts: { user_id: string }[];
      suggested: ProvisionSeed | null;
    }>(`/employees/${provisionFor}/account`)
      .then((acc) => {
        if (!live) return;
        if (acc.suggested) setForm({ user: null, seed: acc.suggested });
        else
          setNotice(
            tr("That employee already has a login. It is in the list below."),
          );
      })
      .catch((err) => {
        if (live) setNotice(errMsg(err));
      })
      .finally(() => {
        if (!live) return;
        setParams(
          (prev) => {
            const p = new URLSearchParams(prev);
            p.delete("provision");
            return p;
          },
          { replace: true },
        );
      });
    return () => {
      live = false;
    };
  }, [provisionFor, setParams]);

  /** Re-send an activation link — the first one expired, or it bounced. */
  async function resendInvite(u: User) {
    setInviting(u.user_id);
    setNotice(null);
    try {
      await tenant(`/users/${u.user_id}/invite`, { method: "POST", body: {} });
      setNotice(tv("Invitation sent to {{name}}.", { name: u.email }));
    } catch (err) {
      setNotice(errMsg(err));
    } finally {
      setInviting(null);
    }
  }

  /**
   * Clear somebody's authenticator — the path for a lost phone with no recovery
   * code left (14401). It hands out NO credential: the account simply goes back
   * to having no second factor, and its owner re-enrols from My Security.
   *
   * Offered only on a row that HAS one, so it is not a button on every line
   * that does nothing.
   */
  async function resetMfa(u: User) {
    const ok = await confirmReset({
      title: tr("Reset this authenticator?"),
      body: tv("{{name}} will sign in with their password alone until they set a new one up. Their recovery codes stop working.", { name: u.full_name || u.email }),
      confirmLabel: tr("Reset Authenticator"),
      destructive: true,
    });
    if (!ok) return;
    setNotice(null);
    try {
      await tenant(`/users/${u.user_id}/2fa/reset`, { method: "POST", body: {} });
      setNotice(tv("Authenticator reset for {{name}}.", { name: u.email }));
      reload();
    } catch (err) {
      setNotice(errMsg(err));
    }
  }

  /**
   * Remove (owner decision D6, 15/12/2026). Someone who never signed in is
   * deleted; anyone else is archived and can be restored. What it destroys is
   * said here, at the point of commit, not on the page.
   */
  async function removeUser(u: User) {
    const name = u.full_name || u.email;
    const ok = await confirmReset({
      title: tv("Remove {{name}}?", { name }),
      body: u.last_login_at
        ? tv("{{name}} is signed out and archived: hidden from lists and pickers, with their name kept on everything they did. Restore brings them back from Archived.", { name })
        : tv("{{name}} has never signed in, so the account is deleted.", { name }),
      confirmLabel: tr("Remove User"),
      destructive: true,
    });
    if (!ok) return;
    setNotice(null);
    try {
      const out = await tenant<{ removed: "deleted" | "archived" }>(`/users/${u.user_id}`, { method: "DELETE" });
      setNotice(out.removed === "deleted" ? tv("{{name}} was deleted.", { name }) : tv("{{name}} was archived.", { name }));
      reload();
    } catch (err) {
      setNotice(errMsg(err));
    }
  }

  async function restoreUser(u: User) {
    setNotice(null);
    try {
      await tenant(`/users/${u.user_id}/restore`, { method: "POST", body: {} });
      setNotice(tv("{{name}} is back, with the roles they had.", { name: u.full_name || u.email }));
      archivedQ.reload();
      reload();
    } catch (err) {
      setNotice(errMsg(err));
    }
  }

  const all = React.useMemo(() => rows || [], [rows]);
  // One person's page (4 Dec 2026): `?user=<id>`, so it can be linked to
  // and Back returns to the list.
  const openUserId = params.get("user");
  const openUser = (id: string | null) =>
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      if (id) p.set("user", id);
      else p.delete("user");
      return p;
    });
  const list = (archivedView ? archivedQ.rows || [] : all).filter((u) => {
    if (filter === "NEW_EMAIL") {
      if (!u.new_work_email) return false;
    } else if (!archivedView && filter !== "ALL" && String(u.status || "").toUpperCase() !== filter) return false;
    const hay = `${u.full_name} ${u.email} ${u.username || ""}`.toLowerCase();
    return !q.trim() || hay.includes(q.trim().toLowerCase());
  });

  const columns: Column<User>[] = [
    {
      key: "full_name",
      label: tr("Name"),
      render: (r) => (
        <span className="font-medium text-foreground">{r.full_name}</span>
      ),
    },
    {
      key: "email",
      label: tr("Email"),
      render: (r) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="num text-muted-foreground">{r.email}</span>
          {/* What HR wrote since, beside the address it has not replaced (PPL-02). */}
          {!r.archived_at && r.new_work_email && <Pill tone="warn">{tr("Work Email Changed")}</Pill>}
        </span>
      ),
    },
    {
      key: "status",
      label: tr("Status"),
      // Removing someone who had signed in suspends and archives them; on
      // Archived their status read "Suspended", which is how it is stored,
      // not what happened to them (filmed 16/12/2026).
      render: (r) =>
        r.archived_at ? (
          <Pill tone="mute">{tr("Archived")}</Pill>
        ) : (
          <Pill tone={statusTone(r.status)}>{r.status ? enumLabel(r.status) : "—"}</Pill>
        ),
    },
    {
      key: "is_2fa_enabled",
      label: tr("2FA"),
      render: (r) =>
        r.is_2fa_enabled ? (
          <Pill tone="ok">{trc("On", "twofa")}</Pill>
        ) : (
          <Pill tone="mute">{trc("Off", "twofa")}</Pill>
        ),
    },
    {
      key: "last_login_at",
      label: tr("Last Sign-in"),
      render: (r) => dateFmt(r.last_login_at),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <RowActions>
          {/* Edit and Access stay on the row; the rest is behind ⋮ (audit U-06).
              Invite, Password, Reset Authenticator and Edit are `edit` on
              MOD-67, Remove is `delete` (app_user.routes.js). On a CEO's row a
              non-CEO is offered none of what only a CEO may do (D1). */}
          {archivedView ? (
            can("edit") && !(r.is_ceo && !shellAccess.isCeo) && (
              <Button size="sm" variant="outline" onClick={() => void restoreUser(r)}>
                {tr("Restore")}
              </Button>
            )
          ) : (
            <>
              {r.new_work_email && can("edit") && !(r.is_ceo && !shellAccess.isCeo) && (
                <Button size="sm" onClick={() => setMailTarget(r)}>
                  {tr("Confirm New Email")}
                </Button>
              )}
              {can("edit") && !(r.is_ceo && !shellAccess.isCeo) && (
                <Button size="sm" variant="outline" onClick={() => setForm({ user: r })}>
                  {tr("Edit")}
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => openUser(r.user_id)}>
                {tr("Access")}
              </Button>
              {can("edit") && !(r.is_ceo && !shellAccess.isCeo) && (
                <MoreMenu label={tv("User Actions: {{name}}", { name: r.full_name || r.email })} disabled={Boolean(inviting)}>
                  {/* Safer than handing out a password: they set their own,
                      and an expired invitation and a forgotten password are
                      the same errand, so it is offered to everyone. */}
                  <DropdownItem onSelect={() => void resendInvite(r)}>{tr("Send Invitation")}</DropdownItem>
                  <DropdownItem onSelect={() => setPwTarget(r)}>{tr("Set Password")}</DropdownItem>
                  {r.is_2fa_enabled && (
                    <DropdownItem onSelect={() => void resetMfa(r)}>{tr("Reset Authenticator")}</DropdownItem>
                  )}
                  {can("delete") && me?.user_id !== r.user_id && (
                    <>
                      <DropdownSeparator />
                      <DropdownItem destructive onSelect={() => void removeUser(r)}>
                        {tr("Remove User")}
                      </DropdownItem>
                    </>
                  )}
                </MoreMenu>
              )}
            </>
          )}
        </RowActions>
      ),
    },
  ];

  const active = all.filter(
    (u) => String(u.status || "").toUpperCase() === "ACTIVE",
  ).length;
  const twofa = all.filter((u) => u.is_2fa_enabled).length;
  // Offered while somebody is waiting for an answer, and until it is left.
  const newEmails = all.filter((u) => u.new_work_email).length;

  if (openUserId) {
    return (
      <PersonPage
        key={openUserId}
        userId={openUserId}
        roles={rolesQ.rows || []}
        people={all}
        onBack={() => openUser(null)}
        onChanged={reload}
      />
    );
  }

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={tr("Users")}
        description={tr("Tenant user accounts. Open a person to see and change everything they can do.")}
        action={
          can("create") && <Button onClick={() => setForm({ user: null })}>{tr("New User")}</Button>
        }
      />
      <HubTabs />
      <LiveUsersNotice className="mb-4" />
      {notice && (
        <Callout
          tone="info"
          className="mb-4"
          action={
            <Button size="sm" variant="ghost" onClick={() => setNotice(null)}>
              {tr("Dismiss")}
            </Button>
          }
        >
          {notice}
        </Callout>
      )}
      <KpiRow>
        <KpiTile label={tr("Users")} value={num(all.length)} />
        <KpiTile label={trc("Active", "count")} value={num(active)} />
        <KpiTile label={tr("Suspended / Locked")} value={num(all.length - active)} />
        <KpiTile
          label={tr("2FA Enrolled")}
          value={
            all.length ? percentFmt(Math.round((twofa / all.length) * 100)) : "—"
          }
          hint={tv("{{n}} of {{total}}", { n: num(twofa), total: num(all.length) })}
        />
      </KpiRow>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {["ALL", "ACTIVE", "SUSPENDED", "LOCKED", "ARCHIVED"].map((k) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={
                filter === k
                  ? "rounded-full border border-transparent bg-primary px-3.5 py-1.5 text-sm font-semibold text-primary-foreground shadow-sm"
                  : "rounded-full border border-border px-3.5 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
              }
            >
              {trc(k === "ALL" ? "All" : k.charAt(0) + k.slice(1).toLowerCase(), "count")}
            </button>
          ))}
          {(newEmails > 0 || filter === "NEW_EMAIL") && (
            <button
              onClick={() => setFilter("NEW_EMAIL")}
              className={
                filter === "NEW_EMAIL"
                  ? "rounded-full border border-transparent bg-primary px-3.5 py-1.5 text-sm font-semibold text-primary-foreground shadow-sm"
                  : "rounded-full border border-border px-3.5 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
              }
            >
              {tr("Work Email Changed")} <span className="num">{num(newEmails)}</span>
            </button>
          )}
        </div>
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tr("Search name or email…")}
          className="w-full max-w-xs"
        />
      </div>
      <DataList
        columns={columns}
        rows={(archivedView ? archivedQ.loading : loading) ? null : list}
        error={archivedView ? archivedQ.error : error}
        loading={archivedView ? archivedQ.loading : loading}
        rowKey={(r) => r.user_id}
        onRowClick={(r) => openUser(r.user_id)}
        empty={
          archivedView
            ? { title: tr("Nobody has been removed") }
            : { title: tr("No users"), hint: tr("Create the first user, or widen the filter.") }
        }
      />
      {form && (
        <UserForm
          user={form.user}
          seed={form.seed}
          roles={rolesQ.rows || []}
          onClose={() => setForm(null)}
          onSaved={reload}
        />
      )}
      {mailTarget && (
        <WorkEmailDialog
          // As the list has it now: HR may have written another one meanwhile.
          user={all.find((u) => u.user_id === mailTarget.user_id && u.new_work_email) || mailTarget}
          onClose={() => setMailTarget(null)}
          onSaved={reload}
        />
      )}
      {pwTarget && (
        <PasswordForm user={pwTarget} onClose={() => setPwTarget(null)} />
      )}
      {resetDialog}
    </section>
  );
}

/* ═══════════════════════════════ Roles ═══════════════════════════════════ */
