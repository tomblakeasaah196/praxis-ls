/**
 * Comms → Setup → My mailbox.
 *
 * One person, one professional address. This is the whole surface a
 * non-administrator gets, so it has to answer three questions without help:
 * is my mail working, what is it doing, and how do I connect it.
 *
 * ── WHY THE cPANEL BUTTON IS FIRST ──────────────────────────────────────────
 *
 * The first tenant runs cPanel, and this programme deliberately does one
 * provider properly rather than four adequately. cPanel mail is predictable —
 * mail.<domain>, IMAP 993 SSL, SMTP 465 SSL — which turns a five-field form into
 * a two-field one. The single most common reason a cPanel mailbox fails to
 * authenticate is that the username is the FULL address rather than the part
 * before the @, so the preset fills that in and says so rather than letting the
 * user discover it from a rejection.
 *
 * ── SEVERAL MAILBOXES OF YOUR OWN ───────────────────────────────────────────
 *
 * There used to be no "add another" button, because one personal mailbox per
 * person was a unique index in the database. The owner lifted that on 2 Dec
 * 2026 (migration 14780): somebody with two working addresses connects both,
 * each private to them. So every personal mailbox is listed with its own Test,
 * Sync Now and actions, "Add Mailbox" opens the same chooser, and the chooser
 * offers "Make this my default" (off unless ticked; a first mailbox becomes
 * the default by itself).
 *
 * ── ZOHO IS NOTICED, NOT ONLY CHOSEN ────────────────────────────────────────
 *
 * The chooser has a "Sign in with Zoho" card, and the long form below also
 * switches to the Zoho form by itself the moment the address it is given turns
 * out to be on Zoho (`useZohoDetect`, by MX, for any domain).
 *
 * ── AND WHY "CONNECT" NOW ASKS A QUESTION FIRST ─────────────────────────────
 *
 * The button used to open the cPanel wizard directly, which is the right first
 * guess for the first tenant and a dead end for the next one: a company whose
 * custom domain sits on Microsoft 365 has NO password that can work — Exchange
 * Online retired Basic auth for IMAP/POP in 2022 and for SMTP AUTH in April
 * 2026 — so every field in that wizard was answerable and the result could only
 * ever be an authentication failure. Microsoft consent existed, but only on the
 * Connections tab (since removed), which is not where a person is sent to
 * connect their mailbox. `<ConnectMethodModal>` asks the one question that decides which of
 * the two routes is even possible, and it is the same component the shared
 * mailbox screens use.
 *
 * ── THERE IS, HOWEVER, A WAY OUT ────────────────────────────────────────────
 *
 * There was not. A person could connect their mailbox here and then had no way
 * to disconnect it — this page pointed at "Mailbox → Mailboxes", an
 * administrator's screen most people cannot open, where the only action was
 * "Retire": it stopped the sync and left the stored IMAP password behind.
 *
 * "Disconnect" is the action people actually mean. It archives the connection
 * AND deletes the credential, and it says plainly that no mail is deleted —
 * because "disconnect" reads as "delete my email" to most people, and the
 * difference matters the first time somebody needs last March's bill of lading.
 *
 * ── TEST, SYNC AND SETTINGS ARE ON THE MAILBOX ──────────────────────────────
 *
 * They were on a separate "Connections" tab that listed this same mailbox a
 * second time (tenant review, 16 Nov 2026: "at most two tabs for setup").
 * Test and Sync Now are the two buttons a person with a mail problem presses;
 * Edit Settings is for the day the password changes on the mail server.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Modal } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { InfoHint } from "@/components/ui/info-hint";
import { ChevronIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { Pill } from "@/components/ui/pill";
import { PageHeader } from "@/components/data-list";
import { useResource, errMsg } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { SmtpErrorGuide } from "@/components/mail/smtp-guide";
import { DisconnectMailboxDialog } from "@/components/mail/disconnect-mailbox-dialog";
import { SmtpSignInFields } from "@/components/mail/smtp-sign-in-fields";
import { ConnectMethodModal } from "@/components/mail/connect-method-modal";
import { ZohoConnectForm } from "@/components/mail/zoho-connect-form";
import { Checkbox } from "@/components/ui/checkbox";
import { useZohoDetect } from "@/components/mail/use-zoho-detect";
import {
  BLANK_SMTP_SIGN_IN,
  smtpSignInBody,
  smtpSignInReady,
  type SmtpSignInValue,
} from "@/lib/smtp-sign-in";
import * as api from "@/lib/mail-api";
import { HealthPill, StatusPill } from "./health-pill";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { reportActionError } from "@/lib/action-error";
import { EditMailboxSettings, MailboxOpsNote, MembersModal } from "./mailboxes";
import { catalogueName, useMailboxOps } from "./use-mailbox-ops";

/* ── The three-step personal connect ─────────────────────────────────────── */

