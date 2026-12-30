/**
 * One person's page under Control › Users (`?user=<id>`): every
 * part of their access in one place (owner decisions of 4 Dec 2026; SmartLS
 * tracker I-01, "you grant item by item across too many screens").
 *
 *   Roles               what they hold; the usual way to give access
 *   Extra Access        what was given to them alone, on top of their roles,
 *                       by family or by module (the owner chose "roles, plus
 *                       per-person extras"); each module also says what their
 *                       roles give, so the page shows what they can really do
 *   Copy Access From    another person's roles and extras, in one step
 *   Signing Authorities the four switches that were the Capabilities tab
 *                       (I-02: kept, on the person)
 *   Branch Access       which branches' records they see, which was the
 *                       membership half of the Scopes tab
 *   Sessions            where they are signed in, which was the Sessions tab
 *
 * Nobody may change their own access; the API refuses it (SEC H4) and this
 * page does not offer it. Every write goes to a route that checks its own
 * grant: this page only asks, with useCan, so it does not offer a refusal.
 */

import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/ui/skeleton";
import { PageHeader, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Pill } from "@/components/ui/pill";
import { RowActions } from "@/components/ui/row-actions";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { dateTimeFmt, enumLabel } from "@/lib/format";
import { useCan } from "@/lib/route-access";
import { useShell } from "@/app/layout/shell-context";
import { useAuth } from "@/app/auth/auth-context";
import { fetchScopeOptions, type ScopeNode } from "@/lib/scope-api";
import {
  copyPersonAccess,
  fetchPersonAccess,
  personRows,
  setPersonExtras,
  type PersonAccess,
} from "@/lib/access-api";
import { AccessEditor } from "./access-editor";
import { LiveUsersNotice, type Capability, type Role, type Session, type User, shell } from "./shared";
import { SessionHistory } from "./session-history";
import { WorkEmailNotice } from "./work-email";
import { RoleChips } from "./role-chips";
import { useSessionHistory } from "./use-session-history";
import { authorityLabel } from "@/lib/rbac";

