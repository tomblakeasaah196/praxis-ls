/**
 * Governance — the notification feed and per-category channel preferences.
 *
 * Split out of `features/governance/pages.tsx` in Phase 4 (audit F7).
 */

import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { alertOf } from "@/lib/server-words";
import { Segmented } from "@/components/ui/segmented";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Pill } from "@/components/ui/pill";
import { InfoHint } from "@/components/ui/info-hint";
import { useResource, useRefresh, errMsg } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { useInfiniteQuery, useQuery, keepPreviousData } from "@tanstack/react-query";
import { tenant, tenantPaged } from "@/lib/api-client";
import { tenantKey } from "@/lib/query-client";
import { SearchField } from "@/features/workspace/search-field";
import { Field } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { DateField } from "@/components/ui/date-field";
import { num, dateTimeFmt } from "@/lib/format";
import { Checkbox } from "@/components/ui/checkbox";
import { useCanOpenRoute } from "@/lib/route-access";
import { PushOptIn } from "@/components/pwa/push-opt-in";
import { notificationInterrupt, notificationEmailDefault } from "@praxis/shared";
import { RowActions } from "@/components/ui/row-actions";
import { Link } from "react-router-dom";
import { notificationLink } from "@/lib/notification-link";
import { shell } from "./shared";

type Notification = {
  notification_id: string;
  channel?: string | null;
  event_type_key?: string | null;
  category?: string | null;
  title: string;
  body?: string | null;
  /** The same in French, empty on an alert written before 15795. */
  title_fr?: string | null;
  body_fr?: string | null;
  entity_ref?: string | null;
  /** Stamped at write time (migration 13793); null on rows older than it, which
   *  `notificationLink` resolves from `entity_ref` instead. */
  link_url?: string | null;
  priority?: string | null;
  read_at?: string | null;
  created_at?: string | null;
};
type Preference = { channel: string; category: string; enabled: boolean };

/**
 * Where a notification is delivered. SMS is not here: nothing sends one, and a
 * column of boxes that changes nothing is a promise the product does not keep
 * (My Workspace audit, 8 Dec 2026). It comes back with an SMS dispatcher.
 */
const CHANNELS = ["IN_APP", "EMAIL"];
/**
 * INTERRUPT is not a delivery channel and nothing dispatches to it — it decides
 * whether a notification the user ALREADY receives may play a tone, hold its
 * banner until dismissed and vibrate a phone. It rides the same
 * (user, channel, category) table as a pseudo-channel (migration 13795), so it
 * needs no separate read, write or endpoint; it is kept out of `CHANNELS` so it
 * is not treated as somewhere a notification gets sent.
 */
const INTERRUPT = "INTERRUPT";
const COLUMNS = [...CHANNELS, INTERRUPT];
const COLUMN_LABEL: Record<string, string> = {
  IN_APP: "In-app",
  EMAIL: "Email",
  INTERRUPT: "Interrupt",
};
/** A notification's priority in words. The server sends HIGH or NORMAL. */
const PRIORITY_LABEL: Record<string, string> = { HIGH: "High", NORMAL: "Normal" };
/**
 * The backend accepts any category string (it's free text), so this list is a UI
 * convention rather than a contract. Categories the user already has a stored
 * preference for are merged in, so nothing saved elsewhere disappears from view.
 */
type Category = { key: string; label: string; security: boolean };
// Fallback if the catalog endpoint is unavailable — keeps the panel usable.
const FALLBACK_CATEGORIES: Category[] = [
  { key: "security", label: "Security", security: true },
  { key: "approvals", label: "Approvals", security: false },
  { key: "cash", label: "Costing & Cash", security: false },
  { key: "comms", label: "Mail & Messages", security: false },
  { key: "support", label: "Support Tickets", security: false },
  // @prose:keep the server's own label (shared/notifications/categories.js), which this list stands in for
  { key: "clients", label: "Client activity", security: false },
  { key: "finance", label: "Finance", security: false },
  { key: "operations", label: "Operations", security: false },
  { key: "files", label: "Files & Deadlines", security: false },
  { key: "tasks", label: "Tasks", security: false },
  { key: "notes", label: "Notes & Activity", security: false },
  { key: "mentions", label: "Mentions in Notes", security: false },
  { key: "sales", label: "Sales & CRM", security: false },
  { key: "compliance", label: "Compliance", security: false },
  { key: "system", label: "System", security: false },
];

