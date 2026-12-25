/**
 * Comms → Setup → Company Mail → Mailboxes (administrators).
 *
 * The first section of the Company Mail tab. The whole inventory in one table, and above it the catalogue of team addresses
 * the company SHOULD have — because an empty table tells a new tenant nothing,
 * while a list of seven slots with five unfilled tells them exactly what to do
 * next.
 *
 * ── SLOTS FIRST, MAILBOXES SECOND ───────────────────────────────────────────
 *
 * The seven seeded team addresses (operations, billing, sales, support,
 * procurement, HR, general enquiries) are the shape a freight forwarder runs on,
 * and several already have ERP modules waiting to be wired to them. Showing them
 * as slots turns configuration into a checklist rather than a blank form.
 *
 * ── AND EVERY SLOT NOW ASKS HOW, BEFORE IT ASKS FOR A PASSWORD ──────────────
 *
 * Clicking a slot used to open the IMAP/SMTP form directly. For a company whose
 * domain sits on Microsoft 365 that form cannot succeed — Exchange Online
 * retired Basic auth for IMAP/POP in 2022 and for SMTP AUTH in April 2026 — so
 * "Operations", "Customer Support" and "New shared mailbox" were all buttons
 * that led to an authentication failure with no way round it. They now open
 * `<ConnectMethodModal>`, the same chooser the personal screen uses, and the
 * password form is what is behind ONE of its answers. A Zoho address gets the
 * three-field `<ZohoConnectForm>`, from the chooser's Zoho card or by itself
 * when the address typed into the long form turns out to be on Zoho.
 *
 * ── MEMBERS ARE THE POINT OF A SHARED MAILBOX ───────────────────────────────
 *
 * Reading a team's mail and sending as it are different rights, so the member
 * drawer grants a level rather than a boolean. The picker searches the employee
 * roster server-side and shows each person's job title, because "which Marie" is
 * the question the name alone does not answer.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Modal, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Pill } from "@/components/ui/pill";
import { DataList, type Column } from "@/components/data-list";
import { Panel } from "@/components/ui/panel";
import { InfoHint } from "@/components/ui/info-hint";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/use-confirm";
import { EmployeePicker } from "@/components/employee-picker";
import { useResource, errMsg } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { tr, trc, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { SmtpErrorGuide } from "@/components/mail/smtp-guide";
import { SmtpSignInFields } from "@/components/mail/smtp-sign-in-fields";
import { ConnectMethodModal } from "@/components/mail/connect-method-modal";
import { ZohoConnectForm } from "@/components/mail/zoho-connect-form";
import { useZohoDetect } from "@/components/mail/use-zoho-detect";
import {
  BLANK_SMTP_SIGN_IN,
  smtpSignInFrom,
  smtpSignInBody,
  smtpSignInReady,
  type SmtpSignInValue,
} from "@/lib/smtp-sign-in";
import * as api from "@/lib/mail-api";
import { HealthPill, StatusPill } from "./health-pill";
import { catalogueName, localDescription, localLabel, useMailboxOps } from "./use-mailbox-ops";

/** Where Autodiscover got the settings it filled in, by the code it answers. */
const FOUND_HOW: Record<string, string> = {
  known: "Settings of a mail service Praxis knows.",
  "mx:zoho": "This domain's mail is on Zoho. Its settings are filled in.",
  "mx:google": "This domain's mail is on Google. Its settings are filled in.",
  "mx:microsoft": "This domain's mail is on Microsoft. Its settings are filled in.",
};

const ROLE_LABEL: Record<api.MemberRole, string> = {
  VIEWER: "Read only",
  AGENT: "Can send",
  MANAGER: "Manager",
};
const ROLE_HINT: Record<api.MemberRole, string> = {
  VIEWER: "Reads the mailbox. Cannot send as it.",
  AGENT: "Reads and sends as the mailbox.",
  MANAGER: "Sends, and manages members and settings.",
};

/* ── Create a shared mailbox from a catalogue slot ───────────────────────── */

