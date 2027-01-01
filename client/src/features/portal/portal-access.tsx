/**
 * Control > Portal Access (SET-19, owner decisions of 10/12/2026).
 *
 * Everyone outside the company who can sign in, on one list: a client's
 * contacts and the auditors. There are two portals and no others:
 *
 *   Client   follows its shipments, documents and invoices. A client login is
 *            made, resent and removed through the client portal's own engine
 *            (POST /portal/clients/:id/people, MOD-29 or Portal Access's own
 *            MOD-67 edit, owner decision D8), the very routes the
 *            Client 360's Portal tab uses, so it is one login whichever door
 *            it came through. Adding opens the same invite dialog.
 *   Auditor  reads the full Audit Log, read-only, and nothing else, until the
 *            last day of access. That day is required (90 days proposed): an
 *            auditor is never left with access nobody remembers. On the IAM
 *            grant (MOD-67), as before.
 *
 * Who may do what is asked per button: a reader of this tab who cannot manage
 * client portals sees the client logins without their buttons.
 */
import * as React from "react";
import { screenLang, tr, trIn, tv } from "@/lib/i18n";
import { tenant } from "@/lib/api-client";
import { pageShell } from "@/lib/layout";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { SearchSelect } from "@/components/ui/search-select";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { Callout } from "@/components/ui/callout";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { RowActions } from "@/components/ui/row-actions";
import { ResponsiveList, RecordCard } from "@/components/ui/responsive-list";
import { AccessLink } from "@/components/ui/access-link";
import { errMsg, useList, useRefresh, useResource, type Row } from "@/lib/use-resource";
import { cell, dateFmt, todayISO } from "@/lib/format";
import { useCan } from "@/lib/route-access";
import { InviteSheet, PersonSheet, peoplePath, type People, type PortalPerson } from "./client-portal-people";
import { AuditorConversations } from "./auditor-conversations";
import { InviteEmail } from "./invite-email";
import { SendRefused } from "@/components/mail/email-sender";
import type { EmailWindowHandle } from "@/components/mail/loaded-email-window";

/** What the email of an auditor's invitation opens on. */
const INVITE_OPTIONS = "/portal/users/invite-options";

type Portal = "CLIENT" | "AUDITOR";
type View = "ALL" | Portal;

/** How long an auditor's access lasts unless staff choose otherwise. */
export const AUDITOR_DAYS = 90;

