/**
 * ZohoConnectForm: "Sign in with Zoho", three fields and a button.
 *
 * ── WHY IT IS SHORT ─────────────────────────────────────────────────────────
 *
 * A Zoho mailbox needs the same five server settings as any other IMAP
 * mailbox, and every one of them is knowable without asking: the domain's MX
 * names the Zoho data centre, the host names follow from it, the ports and
 * encryption are fixed, and the username is the address. So the form asks for
 * what only the person knows (a name, the address, the password) and the
 * server fills in the rest (mail.service `zohoTransport`). It never sends a
 * host: the server would ignore one anyway.
 *
 * ── WHAT A REFUSAL USUALLY MEANS ────────────────────────────────────────────
 *
 * A wrong password, said as a wrong password. Zoho answers a mistyped password
 * with "Invalid credentials", and the window says exactly that, in the
 * reader's language, naming the address and where they sign in to Zoho Mail
 * (`cause: "wrong_password"` from the server). It used to open with three
 * guesses and Zoho's raw reply, and on 10/12/2026 sent the owner to switch IMAP
 * on for everyone when one password was simply wrong.
 *
 * IMAP switched off, and a password that must be changed first, are told
 * apart by the server from Zoho's own words and arrive as their own sentence.
 * The one other cause of "Invalid credentials" (two-step sign-in, which wants
 * an app password) is the ⓘ on the password field. The person can type another
 * password right there, which re-tests without creating a second mailbox.
 *
 * Used for a person's own mailbox (My Mailbox) and for a team address
 * (Company Mail), from the connect chooser's Zoho card and from any connect
 * form that notices, while the address is typed, that its mail is on Zoho.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Modal } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { errMsg } from "@/lib/use-resource";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/mail-api";
import type { ConnectScope } from "./connect-method-modal";

type Saved = { id: string; address: string; ok: boolean; error: string | null };

/** What the window says about a refusal: the server's cause, in the reader's language. */
function refusalText(saved: Saved, test: api.TestResult | undefined): string | null {
  if (saved.ok) return null;
  if (test && test.cause === "wrong_password") {
    return tv("Zoho says this password is wrong for {{address}}. Use the password you sign in to {{site}} with.", {
      address: saved.address,
      site: test.sign_in_site || "mail.zoho.com",
    });
  }
  return (test && test.error) || null;
}

export function ZohoConnectForm({
  scope,
  initialEmail = "",
  initialDisplayName = "",
  offerDefault = false,
  initialMakeDefault = false,
  title,
  onClose,
  onDone,
}: {
  scope: ConnectScope;
  initialEmail?: string;
  initialDisplayName?: string;
  /** Show "Make this my default": only on a personal connect by somebody who already has a mailbox. */
  offerDefault?: boolean;
  initialMakeDefault?: boolean;
  title?: string;
  onClose: () => void;
  /** Called after every save, successful or not, so the list behind can refresh. */
  onDone: () => void;
}) {
  const shared = scope.kind === "shared";
  const [email, setEmail] = React.useState(initialEmail);
  const [displayName, setDisplayName] = React.useState(
    initialDisplayName || (scope.kind === "shared" ? scope.label || "" : ""),
  );
  const [password, setPassword] = React.useState("");
  const [makeDefault, setMakeDefault] = React.useState(initialMakeDefault);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [saved, setSaved] = React.useState<Saved | null>(null);

  function remember(r: { email_connection_id: string; email_address: string; status?: string; test?: api.TestResult }) {
    const ok = String(r.status || "").toUpperCase() === "CONNECTED";
    const next: Saved = { id: r.email_connection_id, address: r.email_address || email, ok, error: null };
    setSaved({ ...next, error: refusalText(next, r.test) });
    setPassword("");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (saved && !saved.ok) {
        // The mailbox already exists; a second create would be refused as
        // "already connected". Put the new password on the one we made.
        remember(await api.retryZohoPassword(saved.id, password));
      } else if (scope.kind === "shared") {
        remember(await api.createZohoSharedMailbox({
          email_address: email.trim(),
          display_name: displayName || undefined,
          password,
          catalogue_key: scope.catalogue_key ?? null,
          department: scope.department ?? null,
        }) as unknown as Parameters<typeof remember>[0]);
      } else {
        remember(await api.connectZoho({
          email_address: email.trim(),
          display_name: displayName || undefined,
          password,
          make_default: offerDefault ? makeDefault : undefined,
        }));
      }
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const retrying = !!saved && !saved.ok;

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={title || (shared ? tr("Set Up a Zoho Team Address") : tr("Sign in with Zoho"))}
      description={tr("Your address and its password. The server settings are filled in for you.")}
    >
      {saved?.ok ? (
        <div className="space-y-3">
          <Callout tone="ok">{tv("Connected: {{address}}", { address: saved.address })}</Callout>
          <div className="flex justify-end">
            <Button type="button" onClick={onClose}>{tr("Done")}</Button>
          </div>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={submit}>
          {retrying && (
            <ErrorState message={saved?.error || tr("Zoho refused the sign-in.")} />
          )}
          <Field label={tr("Display Name")}>
            <Input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              // @french:keep a sample name
              placeholder={shared ? tr("Operations") : "Ada Lovelace"}
              disabled={retrying}
            />
          </Field>
          <Field label={tr("Email Address")} required>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={tr("you@yourcompany.com")}
              type="email"
              autoComplete="off"
              disabled={retrying}
            />
          </Field>
          <Field
            label={tr("Password")}
            required
            about={tr("If two-step sign-in is on for this address, use an app password from Zoho Accounts (Security, App Passwords).")}
            aboutLabel={tr("About the Zoho password")}
          >
            <Input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type="password"
              autoComplete="off"
            />
          </Field>
          {offerDefault && !shared && !retrying && (
            <Checkbox
              checked={makeDefault}
              onCheckedChange={setMakeDefault}
              label={tr("Make this my default")}
            />
          )}
          {error != null && <ErrorState message={errMsg(error)} />}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{tr("Cancel")}</Button>
            <Button
              type="submit"
              loading={busy}
              disabled={busy || !password || (!retrying && !email.trim())}
            >
              {retrying ? tr("Try Again") : tr("Connect and Test")}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