function CreateSharedModal({
  slot, onClose, onDone, onZoho,
}: {
  slot: api.CatalogueEntry | null;
  onClose: () => void;
  onDone: () => void;
  /** The address turned out to be on Zoho: hand over to the short form. */
  onZoho: (email: string, displayName: string) => void;
}) {
  const [f, setF] = React.useState({
    email_address: "",
    display_name: slot ? localLabel(slot) : "",
    imap_host: "", imap_port: 993,
    smtp_host: "", smtp_port: 465,
    auth_user: "", password: "",
    department: slot?.department || "",
  });
  const [smtpAuth, setSmtpAuth] = React.useState<SmtpSignInValue>(BLANK_SMTP_SIGN_IN);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [note, setNote] = React.useState<string | null>(null);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));

  // An address on Zoho needs none of the server fields below: switch to the
  // Zoho form by itself, carrying what has been typed so far.
  const onZohoAddress = useZohoDetect(f.email_address);
  React.useEffect(() => {
    if (onZohoAddress) onZoho(f.email_address.trim(), f.display_name);
  }, [onZohoAddress]); // eslint-disable-line react-hooks/exhaustive-deps

  async function preset() {
    if (!f.email_address) return;
    setBusy(true); setError(null);
    try {
      const p = await api.cpanelPreset(f.email_address);
      setF((s) => ({
        ...s, imap_host: p.imap_host, imap_port: p.imap_port,
        smtp_host: p.smtp_host, smtp_port: p.smtp_port, auth_user: p.auth_user,
      }));
      setNote(p.note);
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api.createSharedMailbox({
        catalogue_key: slot?.catalogue_key ?? null,
        email_address: f.email_address,
        display_name: f.display_name || undefined,
        department: f.department || null,
        imap_host: f.imap_host, imap_port: Number(f.imap_port), imap_secure: true,
        smtp_host: f.smtp_host, smtp_port: Number(f.smtp_port), smtp_secure: true,
        auth_user: f.auth_user || f.email_address,
        password: f.password,
        ...smtpSignInBody(smtpAuth),
      });
      onDone(); onClose();
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={slot ? tv("Set Up {{name}}", { name: localLabel(slot) }) : tr("New Shared Mailbox")}
      description={localDescription(slot) || tr("A team address several people work together.")}
    >
      <form className="space-y-3" onSubmit={submit}>
        <Field
          label={tr("Address")}
          required
        >
          <div className="flex gap-2">
            <Input
              value={f.email_address}
              onChange={set("email_address")}
              placeholder={tv("{{mailbox}}@yourcompany.cm", { mailbox: slot?.suggested_local_part || tr("team") })}
              type="email"
            />
            <Button type="button" variant="outline" onClick={preset} disabled={!f.email_address || busy}>
              {tr("cPanel Settings")}
            </Button>
          </div>
        </Field>
        {note && <div className="rounded-lg border border-border bg-card/40 px-3 py-2 text-sm">{serverWords(note)}</div>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Display Name")}><Input value={f.display_name} onChange={set("display_name")} /></Field>
          <Field label={tr("Department")}><Input value={f.department} onChange={set("department")} placeholder={tr("Finance")} /></Field>
          <Field label={tr("IMAP Host")} required><Input value={f.imap_host} onChange={set("imap_host")} /></Field>
          <Field label={tr("IMAP Port")} required><Input value={String(f.imap_port)} onChange={set("imap_port")} inputMode="numeric" /></Field>
          <Field label={tr("SMTP Host")} required><Input value={f.smtp_host} onChange={set("smtp_host")} /></Field>
          <Field label={tr("SMTP Port")} required><Input value={String(f.smtp_port)} onChange={set("smtp_port")} inputMode="numeric" /></Field>
          <Field label={tr("Username")} required><Input value={f.auth_user} onChange={set("auth_user")} placeholder={tr("On cPanel, the full address")} /></Field>
          <Field label={tr("Password")} required><Input value={f.password} onChange={set("password")} type="password" autoComplete="off" /></Field>
        </div>
        <SmtpSignInFields value={smtpAuth} onChange={setSmtpAuth} disabled={busy} />
        {error != null && (<><ErrorState message={errMsg(error)} /><SmtpErrorGuide err={error} /></>)}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{tr("Cancel")}</Button>
          <Button type="submit" loading={busy} disabled={busy || !smtpSignInReady(smtpAuth)}>{tr("Create and Test")}</Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── Members ─────────────────────────────────────────────────────────────── */

export function MembersModal({ mailbox, onClose }: { mailbox: api.Mailbox; onClose: () => void }) {
  const members = useResource(() => api.listMembers(mailbox.email_connection_id), [mailbox.email_connection_id]);
  const [role, setRole] = React.useState<api.MemberRole>("AGENT");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  // Who may work a mailbox, and changing it, are company mail administration:
  // MOD-72 `approve` (the list is administration too, so it is not offered below it).
  const can = useCan("MOD-72");
  const [confirm, confirmDialog] = useConfirm();

  const chosen = new Set((members.data || []).map((m) => m.user_id));

  async function add(employeeId: string) {
    setBusy(true); setError(null);
    try {
      await api.grantMember(mailbox.email_connection_id, employeeId, role);
      members.reload();
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }

  /* Ask first (audit S18): one press took somebody's access to a team's mail
   * away, with nothing to say whose or what it meant. */
  async function remove(m: api.MailboxMember) {
    const ok = await confirm({
      title: tv("Remove {{name}} from {{address}}?", { name: m.full_name || m.email || tr("this person"), address: mailbox.email_address }),
      body: tr("They stop seeing this mailbox and can no longer send from it. Their mail already sent stays. You can add them again later."),
      confirmLabel: tr("Remove Access"),
      cancelLabel: tr("Keep Access"),
      destructive: true,
    });
    if (!ok) return;
    const userId = m.user_id;
    setBusy(true); setError(null);
    try {
      await api.revokeMember(mailbox.email_connection_id, userId);
      members.reload();
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={tv("People: {{address}}", { address: mailbox.email_address })}
      wrapTitle
      description={tr("Reading a team's mail and sending as it are different rights.")}
    >
      {confirmDialog}
      <div className="space-y-4">
        {can("approve") && (
          <>
            <Field label={tr("Access Level for the Next Person You Add")}>
              <Select value={role} onChange={(e) => setRole(e.target.value as api.MemberRole)}>
                {(Object.keys(ROLE_LABEL) as api.MemberRole[]).map((r) => (
                  <option key={r} value={r}>{tv("{{label}}: {{value}}", { label: trc(ROLE_LABEL[r], "access"), value: trc(ROLE_HINT[r], "after") })}</option>
                ))}
              </Select>
            </Field>

            <EmployeePicker
              label={tr("Add Someone")}
              placeholder={tr("Search by name or job title…")}
              exclude={chosen}
              requireAccount
              disabled={busy}
              onPick={(e) => e.account_user_id && add(e.account_user_id)}
            />
          </>
        )}

        {error != null && <ErrorState message={errMsg(error)} />}
        {members.error && <ErrorState message={members.error} />}

        <div>
          <div className="micro mb-1">
            {(members.data || []).length === 1
              ? tr("1 person with access")
              : tv("{{n}} people with access", { n: (members.data || []).length })}
          </div>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {(members.data || []).map((m) => (
              <li key={m.email_connection_member_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm">{m.full_name}</div>
                  <div className="micro truncate text-muted-foreground">
                    {[m.job_title, m.department].filter(Boolean).join(" · ") || m.email}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Pill tone={m.member_role === "VIEWER" ? "mute" : "blue"}>{trc(ROLE_LABEL[m.member_role], "access")}</Pill>
                  {can("approve") && (
                    <Button type="button" variant="outline" onClick={() => void remove(m)} disabled={busy}>
                      {tr("Remove")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
            {!members.loading && (members.data || []).length === 0 && (
              <li className="px-3 py-4 text-center text-sm text-muted-foreground">
                {tr("Nobody has been added yet. Only the owner can see this mailbox.")}
              </li>
            )}
          </ul>
        </div>
      </div>
    </Modal>
  );
}

/* ── Limits ──────────────────────────────────────────────────────────────── */

function LimitsModal({ mailbox, onClose, onDone }: { mailbox: api.Mailbox; onClose: () => void; onDone: () => void }) {
  const [f, setF] = React.useState({
    send_limit_hourly: mailbox.send_limit_hourly ?? "",
    send_limit_daily: mailbox.send_limit_daily ?? "",
    sync_depth_days: mailbox.sync_depth_days ?? "",
  });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const eff = mailbox.effective_limits;

  const num = (v: string | number) => (v === "" || v === null ? null : Number(v));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api.setMailboxLimits(mailbox.email_connection_id, {
        send_limit_hourly: num(f.send_limit_hourly),
        send_limit_daily: num(f.send_limit_daily),
        sync_depth_days: num(f.sync_depth_days),
      });
      onDone(); onClose();
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tv("Limits: {{address}}", { address: mailbox.email_address })}
      wrapTitle
      description={tr("Leave a field empty to use the company default.")}
    >
      <form className="space-y-3" onSubmit={submit}>
        <div className="flex items-center gap-1.5">
          <span className="micro">{tr("Sending Limits")}</span>
          {/* Behind the ⓘ (audit S15): why the limit exists is wanted once. */}
          <InfoHint label={tr("About sending limits")}>
            {tr("Most shared hosts, cPanel included, suspend a mailbox that sends more than its hourly allowance. Anything over the limit is held for the next hour and the sender is told when it will go, rather than letting the host cut the mailbox off.")}
          </InfoHint>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={tr("Per Hour")}>
            <Input value={String(f.send_limit_hourly)} inputMode="numeric" placeholder={eff ? String(eff.send_limit_hourly) : undefined}
              onChange={(e) => setF((s) => ({ ...s, send_limit_hourly: e.target.value }))} />
          </Field>
          <Field label={tr("Per Day")}>
            <Input value={String(f.send_limit_daily)} inputMode="numeric" placeholder={eff ? String(eff.send_limit_daily) : undefined}
              onChange={(e) => setF((s) => ({ ...s, send_limit_daily: e.target.value }))} />
          </Field>
          <Field label={tr("History to Sync (Days)")}>
            <Input value={String(f.sync_depth_days)} inputMode="numeric" placeholder={eff ? String(eff.sync_depth_days) : undefined}
              onChange={(e) => setF((s) => ({ ...s, sync_depth_days: e.target.value }))} />
          </Field>
        </div>
        {error != null && <ErrorState message={errMsg(error)} />}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{tr("Cancel")}</Button>
          <Button type="submit" loading={busy} disabled={busy}>{tr("Save")}</Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── Handover ────────────────────────────────────────────────────────────── */

function HandoverModal({
  mailbox, catalogue, onClose, onDone,
}: { mailbox: api.Mailbox; catalogue: api.CatalogueEntry[]; onClose: () => void; onDone: () => void }) {
  const [key, setKey] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const free = catalogue.filter((c) => !c.configured);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api.handoverMailbox(mailbox.email_connection_id, { catalogue_key: key || null });
      onDone(); onClose();
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} title={tv("Hand Over {{address}}", { address: mailbox.email_address })}
      wrapTitle
      description={tr("Turns one person's mailbox into a team one.")}>
      <form className="space-y-3" onSubmit={submit}>
        <div className="rounded-lg border border-[rgb(var(--warn))]/40 bg-[rgb(var(--warn))]/5 px-3 py-2 text-sm">
          {mailbox.owner_name
            ? tv("This makes {{name}}'s correspondence visible to a team. It is right when somebody leaves and a colleague has to answer their clients, and wrong to do by accident, so it is recorded on the audit trail with your name against it.", { name: mailbox.owner_name })
            : tr("This makes one person's correspondence visible to a team. It is right when somebody leaves and a colleague has to answer their clients, and wrong to do by accident, so it is recorded on the audit trail with your name against it.")}
        </div>
        <Field
          label={tr("Team Address It Becomes")}
          about={tr("Leave it empty for a shared mailbox with no catalogue slot.")}
          aboutLabel={tr("About the team address")}
        >
          <Select value={key} onChange={(e) => setKey(e.target.value)}>
            <option value="">{trc("None", "feminine")}</option>
            {free.map((c) => <option key={c.catalogue_key} value={c.catalogue_key}>{localLabel(c)}</option>)}
          </Select>
        </Field>
        {error != null && <ErrorState message={errMsg(error)} />}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{tr("Cancel")}</Button>
          <Button type="submit" loading={busy} disabled={busy}>{tr("Hand Over")}</Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── The page ────────────────────────────────────────────────────────────── */

/**
 * The tab, `canCreate` and every write below are one right: MOD-72 **approve**.
 *
 * Company mail administration used to hang off `can_update` (Work), so every role
 * holding Mail at Work saw this tab and could hand over, retire or re-limit any
 * mailbox. The owner's decision of 8 Dec 2026 moved it to Approve, and the server
 * (`mail.routes.js`, `ADMIN`) refuses anything less. The buttons follow the call
 * they make, so a role never sees one that can only answer 403.
 */
export function MailboxesTab({
  canCreate = true,
  notice,
}: {
  canCreate?: boolean;
  /** The outcome of a Microsoft consent round trip, read off the query string by the page. */
  notice?: React.ReactNode;
} = {}) {
  const boxes = useResource(() => api.allMailboxes(), []);
  const catalogue = useResource(() => api.listCatalogue(), []);
  /* Which of these the caller connected themselves, and so may edit the server
   * settings of. Only the owner is told the transport fields, so the answer to
   * "is Edit Settings offered" is "is it in this list". */
  const owned = useResource(() => api.listConnections(), []);
  /**
   * Two steps to set up a team address, and the ORDER is the fix.
   *
   * `choosing` is the how (Microsoft sign-in or the company's own server) and
   * `creating` is the IMAP/SMTP form, which is only one of the two answers
   * rather than the whole flow. `undefined` means neither is open; `null`
   * inside either means "no catalogue slot", i.e. a free-form address.
   */
  const [choosing, setChoosing] = React.useState<api.CatalogueEntry | null | undefined>(undefined);
  const [creating, setCreating] = React.useState<api.CatalogueEntry | null | undefined>(undefined);
  /** The Zoho form for a team address: the slot it fills, and anything already typed. */
  const [zoho, setZoho] = React.useState<{ slot: api.CatalogueEntry | null; email: string; displayName: string } | null>(null);
  const [members, setMembers] = React.useState<api.Mailbox | null>(null);
  const [limits, setLimits] = React.useState<api.Mailbox | null>(null);
  const [handover, setHandover] = React.useState<api.Mailbox | null>(null);
  const [editing, setEditing] = React.useState<api.Mailbox | null>(null);
  const [error, setError] = React.useState<unknown>(null);
  const [confirm, confirmDialog] = useConfirm();

  const reload = () => { boxes.reload(); catalogue.reload(); owned.reload(); };
  const ops = useMailboxOps(reload);
  /* The tab is offered on the server's `/mail/me` answer and `canCreate`
   * comes from there too. The shell's own grant is asked as well, so neither
   * answer alone draws a write: standing up a team address and every row action
   * (test, sync, settings, limits, hand over, retire) is MOD-72 `approve`. */
  const can = useCan("MOD-72");
  const mayCreate = canCreate && can("approve");
  const mayEdit = can("approve");

  /* Retiring ends the sync and takes the mailbox out of everybody's rail. It
   * used to fire on one click of a button sitting beside three harmless ones. */
  async function archive(m: api.Mailbox) {
    const ok = await confirm({
      title: tv("Retire {{address}}?", { address: m.email_address }),
      body: tr("It stops syncing and nobody can send from it. The mail already here stays."),
      confirmLabel: tr("Retire Mailbox"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    try { await api.archiveMailbox(m.email_connection_id); reload(); }
    // Said once, in the section (audit S16): it was the banner here AND the
    // shell's banner at the top of the page.
    catch (err) { setError(err); }
  }

  const canEdit = (m: api.Mailbox) =>
    mayEdit &&
    m.provider === "imap_smtp" &&
    (owned.data || []).some((c) => c.email_connection_id === m.email_connection_id);

  /* FOUR columns and one menu. This was seven columns and up to four buttons a
   * row: Kind repeated the line under the address, Status and Health were two
   * pills about one fact, and Last Sync is in the health pill's own reason. */
  const columns: Column<api.Mailbox & Record<string, unknown>>[] = [
    {
      key: "email_address", label: tr("Address"),
      render: (m) => (
        <div className="min-w-0">
          <div className="num truncate text-sm">{m.email_address}</div>
          <div className="micro truncate text-muted-foreground">
            {m.kind === "PERSONAL" ? m.owner_name || trc("Personal", "mailbox") : catalogueName(m) || trc("Shared", "mailbox")}
          </div>
          <MailboxOpsNote ops={ops} id={m.email_connection_id} />
        </div>
      ),
    },
    {
      key: "status", label: tr("Status"),
      render: (m) =>
        m.status === "CONNECTED"
          ? <HealthPill health={m.health} showReason />
          : <StatusPill status={m.status} />,
    },
    {
      key: "member_count", label: tr("People"),
      render: (m) => (m.kind === "PERSONAL" ? <span className="text-muted-foreground">-</span> : <span className="num">{m.member_count ?? 0}</span>),
    },
    {
      key: "_a", label: "",
      render: (m) => (m.kind === "PERSONAL" && !mayEdit ? null : (
        <div className="flex justify-end">
          <MoreMenu label={tr("Mailbox actions")} disabled={ops.busyId === m.email_connection_id}>
            {m.kind !== "PERSONAL" && (
              <DropdownItem onSelect={() => setMembers(m)}>{tr("People")}</DropdownItem>
            )}
            {/* A personal mailbox is its owner's to test and sync; the server
                refuses anybody else, so it is not offered to anybody else. */}
            {m.kind !== "PERSONAL" && mayEdit && (
              <>
                <DropdownItem onSelect={() => void ops.test(m.email_connection_id)}>{trc("Test", "connection")}</DropdownItem>
                <DropdownItem onSelect={() => void ops.sync(m.email_connection_id)}>{tr("Sync Now")}</DropdownItem>
              </>
            )}
            {canEdit(m) && (
              <DropdownItem onSelect={() => setEditing(m)}>{tr("Edit Settings")}</DropdownItem>
            )}
            {mayEdit && (
              <>
                <DropdownItem onSelect={() => setLimits(m)}>{tr("Limits")}</DropdownItem>
                {m.kind === "PERSONAL" && (
                  <DropdownItem onSelect={() => setHandover(m)}>{tr("Hand Over")}</DropdownItem>
                )}
                <DropdownSeparator />
                <DropdownItem destructive onSelect={() => void archive(m)}>{tr("Retire")}</DropdownItem>
              </>
            )}
          </MoreMenu>
        </div>
      )),
    },
  ];

  const unfilled = (catalogue.data || []).filter((c) => !c.configured && c.is_enabled);

  return (
    <Panel
      title={tr("Mailboxes")}
      action={mayCreate ? <Button size="sm" onClick={() => setChoosing(null)}>{tr("New Shared Mailbox")}</Button> : undefined}
    >
      {confirmDialog}
      <div className="space-y-4">
        {notice}

        {error != null && <ErrorState message={errMsg(error)} />}

        {mayCreate && unfilled.length > 0 && (
          <div>
            <div className="flex items-center gap-1.5">
              <span className="micro">{tr("Not Set Up Yet")}</span>
              <InfoHint label={tr("About team addresses")}>
                {tr("These are the addresses a logistics business normally runs. Set one up and the parts of the product that belong to it can send from it.")}
              </InfoHint>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {unfilled.map((c) => (
                <button
                  key={c.catalogue_key}
                  type="button"
                  onClick={() => setChoosing(c)}
                  title={localDescription(c) || undefined}
                  className="rounded-lg border border-dashed border-border px-3 py-2 text-left text-sm transition-colors hover:border-primary hover:bg-accent"
                >
                  <div className="font-medium">{localLabel(c)}</div>
                  <div className="micro text-muted-foreground">{c.suggested_local_part}@…</div>
                </button>
              ))}
            </div>
          </div>
        )}

        <DataList
          columns={columns}
          rows={(boxes.data || []) as (api.Mailbox & Record<string, unknown>)[]}
          error={boxes.error}
          loading={boxes.loading}
          rowKey={(m) => m.email_connection_id}
          empty={{
            title: tr("No mailboxes yet"),
            // Without a hint the list prints its own "No records returned.",
            // which is the developer default and says nothing to an
            // administrator looking at a company with no mail set up.
            hint: tr("Team addresses are set up here."), // @prose:keep an empty state says what to do next; without it the list prints its developer default
            action: mayCreate ? <Button onClick={() => setChoosing(null)}>{tr("New Shared Mailbox")}</Button> : undefined,
          }}
        />
      </div>

      {choosing !== undefined && mayCreate && (
        <ConnectMethodModal
          open
          scope={{
            kind: "shared",
            catalogue_key: choosing?.catalogue_key ?? null,
            department: choosing?.department ?? null,
            label: choosing ? localLabel(choosing) : null,
          }}
          title={choosing ? tv("Set Up {{name}}", { name: localLabel(choosing) }) : tr("New Shared Mailbox")}
          description={localDescription(choosing) || tr("A team address several people work together. First: where does this company's email live?")}
          onClose={() => setChoosing(undefined)}
          onChooseSmtp={() => { setCreating(choosing ?? null); setChoosing(undefined); }}
          onChooseZoho={() => { setZoho({ slot: choosing ?? null, email: "", displayName: "" }); setChoosing(undefined); }}
        />
      )}
      {creating !== undefined && mayCreate && (
        <CreateSharedModal
          slot={creating}
          onClose={() => setCreating(undefined)}
          onDone={reload}
          onZoho={(email, displayName) => { setZoho({ slot: creating, email, displayName }); setCreating(undefined); }}
        />
      )}
      {zoho && mayCreate && (
        <ZohoConnectForm
          scope={{
            kind: "shared",
            catalogue_key: zoho.slot?.catalogue_key ?? null,
            department: zoho.slot?.department ?? null,
            label: zoho.slot ? localLabel(zoho.slot) : null,
          }}
          title={zoho.slot ? tv("Set Up {{name}}", { name: localLabel(zoho.slot) }) : undefined}
          initialEmail={zoho.email}
          initialDisplayName={zoho.displayName}
          onClose={() => setZoho(null)}
          onDone={reload}
        />
      )}
      {members && <MembersModal mailbox={members} onClose={() => { setMembers(null); reload(); }} />}
      {limits && <LimitsModal mailbox={limits} onClose={() => setLimits(null)} onDone={reload} />}
      {handover && (
        <HandoverModal mailbox={handover} catalogue={catalogue.data || []}
          onClose={() => setHandover(null)} onDone={reload} />
      )}
      {editing && (
        <EditMailboxSettings
          connectionId={editing.email_connection_id}
          onClose={() => setEditing(null)}
          onDone={reload}
        />
      )}
    </Panel>
  );
}

/* ── Looking after a mailbox that is already connected ───────────────────── */
/*
 * Test, Sync Now and Edit Settings.
 *
 * These lived on a third tab, "Connections", which listed the same mailboxes
 * as My Mailbox and Mailboxes a third way and was the only place any of the
 * three could be reached. The tab is gone (tenant review, 16 Nov 2026: "at
 * most two tabs"); the actions are on the mailbox they act on, in both
 * surviving tabs, through the one hook and the one dialog below.
 *
 * CONNECTING a mailbox is not here. Both tabs already open
 * `<ConnectMethodModal>`, which asks how the mailbox is hosted before it asks
 * for a password; the Connections form was a third copy of the IMAP form that
 * skipped the question.
 */

/** The line `useMailboxOps` produced, when it is about this mailbox. */
export function MailboxOpsNote({
  ops,
  id,
}: {
  ops: ReturnType<typeof useMailboxOps>;
  id: string;
}) {
  if (!ops.note || ops.note.id !== id) return null;
  return (
    <div className="space-y-2">
      <p
        role="status"
        className={ops.note.pending
          ? "micro text-muted-foreground"
          : ops.note.ok ? "micro text-[rgb(var(--ok))]" : "micro text-[rgb(var(--bad))]"}
      >
        {ops.note.pending ? null : ops.note.ok ? "✓ " : "✗ "}{ops.note.text}
      </p>
      {ops.failure && <SmtpErrorGuide code={ops.failure.code} message={ops.failure.message} />}
    </div>
  );
}

function MailboxSettingsForm({
  existing,
  onDone,
}: {
  existing: api.Connection;
  /**
   * Saved. `ok` is the test's verdict: the dialog closes on a pass and STAYS
   * OPEN on a failure (audit S3), because the server saves and answers the
   * failed test without throwing, and the dialog closed before it was read.
   */
  onDone: (ok: boolean) => void;
}) {
  const [f, setF] = React.useState({
    email_address: existing?.email_address || "",
    display_name: existing?.display_name || "",
    imap_host: existing?.imap_host || "",
    imap_port: existing?.imap_port != null ? String(existing.imap_port) : "993",
    smtp_host: existing?.smtp_host || "",
    smtp_port: existing?.smtp_port != null ? String(existing.smtp_port) : "587",
    auth_user: existing?.auth_user || "",
    password: "",
  });
  // Reopened in whatever mode the mailbox is actually in — derived server-side,
  // so the form is right without the SMTP password ever reaching the browser.
  const [smtpAuth, setSmtpAuth] = React.useState<SmtpSignInValue>(() => smtpSignInFrom(existing));
  const storedSmtpPassword = smtpSignInFrom(existing).smtp_auth === "separate";
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [discovering, setDiscovering] = React.useState(false);
  const [hint, setHint] = React.useState<string>("");
  const [result, setResult] = React.useState<api.TestResult | null>(null);
  const [error, setError] = React.useState<unknown>(null);

  async function discover() {
    if (!f.email_address) return;
    setDiscovering(true);
    setHint("");
    setError(null);
    try {
      const cfg = await api.autodiscover(f.email_address);
      setF((s) => ({
        ...s,
        imap_host: cfg.imap_host || s.imap_host,
        imap_port: cfg.imap_port ? String(cfg.imap_port) : s.imap_port,
        smtp_host: cfg.smtp_host || s.smtp_host,
        smtp_port: cfg.smtp_port ? String(cfg.smtp_port) : s.smtp_port,
      }));
      setHint(
        cfg.oauth_hint
          ? cfg.oauth_hint === "google_gmail"
            ? tr("Google: this address signs in with Google, not a password.")
            : tr("Microsoft: this address signs in with Microsoft, not a password.")
          : tr(FOUND_HOW[cfg.source] || "These settings are a usual guess. Check them with your provider."),
      );
    } catch (err) {
      setError(err);
    } finally {
      setDiscovering(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const body = {
        email_address: f.email_address,
        // Emptied on this edit: null clears it. Absent would leave the old
        // name in place and it would come back on the next open.
        display_name:
          f.display_name.trim() || (existing?.display_name ? null : undefined),
        imap_host: f.imap_host,
        imap_port: Number(f.imap_port) || undefined,
        smtp_host: f.smtp_host,
        smtp_port: Number(f.smtp_port) || undefined,
        auth_user: f.auth_user || undefined,
        password: f.password || undefined,
        ...smtpSignInBody(smtpAuth),
      };
      const r = await api.updateImapConnection(existing.email_connection_id, body);
      const test = r.test || { ok: r.status === "CONNECTED" };
      setResult(test);
      onDone(test.ok === true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Email Address")} required>
          <Input
            value={f.email_address}
            onChange={(e) => set("email_address", e.target.value)}
            placeholder={trc("info@company.cm", "example")}
          />
        </Field>
        <Field label={tr("Display Name")}>
          <Input
            value={f.display_name}
            onChange={(e) => set("display_name", e.target.value)}
            placeholder={trc("Company Info", "example")}
          />
        </Field>
        <Field label={tr("IMAP Host")} required>
          <Input
            value={f.imap_host}
            onChange={(e) => set("imap_host", e.target.value)}
            placeholder={tr("mail.company.cm")}
          />
        </Field>
        <Field label={tr("IMAP Port")}>
          <Input
            type="number"
            className="num"
            value={f.imap_port}
            onChange={(e) => set("imap_port", e.target.value)}
          />
        </Field>
        <Field label={tr("SMTP Host")} required>
          <Input
            value={f.smtp_host}
            onChange={(e) => set("smtp_host", e.target.value)}
            placeholder={tr("mail.company.cm")}
          />
        </Field>
        <Field label={tr("SMTP Port")}>
          <Input
            type="number"
            className="num"
            value={f.smtp_port}
            onChange={(e) => set("smtp_port", e.target.value)}
          />
        </Field>
        <Field label={tr("Login User")}>
          <Input
            value={f.auth_user}
            onChange={(e) => set("auth_user", e.target.value)}
            placeholder={tr("Defaults to the email address")}
          />
        </Field>
        <Field
          label={tr("Password")}
          hint={tr("Leave blank to keep the current password.")}
        >
          <Input
            type="password"
            value={f.password}
            onChange={(e) => set("password", e.target.value)}
            placeholder="••••••"
          />
        </Field>
      </div>
      {/* Below the shared credential, because it is a decision ABOUT it: the
          question "does sending use this same login?" only makes sense once the
          login above has been read. */}
      <div className="mt-3">
        <SmtpSignInFields
          value={smtpAuth}
          onChange={setSmtpAuth}
          hasStoredPassword={storedSmtpPassword}
          disabled={busy}
        />
      </div>
      {hint && <p className="mt-2 micro">{hint}</p>}
      {error != null && (
        <div className="mt-2 space-y-2">
          <ErrorState message={errMsg(error)} />
          <SmtpErrorGuide err={error} />
        </div>
      )}
      {result && (
        <div className="mt-2 micro">
          {result.ok ? (
            <span className="text-[rgb(var(--ok))]">✓ {trc("Connected", "mailbox")}</span>
          ) : (
            <span className="text-[rgb(var(--bad))]" role="alert">
              ✗ {tv("Saved, but the test failed: {{why}}", { why: serverWords(String(result.error || tr("no reason was given"))).slice(0, 160) })}
            </span>
          )}
        </div>
      )}
      {result && !result.ok && (
        <SmtpErrorGuide code={result.code} message={result.error} />
      )}
      <div className="mt-3 flex items-center justify-between gap-3">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={discover}
          loading={discovering}
          disabled={discovering || !f.email_address}
        >
          {tr("Autodiscover")}
        </Button>
        <Button
          type="submit"
          size="sm"
          loading={busy}
          disabled={
            busy ||
            !f.email_address ||
            !f.imap_host ||
            !f.smtp_host ||
            !smtpSignInReady(smtpAuth, storedSmtpPassword)
          }
        >
          {tr("Save and Test")}
        </Button>
      </div>
    </form>
  );
}

/**
 * Edit the server settings of a mailbox the caller owns: host, port, login,
 * password. The password changing on the mail server is the usual reason
 * anybody opens this.
 *
 * Takes an ID and looks the connection up, because the two tabs hold
 * `Mailbox` rows and the transport fields live on `Connection`, which the
 * server only returns to the owner (`GET /mail/connections`). A mailbox that
 * is not in that answer is not the caller's to edit, and says so.
 */
export function EditMailboxSettings({
  connectionId,
  onClose,
  onDone,
}: {
  connectionId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const conns = useResource(() => api.listConnections(), []);
  const existing = (conns.data || []).find((c) => c.email_connection_id === connectionId);
  return (
    <Modal open onClose={onClose} title={tr("Edit Mailbox Settings")}>
      {conns.error && <ErrorState message={conns.error} />}
      {!conns.loading && !conns.error && !existing && (
        <ErrorState message={tr("Only the person who connected this mailbox can edit its settings.")} />
      )}
      {existing && (
        <MailboxSettingsForm
          key={existing.email_connection_id}
          existing={existing}
          onDone={(ok) => {
            onDone();
            if (ok) onClose();
          }}
        />
      )}
    </Modal>
  );
}