function PreferencesPanel() {
  const prefs = useResource<Preference[] | { preferences?: Preference[] }>(
    () => tenant("/notifications/preferences"),
    [],
  );
  const catalog = useResource<Category[]>(
    () => tenant("/notifications/categories"),
    [],
  );
  const [draft, setDraft] = React.useState<Record<string, boolean> | null>(
    null,
  );
  const [busy, setBusy] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const stored: Preference[] = React.useMemo(() => {
    const d = prefs.data;
    if (Array.isArray(d)) return d;
    if (d && Array.isArray(d.preferences)) return d.preferences;
    return [];
  }, [prefs.data]);

  const catMeta: Category[] = React.useMemo(
    () =>
      Array.isArray(catalog.data) && catalog.data.length
        ? catalog.data
        : FALLBACK_CATEGORIES,
    [catalog.data],
  );
  const categories = React.useMemo(() => catMeta.map((c) => c.key), [catMeta]);
  const labelOf = React.useCallback(
    (k: string) => catMeta.find((c) => c.key === k)?.label || k,
    [catMeta],
  );
  const isSecurity = React.useCallback(
    (k: string) => !!catMeta.find((c) => c.key === k)?.security,
    [catMeta],
  );

  // Defaults when the user has set no explicit row: IN_APP on (cheap, in-product),
  // INTERRUPT and EMAIL from the shared per-category rules (email starts on where
  // somebody is waiting on you: tasks, client activity, approvals, files), and SMS off
  // (no SMS dispatch exists yet). Mirrors notification.repo.isChannelEnabled's
  // defaults.
  const key = (c: string, ch: string) => `${ch}::${c}`;
  const current = React.useMemo(() => {
    const m: Record<string, boolean> = {};
    categories.forEach((c) =>
      COLUMNS.forEach((ch) => {
        m[key(c, ch)] =
          ch === "IN_APP"
            ? true
            : ch === INTERRUPT
              // Drawn from the same rule the server stamps notifications with,
              // so the box shows what will actually happen rather than a
              // hard-coded guess that drifts the first time the rule changes.
              // NORMAL here because the default is a property of the CATEGORY;
              // a HIGH notification interrupts regardless, which is why the
              // rule takes priority separately.
              ? notificationInterrupt.defaultInterrupt({ priority: "NORMAL", category: c })
              : ch === "EMAIL"
                // Same shared rule the server hands to its preference read —
                // one answer, or this checkbox says "off" while emails go out.
                ? notificationEmailDefault.emailDefaultFor(c)
                : false;
      }),
    );
    stored.forEach((p) => {
      m[key(p.category, p.channel)] = p.enabled;
    });
    return m;
  }, [categories, stored]);

  const value = draft || current;
  const dirty =
    !!draft && Object.keys(value).some((k) => value[k] !== current[k]);

  function toggle(c: string, ch: string) {
    const k = key(c, ch);
    setSaved(false);
    setDraft({ ...value, [k]: !value[k] });
  }

  async function save() {
    setBusy(true);
    setError(null);
    // Only the boxes that changed. Saving the whole grid turned every default on
    // the screen into this person's own stored answer, so a default improved later
    // never reached anybody who had once ticked a single box here.
    const payload: Preference[] = [];
    categories.forEach((c) =>
      COLUMNS.forEach((ch) => {
        const k = key(c, ch);
        if (value[k] !== current[k]) payload.push({ channel: ch, category: c, enabled: value[k] });
      }),
    );
    try {
      await tenant("/notifications/preferences", {
        method: "PUT",
        body: { preferences: payload },
      });
      setDraft(null);
      setSaved(true);
      prefs.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (prefs.error) return <ErrorState message={prefs.error} />;
  if (prefs.loading) return <span className="micro">{tr("Loading preferences…")}</span>;

  return (
    <div className="space-y-4">
      <PushOptIn />
      <div className="flex items-center gap-1.5">
        <p className="text-sm text-muted-foreground">
          {tr("These settings are yours alone. They do not affect anyone else.")}
        </p>
        <InfoHint label={tr("About these settings")}>
          {tr("Emails are written in the language you use Praxis in. Email starts ticked where somebody is waiting on you, or where you are waiting for an answer. Untick it to stop those emails.")}
        </InfoHint>
      </div>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/60">
            <tr>
              <th className="px-2 py-2 text-left text-xs font-medium text-muted-foreground sm:px-3">
                {tr("Category")}
              </th>
              {COLUMNS.map((ch) => (
                <th
                  key={ch}
                  className="px-2 py-2 text-center text-xs font-medium text-muted-foreground sm:px-3"
                  title={
                    ch === INTERRUPT
                      ? tr("Plays a sound, keeps the banner on screen until you deal with it, and vibrates a phone")
                      : undefined
                  }
                >
                  {/* "E-mail" stays whole on a phone. */}
                  <span className={ch === "EMAIL" ? "whitespace-nowrap" : undefined}>{tr(COLUMN_LABEL[ch] || ch)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {categories.map((c) => {
              const locked = isSecurity(c);
              return (
                <tr key={c} className="border-t">
                  <td className="px-2 py-2 font-medium text-foreground sm:px-3">
                    <span className="mr-2">{tr(labelOf(c))}</span>
                    {locked && (
                      <span className="inline-block whitespace-nowrap align-middle text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                        {tr("Always On")}
                      </span>
                    )}
                  </td>
                  {COLUMNS.map((ch) => (
                    <td key={ch} className="px-2 py-2 text-center sm:px-3">
                      {/* The Checkbox primitive, so the grid has the same
                          box, focus ring and disabled look as every other
                          checkbox. The column heading is the visible label;
                          the name says which row and which channel. */}
                      <span
                        className="inline-flex justify-center [&>*]:mt-0"
                        title={locked ? tr("Security alerts can't be turned off") : undefined}
                      >
                        <Checkbox
                          checked={locked ? true : !!value[key(c, ch)]}
                          disabled={locked}
                          onCheckedChange={() => !locked && toggle(c, ch)}
                          label={<span className="sr-only">{tv("{{label}}: {{value}}", { label: tr(COLUMN_LABEL[ch] || ch), value: tr(labelOf(c)) })}</span>}
                        />
                      </span>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error && <ErrorState message={error} />}
      <div className="flex items-center justify-end gap-3">
        {saved && <span className="micro">{tr("Preferences saved.")}</span>}
        {dirty && (
          <Button
            variant="outline"
            onClick={() => {
              setDraft(null);
              setSaved(false);
            }}
            disabled={busy}
          >
            {trc("Discard", "changes")}
          </Button>
        )}
        <Button onClick={save} loading={busy} disabled={!dirty || busy}>
          {tr("Save Preferences")}
        </Button>
      </div>
    </div>
  );
}

/** Rows fetched per request. The server clamps anything above 200. */
const PAGE_SIZE = 25;

type Priority = "" | "HIGH" | "NORMAL";
type Filters = {
  unread: boolean;
  priority: Priority;
  category: string;
  /** Inclusive days, ISO `YYYY-MM-DD` (what `DateField` stores). */
  from: string;
  to: string;
  q: string;
};
const NO_FILTERS: Filters = {
  unread: false,
  priority: "",
  category: "",
  from: "",
  to: "",
  q: "",
};
type Summary = { total: number; unread: number; high: number };

const isFiltered = (f: Filters) =>
  f.unread || !!(f.priority || f.category || f.from || f.to || f.q.trim());

/** The query string for one page. Only set filters are sent. */
function inboxPath(f: Filters, offset: number): string {
  const p = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
  if (f.unread) p.set("unread", "true");
  if (f.priority) p.set("priority", f.priority);
  if (f.category) p.set("category", f.category);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.q.trim()) p.set("q", f.q.trim());
  return `/notifications?${p.toString()}`;
}

export function NotificationsPage() {
  // In the URL, because every alert email ends with a link to Preferences.
  const [tab, setTab] = useUrlTab(["inbox", "preferences"] as const, "inbox");
  const [filters, setFilters] = React.useState<Filters>(NO_FILTERS);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) =>
    setFilters((f) => ({ ...f, [k]: v }));
  const refresh = useRefresh();

  // The page is fetched FILTERED and in pieces. It used to take the newest 50
  // and count them in the browser, so "Total" topped out at 50 and a search could
  // only ever find something inside that prefix.
  const inbox = useInfiniteQuery({
    queryKey: [...tenantKey("/notifications"), "inbox", filters],
    queryFn: ({ pageParam }) =>
      tenantPaged<Notification[]>(inboxPath(filters, pageParam)),
    initialPageParam: 0,
    getNextPageParam: (last, all) =>
      last.hasMore ? all.reduce((n, pg) => n + pg.data.length, 0) : undefined,
    // Keep the old rows on screen while a new filter loads, so typing in the
    // search box does not flash the table to a skeleton on every keystroke.
    placeholderData: keepPreviousData,
  });
  const list: Notification[] = React.useMemo(
    () =>
      (inbox.data?.pages ?? []).flatMap((pg) =>
        Array.isArray(pg.data) ? pg.data : [],
      ),
    [inbox.data],
  );
  const matching = inbox.data?.pages.at(-1)?.total ?? list.length;

  // The KPI figures describe the WHOLE inbox and never move with the filters:
  // a card that shrank to the current filter could not be clicked back out of.
  const summary = useQuery({
    queryKey: tenantKey("/notifications/summary"),
    queryFn: () => tenant<Summary>("/notifications/summary"),
  });
  const figure = (n: number | undefined) =>
    summary.data && typeof n === "number" ? num(n) : "-";
  const unreadCount = summary.data?.unread ?? 0;

  const categories = useResource<Category[]>(
    () => tenant("/notifications/categories"),
    [],
  );
  const categoryOptions: Category[] =
    Array.isArray(categories.data) && categories.data.length
      ? categories.data
      : FALLBACK_CATEGORIES;

  const [busy, setBusy] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  // A notification can name a screen this person cannot open (a role changed
  // after it was sent, or an event raised for a whole team). The title stays
  // readable; it is a link only when the screen would let them in, as in the
  // bell.
  const canOpen = useCanOpenRoute();
  const categoryLabel = (k: string) => tr(categoryOptions.find((c) => c.key === k)?.label || k);

  async function markRead(id: string) {
    setBusy(id);
    setActionError(null);
    try {
      await tenant(`/notifications/${id}/read`, { method: "POST" });
      refresh();
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  async function markAll() {
    setBusy("__all");
    setActionError(null);
    try {
      await tenant("/notifications/read-all", { method: "POST" });
      refresh();
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const columns: Column<Notification>[] = [
    {
      key: "title",
      /**
       * The title is a LINK when the notification has somewhere to go, and
       * plain text when it does not.
       *
       * Not `onRowClick`, which `DataList` supports and which every other list
       * screen here uses — that is all-or-nothing per table, and these rows are
       * not all alike. Some notifications have no page at all (a God Mode PIN
       * is the entire message), so a uniformly clickable row would hand a third
       * of this table the same dead click the rest of this change removes,
       * cursor and hover highlight included.
       *
       * Per-row it is honest, and it keeps what a link gives for free:
       * ⌘-click for a new tab, the target in the status bar, and Tab reaching
       * exactly the rows that lead somewhere.
       */
      label: tr("Notification"),
      render: (r) => {
        const said = alertOf(r);
        const linked = notificationLink(r);
        const target = linked && canOpen(linked.url) ? linked : null;
        const heading = (
          <span
            className={
              r.read_at
                ? "text-muted-foreground"
                : "font-semibold text-foreground"
            }
          >
            {said.title}
          </span>
        );
        return (
          <div className="min-w-0">
            <div>
              {target ? (
                <Link
                  to={target.url}
                  onClick={() => {
                    if (!r.read_at) markRead(r.notification_id);
                  }}
                  className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {heading}
                </Link>
              ) : (
                heading
              )}
            </div>
            {said.body && (
              // Two lines at most, and it wraps: kept on one line, the longest
              // message pushed the row's own button out of the table.
              <div className="line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">
                {said.body}
              </div>
            )}
            {/* Naming the weaker promise rather than letting the row imply the
                stronger one — see the same note in notification-bell.tsx. */}
            {target?.precision === "section" && (
              <div className="text-micro text-muted-foreground">
                {tr("Opens the list")}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: "priority",
      label: tr("Priority"),
      render: (r) => (
        <Pill
          tone={String(r.priority).toUpperCase() === "HIGH" ? "bad" : "mute"}
        >
          {tr(PRIORITY_LABEL[String(r.priority || "NORMAL").toUpperCase()] || "Normal")}
        </Pill>
      ),
    },
    {
      key: "category",
      label: tr("Category"),
      render: (r) =>
        r.category ? (
          <Pill tone={r.category === "security" ? "bad" : "blue"}>
            {categoryLabel(r.category)}
          </Pill>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "created_at",
      label: tr("When"),
      render: (r) => <span className="num whitespace-nowrap">{dateTimeFmt(r.created_at)}</span>,
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <RowActions>
          {r.read_at ? (
            <Pill tone="mute">{trc("Read", "notification")}</Pill>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="whitespace-nowrap"
              disabled={busy === r.notification_id}
              onClick={() => markRead(r.notification_id)}
            >
              {trc("Mark Read", "notification")}
            </Button>
          )}
        </RowActions>
      ),
    },
  ];

  const filtered = isFiltered(filters);
  const clear = () => setFilters(NO_FILTERS);

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="My Workspace" to="/workspace" />}
        title={tr("Notifications")}
        description={tr("What the system has told you. A security change to your account always arrives here as a high-priority alert.")}
        action={
          tab === "inbox" && unreadCount > 0 ? (
            <Button
              variant="outline"
              onClick={markAll}
              loading={busy === "__all"}
            >
              {tr("Mark All Read")}
            </Button>
          ) : undefined
        }
      />
      <HubTabs />
      <Segmented
        label={tr("Notifications section")}
        variant="solid"
        className="mb-4"
        value={tab}
        onChange={setTab}
        options={[
          {
            value: "inbox",
            label: `${tr("Inbox")}${unreadCount ? ` (${unreadCount})` : ""}`,
          },
          { value: "preferences", label: tr("Preferences") },
        ]}
      />
      {actionError && (
        <div className="mb-3">
          <ErrorState message={actionError} />
        </div>
      )}

      {tab === "inbox" ? (
        <>
          {/* The three cards are filters. Unread and High Priority toggle theirs;
              Total is "everything", so it clears whatever is set. */}
          <KpiRow>
            <KpiTile
              label={trc("Unread", "notifications")}
              value={figure(summary.data?.unread)}
              active={filters.unread}
              ariaLabel={tr("Show unread notifications")}
              onClick={() => set("unread", !filters.unread)}
            />
            <KpiTile
              label={tr("Total")}
              value={figure(summary.data?.total)}
              active={!filtered}
              ariaLabel={tr("Show all notifications")}
              onClick={clear}
            />
            <KpiTile
              label={tr("High Priority")}
              value={figure(summary.data?.high)}
              active={filters.priority === "HIGH"}
              ariaLabel={tr("Show high priority notifications")}
              onClick={() =>
                set("priority", filters.priority === "HIGH" ? "" : "HIGH")
              }
            />
          </KpiRow>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {[
              { k: false, label: trc("All", "feminine") },
              { k: true, label: trc("Unread", "notifications") },
            ].map((o) => (
              <button
                key={String(o.k)}
                onClick={() => set("unread", o.k)}
                aria-pressed={filters.unread === o.k}
                className={
                  filters.unread === o.k
                    ? "rounded-full border border-transparent bg-primary px-3.5 py-1.5 text-sm font-semibold text-primary-foreground shadow-sm"
                    : "rounded-full border border-border px-3.5 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
                }
              >
                {o.label}
              </button>
            ))}
          </div>
          <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(14rem,2fr)_repeat(4,minmax(8rem,1fr))]">
            <Field label={tr("Search")}>
              <SearchField
                value={filters.q}
                onChange={(v) => set("q", v)}
                label={tr("Search notifications")}
                placeholder={tr("Title, message or event")}
              />
            </Field>
            <Field label={tr("Priority")}>
              <Select
                value={filters.priority}
                onChange={(e) => set("priority", e.target.value as Priority)}
              >
                <option value="">{tr("All Priorities")}</option>
                <option value="HIGH">{tr("High")}</option>
                <option value="NORMAL">{tr("Normal")}</option>
              </Select>
            </Field>
            <Field label={tr("Category")}>
              <Select
                value={filters.category}
                onChange={(e) => set("category", e.target.value)}
              >
                <option value="">{tr("All Categories")}</option>
                {categoryOptions.map((c) => (
                  <option key={c.key} value={c.key}>
                    {tr(c.label)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={trc("From", "date")}>
              <DateField
                value={filters.from}
                max={filters.to || undefined}
                onChange={(v) => set("from", v)}
              />
            </Field>
            <Field label={trc("To", "date")}>
              <DateField
                value={filters.to}
                min={filters.from || undefined}
                onChange={(v) => set("to", v)}
              />
            </Field>
          </div>
          <DataList
            columns={columns}
            rows={inbox.isPending ? null : list}
            error={inbox.error ? errMsg(inbox.error) : null}
            loading={inbox.isPending}
            rowKey={(r) => r.notification_id}
            empty={
              filtered
                ? {
                    title: tr("No matching notifications"),
                    action: (
                      <Button variant="outline" onClick={clear}>
                        {tr("Clear Filters")}
                      </Button>
                    ),
                  }
                : {
                    title: tr("No notifications"),
                    hint: tr("Alerts arrive here as events fire."),
                  }
            }
          />
          {list.length > 0 && (
            <div className="mt-3 flex flex-col items-center gap-2">
              <p className="micro" role="status">
                {tv("Showing {{shown}} of {{total}}", {
                  shown: num(list.length),
                  total: num(matching),
                })}
              </p>
              {inbox.hasNextPage && (
                <Button
                  variant="outline"
                  onClick={() => void inbox.fetchNextPage()}
                  loading={inbox.isFetchingNextPage}
                >
                  {tr("Load More")}
                </Button>
              )}
            </div>
          )}
        </>
      ) : (
        <PreferencesPanel />
      )}
    </section>
  );
}

/* ═══════════════════ Workflows — definitions + step chains ═══════════════════ */