function ConnectWizard({
  onClose, onDone, onZoho, offerDefault = false, initialMakeDefault = false,
}: {
  onClose: () => void;
  onDone: () => void;
  /** The address turned out to be on Zoho: hand over to the short form. */
  onZoho: (email: string, makeDefault: boolean) => void;
  offerDefault?: boolean;
  initialMakeDefault?: boolean;
}) {
  const [step, setStep] = React.useState<1 | 2 | 3>(1);
  const [email, setEmail] = React.useState("");
  const [makeDefault, setMakeDefault] = React.useState(initialMakeDefault);
  // Typing an address whose mail is on Zoho switches to the Zoho form by
  // itself: none of the server settings below would need typing.
  const onZohoAddress = useZohoDetect(email, { enabled: step === 1 });
  React.useEffect(() => {
    if (onZohoAddress) onZoho(email.trim(), makeDefault);
  }, [onZohoAddress]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [f, setF] = React.useState({
    display_name: "",
    imap_host: "", imap_port: 993, imap_secure: true,
    smtp_host: "", smtp_port: 465, smtp_secure: true,
    auth_user: "", password: "",
  });
  const [smtpAuth, setSmtpAuth] = React.useState<SmtpSignInValue>(BLANK_SMTP_SIGN_IN);
  const [result, setResult] = React.useState<api.Mailbox | null>(null);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));

  function applyPreset(p: api.CpanelPreset) {
    setF((s) => ({
      ...s,
      imap_host: p.imap_host, imap_port: p.imap_port, imap_secure: p.imap_secure,
      smtp_host: p.smtp_host, smtp_port: p.smtp_port, smtp_secure: p.smtp_secure,
      auth_user: p.auth_user,
    }));
    setNote(p.note);
    setStep(2);
  }

  async function useCpanel() {
    setBusy(true); setError(null);
    try { applyPreset(await api.cpanelPreset(email)); }
    catch (err) { setError(err); }
    finally { setBusy(false); }
  }

  async function useAutodiscover() {
    setBusy(true); setError(null); setNote(null);
    try {
      const d = await api.autodiscover(email);
      setF((s) => ({
        ...s,
        imap_host: d.imap_host || `mail.${email.split("@").pop()}`,
        imap_port: d.imap_port || 993,
        imap_secure: d.imap_secure !== false,
        smtp_host: d.smtp_host || `mail.${email.split("@").pop()}`,
        smtp_port: d.smtp_port || 465,
        smtp_secure: d.smtp_secure !== false,
        auth_user: email,
      }));
      setStep(2);
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const conn = await api.connectImap({
        email_address: email,
        display_name: f.display_name || undefined,
        imap_host: f.imap_host, imap_port: Number(f.imap_port), imap_secure: String(f.imap_secure) !== "false",
        smtp_host: f.smtp_host, smtp_port: Number(f.smtp_port), smtp_secure: String(f.smtp_secure) !== "false",
        auth_user: f.auth_user || email, password: f.password,
        ...smtpSignInBody(smtpAuth),
        ...(offerDefault ? { make_default: makeDefault } : {}),
      });
      setResult(conn as unknown as api.Mailbox);
      setStep(3);
      onDone();
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={tr("Connect My Mailbox")}
    >
      {/* Where they are, in the body where it is read (audit S9): it was the
          dialog's description, which sits behind the ⓘ. */}
      <p className="mb-3 text-sm font-medium text-muted-foreground" aria-live="polite">
        {step === 1
          ? tr("Step 1 of 3: your address")
          : step === 2
            ? tr("Step 2 of 3: server settings")
            : tr("Step 3 of 3: check it works")}
      </p>
      {step === 1 && (
        <div className="space-y-3">
          <Field label={tr("Your Work Email Address")} required>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={tr("you@yourcompany.cm")}
              type="email"
            />
          </Field>
          <div className="rounded-lg border border-border bg-card/40 p-3">
            <div className="flex items-center gap-1.5">
              <div className="text-sm font-medium">{tr("How is your company email hosted?")}</div>
              <InfoHint label={tr("About how your email is hosted")}>
                {tr("If you are not sure, try cPanel first. It is what most company mail in the region runs on.")}
              </InfoHint>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" onClick={useCpanel} disabled={!email || busy} loading={busy}>
                {tr("My company uses cPanel")}
              </Button>
              <Button type="button" variant="outline" onClick={useAutodiscover} disabled={!email || busy}>
                {tr("Work it out for me")}
              </Button>
              <Button type="button" variant="outline" onClick={() => setStep(2)} disabled={!email}>
                {tr("I will type the settings")}
              </Button>
            </div>
          </div>
          {error != null && <ErrorState message={errMsg(error)} />}
        </div>
      )}

      {step === 2 && (
        <form className="space-y-3" onSubmit={connect}>
          {note && (
            <div className="rounded-lg border border-border bg-card/40 px-3 py-2 text-sm">{serverWords(note)}</div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("Incoming Server (IMAP)")} required>
              <Input value={f.imap_host} onChange={set("imap_host")} placeholder={trc("mail.yourcompany.cm", "example")} />
            </Field>
            <Field label={tr("IMAP Port")} required>
              <Input value={String(f.imap_port)} onChange={set("imap_port")} inputMode="numeric" />
            </Field>
            <Field label={tr("Outgoing Server (SMTP)")} required>
              <Input value={f.smtp_host} onChange={set("smtp_host")} placeholder={trc("mail.yourcompany.cm", "example")} />
            </Field>
            <Field label={tr("SMTP Port")} required>
              <Input value={String(f.smtp_port)} onChange={set("smtp_port")} inputMode="numeric" />
            </Field>
            <Field label={tr("Username")} required about={tr("On cPanel this is your full email address.")}>
              <Input value={f.auth_user} onChange={set("auth_user")} placeholder={email} />
            </Field>
            <Field label={tr("Password")} required>
              <Input value={f.password} onChange={set("password")} type="password" autoComplete="off" />
            </Field>
            <Field label={tr("Display Name")} about={tr("What recipients see beside your address.")}>
              <Input value={f.display_name} onChange={set("display_name")} placeholder="Ada Lovelace" />
            </Field>
          </div>
          {/* Step 2 is "server settings", and which login the outgoing server
              takes is one of them. Offered here rather than on a fourth step,
              because a person who needs it needs it BEFORE the test in step 3
              refuses them. */}
          <SmtpSignInFields value={smtpAuth} onChange={setSmtpAuth} disabled={busy} />
          {offerDefault && (
            <Checkbox
              checked={makeDefault}
              onCheckedChange={setMakeDefault}
              label={tr("Make this my default")}
              disabled={busy}
            />
          )}
          {error != null && (
            <>
              <ErrorState message={errMsg(error)} />
              <SmtpErrorGuide err={error} />
            </>
          )}
          <div className="flex items-center justify-between pt-1">
            <Button type="button" variant="outline" onClick={() => setStep(1)} disabled={busy}>{tr("Back")}</Button>
            <Button type="submit" loading={busy} disabled={busy || !smtpSignInReady(smtpAuth)}>{tr("Connect and Test")}</Button>
          </div>
        </form>
      )}

      {step === 3 && (
        <div className="space-y-3">
          {result?.status === "CONNECTED" ? (
            <div className="rounded-lg border border-[rgb(var(--ok))]/40 bg-[rgb(var(--ok))]/5 px-3 py-3">
              <div className="text-sm font-medium">{tv("Connected: {{address}}", { address: result.email_address })}</div>
              <p className="micro mt-1 text-muted-foreground">
                {tr("Your mail will start appearing in Mail within a minute or two.")}
              </p>
            </div>
          ) : (
            <>
              <ErrorState message={tr("The settings were saved, but the mail server refused them. Nothing is syncing yet.")} />
              <SmtpErrorGuide err={{ message: (result as { last_error?: string })?.last_error || "" }} />
              <Button type="button" variant="outline" onClick={() => setStep(2)}>{tr("Change the Settings")}</Button>
            </>
          )}
          <div className="flex justify-end">
            <Button type="button" onClick={onClose}>{tr("Done")}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ── One personal mailbox ────────────────────────────────────────────────── */

/**
 * One of the person's own mailboxes, with the buttons a person with a mail
 * problem presses. A component since 14780, because there can be several.
 */
function PersonalMailboxCard({
  mailbox, canChooseDefault, ops, busy, onEdit, onMakeDefault, onDisconnect,
}: {
  mailbox: api.Mailbox;
  /** "Make Default" and the Default pill only mean something with more than one mailbox. */
  canChooseDefault: boolean;
  ops: ReturnType<typeof useMailboxOps>;
  busy: boolean;
  onEdit: () => void;
  onMakeDefault: () => void;
  onDisconnect: () => void;
}) {
  const allowance = useResource(
    () => api.sendAllowance(mailbox.email_connection_id),
    [mailbox.email_connection_id],
  );
  // Test, sync, settings, default and disconnect are all MOD-72 `edit`, even
  // on the caller's own mailbox (`/mail/connections/:id/…`).
  const can = useCan("MOD-72");
  const mayEdit = can("edit");
  const paused = allowance.data?.allowed === false;
  return (
    <div className="rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="num break-all text-base font-medium">{mailbox.email_address}</span>
            {/* One pill. A connected mailbox says how it is doing; one
                that is not says what state it is in instead. */}
            {mailbox.status === "CONNECTED"
              ? <HealthPill health={mailbox.health} showReason />
              : <StatusPill status={mailbox.status} />}
            {mailbox.is_default && canChooseDefault && <Pill tone="mute">{tr("Default")}</Pill>}
          </div>
          <p className="micro mt-1 text-muted-foreground">
            {mailbox.display_name ? `${tv("Sending as “{{name}}”.", { name: mailbox.display_name })} ` : ""}
            {/* With the time: "15 Oct 2026" could not say whether the last
                good sync was a minute ago or this morning. */}
            {mailbox.last_success_at
              ? tv("Last synced {{time}}.", { time: dateTimeFmt(mailbox.last_success_at) })
              : tr("Not synced yet.")}
          </p>
          {mailbox.last_error && (
            <p className="micro mt-1 text-[rgb(var(--danger))]">{serverWords(mailbox.last_error)}</p>
          )}
          {/* The last failure outlives the recovery (14420), so "why did it
              say no mailbox an hour ago?" has an answer after the fact. */}
          {!mailbox.last_error && mailbox.last_failure_at && mailbox.last_failure_reason && (
            <p className="micro mt-1 text-muted-foreground">
              {tv("Last failed sync {{time}}: {{reason}}", {
                time: dateTimeFmt(mailbox.last_failure_at),
                reason: serverWords(mailbox.last_failure_reason),
              })}
            </p>
          )}
        </div>
        {(mayEdit || paused) && (
        <div className="flex flex-col items-end gap-2 text-right">
          {mayEdit && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={ops.busyId === mailbox.email_connection_id}
              onClick={() => void ops.test(mailbox.email_connection_id)}
            >
              {trc("Test", "connection")}
            </Button>
            <Button
              size="sm"
              loading={ops.busyId === mailbox.email_connection_id}
              onClick={() => void ops.sync(mailbox.email_connection_id)}
            >
              {ops.syncLabel(mailbox.email_connection_id) ?? tr("Sync Now")}
            </Button>
            {/* The once-in-a-while actions, the irreversible one last. */}
            <MoreMenu label={tr("Mailbox actions")} disabled={busy}>
              {mailbox.provider === "imap_smtp" && (
                <DropdownItem onSelect={onEdit}>{tr("Edit Settings")}</DropdownItem>
              )}
              {!mailbox.is_default && canChooseDefault && (
                <DropdownItem onSelect={onMakeDefault}>{tr("Make Default")}</DropdownItem>
              )}
              {(mailbox.provider === "imap_smtp" || (!mailbox.is_default && canChooseDefault)) && (
                <DropdownSeparator />
              )}
              <DropdownItem destructive onSelect={onDisconnect}>
                {tr("Disconnect")}
              </DropdownItem>
            </MoreMenu>
          </div>
          )}
          {/* Only when sending is actually paused. `=== false`, not a
              falsy check: an answer with no verdict in it is not a pause. */}
          {paused && (
            <p className="micro text-muted-foreground">
              {tv("Sending paused until {{date}}", { date: dateFmt(allowance.data?.retryAt || undefined) })}
            </p>
          )}
        </div>
        )}
      </div>
      <MailboxOpsNote ops={ops} id={mailbox.email_connection_id} />
    </div>
  );
}

/* ── The page ────────────────────────────────────────────────────────────── */

/**
 * Whose remote images load without asking, for this person (§5.6.3).
 *
 * The spec's per-sender "always show" came with a condition stated in the
 * reading pane's own header: a remembered choice must have a screen that shows
 * what has been allowed and lets it be withdrawn. This is that screen. Only the
 * reader's OWN choices are listed; the automatic trust (clients, suppliers,
 * colleagues, our own domains) follows master data and is not a list anyone
 * keeps.
 */
function TrustedSenders() {
  const list = useResource(() => api.listImageTrust(), []);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Closed by default: the list only grows, and open it pushed My Signature a
  // full phone screen down (tenant, 1 Dec 2026). The count says what is inside.
  const [open, setOpen] = React.useState(false);
  const rows = list.data || [];
  // DELETE /mail/image-trust/:id is MOD-72 `edit`.
  const can = useCan("MOD-72");

  async function remove(id: string) {
    setBusy(id);
    setError(null);
    try {
      await api.untrustImageSender(id);
      list.reload();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  // Nothing trusted is nothing to withdraw, and a heading over "None yet" is a
  // section about nothing on a page everybody has to read.
  if (!list.error && !error && rows.length === 0) return null;

  return (
    <div>
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-medium">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="trusted-senders-list"
            className="flex items-center gap-1.5"
          >
            <ChevronIcon
              width={14}
              height={14}
              className={cn(
                "shrink-0 text-muted-foreground transition-transform duration-150",
                !open && "-rotate-90",
              )}
            />
            {tr("Trusted Senders")}
            {rows.length > 0 && (
              <span className="num text-xs text-muted-foreground">({rows.length})</span>
            )}
          </button>
        </h3>
        {/* A sibling of the heading, never inside it: inside, its label would
            join the button's accessible name. */}
        <InfoHint label={tr("About trusted senders")}>
          {tr("Remote images from these senders load without asking. Clients, suppliers and colleagues are trusted automatically, and a sender who fails verification never is.")}
        </InfoHint>
      </div>
      {list.error && <ErrorState message={list.error} />}
      {error && <ErrorState message={error} />}
      {open && rows.length > 0 && (
        <ul id="trusted-senders-list" className="mt-2 space-y-2">
          {rows.map((r) => (
            <li key={r.email_image_trust_id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
              <span className="num min-w-0 flex-1 truncate text-sm" title={r.sender_address}>
                {r.sender_address}
              </span>
              <span className="num hidden shrink-0 text-xs text-muted-foreground sm:inline">
                {dateFmt(r.created_at)}
              </span>
              {can("edit") && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="shrink-0"
                  disabled={busy === r.email_image_trust_id}
                  onClick={() => void remove(r.email_image_trust_id)}
                >
                  {tr("Remove")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MyMailboxTab({ notice }: { notice?: React.ReactNode } = {}) {
  const mine = useResource(() => api.myMailboxes(), []);
  /**
   * Two steps, not one. `chooser` asks how the mailbox is hosted; `wizard` is
   * the IMAP/SMTP form, reached only when the answer was "our own server".
   * Microsoft never opens the wizard at all — it leaves the page for consent.
   */
  const [chooser, setChooser] = React.useState(false);
  const [wizard, setWizard] = React.useState(false);
  const [managedMailbox, setManagedMailbox] = React.useState<api.Mailbox | null>(null);
  const [editing, setEditing] = React.useState<api.Mailbox | null>(null);
  const ops = useMailboxOps(() => mine.reload());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /* MOD-72. Connecting your own address is `create` (IMAP, Zoho) or `edit`
   * (the Microsoft and Google sign-in), so either is enough to offer it.
   * Choosing a default and managing a team mailbox's people are `edit`. */
  const can = useCan("MOD-72");
  const mayConnect = can("create") || can("edit");
  const mayEdit = can("edit");
  /* Managing a team mailbox's people is company mail administration (MOD-72
   * `approve`), not something Work does, even for a mailbox it can work. */
  const mayAdminister = can("approve");

  /**
   * The sentence is the feature (see the header) — which is why it is no longer
   * a `window.confirm`. That rendered the one paragraph people MUST read in the
   * browser's own chrome: unbranded, unstyled, no warning red, "OK"/"Cancel".
   * `<DisconnectMailboxDialog>` says the same thing in the product's voice and
   * is likewise not dismissible by clicking away.
   */
  const [confirmTarget, setConfirmTarget] = React.useState<api.Mailbox | null>(null);

  async function disconnect(m: api.Mailbox) {
    setBusy(true);
    setError(null);
    try {
      await api.disconnectMailbox(m.email_connection_id);
      setConfirmTarget(null);
      mine.reload();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  /* Which mailbox the mail page opens on. Only worth offering to somebody who
   * has more than one. */
  async function makeDefault(m: api.Mailbox) {
    setBusy(true);
    try {
      await api.setDefaultMailbox(m.email_connection_id);
      mine.reload();
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(false);
    }
  }

  // A list or nothing. A cached answer from another screen once arrived here
  // as an object and killed the page (see `resourceKey` in use-resource.ts).
  const rows = Array.isArray(mine.data) ? mine.data : [];
  // Several since 14780: every personal mailbox the person owns, default first.
  const personals = rows
    .filter((m) => m.kind === "PERSONAL")
    .sort((a, b) => Number(!!b.is_default) - Number(!!a.is_default));
  const shared = rows.filter((m) => m.kind !== "PERSONAL");
  /** The Zoho form, opened from the chooser or by the long form noticing Zoho. */
  const [zoho, setZoho] = React.useState<{ email: string; makeDefault: boolean } | null>(null);
  const [wizardDefault, setWizardDefault] = React.useState(false);

  return (
    <section className="space-y-5">
      <DisconnectMailboxDialog
        open={!!confirmTarget}
        address={confirmTarget?.email_address || ""}
        busy={busy}
        onClose={() => setConfirmTarget(null)}
        onConfirm={() => confirmTarget && void disconnect(confirmTarget)}
      />
      <PageHeader
        title={tr("My Mailbox")}
        description={tr("Your own professional addresses, and the team mailboxes you have been given access to. You can connect more than one address of your own; each stays private to you, and the default is the one mail is sent from unless you choose another.")}
      />

      {/* The outcome of a Microsoft consent round trip, handed down by the page
          that reads it off the query string. */}
      {notice}

      {mine.error && <ErrorState message={mine.error} />}
      {error && <ErrorState message={error} />}

      {personals.length === 0 && !mine.loading && (
        <div className="rounded-xl border border-dashed border-border p-6 text-center">
          <div className="text-sm font-medium">{tr("You have not connected your mailbox yet")}</div>
          <p className="micro mx-auto mt-1 max-w-md text-muted-foreground">
            {tr("Connect your work address and you can read and answer it here, with every message attached to the client or shipment it belongs to.")}
          </p>
          {mayConnect && (
            <Button className="mt-4" onClick={() => setChooser(true)}>{tr("Connect My Mailbox")}</Button>
          )}
        </div>
      )}

      {personals.map((m) => (
        <PersonalMailboxCard
          key={m.email_connection_id}
          mailbox={m}
          canChooseDefault={rows.length > 1}
          ops={ops}
          busy={busy}
          onEdit={() => setEditing(m)}
          onMakeDefault={() => void makeDefault(m)}
          onDisconnect={() => setConfirmTarget(m)}
        />
      ))}

      {personals.length > 0 && mayConnect && (
        <div>
          <Button variant="outline" onClick={() => setChooser(true)}>{tr("Add Mailbox")}</Button>
        </div>
      )}

      {shared.length > 0 && (
        <div>
          <h3 className="text-sm font-medium">{tr("Shared Mailboxes You Can Work")}</h3>
          <ul className="mt-2 space-y-2">
            {shared.map((m) => (
              <li key={m.email_connection_id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2">
                <span className="num text-sm">{m.email_address}</span>
                {m.catalogue_label && <Pill tone="mute">{catalogueName(m)}</Pill>}
                <Pill tone={m.access_role === "VIEWER" ? "mute" : "blue"}>
                  {m.access_role === "VIEWER" ? tr("Read only") : m.access_role === "MANAGER" ? trc("Manager", "access") : tr("Can send")}
                </Pill>
                <HealthPill health={m.health} showReason />
                {m.is_default && <Pill tone="mute">{tr("Default")}</Pill>}
                {mayEdit && (
                <span className="ml-auto flex items-center gap-2">
                  {m.access_role === "MANAGER" && mayAdminister && (
                    <Button size="sm" variant="outline" onClick={() => setManagedMailbox(m)}>
                      {tr("People")}
                    </Button>
                  )}
                  {!m.is_default && (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void makeDefault(m)}>
                      {tr("Make Default")}
                    </Button>
                  )}
                </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {personals.length > 0 && <TrustedSenders />}

      {managedMailbox && (
        <MembersModal
          mailbox={managedMailbox}
          onClose={() => { setManagedMailbox(null); mine.reload(); }}
        />
      )}
      <ConnectMethodModal
        open={chooser}
        scope={{ kind: "personal" }}
        title={personals.length > 0 ? tr("Add Mailbox") : tr("Connect My Mailbox")}
        offerDefault={personals.length > 0}
        onClose={() => setChooser(false)}
        onChooseSmtp={(makeDefaultChoice) => { setChooser(false); setWizardDefault(makeDefaultChoice); setWizard(true); }}
        onChooseZoho={(makeDefaultChoice) => { setChooser(false); setZoho({ email: "", makeDefault: makeDefaultChoice }); }}
      />
      {wizard && (
        <ConnectWizard
          offerDefault={personals.length > 0}
          initialMakeDefault={wizardDefault}
          onClose={() => setWizard(false)}
          onDone={() => mine.reload()}
          onZoho={(email, makeDefaultChoice) => { setWizard(false); setZoho({ email, makeDefault: makeDefaultChoice }); }}
        />
      )}
      {zoho && (
        <ZohoConnectForm
          scope={{ kind: "personal" }}
          initialEmail={zoho.email}
          offerDefault={personals.length > 0}
          initialMakeDefault={zoho.makeDefault}
          onClose={() => setZoho(null)}
          onDone={() => mine.reload()}
        />
      )}
      {editing && (
        <EditMailboxSettings
          connectionId={editing.email_connection_id}
          onClose={() => setEditing(null)}
          onDone={() => mine.reload()}
        />
      )}
    </section>
  );
}