/** A day `n` days after today, as the form's ISO day. */
function dayAfter(n: number): string {
  const d = new Date(`${todayISO()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const clientPortalHref = (clientId: string) => `/master/clients?focus=${encodeURIComponent(clientId)}&tab=Portal`;

type Login = {
  id: string;
  portal: Portal;
  email: string;
  name: string | null;
  clientId: string | null;
  clientName: string | null;
  ends: string | null;
  ended: boolean;
  /** Can this person sign in yet, and if so when did they last. */
  signIn: { tone: Tone; label: string };
};

export function PortalAccessPage() {
  // Auditor grants are IAM (MOD-67); client logins are the client portal's
  // (MOD-29), asked as the second module.
  const can = useCan("MOD-67");
  const reload = useRefresh();
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  // Every live grant: the list defaults to 50, and a tenant with many clients
  // has more client logins than that.
  const { rows, error } = useList("/portals/access?limit=1000");
  // Logins are identity data (portal_user) and grants are business data
  // (portal_access), so they are matched here by email rather than joined.
  const { rows: portalUsers } = useList("/portal/users");
  // The client portal is a feature, off on a new company (Control audit P-04):
  // client logins are offered only once it is on. Unknown counts as on, so a
  // slow answer never hides a button that then reappears.
  const portals = useResource(() => tenant<{ client: boolean }>("/portals/access/portals"), []);
  const clientOn = portals.data ? portals.data.client : true;
  const [view, setView] = React.useState<View>("ALL");
  const [q, setQ] = React.useState("");
  const [addingAuditor, setAddingAuditor] = React.useState(false);
  const [addingClient, setAddingClient] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  /** The auditor whose Smart Comms conversations are open, read only (SET-19). */
  const [reading, setReading] = React.useState<Login | null>(null);
  /** The login whose Edit is open; `invite` when Resend Invitation needed a name first (POR-04). */
  const [editing, setEditing] = React.useState<{ login: Login; person: PortalPerson | null; invite: boolean } | null>(null);

  const loginByEmail = React.useMemo(
    () => new Map((portalUsers || []).map((u) => [String(u.email || "").toLowerCase(), u])),
    [portalUsers],
  );

  const lang = screenLang();
  const logins: Login[] = React.useMemo(
    () =>
      (rows || [])
        .filter((g) => g.portal === "CLIENT" || g.portal === "AUDITOR")
        .map((g) => {
          const email = String(g.subject_email || "").toLowerCase();
          const login = loginByEmail.get(email);
          const last = login && login.last_login_at ? String(login.last_login_at) : null;
          const ended = !!g.expires_at && Date.parse(String(g.expires_at)) < Date.now();
          const clientId = g.client_id ? String(g.client_id) : null;
          return {
            id: String(g.portal_access_id),
            portal: g.portal as Portal,
            email,
            name: login && login.full_name ? String(login.full_name) : null,
            clientId,
            clientName: clientId ? (g.client_name ? cell(g.client_name) : trIn(lang, "Client")) : null,
            ends: g.expires_at ? String(g.expires_at) : null,
            ended,
            signIn: ended
              ? { tone: "bad" as const, label: trIn(lang, "Access Ended") }
              : !login
                ? { tone: "warn" as const, label: trIn(lang, "No Sign-In Yet") }
                : !last
                  ? { tone: "blue" as const, label: trIn(lang, "Invitation Sent") }
                  // @prose:keep a date makes it a sentence, not a name; same words as Client Portal People
                  : { tone: "ok" as const, label: trIn(lang, "Last signed in {{date}}", { date: dateFmt(last) }) },
          };
        }),
    [rows, loginByEmail, lang],
  );

  const counts = React.useMemo(
    () => ({
      ALL: logins.length,
      CLIENT: logins.filter((l) => l.portal === "CLIENT").length,
      AUDITOR: logins.filter((l) => l.portal === "AUDITOR").length,
    }),
    [logins],
  );
  const term = q.trim().toLowerCase();
  const shown = logins
    .filter((l) => view === "ALL" || l.portal === view)
    .filter((l) => !term || [l.email, l.name, l.clientName].some((v) => v && v.toLowerCase().includes(term)))
    .sort((a, b) => (a.clientName ?? "").localeCompare(b.clientName ?? "") || a.email.localeCompare(b.email));

  /** May this reader resend or remove this login? Asked of the grant its route carries. */
  // D8 (15/12/2026): whoever may edit Portal Access manages client logins here too.
  const mayManage = (l: Login) =>
    l.portal === "CLIENT" ? clientOn && (can("edit", "MOD-29") || can("edit")) : can("edit");

  /** A client's person opens in the Client 360's own Edit, so both doors change the same things. */
  async function edit(l: Login, invite = false) {
    if (l.portal === "AUDITOR" || !l.clientId) {
      setEditing({ login: l, person: null, invite });
      return;
    }
    setBusy(l.id);
    try {
      const people = await tenant<People>(peoplePath(l.clientId));
      const person = people.members.find((m) => m.portal_access_id === l.id);
      if (person) setEditing({ login: l, person, invite });
      else {
        toast.error(tr("This login has just been removed."));
        reload();
      }
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function resend(l: Login) {
    // The invitation greets them by name: ask for it, then send it.
    if (!l.name) {
      await edit(l, true);
      return;
    }
    setBusy(l.id);
    try {
      if (l.portal === "CLIENT" && l.clientId) {
        const r = await tenant<{ invite?: { emailed: boolean }; emailed?: boolean }>(
          `${peoplePath(l.clientId)}/${encodeURIComponent(l.id)}/invite`,
          { method: "POST" },
        );
        const emailed = r.invite ? r.invite.emailed : r.emailed;
        if (emailed === false) toast.error(tv("The invitation to {{email}} could not be sent. Try again in a moment.", { email: l.email }));
        else toast.success(tv("Invitation sent to {{email}}.", { email: l.email }));
      } else {
        const r = await tenant<{ emailed: boolean }>("/portal/users/invite", {
          method: "POST",
          body: l.name ? { email: l.email, full_name: l.name } : { email: l.email },
        });
        if (r.emailed) toast.success(tv("Invitation sent to {{email}}.", { email: l.email }));
        else toast.error(tv("The invitation to {{email}} could not be sent. Try again in a moment.", { email: l.email }));
      }
      reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function remove(l: Login) {
    const who = l.name || l.email;
    const ok = await confirm({
      title: tv("Remove {{name}}'s access?", { name: who }),
      body:
        l.portal === "AUDITOR"
          ? tr("They can no longer open the Audit Log. You can give access again later.")
          : tv("They can no longer open {{client}}'s portal. You can invite them again later.", { client: l.clientName ?? tr("the client") }),
      confirmLabel: tr("Remove Access"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(l.id);
    try {
      if (l.portal === "CLIENT" && l.clientId) {
        await tenant(`${peoplePath(l.clientId)}/${encodeURIComponent(l.id)}/revoke`, { method: "POST" });
      } else {
        await tenant(`/portals/access/${encodeURIComponent(l.id)}/revoke`, { method: "POST", body: {} });
      }
      toast.success(tv("{{name}} no longer has access.", { name: who }));
      setEditing(null);
      reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const portalCell = (l: Login) =>
    l.portal === "AUDITOR" ? (
      tr("Auditor")
    ) : l.clientId ? (
      <AccessLink to={clientPortalHref(l.clientId)} whenDenied="text" className="font-medium text-primary-ink hover:underline">
        {l.clientName}
      </AccessLink>
    ) : (
      tr("Client")
    );

  const actions = (l: Login, compact: boolean) =>
    mayManage(l) ? (
      <>
        <Button size="sm" variant={compact ? "outline" : "ghost"} icon={null} disabled={busy === l.id} onClick={() => void edit(l)}>
          {tr("Edit")}
        </Button>
        <Button size="sm" variant={compact ? "outline" : "ghost"} icon={null} loading={busy === l.id} onClick={() => void resend(l)}>
          {tr("Resend Invitation")}
        </Button>
        <MoreMenu label={tv("Actions for {{name}}", { name: l.name || l.email })}>
          {l.portal === "AUDITOR" && (
            <DropdownItem onSelect={() => setReading(l)}>{tr("Read Conversations")}</DropdownItem>
          )}
          <DropdownItem destructive disabled={busy === l.id} onSelect={() => void remove(l)}>
            {tr("Remove Access")}
          </DropdownItem>
        </MoreMenu>
      </>
    ) : null;

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={tr("Portal Access")}
        description={tr(
          "Everyone outside the company who can sign in: client contacts, who follow their shipments and invoices, and auditors, who read the full Audit Log and ask your staff questions in Smart Comms until their last day of access.",
        )}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {clientOn && (can("create", "MOD-29") || can("edit")) && (
              <Button variant="outline" onClick={() => setAddingClient(true)}>
                {tr("Add Client Login")}
              </Button>
            )}
            {can("edit") && <Button onClick={() => setAddingAuditor(true)}>{tr("Add Auditor")}</Button>}
          </div>
        }
      />
      <HubTabs />

      {!clientOn && (
        <Callout tone="info" title={tr("The client portal is off.")}>
          {tr("Your company's client portal is not switched on, so client contacts cannot sign in. Ask Praxis to switch it on. Auditors are not affected.")}
        </Callout>
      )}

      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Segmented<View>
          label={tr("Portal")}
          value={view}
          onChange={setView}
          options={[
            { value: "ALL", label: tv("All ({{n}})", { n: counts.ALL }) },
            { value: "CLIENT", label: tv("Clients ({{n}})", { n: counts.CLIENT }) },
            { value: "AUDITOR", label: tv("Auditors ({{n}})", { n: counts.AUDITOR }) },
          ]}
        />
        <Input
          type="search"
          aria-label={tr("Search logins")}
          placeholder={tr("Name, email or client")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="sm:w-72"
        />
      </div>

      <div className="mt-4">
        {error ? (
          <ErrorState message={error} />
        ) : rows === null ? (
          <SkeletonTable />
        ) : shown.length === 0 ? (
          <EmptyState
            title={logins.length ? tr("Nobody matches") : tr("Nobody outside the company can sign in yet")}
            hint={logins.length ? tr("Try another name, or show everyone.") : undefined}
          />
        ) : (
          <ResponsiveList
            items={shown}
            renderItem={(l) => (
              <RecordCard
                title={l.name || l.email}
                subtitle={l.name ? l.email : undefined}
                pills={
                  <>
                    <Pill tone="blue">{l.portal === "AUDITOR" ? tr("Auditor") : tr("Client")}</Pill>
                    <Pill tone={l.signIn.tone}>{l.signIn.label}</Pill>
                  </>
                }
                meta={[
                  [tr("Client"), l.portal === "CLIENT" ? portalCell(l) : null],
                  [tr("Access Ends"), l.ends && !l.ended ? dateFmt(l.ends) : null],
                ]}
                actions={actions(l, true)}
              />
            )}
          >
            <Table>
              <THead>
                <TR>
                  <TH>{tr("Person")}</TH>
                  <TH>{tr("Portal")}</TH>
                  <TH>{tr("Sign-In")}</TH>
                  <TH>{tr("Access Ends")}</TH>
                  <TH>
                    <span className="sr-only">{tr("Actions")}</span>
                  </TH>
                </TR>
              </THead>
              <TBody>
                {shown.map((l) => (
                  <TR key={l.id} className={l.ended ? "opacity-60" : undefined}>
                    <TD>
                      <span className="block max-w-[22rem] truncate font-medium text-foreground" title={l.email}>
                        {l.name || l.email}
                      </span>
                      {l.name ? <span className="block max-w-[22rem] truncate text-xs text-muted-foreground">{l.email}</span> : null}
                    </TD>
                    <TD className="whitespace-nowrap">{portalCell(l)}</TD>
                    <TD className="whitespace-nowrap">
                      <Pill tone={l.signIn.tone}>{l.signIn.label}</Pill>
                    </TD>
                    <TD className="num whitespace-nowrap">
                      {l.ends ? (l.ended ? <span className="text-muted-foreground">{dateFmt(l.ends)}</span> : dateFmt(l.ends)) : <span className="text-muted-foreground">{tr("No end date")}</span>}
                    </TD>
                    <TD className="whitespace-nowrap">
                      <RowActions>{actions(l, false)}</RowActions>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </ResponsiveList>
        )}
      </div>

      <AddAuditor open={addingAuditor} onClose={() => setAddingAuditor(false)} onSaved={reload} />
      <AddClientLogin open={addingClient} onClose={() => setAddingClient(false)} onSaved={reload} />
      {editing && editing.person ? (
        <PersonSheet
          person={editing.person}
          clientId={editing.person.client_id}
          busy={busy === editing.login.id}
          thenInvite={editing.invite}
          onClose={() => setEditing(null)}
          onSaved={reload}
          onInvite={() => void resend(editing.login)}
          onRemove={() => void remove(editing.login)}
        />
      ) : null}
      {editing && !editing.person ? (
        <EditAuditor login={editing.login} thenInvite={editing.invite} onClose={() => setEditing(null)} onSaved={reload} />
      ) : null}
      {reading && (
        <AuditorConversations open onClose={() => setReading(null)} grantId={reading.id} who={reading.name || reading.email} />
      )}
      {confirmDialog}
    </section>
  );
}

/**
 * An auditor: a name, an email and the last day of access, which is required
 * and starts 90 days out. The grant first, then the login and its invitation:
 * a grant alone lets nobody in, and a mail server being down must not undo a
 * grant (the row offers Resend Invitation).
 */
function AddAuditor({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [email, setEmail] = React.useState("");
  const [name, setName] = React.useState("");
  const [until, setUntil] = React.useState(dayAfter(AUDITOR_DAYS));
  const [busy, setBusy] = React.useState(false);
  const mail = React.useRef<EmailWindowHandle>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setEmail("");
    setName("");
    setUntil(dayAfter(AUDITOR_DAYS));
    setError(null);
    setNotice(null);
  }, [open]);

  const emailOk = /^\S+@\S+\.\S+$/.test(email.trim());
  const valid = emailOk && !!name.trim() && !!until;

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!valid) return;
    const choice = mail.current ? mail.current.choice() : {};
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      await tenant("/portals/access", {
        method: "POST",
        // The LAST day of access, kept to its end rather than its first instant.
        body: { portal: "AUDITOR", subject_email: email.trim(), expires_at: `${until}T23:59:59.999Z` },
      });
      let problem: string | null = null;
      try {
        const r = await tenant<{ emailed: boolean }>("/portal/users/invite", {
          method: "POST",
          body: { email: email.trim(), full_name: name.trim(), ...(Object.keys(choice).length ? { mail: choice } : {}) },
        });
        if (!r.emailed) problem = tr("Access is given, but the invitation email could not be sent. Use Resend Invitation on their row.");
      } catch (err) {
        problem = tv("Access is given, but the invitation could not be sent: {{why}}. Use Resend Invitation on their row.", { why: errMsg(err) });
      }
      onSaved();
      // Held open on a problem so the message is read.
      setNotice(problem);
      if (!problem) onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Add Auditor")}
      description={tr("An auditor reads the full Audit Log and can ask any member of staff a question in Smart Comms, until the last day of access.")}
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
          <Button variant="outline" onClick={onClose} disabled={busy} className="w-full sm:w-auto">
            {notice ? tr("Close") : tr("Cancel")}
          </Button>
          {!notice && (
            <Button onClick={() => void submit()} loading={busy} disabled={!valid || busy} className="w-full sm:w-auto">
              {tr("Send Invitation")}
            </Button>
          )}
        </div>
      }
    >
      <form className="grid gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={tr("Email")} required>
            <Input
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="auditor@firm.cm"
            />
          </Field>
          <Field label={tr("Name")} required>
            <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={120} />
          </Field>
        </div>
        <Field label={tr("Last Day of Access")} required>
          <DateField value={until} onChange={setUntil} min={dayAfter(1)} required />
        </Field>
        <InviteEmail ref={mail} path={INVITE_OPTIONS} to={email.trim()} disabled={busy} />
        <SendRefused message={error} />
        {notice && <Callout tone="warn">{notice}</Callout>}
      </form>
    </Modal>
  );
}

/**
 * An auditor's name, address and last day. A new address moves the access, so it
 * is always invited; the old one can no longer sign in to anything.
 */
function EditAuditor({
  login,
  thenInvite,
  onClose,
  onSaved,
}: {
  login: Login;
  thenInvite: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = React.useState(login.name ?? "");
  const [email, setEmail] = React.useState(login.email);
  const [until, setUntil] = React.useState(login.ends ? login.ends.slice(0, 10) : "");
  const [busy, setBusy] = React.useState(false);
  const mail = React.useRef<EmailWindowHandle>(null);
  const [error, setError] = React.useState<string | null>(null);

  const emailChanged = email.trim().toLowerCase() !== login.email;
  const nameChanged = name.trim() !== (login.name ?? "").trim();
  const untilChanged = until !== (login.ends ? login.ends.slice(0, 10) : "");
  const emailOk = /^\S+@\S+\.\S+$/.test(email.trim());
  const willInvite = (emailChanged && emailOk) || thenInvite;
  const valid = emailOk && !!name.trim() && !!until && (emailChanged || nameChanged || untilChanged || thenInvite);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!valid) return;
    const choice = willInvite && mail.current ? mail.current.choice() : {};
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      await tenant(`/portals/access/${encodeURIComponent(login.id)}/auditor`, {
        method: "POST",
        body: {
          ...(emailChanged ? { subject_email: email.trim() } : {}),
          ...(nameChanged ? { full_name: name.trim() } : {}),
          ...(untilChanged ? { expires_at: `${until}T23:59:59.999Z` } : {}),
        },
      });
      onSaved();
      onClose();
      if (!willInvite) {
        toast.success(tr("Saved"));
        return;
      }
      // The change stands whatever happens to the email: the row offers Resend.
      const sent = await tenant<{ emailed: boolean }>("/portal/users/invite", {
        method: "POST",
        body: { email: email.trim(), full_name: name.trim(), ...(Object.keys(choice).length ? { mail: choice } : {}) },
      }).then((r) => r.emailed, () => false);
      if (sent) toast.success(tv("Invitation sent to {{email}}.", { email: email.trim() }));
      else toast.error(tv("Saved, but the invitation to {{email}} could not be sent. Try again in a moment.", { email: email.trim() }));
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={login.name || login.email}
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
          <Button variant="outline" onClick={onClose} disabled={busy} className="w-full sm:w-auto">
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!valid || busy} className="w-full sm:w-auto">
            {willInvite ? tr("Save and Send Invitation") : tr("Save")}
          </Button>
        </div>
      }
    >
      <form className="grid gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <Field label={tr("Name")} required error={thenInvite && !name.trim() ? tr("Enter their name.") : undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={120} />
        </Field>
        <Field
          label={tr("Email")}
          required
          error={emailOk ? undefined : tr("Enter their email address.")}
          hint={
            emailChanged && emailOk
              ? tv("The invitation goes to the new address. {{email}} can no longer open the portal.", { email: login.email })
              : tr("The address they sign in with.")
          }
        >
          <Input
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label={tr("Last Day of Access")} required>
          <DateField value={until} onChange={setUntil} min={dayAfter(1)} required />
        </Field>
        {willInvite ? <InviteEmail ref={mail} path={INVITE_OPTIONS} to={email.trim()} disabled={busy} /> : null}
        <SendRefused message={error} />
      </form>
    </Modal>
  );
}

/**
 * A client login from here: choose the client, then the Client 360's own
 * invite dialog opens for it, with that client's invite defaults.
 */
function AddClientLogin({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [client, setClient] = React.useState<{ id: string; name: string } | null>(null);
  const [people, setPeople] = React.useState<People | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setClient(null);
      setPeople(null);
      setError(null);
    }
  }, [open]);

  async function choose(row: Row) {
    const id = String(row.client_id);
    setClient({ id, name: cell(row.name ?? row.legal_name) });
    setError(null);
    try {
      setPeople(await tenant<People>(peoplePath(id)));
    } catch (e) {
      setError(errMsg(e));
    }
  }

  return (
    <>
      <Modal
        open={open && !people}
        onClose={onClose}
        title={tr("Add Client Login")}
        footer={
          <Button variant="outline" onClick={onClose} className="w-full sm:w-auto">
            {tr("Cancel")}
          </Button>
        }
      >
        <Field label={tr("Client")} required>
          <SearchSelect
            path="/clients"
            label={tr("Client")}
            placeholder={tr("Search clients")}
            value={client?.name ?? null}
            getLabel={(r) => cell(r.name ?? r.legal_name)}
            getKey={(r) => String(r.client_id)}
            onSelect={(r) => void choose(r)}
          />
        </Field>
        {error && <ErrorState message={error} />}
      </Modal>
      {client && people && (
        <InviteSheet
          open={open}
          clientId={client.id}
          defaults={people.defaults}
          firstPerson={people.members.length === 0}
          suggestions={[]}
          onClose={onClose}
          onDone={onSaved}
        />
      )}
    </>
  );
}
