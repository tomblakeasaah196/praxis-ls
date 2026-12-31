/**
 * Control › Audit Log, plus security events, access reviews and the restore
 * queue.
 *
 * The Log tab (USR-10..13, 10/12/2026) is fetched from the server a page at a
 * time, filtered there by period and search, so Load More reaches last month
 * and a search finds rows the screen has not loaded. Each row names the
 * person and the record (the server resolves both) and says the action in
 * words, in English or French (`lib/audit-action.ts`).
 */

import * as React from "react";
import { useUrlTab } from "@/lib/use-url-tab";
import i18n, { tr, trc, tv, useLang } from "@/lib/i18n";
import { roleName } from "@/lib/names";
import { Segmented } from "@/components/ui/segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Pill, type Tone } from "@/components/ui/pill";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { num, dateFmt, dateTimeFmt, enumLabel, friendlyModule, labelOf } from "@/lib/format";
import { useInfiniteQuery, keepPreviousData } from "@tanstack/react-query";
import { tenantPaged } from "@/lib/api-client";
import { tenantKey } from "@/lib/query-client";
import { SearchField } from "@/features/workspace/search-field";
import { Select } from "@/components/ui/select";
import { moduleNames } from "@praxis/shared";
import { auditAction, auditRecordName, auditRecordNoun, auditWho } from "@/lib/audit-action";
import { RowActions } from "@/components/ui/row-actions";
import { AuditDetailModal } from "@/components/audit/audit-detail-modal";
import { shell, shortId } from "./shared";
import { InfoHint } from "@/components/ui/info-hint";
import { Callout } from "@/components/ui/callout";
import { tokenStore } from "@/lib/token-store";
import { useCan } from "@/lib/route-access";
import { fetchRoles } from "@/lib/rbac";

/** Resolve actor ids → names. A 403 on /users is normal for non-IAM roles. */
function useActorNames() {
  const { rows } = useList<{
    user_id: string;
    full_name?: string | null;
    email?: string | null;
  }>("/users?limit=200");
  return React.useMemo(() => {
    const m: Record<string, string> = {};
    (rows || []).forEach((u) => {
      m[u.user_id] = u.full_name || u.email || u.user_id;
    });
    return m;
  }, [rows]);
}

/* ═══════════════════════════ Audit & governance ═════════════════════════════ */

type LedgerEntry = {
  ledger_id: number | string;
  actor_user_id?: string | null;
  actor_role?: string | null;
  action: string;
  module_key?: string | null;
  entity_ref?: string | null;
  metadata?: Record<string, unknown> | null;
  is_sensitive?: boolean;
  actor_name_snapshot?: string | null;
  /** Resolved by GET /audit: the person, and the record by its name. */
  actor_name?: string | null;
  entity_label?: string | null;
  entity_label_fr?: string | null;
  created_at?: string | null;
};

/** The owner's answer (10/12/2026): the Log opens on the last 30 days. */
type Period = "today" | "7" | "30" | "90" | "all";
const PAGE = 50;

function periodStart(p: Period): string | null {
  if (p === "all") return null;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (p !== "today") d.setDate(d.getDate() - Number(p));
  return d.toISOString();
}

function logPath(q: string, period: Period, before: string | null): string {
  const p = new URLSearchParams({ limit: String(PAGE) });
  const from = periodStart(period);
  if (from) p.set("from", from);
  if (q.trim()) p.set("q", q.trim());
  if (before) p.set("before", before);
  return `/audit?${p.toString()}`;
}

