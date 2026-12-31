/**
 * Who may sign the paper being sent (SIG-23), in every Send window: a quotation,
 * a transit order, a delivery note and Send for Signature.
 *
 * Only a person the client told us may sign can sign, and the code goes to THEIR
 * address. So the window says who they are; when there is nobody yet it asks for
 * one, right there, filled in from the contact the paper is sent to. The person
 * named is listed for this kind of paper only: the Signatories tab says more.
 *
 *   const signer = useSignatoryAsk(defaults.signatories, contact);
 *   <SignatoryAsk ask={signer} />
 *   const named = signer.read();   // null: not complete, the errors are on screen
 *   if (!named) return;
 *   send({ ...body, ...named });   // `signatory`, or nothing to name
 */
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { tr, tv } from "@/lib/i18n";
import type { SignatoryAskState } from "@/lib/use-signatory-ask";

export function SignatoryAsk({ ask, disabled }: { ask: SignatoryAskState; disabled?: boolean }) {
  const { who, draft, errors } = ask;
  if (!who) return null;
  return (
    <section aria-label={tr("Who May Sign")} className="space-y-2 rounded-lg border bg-muted/40 p-3">
      <Field
        label={ask.needed ? tv("Who May Sign for {{company}}?", { company: who.company }) : tr("Who May Sign")}
        about={tr("Only a person on this list can sign. The code to sign goes to their own email address, whoever this email is sent to.")}
      >
        {who.people.length ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ul className="space-y-0.5 text-sm">
              {who.people.map((p) => (
                <li key={p.signatory_id} className="break-words text-foreground">
                  {[p.full_name, p.role].filter(Boolean).join(" · ")} <span className="text-muted-foreground">{p.email}</span>
                </li>
              ))}
            </ul>
            {ask.asking ? null : (
              <Button size="sm" variant="outline" disabled={disabled} onClick={ask.add}>
                {tr("Add Someone")}
              </Button>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{tr("Nobody is listed yet. Name the person the client says can sign.")}</p>
        )}
      </Field>
      {ask.asking ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={tr("Full Name")} required error={errors.full_name}>
            <Input value={draft.full_name} disabled={disabled} onChange={(e) => ask.set({ full_name: e.target.value })} />
          </Field>
          <Field label={tr("Role")} error={errors.role}>
            <Input value={draft.role} disabled={disabled} onChange={(e) => ask.set({ role: e.target.value })} />
          </Field>
          <Field label={tr("Their Email")} required error={errors.email} className="sm:col-span-2">
            <Input type="email" value={draft.email} disabled={disabled} onChange={(e) => ask.set({ email: e.target.value })} />
          </Field>
          {ask.needed ? null : (
            <div className="sm:col-span-2">
              <Button size="sm" variant="ghost" disabled={disabled} onClick={ask.cancel}>
                {tr("Cancel")}
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
