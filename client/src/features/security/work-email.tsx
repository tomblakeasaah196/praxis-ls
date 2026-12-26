/**
 * "Work Email Changed": an administrator's answer (PPL-02, owner decision D15).
 *
 * HR writes a person's work email on their employee record. It does not touch
 * the address they sign in with, which is the key to the account: that changes
 * here, when somebody who runs the accounts has read both and says so. The
 * other answer, keeping the one in use, is one press away too, so the question
 * does not stay on the screen for ever.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Modal } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { tenant } from "@/lib/api-client";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { type User } from "./shared";

/** The two addresses, and the two answers. */
export function WorkEmailDialog({
  user,
  onClose,
  onSaved,
}: {
  user: User;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = React.useState<"use" | "keep" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const name = user.full_name || user.email;

  async function answer(use: boolean) {
    setBusy(use ? "use" : "keep");
    setError(null);
    try {
      // With the address that was read: if HR wrote another one meanwhile, the
      // server refuses instead of confirming one nobody looked at.
      await tenant(`/users/${user.user_id}/work-email`, {
        method: "POST",
        body: { email: user.new_work_email, use },
      });
      toast.success(
        use
          ? tv("{{name}} now signs in with {{email}}.", { name, email: user.new_work_email || "" })
          : tv("{{name}} keeps signing in with {{email}}.", { name, email: user.email }),
      );
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
      onSaved();
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Work Email Changed")}
      description={tv("{{name}}'s employee record has a new work email. They sign in with the old one until you confirm it.", { name })}
    >
      <div className="space-y-4">
        <p className="font-medium text-foreground">{name}</p>
        <dl className="grid gap-3 rounded-lg border px-4 py-3 text-sm sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="micro">{tr("Signs in with")}</dt>
            <dd className="num break-all font-medium text-foreground">{user.email}</dd>
          </div>
          <div className="min-w-0">
            <dt className="micro">{tr("New work email")}</dt>
            <dd className="num break-all font-medium text-foreground">{user.new_work_email}</dd>
          </div>
        </dl>
        <p className="text-sm text-muted-foreground">
          {tr("With the new email, both addresses get a message. The password stays the same.")}
        </p>
        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" disabled={Boolean(busy)} onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="button" variant="outline" loading={busy === "keep"} disabled={Boolean(busy)} onClick={() => void answer(false)}>
            {tr("Keep the Current Email")}
          </Button>
          <Button type="button" loading={busy === "use"} disabled={Boolean(busy)} onClick={() => void answer(true)}>
            {tr("Use the New Email")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** The same question on the person's own page, where HR's link lands. */
export function WorkEmailNotice({
  user,
  canAnswer,
  onChanged,
}: {
  user: User | undefined;
  /** `edit` on Users, and never a CEO's account by somebody who is not one. */
  canAnswer: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  if (!user?.new_work_email) return null;
  return (
    <>
      <Callout
        tone="warn"
        title={tr("Work Email Changed")}
        action={
          canAnswer && (
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
              {tr("Confirm New Email")}
            </Button>
          )
        }
      >
        {tv("Their employee record now says {{email}}. They still sign in with {{current}}.", {
          email: user.new_work_email,
          current: user.email,
        })}
      </Callout>
      {open && <WorkEmailDialog user={user} onClose={() => setOpen(false)} onSaved={onChanged} />}
    </>
  );
}
