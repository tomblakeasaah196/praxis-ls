/**
 * Comms → Setup → Company Mail → System Email (administrators).
 *
 * The shared SMTP login the product's own emails go out through: OTPs,
 * invoices, notifications. Secrets are write-only: blank keeps the current
 * value. The DNS setup guide opens from the section's one button.
 *
 * This used to be a tab of its own ("Senders & Channels") that drew a second
 * page header, a "Back to inbox" button and a troubleshooting card inside the
 * tab, under a paragraph about "section senders" that Review #25 had already
 * removed. It is now the third section of the Company Mail tab and nothing
 * else: the form, Test, Save and the guide.
 *
 * ── THE FROM ADDRESS (3 Dec 2026) ───────────────────────────────────────────
 *
 * This form had no From field, so a tenant could save its own SMTP and no
 * sender. The API then fell back to the Praxis no-reply address, the tenant's
 * own server refused to send as it ("Sender is not allowed to relay"), and
 * every message failed, password resets included. The From is now a field,
 * pre-filled with the SMTP user while the operator has not typed one, and Test
 * says when it is not the signed-in account. The API side is `resolveMail`;
 * the rules both sides share are `@praxis/shared` systemEmail.
 */
import { tr, trc } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import * as React from "react";
import { systemEmail } from "@shared";
import { Callout } from "@/components/ui/callout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Pill } from "@/components/ui/pill";
import { Panel } from "@/components/ui/panel";
import { useResource, errMsg } from "@/lib/use-resource";
import * as scapi from "@/lib/smartcomm-api";
import { useCan } from "@/lib/route-access";
import { useToast } from "@/components/ui/toast";
import { SmtpErrorGuide } from "@/components/mail/smtp-guide";
import { MailSetupWizard } from "./mail-setup-wizard";
import { senderFieldsFrom } from "./system-email-sender";

/* Live test result line for the SMTP card. */
function TestLine({ result }: { result: scapi.TestResult | null }) {
  if (!result) return null;
  // A message the API wrote for a person (it carries a code) is shown whole:
  // MAIL_FROM_MISSING names its fix in its last words. A raw server reply is
  // cut, because it can run to a paragraph of protocol.
  const error = serverWords(String(result.error || "")) || tr("Failed");
  return result.ok ? (
    <span className="micro text-[rgb(var(--ok))]">
      ✓ {trc("Connected", "account")}
      {typeof result.smtp_host === "string" ? ` · ${result.smtp_host}` : ""}
    </span>
  ) : (
    <span className="micro text-[rgb(var(--bad))]">
      ✗ {result.code ? error : error.slice(0, 80)}
    </span>
  );
}

/**
 * Connected, but signed in as one mailbox and sending as another. Not a
 * failure: an alias of the account is allowed by every provider. It is the
 * exact shape of the 3 Dec 2026 outage, so it is said where the Test is read.
 */
function FromMismatch({ result }: { result: scapi.TestResult | null }) {
  if (!result || !result.ok || result.from_matches_user !== false) return null;
  return (
    <Callout tone="warn" className="mt-3">
      {tr("Connected, but the From address is not the SMTP user. The server may refuse to send unless it is an alias of that account.")}
    </Callout>
  );
}

type EmailForm = {
  smtp_host: string;
  smtp_port: string;
  smtp_user: string;
  smtp_pass: string;
  from: string;
  from_name: string;
  reply_to: string;
};

/** The shared rule, said in the field: blank is fine, anything else must be an address. */
function addressError(v: string): string | undefined {
  const t = v.trim();
  return t && !systemEmail.isEmailAddress(t) ? tr(systemEmail.ADDRESS_MESSAGE) : undefined;
}

/**
 * The PUT body for the System Email form.
 *
 * An absent key is "leave it alone" to the API, so a field the operator EMPTIED
 * has to travel as `null` or the old value comes back on the next open (an SMTP
 * user deleted to move to an unauthenticated relay stayed in place). A blank is
 * only sent as `null` when the saved config HELD a value; the password is
 * write-only, so a blank one always means "keep the stored secret".
 */