/** "Library: Documents & Signatures", never "MOD-64": the area as the menu names it today. */
function moduleLabel(key: string | null | undefined, action: string, lang: string): string {
  const text = key ? moduleNames.moduleText(String(key).toUpperCase()) : null;
  if (text) return lang.startsWith("fr") ? text.name_fr || text.name : text.name;
  return friendlyModule(key, action);
}
type SecurityEvent = {
  event_id: number | string;
  event_type_key: string;
  module_key?: string | null;
  entity_ref?: string | null;
  actor_user_id?: string | null;
  priority?: string | null;
  payload?: unknown;
  created_at?: string | null;
  /** Resolved by GET /audit/events, as the Log's are: the record by its name. */
  entity_label?: string | null;
  entity_label_fr?: string | null;
};
type ReviewEntry = {
  entry_id: string;
  user_id: string;
  roles_snapshot?: unknown;
  decision?: string | null;
  note?: string | null;
  decided_at?: string | null;
};
type Review = {
  review_id: string;
  name: string;
  created_by?: string | null;
  created_at?: string | null;
  completed_at?: string | null;
  completed_by?: string | null;
  entries?: ReviewEntry[];
};
type SoftDelete = {
  soft_delete_id: string;
  entity_ref: string;
  payload_json?: unknown;
  deleted_by?: string | null;
  deleted_at?: string | null;
  restore_requested_by?: string | null;
  restored_at?: string | null;
};

/** A review decision in words (Control audit L-03): never the stored code. */
const DECISION_LABEL: Record<string, string> = {
  approved: "Kept",
  revoked: "Marked to Remove",
  flagged: "Flagged",
};
/** The three buttons, in the order the reviewer reads them. */
const DECISION_BUTTON: Array<[string, string]> = [
  ["approved", "Keep"],
  ["revoked", "Mark to Remove"],
  ["flagged", "Flag"],
];

/** A role in a review's snapshot: `{ role_id, code }`, or a bare code from an older review. */
function snapshotRoleName(r: unknown, names: Record<string, string>): string {
  if (r && typeof r === "object") {
    const o = r as { role_id?: string; code?: string };
    // What one person was given alone is kept as a role of their own, whose code is a number (app_user.access.js).
    if (/^PERSONAL_/.test(String(o.code || ""))) return tr("Extra Access");
    return roleName(o.role_id && names[o.role_id]) || enumLabel(String(o.code || ""));
  }
  return enumLabel(String(r));
}

const decisionTone = (d?: string | null): Tone =>
  d === "approved"
    ? "ok"
    : d === "revoked"
      ? "bad"
      : d === "flagged"
        ? "warn"
        : "mute";

// LedgerDetail is now `AuditDetailModal` in `components/audit/audit-detail-modal.tsx`
// — the Control Tower's Recent activity widget uses the same modal, and the
// old copy hard-coded the raw `row.action` as the modal title, which is the
// "Auth token refreshed" defect the rebuild was written to fix. Extracted so
// both readers agree on the sentence AND the "Sensitive" pill. The Json
// helper that rendered `before_json`/`after_json` moved with it.

