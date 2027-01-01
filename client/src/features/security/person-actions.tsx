/**
 * What may be done to one login, on that person's own page (owner, 31/12/2026:
 * the row opens, the actions are on the page). The pencil edits the record,
 * the three dots hold the rest, and an archived person has Restore alone.
 *
 * Who may do what is the server's rule, asked here so a refusal is not
 * offered: edit, invite, password and authenticator are `edit` on MOD-67,
 * Remove is `delete` (app_user.routes.js). On a CEO's account a non-CEO is
 * offered none of what only a CEO may do (D1).
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { errMsg } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { useCan } from "@/lib/route-access";
import { useShell } from "@/app/layout/shell-context";
import { useAuth } from "@/app/auth/auth-context";
import { UserForm } from "./user-form";
import { PasswordForm } from "./user-password-form";
import { type Role, type User } from "./shared";

export function PersonActions({
  user,
  isCeo,
  roles,
  onChanged,
  onGone,
}: {
  /** The login as the server has it now. */
  user: User;
  isCeo: boolean;
  roles: Role[];
  /** Something about them changed: the page and the list are read again. */
  onChanged: () => void;
  /** They were removed: nothing is left on this page to act on. */
  onGone: () => void;
}) {
  const can = useCan("MOD-67");
  const { access } = useShell();
  const { user: me } = useAuth();
  const toast = useToast();
  const [confirm, dialog] = useConfirm();
  // The login as it was when Edit was pressed: a refresh behind the window must
  // not start the form again and lose what was typed.
  const [editing, setEditing] = React.useState<User | null>(null);
  const [settingPassword, setSettingPassword] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const name = user.full_name || user.email;

  if (!can("edit") || (isCeo && !access.isCeo)) return null;

  /** One write, its word when it is done, and the server's reason when it is not. */
  async function act(write: () => Promise<string>, after?: () => void) {
    setBusy(true);
    try {
      toast.success(await write());
      after?.();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  /** Send an activation link: the first one expired, bounced, or was never sent. */
  const invite = () =>
    act(async () => {
      await tenant(`/users/${user.user_id}/invite`, { method: "POST", body: {} });
      return tv("Invitation sent to {{name}}.", { name: user.email });
    });

  /**
   * Clear somebody's authenticator: the path for a lost phone with no recovery
   * code left (14401). It hands out NO credential: the account goes back to
   * having no second factor, and its owner enrols again from My Security.
   */
  async function resetMfa() {
    const ok = await confirm({
      title: tr("Reset this authenticator?"),
      body: tv("{{name}} will sign in with their password alone until they set a new one up. Their recovery codes stop working.", { name }),
      confirmLabel: tr("Reset Authenticator"),
      destructive: true,
    });
    if (!ok) return;
    await act(async () => {
      await tenant(`/users/${user.user_id}/2fa/reset`, { method: "POST", body: {} });
      return tv("Authenticator reset for {{name}}.", { name: user.email });
    }, onChanged);
  }

  /**
   * Remove (owner decision D6, 15/12/2026). Someone who never signed in is
   * deleted; anyone else is archived and can be restored. What it destroys is
   * said here, at the point of commit, not on the page.
   */
  async function remove() {
    const ok = await confirm({
      title: tv("Remove {{name}}?", { name }),
      body: user.last_login_at
        ? tv("{{name}} is signed out and archived: hidden from lists and pickers, with their name kept on everything they did. Restore brings them back from Archived.", { name })
        : tv("{{name}} has never signed in, so the account is deleted.", { name }),
      confirmLabel: tr("Remove User"),
      destructive: true,
    });
    if (!ok) return;
    await act(async () => {
      const out = await tenant<{ removed: "deleted" | "archived" }>(`/users/${user.user_id}`, { method: "DELETE" });
      return out.removed === "deleted" ? tv("{{name}} was deleted.", { name }) : tv("{{name}} was archived.", { name });
    }, onGone);
  }

  const restore = () =>
    act(async () => {
      await tenant(`/users/${user.user_id}/restore`, { method: "POST", body: {} });
      return tv("{{name}} is back, with the roles they had.", { name });
    }, onChanged);

  if (user.archived_at) {
    return (
      <Button loading={busy} disabled={busy} onClick={() => void restore()}>
        {tr("Restore")}
      </Button>
    );
  }

  return (
    <>
      <Button variant="outline" onClick={() => setEditing(user)}>
        {tr("Edit")}
      </Button>
      <MoreMenu label={tv("User Actions: {{name}}", { name })} disabled={busy}>
        {/* Safer than handing out a password: they set their own, and an
            expired invitation and a forgotten password are the same errand,
            so it is offered for everyone. */}
        <DropdownItem onSelect={() => void invite()}>{tr("Send Invitation")}</DropdownItem>
        <DropdownItem onSelect={() => setSettingPassword(true)}>{tr("Set Password")}</DropdownItem>
        {user.is_2fa_enabled && (
          <DropdownItem onSelect={() => void resetMfa()}>{tr("Reset Authenticator")}</DropdownItem>
        )}
        {can("delete") && me?.user_id !== user.user_id && (
          <>
            <DropdownSeparator />
            <DropdownItem destructive onSelect={() => void remove()}>
              {tr("Remove User")}
            </DropdownItem>
          </>
        )}
      </MoreMenu>
      {dialog}
      {editing && (
        <UserForm user={editing} roles={roles} onClose={() => setEditing(null)} onSaved={onChanged} />
      )}
      {settingPassword && <PasswordForm user={user} onClose={() => setSettingPassword(false)} />}
    </>
  );
}
