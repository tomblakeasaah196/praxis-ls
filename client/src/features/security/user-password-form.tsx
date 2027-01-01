/** Setting somebody's password, from their own page. */

import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { errMsg } from "@/lib/use-resource";
import { Callout } from "@/components/ui/callout";
import { tenant } from "@/lib/api-client";
import { PasswordRules } from "@/components/password-rules";
import { passwordMeetsPolicy } from "@/lib/password-policy";
import { type User } from "./shared";

export function PasswordForm({ user, onClose }: { user: User; onClose: () => void }) {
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