function Chips<T>({
  items,
  isOn,
  label,
  onToggle,
  disabled,
}: {
  items: T[];
  isOn: (t: T) => boolean;
  label: (t: T) => string;
  onToggle: (t: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1.5 rounded-lg border p-2">
      {items.map((t) => (
        <button
          key={label(t)}
          type="button"
          aria-pressed={isOn(t)}
          disabled={disabled}
          onClick={() => onToggle(t)}
          className={`chip ${isOn(t) ? "on" : ""}`}
        >
          {label(t)}
        </button>
      ))}
    </div>
  );
}

function Heading({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold">{children}</h2>
      {action}
    </div>
  );
}

export function PersonPage({
  userId,
  roles,
  onBack,
  onChanged,
}: {
  userId: string;
  roles: Role[];
  onBack: () => void;
  /** Their login changed here: the list of users is read again. */
  onChanged: () => void;
}) {
  const can = useCan("MOD-67");
  const canSessions = useCan("MOD-68");
  // Reading sessions is MOD-68 `view`, which useCan does not answer (it asks
  // about actions beyond reading); the shell's module list does.
  const { access, resolved } = useShell();
  const seesSessions =
    !resolved || access.isCeo || access.modules.map((m) => m.toUpperCase()).includes("MOD-68");
  const { user: me } = useAuth();
  const self = me?.user_id === userId;
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [data, setData] = React.useState<PersonAccess | null>(null);
  const [loadErr, setLoadErr] = React.useState<string | null>(null);
  const [roleIds, setRoleIds] = React.useState<string[]>([]);
  const [savingRoles, setSavingRoles] = React.useState(false);
  const [copyFrom, setCopyFrom] = React.useState("");
  const caps = useList<Capability>("/capabilities");
  // Their login, for the work email HR changed; and who there is to copy from.
  const login = useResource(() => tenant<User>(`/users/${userId}`), [userId]);
  const people = useList<User>("/users?limit=200").rows ?? [];
  const [scopes, setScopes] = React.useState<ScopeNode[]>([]);
  const sessions = useSessionHistory(seesSessions ? `/sessions/users/${userId}` : null);

  const load = React.useCallback(() => {
    setLoadErr(null);
    fetchPersonAccess(userId)
      .then((p) => {
        setData(p);
        setRoleIds(p.roles.map((r) => r.role_id));
      })
      .catch((e) => setLoadErr(errMsg(e)));
  }, [userId]);
  React.useEffect(load, [load]);
  React.useEffect(() => {
    fetchScopeOptions()
      .then(setScopes)
      .catch(() => {
        /* @silent:storage the picker reads empty, and the API still decides. */
      });
  }, []);

  if (loadErr) return <ErrorState message={loadErr} />;
  if (!data) return <PageSkeleton rows={8} cols={2} />;

  const name = data.user.full_name || data.user.email;
  const rolesDirty =
    [...roleIds].sort().join() !== data.roles.map((r) => r.role_id).sort().join();
  const mayRoles = can("edit") && !self && !data.is_ceo;
  const mayExtras = can("approve") && !self && !data.is_ceo;
  const signing = new Set(
    data.capabilities.filter((c) => c.document_type === "*").map((c) => c.capability_id),
  );
  const banded = data.capabilities.filter((c) => c.document_type !== "*");
  const inScope = new Set(data.scopes.map((s) => s.scope_id));

  async function saveRoles() {
    setSavingRoles(true);
    try {
      await tenant(`/users/${userId}`, { method: "PATCH", body: { role_ids: roleIds } });
      toast.success(tr("Roles saved."));
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSavingRoles(false);
    }
  }

  async function copyAccess() {
    const from = people.find((p) => p.user_id === copyFrom);
    if (!from) return;
    const ok = await confirm({
      title: tr("Give this person the same access?"),
      body: tv("{{person}} gets exactly the roles and extra access of {{name}}. What they have now is replaced. Signing authorities and branch access are not copied.", { person: name, name: from.full_name || from.email }),
      confirmLabel: tr("Copy Access"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await copyPersonAccess(userId, from.user_id);
      toast.success(tr("Access copied."));
      setCopyFrom("");
      load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  async function toggleAuthority(c: Capability) {
    const next = new Set(signing);
    if (next.has(c.capability_id)) next.delete(c.capability_id);
    else next.add(c.capability_id);
    try {
      await tenant(`/capabilities/users/${userId}`, {
        method: "PUT",
        body: { capability_ids: [...next] },
      });
      load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  async function toggleScope(s: ScopeNode) {
    try {
      if (inScope.has(s.scope_id)) {
        await tenant(`/scopes/${s.scope_id}/members/${userId}`, { method: "DELETE" });
      } else {
        await tenant(`/scopes/${s.scope_id}/members`, { method: "POST", body: { user_id: userId } });
      }
      load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  async function signOut(s: Session) {
    const ok = await confirm({
      title: tr("Sign this device out?"),
      body: tr("They must sign in again there. Anything unsaved on that device is lost."),
      confirmLabel: tr("Sign Out"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await tenant(`/sessions/${s.session_id}/kill`, { method: "POST" });
      sessions.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  const sessionCols: Column<Session>[] = [
    { key: "created_at", label: tr("Signed In"), render: (s) => dateTimeFmt(s.created_at) },
    { key: "last_seen_at", label: tr("Last Seen"), render: (s) => dateTimeFmt(s.last_seen_at) },
    { key: "ip", label: trc("Address", "network"), render: (s) => <span className="num">{s.ip || "—"}</span> },
    {
      key: "killed_at",
      label: tr("Status"),
      render: (s) =>
        s.killed_at ? (
          <Pill tone="mute">{trc("Signed Out", "session")}</Pill>
        ) : s.expired ? (
          <Pill tone="mute">{trc("Expired", "pass")}</Pill>
        ) : (
          <Pill tone="ok">{trc("Active", "feminine")}</Pill>
        ),
    },
    {
      key: "_a",
      label: "",
      render: (s) =>
        !s.killed_at && !s.expired && canSessions("edit") && (
          <RowActions>
            <Button size="sm" variant="outline" onClick={() => void signOut(s)}>
              {tr("Sign Out")}
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <section className={shell}>
      {confirmDialog}
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={name}
        description={data.user.email}
        action={
          <Button variant="outline" onClick={onBack}>
            {tr("All Users")}
          </Button>
        }
      />
      <HubTabs />
      <LiveUsersNotice className="mb-4" />
      <div className="space-y-8">
        <WorkEmailNotice
          user={login.data ?? undefined}
          canAnswer={can("edit") && (!data.is_ceo || access.isCeo)}
          onChanged={() => {
            onChanged();
            login.reload();
            load();
          }}
        />
        {data.is_ceo ? (
          <Callout tone="info" title={tr("Always Full Access")}>
            {tr("The CEO passes every check, so this person's access cannot be limited.")}
          </Callout>
        ) : self ? (
          <Callout tone="info" title={tr("This Is You")}>
            {tr("Nobody can change their own access. Ask another administrator.")}
          </Callout>
        ) : null}

        <section className="space-y-3">
          <Heading
            action={
              mayRoles && (
                <Button size="sm" disabled={!rolesDirty || savingRoles} loading={savingRoles} onClick={saveRoles}>
                  {tr("Save Roles")}
                </Button>
              )
            }
          >
            {tr("Roles")}
          </Heading>
          <RoleChips roles={roles} value={roleIds} onChange={setRoleIds} disabled={!mayRoles} aria-label={tr("Roles")} />
        </section>

        {!data.is_ceo && (
          <section className="space-y-3">
            <Heading
              action={
                mayExtras && (
                  <div className="flex items-center gap-2">
                    <Select
                      aria-label={tr("Copy access from")}
                      value={copyFrom}
                      onChange={(e) => setCopyFrom(e.target.value)}
                      className="h-9 w-56"
                    >
                      <option value="">{tr("Copy access from…")}</option>
                      {people
                        .filter((p) => p.user_id !== userId)
                        .map((p) => (
                          <option key={p.user_id} value={p.user_id}>
                            {p.full_name || p.email}
                          </option>
                        ))}
                    </Select>
                    <Button size="sm" variant="outline" disabled={!copyFrom} onClick={copyAccess}>
                      {tr("Copy")}
                    </Button>
                  </div>
                )
              }
            >
              {tr("Extra Access")}
            </Heading>
            <AccessEditor
              person
              subject={name}
              rows={personRows(data)}
              readOnly={!mayExtras}
              onSet={async (target, level) => {
                await setPersonExtras(userId, target, level);
                load();
              }}
            />
          </section>
        )}

        <section className="space-y-3">
          <Heading>{tr("Signing Authorities")}</Heading>
          <Chips
            items={caps.rows || []}
            isOn={(c) => data.is_ceo || signing.has(c.capability_id)}
            label={(c) => tr(authorityLabel(c.code, c.name))}
            disabled={!can("approve") || self || data.is_ceo}
            onToggle={(c) => void toggleAuthority(c)}
          />
          {banded.length > 0 && (
            <p className="hint">
              {tv("Also, for some documents only: {{list}}", {
                list: banded.map((c) => `${tr(authorityLabel(c.code, c.name))} (${enumLabel(c.document_type)})`).join(", "),
              })}
            </p>
          )}
        </section>

        <section className="space-y-3">
          <Heading>{tr("Branch Access")}</Heading>
          {scopes.length === 0 ? (
            <p className="hint">{tr("No branches or departments yet. Every record is open to them.")}</p>
          ) : (
            <Chips
              items={scopes}
              isOn={(s) => inScope.has(s.scope_id)}
              label={(s) => s.name}
              disabled={!can("edit") || self}
              onToggle={(s) => void toggleScope(s)}
            />
          )}
        </section>

        {seesSessions && (
          <section className="space-y-3">
            <Heading>{tr("Sessions")}</Heading>
            <SessionHistory
              history={sessions}
              columns={sessionCols}
              emptyTitle={tr("Not signed in anywhere")}
              labels={{ ended: trc("Expired", "sessions"), revoked: trc("Signed Out", "sessions") }}
            />
          </section>
        )}
      </div>
    </section>
  );
}