function ReviewDetail({
  review,
  actorName,
  onClose,
  onChanged,
}: {
  review: Review;
  actorName: Record<string, string>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const detail = useResource<Review>(
    () => tenant<Review>(`/audit/reviews/${review.review_id}`),
    [review.review_id],
  );
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState("");
  const done = !!detail.data?.completed_at;
  const roleList = useResource(() => fetchRoles(), []);
  const roleNames = React.useMemo(
    () => Object.fromEntries((roleList.data || []).map((r) => [r.role_id, r.name])),
    [roleList.data],
  );

  async function decide(entryId: string, decision: string) {
    setBusy(entryId);
    setError(null);
    try {
      await tenant(`/audit/reviews/${review.review_id}/entries/${entryId}`, {
        method: "PATCH",
        body: { decision, note: note || null },
      });
      setNote("");
      detail.reload();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  async function complete() {
    setBusy("__complete");
    setError(null);
    try {
      await tenant(`/audit/reviews/${review.review_id}`, { method: "PATCH" });
      detail.reload();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const entries = detail.data?.entries || [];
  const decided = entries.filter((e) => e.decision).length;

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={review.name}
      description={tr("Keep, mark to remove or flag each person's access as it stood when the review opened. A decision is a record: it changes nobody's access. Remove a role in Users.")}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-muted-foreground">
            <span className="num">{tv("{{n}} of {{total}} decided", { n: num(decided), total: num(entries.length) })}</span>
            {done && (
              <Pill tone="ok" className="ml-2">
                {tv("Completed {{date}}", { date: dateFmt(detail.data?.completed_at) })}
              </Pill>
            )}
          </div>
          {!done && (
            <Button
              size="sm"
              onClick={complete}
              loading={busy === "__complete"}
              disabled={!entries.length || decided < entries.length}
            >
              {tr("Complete Review")}
            </Button>
          )}
        </div>
        {!done && decided < entries.length && (
          <Field
            label={tr("Note")}
            about={tr("Attached to the next decision you record, not to the ones already made.")}
          >
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={tr("Why, for Mark to Remove or Flag")}
            />
          </Field>
        )}
        {error && <ErrorState message={error} />}
        {detail.error ? (
          <ErrorState message={detail.error} />
        ) : detail.loading ? (
          <span className="micro">{tr("Loading…")}</span>
        ) : (
          <div className="max-h-96 space-y-2 overflow-auto">
            {entries.map((e) => {
              const roles = Array.isArray(e.roles_snapshot)
                ? (e.roles_snapshot as unknown[]).map((r) => snapshotRoleName(r, roleNames))
                : [];
              return (
                <div
                  key={e.entry_id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-foreground">
                      {actorName[e.user_id] || shortId(e.user_id)}
                    </div>
                    <div className="micro">
                      {roles.length ? roles.join(" · ") : tr("No roles")}
                    </div>
                    {e.note && <div className="micro italic">{e.note}</div>}
                  </div>
                  {e.decision ? (
                    <Pill tone={decisionTone(e.decision)}>{labelOf(DECISION_LABEL, e.decision, "access")}</Pill>
                  ) : done ? (
                    <Pill tone="mute">{tr("Not Decided")}</Pill>
                  ) : (
                    <div className="flex gap-1.5">
                      {DECISION_BUTTON.map(([d, label]) => (
                        <Button
                          key={d}
                          size="sm"
                          variant="outline"
                          disabled={busy === e.entry_id}
                          onClick={() => decide(e.entry_id, d)}
                          // Three choices of one weight: "Mark" would infer a
                          // check mark, which reads as already done.
                          icon={null}
                        >
                          {trc(label, "access")}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {!entries.length && (
              /* @prose:keep the panel's empty state, and all it then shows. */
              <span className="micro">{tr("Nobody was active when this review opened.")}</span>
            )}
          </div>
        )}
        <div className="flex justify-end pt-2">
          <Button variant="outline" onClick={onClose}>
            {tr("Close")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function NewReviewForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await tenant("/audit/reviews", { method: "POST", body: { name } });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Access Review")}
      description={tr("Takes down every active person and their roles as they are now. You then keep, mark to remove or flag each one.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Name")} required>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr("Year-End Access Review")}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy || !name}>
            {tr("Start Review")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function AuditPage() {
  const can = useCan("MOD-69");
  const [tab, setTab] = useUrlTab(["ledger", "events", "reviews", "restores"] as const, "ledger");
  const actorName = useActorNames();
  const [q, setQ] = React.useState("");

  useLang();
  const lang = i18n.language || "en";
  const [period, setPeriod] = React.useState<Period>("30");
  const [logQ, setLogQ] = React.useState("");
  const ledger = useInfiniteQuery({
    queryKey: [...tenantKey("/audit"), "log", period, logQ],
    queryFn: ({ pageParam }) => tenantPaged<LedgerEntry[]>(logPath(logQ, period, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => {
      const rows = Array.isArray(last.data) ? last.data : [];
      return last.hasMore && rows.length ? String(rows[rows.length - 1].ledger_id) : undefined;
    },
    enabled: tab === "ledger",
    placeholderData: keepPreviousData,
  });
  const ledgerRows: LedgerEntry[] = React.useMemo(
    () => (ledger.data?.pages ?? []).flatMap((pg) => (Array.isArray(pg.data) ? pg.data : [])),
    [ledger.data],
  );
  const events = useList<SecurityEvent>(
    tab === "events" ? "/audit/events" : null,
  );
  const reviews = useList<Review>(tab === "reviews" ? "/audit/reviews" : null);
  const softDeletes = useList<SoftDelete>(
    tab === "restores" ? "/audit/soft-deletes" : null,
  );

  const [detail, setDetail] = React.useState<LedgerEntry | null>(null);
  const [openReview, setOpenReview] = React.useState<Review | null>(null);
  const [newReview, setNewReview] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  const hit = (s: string) =>
    !q.trim() || s.toLowerCase().includes(q.trim().toLowerCase());
  const actor = (id?: string | null) =>
    id ? actorName[id] || shortId(id) : "—";

  async function softDeleteAction(
    id: string,
    kind: "request-restore" | "restore",
  ) {
    setBusy(id);
    setError(null);
    try {
      await tenant(`/audit/soft-deletes/${id}/${kind}`, { method: "POST" });
      softDeletes.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const ledgerCols: Column<LedgerEntry>[] = [
    {
      key: "created_at",
      label: tr("When"),
      render: (r) => <span className="num whitespace-nowrap">{dateTimeFmt(r.created_at)}</span>,
    },
    {
      key: "actor_name",
      label: tr("Who"),
      render: (r) => {
        const who = auditWho(r);
        return who === "System" ? tr("System") : who === "Someone" ? tr("Someone") : who;
      },
    },
    {
      key: "action",
      label: tr("Action"),
      render: (r) => (
        <span className="font-medium text-foreground">
          {auditAction(r, lang)}
          {r.is_sensitive ? (
            <Pill tone="warn" className="ml-2">
              {tr("Sensitive")}
            </Pill>
          ) : null}
        </span>
      ),
    },
    {
      key: "entity_label",
      label: trc("Record", "audit"),
      render: (r) => auditRecordName(r, lang) || "—",
    },
    {
      key: "module_key",
      label: tr("Module"),
      render: (r) => <span className="text-muted-foreground">{moduleLabel(r.module_key, r.action, lang)}</span>,
    },
  ];
  const eventCols: Column<SecurityEvent>[] = [
    {
      key: "priority",
      label: tr("Priority"),
      render: (r) => (
        <Pill
          tone={String(r.priority).toUpperCase() === "HIGH" ? "bad" : "mute"}
        >
          {enumLabel(r.priority || "NORMAL")}
        </Pill>
      ),
    },
    {
      key: "event_type_key",
      label: tr("Event"),
      render: (r) => (
        <span className="font-medium text-foreground">
          {/* Words, as the Log says them: it read "role.changed" (16/12/2026). */}
          {r.event_type_key
            ? auditAction({ action: r.event_type_key, entity_ref: r.entity_ref }, lang)
            : "—"}
        </span>
      ),
    },
    // Words, not keys (Control audit L-02): the module's name and the record's noun.
    {
      key: "module_key",
      label: tr("Module"),
      render: (r) => (r.module_key ? moduleLabel(r.module_key, r.event_type_key || "", lang) : "-"),
    },
    {
      key: "entity_ref",
      label: trc("Record", "audit"),
      render: (r) => (
        <span className="text-muted-foreground">
          {auditRecordName(r, lang) || "-"}
        </span>
      ),
    },
    {
      key: "actor_user_id",
      label: tr("Actor"),
      render: (r) => actor(r.actor_user_id),
    },
    {
      key: "created_at",
      label: tr("When"),
      render: (r) => <span className="num">{dateFmt(r.created_at)}</span>,
    },
  ];
  const reviewCols: Column<Review>[] = [
    {
      key: "name",
      label: trc("Review", "event"),
      render: (r) => (
        <span className="font-medium text-foreground">{r.name}</span>
      ),
    },
    {
      key: "created_by",
      label: tr("Opened By"),
      render: (r) => actor(r.created_by),
    },
    {
      key: "created_at",
      label: trc("Opened", "review"),
      render: (r) => <span className="num">{dateFmt(r.created_at)}</span>,
    },
    {
      key: "state",
      label: tr("State"),
      render: (r) =>
        r.completed_at ? (
          <Pill tone="ok">{trc("Completed", "review")}</Pill>
        ) : (
          <Pill tone="warn">{tr("In Progress")}</Pill>
        ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <RowActions>
          <Button size="sm" variant="outline" onClick={() => setOpenReview(r)}>
            {tr("Open")}
          </Button>
        </RowActions>
      ),
    },
  ];
  const restoreCols: Column<SoftDelete>[] = [
    {
      key: "entity_ref",
      label: trc("Record", "audit"),
      render: (r) => (
        <span className="font-medium text-foreground">
          {auditRecordNoun(r.entity_ref, lang) || trc("Record", "audit")}
          <span className="num ml-2 text-xs text-muted-foreground">{shortId(r.entity_ref.split(":").pop() || "")}</span>
        </span>
      ),
    },
    {
      key: "deleted_by",
      label: tr("Deleted By"),
      render: (r) => actor(r.deleted_by),
    },
    {
      key: "deleted_at",
      label: trc("Deleted", "date"),
      render: (r) => <span className="num">{dateFmt(r.deleted_at)}</span>,
    },
    {
      key: "state",
      label: tr("State"),
      render: (r) =>
        r.restore_requested_by ? (
          <Pill tone="warn">{tr("Restore Requested")}</Pill>
        ) : (
          <Pill tone="mute">{tr("Deleted")}</Pill>
        ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => {
        // Requesting a restore is `edit` on MOD-69; restoring is the checker's
        // `approve` (audit_ledger.routes.js). Neither: no cell at all.
        const mayRequest = !r.restore_requested_by && can("edit");
        const mayRestore = can("approve");
        if (!mayRequest && !mayRestore) return null;
        return (
        <RowActions>
          {mayRequest && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy === r.soft_delete_id}
              onClick={() =>
                softDeleteAction(r.soft_delete_id, "request-restore")
              }
            >
              {tr("Request Restore")}
            </Button>
          )}
          {mayRestore && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy === r.soft_delete_id}
              onClick={() => softDeleteAction(r.soft_delete_id, "restore")}
            >
              {tr("Restore")}
            </Button>
          )}
        </RowActions>
        );
      },
    },
  ];

  const eventRows = (events.rows || []).filter((r) =>
    hit(
      `${r.event_type_key} ${auditAction({ action: r.event_type_key, entity_ref: r.entity_ref }, lang)} ` +
        `${auditRecordName(r, lang) || ""} ${r.entity_ref || ""} ${r.module_key || ""} ${actor(r.actor_user_id)}`,
    ),
  );
  const highEvents = (events.rows || []).filter(
    (r) => String(r.priority).toUpperCase() === "HIGH",
  ).length;

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title={tr("Audit Log")}
        description={tr("Append-only trail of every create, lock, post, reverse, permission change and AI action. Writes are blocked at the database, not just the API.")}
        action={
          tab === "reviews" && can("create") ? (
            <Button onClick={() => setNewReview(true)}>{tr("New Review")}</Button>
          ) : undefined
        }
      />
      <HubTabs />
      <Segmented
        label={tr("Audit section")}
        variant="solid"
        className="mb-4"
        value={tab}
        onChange={setTab}
        options={[
          { value: "ledger", label: tr("Log") },
          { value: "events", label: tr("Security Events") },
          { value: "reviews", label: tr("Access Reviews") },
          { value: "restores", label: tr("Restore Queue") },
        ]}
      />
      {error && (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      )}

      {tab === "ledger" && (
        <>
          {/* Control audit L-01: TEST keeps its own trail, and people, roles
              and access are only ever changed in LIVE. */}
          {tokenStore.getEnv() === "sandbox" && (
            <div className="mb-3">
              <Callout tone="info" title={tr("This is the TEST log.")}>
                {tr("Users, roles and access are always changed in LIVE, so their changes are in the LIVE log.")}
              </Callout>
            </div>
          )}
          <div className="mb-3 flex flex-wrap items-end justify-end gap-2">
            <Select
              aria-label={tr("Period")}
              value={period}
              onChange={(e) => setPeriod(e.target.value as Period)}
              className="w-auto"
            >
              <option value="today">{tr("Today")}</option>
              <option value="7">{tr("Last 7 Days")}</option>
              <option value="30">{tr("Last 30 Days")}</option>
              <option value="90">{tr("Last 90 Days")}</option>
              <option value="all">{tr("Everything")}</option>
            </Select>
            <SearchField
              value={logQ}
              onChange={setLogQ}
              label={tr("Search the audit log")}
              placeholder={tr("Person, action, record or module")}
              className="w-full max-w-xs"
            />
          </div>
          <DataList
            columns={ledgerCols}
            rows={ledger.isPending ? null : ledgerRows}
            error={ledger.error ? errMsg(ledger.error) : null}
            loading={ledger.isPending}
            rowKey={(r) => String(r.ledger_id)}
            onRowClick={(r) => setDetail(r)}
            empty={
              logQ.trim() || period !== "all"
                ? { title: tr("Nothing in this period matches") }
                : {
                    title: tr("Nothing logged yet"),
                    /* @prose:keep the Log tab's empty state, and all it then shows. */
                    hint: tr("Entries appear as documents are locked, posted or reversed."),
                  }
            }
          />
          {ledger.hasNextPage && (
            <div className="mt-3 flex justify-center">
              <Button
                variant="outline"
                onClick={() => void ledger.fetchNextPage()}
                loading={ledger.isFetchingNextPage}
              >
                {tr("Load More")}
              </Button>
            </div>
          )}
        </>
      )}

      {tab === "events" && (
        <>
          <KpiRow>
            <KpiTile label={tr("Events")} value={num((events.rows || []).length)} />
            <KpiTile
              label={tr("High Priority")}
              value={num(highEvents)}
              /* @prose:keep says which alerts the number counts. */
              hint={tr("Watch-the-Watcher alerts")}
            />
          </KpiRow>
          <div className="mb-3 flex justify-end">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tr("Search event or entity…")}
              className="w-full max-w-xs"
            />
          </div>
          <DataList
            columns={eventCols}
            rows={events.loading ? null : eventRows}
            error={events.error}
            loading={events.loading}
            rowKey={(r) => String(r.event_id)}
            empty={{
              title: tr("No security events"),
              /* @prose:keep the audit ledger is LIVE even in Test mode. */
              hint: tr("These read from LIVE, so Test mode shows the same rows."),
            }}
          />
        </>
      )}

      {tab === "reviews" && (
        <DataList
          columns={reviewCols}
          rows={reviews.rows}
          error={reviews.error}
          loading={reviews.loading}
          rowKey={(r) => r.review_id}
          onRowClick={(r) => setOpenReview(r)}
          empty={{
            title: tr("No access reviews"),
            /* @prose:keep the Reviews tab's empty state, and all it then shows. */
            hint: tr("Start one to snapshot every user's roles and recertify them."),
          }}
        />
      )}

      {tab === "restores" && (
        <>
          {/* Behind the ⓘ (Control audit L-02): a rule the reader meets when
              they act, not a paragraph printed over the queue. */}
          <div className="mb-3 flex justify-end">
            <InfoHint label={tr("About the Restore Queue")}>
              {tr("The person who deleted a record cannot be the one who restores it, and the database enforces that.")}
            </InfoHint>
          </div>
          <DataList
            columns={restoreCols}
            rows={softDeletes.rows}
            error={softDeletes.error}
            loading={softDeletes.loading}
            rowKey={(r) => r.soft_delete_id}
            empty={{
              title: tr("Nothing soft-deleted"),
              /* @prose:keep where a deleted record goes, and who can destroy it. */
              hint: tr("Deleted records wait here until restored. Only Praxis can delete one for good."),
            }}
          />
        </>
      )}

      {detail && (
        <AuditDetailModal
          row={{ ...detail, ledger_scope: "tenant" }}
          actorName={actorName}
          subject="others"
          onClose={() => setDetail(null)}
        />
      )}
      {openReview && (
        <ReviewDetail
          review={openReview}
          actorName={actorName}
          onClose={() => setOpenReview(null)}
          onChanged={reviews.reload}
        />
      )}
      {newReview && (
        <NewReviewForm
          onClose={() => setNewReview(false)}
          onSaved={reviews.reload}
        />
      )}
    </section>
  );
}

/* ═══════════════════════════════ Notifications ══════════════════════════════ */
