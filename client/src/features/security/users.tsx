/**
 * Security: everybody with a login. A row opens the person, and what may be
 * done to them is on their page (`person-access.tsx`, `person-actions.tsx`).
 *
 * Split out of `features/security/pages.tsx` in Phase 4 (audit F7).
 */

import { useListFilters } from "@/lib/use-list-filters";
import * as React from "react";
import { tr, trc } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Pill } from "@/components/ui/pill";
import { useList, errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { useSearchParams } from "react-router-dom";
import { Callout } from "@/components/ui/callout";
import { dateFmt, enumLabel } from "@/lib/format";
import { tenant } from "@/lib/api-client";
import {
  type User,
  type Role,
  statusTone,
  shell,
  LiveUsersNotice,
} from "./shared";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { useCan } from "@/lib/route-access";
import { UserForm, type ProvisionSeed } from "./user-form";
import { PersonPage } from "./person-access";

export function UsersPage() {
  const can = useCan("MOD-67");
  const rolesQ = useList<Role>("/roles");
  const find = useListFilters(["show"]);
  const { q, show: filter } = find.asked;
  // D6: people removed after signing in are archived, and listed only here.
  const archivedView = filter === "ARCHIVED";
  // The server searches and filters: this screen holds one page of the people.
  const users = useRegister<User>(
    "/users",
    {
      register: 1,
      q,
      archived: archivedView ? 1 : undefined,
      new_email: filter === "NEW_EMAIL" ? 1 : undefined,
      with_2fa: filter === "WITH_2FA" ? 1 : undefined,
      status: ["ACTIVE", "SUSPENDED", "LOCKED"].includes(filter) ? filter : undefined,
    },
    { opensBy: "name", pageInAddress: true },
  );
  const { reload } = users;
  // The New User window, and who it is for when HR sent us here.
  const [form, setForm] = React.useState<{ seed?: ProvisionSeed | null } | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  /*
   * ── THE DEEP LINK FROM AN EMPLOYEE RECORD ────────────────────────────────
   *
   * "Provision account" on somebody's HR dossier arrives here as
   * `/control/users?provision=<employee_id>`, and this resolves it: it asks
   * the employees API who that is and opens the New-user dialog with their name,
   * email and employee link already filled in.
   *
   * Only the ID travels in the URL. Carrying the name and address as query
   * parameters would mean the form trusts whatever the link says a person is
   * called — the record is the source, and reading it here is one request.
   *
   * The parameter is then cleared with `replace`, so Back returns to the
   * employee rather than re-opening this dialog, and a refresh does not
   * resurrect a form the operator has already dealt with.
   */
  const [params, setParams] = useSearchParams();
  const provisionFor = params.get("provision");
  React.useEffect(() => {
    if (!provisionFor) return;
    let live = true;
    tenant<{
      provisioned: boolean;
      accounts: { user_id: string }[];
      suggested: ProvisionSeed | null;
    }>(`/employees/${provisionFor}/account`)
      .then((acc) => {
        if (!live) return;
        if (acc.suggested) setForm({ seed: acc.suggested });
        else
          setNotice(
            tr("That employee already has a login. It is in the list below."),
          );
      })
      .catch((err) => {
        if (live) setNotice(errMsg(err));
      })
      .finally(() => {
        if (!live) return;
        setParams(
          (prev) => {
            const p = new URLSearchParams(prev);
            p.delete("provision");
            return p;
          },
          { replace: true },
        );
      });
    return () => {
      live = false;
    };
  }, [provisionFor, setParams]);

  // One person's page (4 Dec 2026): `?user=<id>`, so it can be linked to
  // and Back returns to the list.
  const openUserId = params.get("user");
  const openUser = (id: string | null) =>
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      if (id) p.set("user", id);
      else p.delete("user");
      return p;
    });

  const columns: Column<User>[] = [
    {
      key: "full_name",
      label: tr("Name"),
      sort: "name",
      sortAs: "name",
      render: (r) => (
        <span className="font-medium text-foreground">{r.full_name}</span>
      ),
    },
    {
      key: "email",
      label: tr("Email"),
      render: (r) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="num text-muted-foreground">{r.email}</span>
          {/* What HR wrote since, beside the address it has not replaced (PPL-02). */}
          {!r.archived_at && r.new_work_email && <Pill tone="warn">{tr("Work Email Changed")}</Pill>}
        </span>
      ),
    },
    {
      key: "status",
      label: tr("Status"),
      // Removing someone who had signed in suspends and archives them; on
      // Archived their status read "Suspended", which is how it is stored,
      // not what happened to them (filmed 16/12/2026).
      render: (r) =>
        r.archived_at ? (
          <Pill tone="mute">{tr("Archived")}</Pill>
        ) : (
          <Pill tone={statusTone(r.status)}>{r.status ? enumLabel(r.status) : "—"}</Pill>
        ),
    },
    {
      key: "is_2fa_enabled",
      label: tr("2FA"),
      render: (r) =>
        r.is_2fa_enabled ? (
          <Pill tone="ok">{trc("On", "twofa")}</Pill>
        ) : (
          <Pill tone="mute">{trc("Off", "twofa")}</Pill>
        ),
    },
    {
      key: "last_login_at",
      label: tr("Last Sign-in"),
      sort: "last_login_at",
      render: (r) => dateFmt(r.last_login_at),
    },
  ];

  // Offered while somebody is waiting for an answer, and until it is left.
  const newEmails = users.figure("new_email") > 0 || filter === "NEW_EMAIL";

  if (openUserId) {
    return (
      <PersonPage
        key={openUserId}
        userId={openUserId}
        roles={rolesQ.rows || []}
        onBack={() => openUser(null)}
        onChanged={reload}
      />
    );
  }

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={tr("Users")}
        description={tr("Tenant user accounts. Open a person to see and change everything they can do.")}
        action={
          can("create") && <Button onClick={() => setForm({})}>{tr("New User")}</Button>
        }
      />
      <HubTabs />
      <LiveUsersNotice className="mb-4" />
      {notice && (
        <Callout
          tone="info"
          className="mb-4"
          action={
            <Button size="sm" variant="ghost" onClick={() => setNotice(null)}>
              {tr("Dismiss")}
            </Button>
          }
        >
          {notice}
        </Callout>
      )}
      <StateTiles
        value={filter}
        onPick={(show) => find.set("show", show)}
        tiles={[
          { value: "", label: tr("Users"), count: users.figure("all") },
          { value: "ACTIVE", label: trc("Active", "count"), count: users.figure("active") },
          { value: "SUSPENDED", label: trc("Suspended", "count"), count: users.figure("suspended") },
          { value: "LOCKED", label: trc("Locked", "count"), count: users.figure("locked") },
          { value: "WITH_2FA", label: tr("2FA Enrolled"), count: users.figure("with_2fa") },
          { value: "ARCHIVED", label: trc("Archived", "count"), count: users.figure("archived") },
          ...(newEmails ? [{ value: "NEW_EMAIL", label: tr("Work Email Changed"), count: users.figure("new_email"), tone: "warn" as const }] : []),
        ]}
      />
      <SearchField {...find.search} label={tr("Search name or email…")} placeholder={tr("Search name or email…")} className="mb-3 sm:max-w-sm" />
      <DataList
        {...users.table}
        columns={columns}
        rowKey={(r) => r.user_id}
        onRowClick={(r) => openUser(r.user_id)}
        empty={
          archivedView
            ? { title: tr("Nobody has been removed") }
            : { title: tr("No users"), hint: tr("Create the first user, or widen the filter.") }
        }
      />
      {form && (
        <UserForm
          user={null}
          seed={form.seed}
          roles={rolesQ.rows || []}
          onClose={() => setForm(null)}
          onSaved={reload}
          onCreated={(made) => openUser(made.user_id)}
        />
      )}
    </section>
  );
}