function emailConfigBody(f: EmailForm, saved: scapi.CommsConfig["email"] | undefined) {
  const held = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== "";
  const text = (typed: string, before: unknown) =>
    typed.trim() || (held(before) ? null : undefined);
  return {
    smtp_host: text(f.smtp_host, saved?.smtp_host),
    smtp_port:
      f.smtp_port.trim() === ""
        ? held(saved?.smtp_port)
          ? null
          : undefined
        : Number(f.smtp_port),
    smtp_user: text(f.smtp_user, saved?.smtp_user),
    smtp_pass: f.smtp_pass || undefined,
    from: text(f.from, saved?.from),
    from_name: text(f.from_name, saved?.from_name),
    reply_to: text(f.reply_to, saved?.reply_to),
  };
}

export function SystemEmailSection() {
  const [guideOpen, setGuideOpen] = React.useState(false);
  const cfg = useResource(() => scapi.getCommsConfig(), []);
  const em = cfg.data?.email;
  // Saving and testing the system SMTP login are `create` on Email Setup
  // (MOD-64S, `PUT /smartcomm/config/email`, `POST …/email/test`).
  const can = useCan("MOD-64S");
  const toast = useToast();

  // SMTP
  const [emF, setEmF] = React.useState<EmailForm>({
    smtp_host: "",
    smtp_port: "",
    smtp_user: "",
    smtp_pass: "",
    from: "",
    from_name: "",
    reply_to: "",
  });
  /** The From is the pre-filled SMTP user and has not been typed over. */
  const [fromFollowsUser, setFromFollowsUser] = React.useState(false);
  /** Field errors are shown once a field is left, or on Save. */
  const [touched, setTouched] = React.useState<{ from?: boolean; reply_to?: boolean }>({});
  const [emBusy, setEmBusy] = React.useState(false);
  const [emTest, setEmTest] = React.useState<scapi.TestResult | null>(null);
  const [emErr, setEmErr] = React.useState<unknown>(null);
  /**
   * The form as the saved config fills it. Test tests what is SAVED
   * (`POST …/email/test` reads the stored login), so while the form differs
   * from this, Test waits for Save (audit S7): it used to test the old login
   * and report on settings nobody was looking at.
   */
  const [loaded, setLoaded] = React.useState<EmailForm | null>(null);
  React.useEffect(() => {
    if (!em) return;
    const sender = senderFieldsFrom(em);
    const next: EmailForm = {
      smtp_host: em.smtp_host || "",
      smtp_port: em.smtp_port ? String(em.smtp_port) : "",
      smtp_user: em.smtp_user || "",
      smtp_pass: "",
      from: sender.from,
      from_name: sender.from_name,
      reply_to: sender.reply_to,
    };
    setEmF(next);
    setLoaded(next);
    setFromFollowsUser(sender.fromFollowsUser);
  }, [em]);
  const unsaved = !!loaded && (Object.keys(loaded) as (keyof EmailForm)[]).some((k) => emF[k] !== loaded[k]);
  const fromError =
    addressError(emF.from) ??
    (systemEmail.fromRequired(emF.smtp_host, emF.smtp_user, emF.from)
      ? tr(systemEmail.FROM_REQUIRED_MESSAGE)
      : undefined);
  const replyError = addressError(emF.reply_to);
  async function saveEm(e: React.FormEvent) {
    e.preventDefault();
    setTouched({ from: true, reply_to: true });
    if (fromError || replyError) return;
    setEmBusy(true);
    setEmErr(null);
    setEmTest(null);
    try {
      await scapi.setEmailConfig(emailConfigBody(emF, em));
      setEmF((s) => ({ ...s, smtp_pass: "" }));
      // What was saved is what the form now holds, so Test may run on it.
      setLoaded({ ...emF, smtp_pass: "" });
      toast.success(tr("System email saved."));
      cfg.reload();
    } catch (err) {
      setEmErr(err);
    } finally {
      setEmBusy(false);
    }
  }
  async function testEm() {
    setEmTest(null);
    setEmErr(null);
    try {
      setEmTest(await scapi.testEmail());
    } catch (err) {
      setEmErr(err);
    }
  }

  return (
    <Panel
      title={tr("System Email")}
      action={
        <span className="flex items-center gap-2">
          <Pill tone={em?.pass_set ? "ok" : "warn"}>
            {em?.pass_set ? tr("Password Set") : tr("Not Set")}
          </Pill>
          {/* The guide verifies and sends through this login, which is
              `create` here: offered only to a role that can finish it
              (audit S5). Without it, it dead-ended at step 3. */}
          {can("create") && (
            <Button size="sm" variant="outline" onClick={() => setGuideOpen(true)}>
              {tr("Setup Guide")}
            </Button>
          )}
        </span>
      }
    >
      {/* noValidate: the browser's own "please enter an email" bubble is not
          the tenant's, and not translated. Our field errors say it instead. */}
      <form onSubmit={saveEm} noValidate>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("SMTP Host")}>
            <Input
              value={emF.smtp_host}
              onChange={(e) =>
                setEmF((s) => ({ ...s, smtp_host: e.target.value }))
              }
              placeholder={tr("smtp.provider.com")}
            />
          </Field>
          <Field label={tr("SMTP Port")}>
            <Input
              type="number"
              className="num"
              value={emF.smtp_port}
              onChange={(e) =>
                setEmF((s) => ({ ...s, smtp_port: e.target.value }))
              }
              placeholder="587"
            />
          </Field>
          <Field label={tr("SMTP User")}>
            <Input
              value={emF.smtp_user}
              onChange={(e) => {
                const v = e.target.value;
                setEmF((s) => ({
                  ...s,
                  smtp_user: v,
                  // Follows the sign-in until the operator types a From of
                  // their own, and only while the sign-in is an address.
                  ...(fromFollowsUser
                    ? { from: systemEmail.isEmailAddress(v.trim()) ? v.trim() : "" }
                    : {}),
                }));
              }}
              placeholder={trc("apikey / user", "example")}
            />
          </Field>
          <Field
            label={tr("SMTP Password")}
            hint={em?.pass_set ? tr("Leave blank to keep the current password.") : undefined}
          >
            <Input
              type="password"
              value={emF.smtp_pass}
              onChange={(e) =>
                setEmF((s) => ({ ...s, smtp_pass: e.target.value }))
              }
              placeholder="••••••"
            />
          </Field>
          <Field
            label={tr("From Address")}
            about={tr("Most mail servers only send as the account you sign in with, or an alias of it. It starts as the SMTP user.")}
            error={touched.from ? fromError : undefined}
          >
            <Input
              type="email"
              value={emF.from}
              onChange={(e) => {
                setFromFollowsUser(false);
                setEmF((s) => ({ ...s, from: e.target.value }));
              }}
              onBlur={() => setTouched((t) => ({ ...t, from: true }))}
              placeholder={trc("name@company.com", "example")}
            />
          </Field>
          <Field
            label={tr("From Name")}
            about={tr("The name people see beside the address, such as your company name.")}
          >
            <Input
              value={emF.from_name}
              maxLength={systemEmail.MAX_NAME}
              onChange={(e) =>
                setEmF((s) => ({ ...s, from_name: e.target.value }))
              }
            />
          </Field>
          <Field
            label={tr("Reply-To")}
            about={tr("Where replies go, when that is not the From address.")}
            error={touched.reply_to ? replyError : undefined}
          >
            <Input
              type="email"
              value={emF.reply_to}
              onChange={(e) =>
                setEmF((s) => ({ ...s, reply_to: e.target.value }))
              }
              onBlur={() => setTouched((t) => ({ ...t, reply_to: true }))}
              placeholder={trc("name@company.com", "example")}
            />
          </Field>
        </div>
        <FromMismatch result={emTest} />
        {emErr != null && (
          <div className="mt-2">
            <ErrorState message={errMsg(emErr)} />
            <SmtpErrorGuide err={emErr} />
          </div>
        )}
        {emTest && !emTest.ok && (
          <SmtpErrorGuide code={emTest.code} message={emTest.error} />
        )}
        <div className="mt-3 flex items-center justify-end gap-3">
          {unsaved && can("create") ? (
            // @prose:keep the reason Test is greyed, said beside it while it is
            <span className="micro text-muted-foreground">{tr("Save first, then test.")}</span>
          ) : (
            <TestLine result={emTest} />
          )}
          {can("create") && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={testEm}
                disabled={emBusy || unsaved}
              >
                {trc("Test", "connection")}
              </Button>
              <Button type="submit" size="sm" loading={emBusy} disabled={emBusy}>
                {tr("Save")}
              </Button>
            </>
          )}
        </div>
      </form>

      {guideOpen && (
        <MailSetupWizard
          open
          onClose={() => setGuideOpen(false)}
          onDone={() => setGuideOpen(false)}
        />
      )}
    </Panel>
  );
}
