/**
 * The form a login is made and changed with: New User on the list, Edit on the
 * person's own page.
 */

import * as React from "react";
import { tr, trc } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { errMsg } from "@/lib/use-resource";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { tenant, ApiError } from "@/lib/api-client";
import { tokenStore } from "@/lib/token-store";
import { EmployeeSelect } from "@/components/employee-select";
import { type EmployeeOption } from "@/lib/employee-search";
import { PasswordRules } from "@/components/password-rules";
import { passwordMeetsPolicy } from "@/lib/password-policy";
import { useShell } from "@/app/layout/shell-context";
import { useAuth } from "@/app/auth/auth-context";
import { useList } from "@/lib/use-resource";
import { type User, type Role } from "./shared";
import { RoleChips, sameRoles } from "./role-chips";

/** What "Provision account" on an employee record hands over: the person to
 *  create the login for, resolved server-side from their employee row. Passed as
 *  props rather than read from the URL inside the form, so the form has one way
 *  of being told who it is for. */
export type ProvisionSeed = {
  employee_id: string;
  full_name: string;
  email: string;
};

export function UserForm({
  user,
  roles,
  seed,
  onClose,
  onSaved,
  onCreated,
}: {
  user: User | null;
  roles: Role[];
  /** Pre-fill for a login being provisioned from an employee record. */
  seed?: ProvisionSeed | null;
  onClose: () => void;
  onSaved: () => void;
  /** A new login was made: called as the window closes, so its page can open. */
  onCreated?: (created: User) => void;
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
  // moves only to the record's work email (confirmed on their page, not typed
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
  const [createdUnsent, setCreatedUnsent] = React.useState<User | null>(null);
  const close = () => {
    onClose();
    if (createdUnsent) onCreated?.(createdUnsent);
  };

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
              tr("The account was created, but the invitation email could not be sent. Send it again with Send Invitation, in the menu on their page."),
          );
          // The account EXISTS, so the list has to refresh — but the dialog
          // stays open, because closing it would take the only notice that the
          // invitation never went out off the screen with it.
          setCreatedUnsent(created);
          onSaved();
          return;
        }
        onSaved();
        onClose();
        onCreated?.(created);
        return;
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
      onClose={close}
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
            about={emailFromRecord ? tr("They sign in with it. A new one is written as the work email on their employee record, then confirmed on their page in Users.") : undefined}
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
            <Button type="button" onClick={close}>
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
