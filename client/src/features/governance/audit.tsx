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
import i18n, { tr, useLang } from "@/lib/i18n";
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
import { num, dateFmt, dateTimeFmt, enumLabel, friendlyModule } from "@/lib/format";
import { useInfiniteQuery, keepPreviousData } from "@tanstack/react-query";
import { tenantPaged } from "@/lib/api-client";
import { tenantKey } from "@/lib/query-client";
import { SearchField } from "@/features/workspace/search-field";
import { NativeSelect } from "@/components/ui/select";
import { moduleNames } from "@praxis/shared";
import { auditAction, auditRecordNoun, auditWho } from "@/lib/audit-action";
import { RowActions } from "@/components/ui/row-actions";
import { AuditDetailModal } from "@/components/audit/audit-detail-modal";
import { shell, shortId } from "./shared";
import { InfoHint } from "@/components/ui/info-hint";
import { Callout } from "@/components/ui/callout";
import { tokenStore } from "@/lib/token-store";
import { useCan } from "@/lib/route-access";

/** Resolve actor ids → names. A 403 on /users is normal for non-IAM roles. */
function useActorNames() {
  const { rows } = useList<{
    user_id: string;
    full_name?: string | null;
    email?: string | null;
  }>("/users");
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
      description="Recertify each user's access. Decisions are recorded against the live identity schema, so a review always reflects real access."
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-muted-foreground">
            <span className="num font-medium text-foreground">{decided}</span>{" "}
            of{" "}
            <span className="num font-medium text-foreground">
              {entries.length}
            </span>{" "}
            decided
            {done && (
              <Pill tone="ok" className="ml-2">
                Completed {dateFmt(detail.data?.completed_at)}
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
              Complete review
            </Button>
          )}
        </div>
        {!done && decided < entries.length && (
          <Field
            label={tr("Note")}
            about="Attached to the next decision you record, not to the ones already made."
          >
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Reason for revoking / flagging"
            />
          </Field>
        )}
        {error && <ErrorState message={error} />}
        {detail.error ? (
          <ErrorState message={detail.error} />
        ) : detail.loading ? (
          <span className="micro">Loading entries…</span>
        ) : (
          <div className="max-h-96 space-y-2 overflow-auto">
            {entries.map((e) => {
              const roles = Array.isArray(e.roles_snapshot)
                ? (e.roles_snapshot as unknown[]).map(String)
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
                      {roles.length ? roles.join(" · ") : "no roles"}
                    </div>
                    {e.note && <div className="micro italic">{e.note}</div>}
                  </div>
                  {e.decision ? (
                    <Pill tone={decisionTone(e.decision)}>{e.decision}</Pill>
                  ) : done ? (
                    <Pill tone="mute">undecided</Pill>
                  ) : (
                    <div className="flex gap-1.5">
                      {["approved", "revoked", "flagged"].map((d) => (
                        <Button
                          key={d}
                          size="sm"
                          variant="outline"
                          disabled={busy === e.entry_id}
                          onClick={() => decide(e.entry_id, d)}
                        >
                          {d.charAt(0).toUpperCase() + d.slice(1)}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {!entries.length && (
              /* @prose:keep the panel's empty state, and all it then shows. */
              <span className="micro">This review has no entries.</span>
            )}
          </div>
        )}
        <div className="flex justify-end pt-2">
          <Button variant="outline" onClick={onClose}>
            Close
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
      title="New Access Review"
      description="Snapshots every user and their roles right now, then asks you to approve, revoke or flag each one."
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Name")} required>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Q3 2026 access recertification"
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
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={busy || !name}>
            Start review
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function AuditPage() {
  const can = useCan("MOD-69");
  const [tab, setTab] = React.useState<
    "ledger" | "events" | "reviews" | "restores"
  >("ledger");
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
      label: "When",
      render: (r) => <span className="num whitespace-nowrap">{dateTimeFmt(r.created_at)}</span>,
    },
    {
      key: "actor_name",
      label: "Who",
      render: (r) => {
        const who = auditWho(r);
        return who === "System" ? tr("System") : who === "Someone" ? tr("Someone") : who;
      },
    },
    {
      key: "action",
      label: "Action",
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
      label: "Record",
      render: (r) => r.entity_label || auditRecordNoun(r.entity_ref, lang) || "—",
    },
    {
      key: "module_key",
      label: "Module",
      render: (r) => <span className="text-muted-foreground">{moduleLabel(r.module_key, r.action, lang)}</span>,
    },
  ];
  const eventCols: Column<SecurityEvent>[] = [
    {
      key: "priority",
      label: "Priority",
      render: (r) => (
        <Pill
          tone={String(r.priority).toUpperCase() === "HIGH" ? "bad" : "mute"}
        >
          {tr(enumLabel(r.priority || "NORMAL"))}
        </Pill>
      ),
    },
    {
      key: "event_type_key",
      label: "Event",
      render: (r) => (
        <span className="font-medium text-foreground">
          {r.event_type_key ? enumLabel(r.event_type_key) : "—"}
        </span>
      ),
    },
    // Words, not keys (Control audit L-02): the module's name and the record's noun.
    {
      key: "module_key",
      label: "Module",
      render: (r) => (r.module_key ? moduleLabel(r.module_key, r.event_type_key || "", lang) : "-"),
    },
    {
      key: "entity_ref",
      label: "Record",
      render: (r) => (
        <span className="text-muted-foreground">{auditRecordNoun(r.entity_ref, lang) || "-"}</span>
      ),
    },
    {
      key: "actor_user_id",
      label: "Actor",
      render: (r) => actor(r.actor_user_id),
    },
    {
      key: "created_at",
      label: "When",
      render: (r) => <span className="num">{dateFmt(r.created_at)}</span>,
    },
  ];
  const reviewCols: Column<Review>[] = [
    {
      key: "name",
      label: "Review",
      render: (r) => (
        <span className="font-medium text-foreground">{r.name}</span>
      ),
    },
    {
      key: "created_by",
      label: "Opened By",
      render: (r) => actor(r.created_by),
    },
    {
      key: "created_at",
      label: "Opened",
      render: (r) => <span className="num">{dateFmt(r.created_at)}</span>,
    },
    {
      key: "state",
      label: "State",
      render: (r) =>
        r.completed_at ? (
          <Pill tone="ok">{tr("Completed")}</Pill>
        ) : (
          <Pill tone="warn">{tr("In progress")}</Pill>
        ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <RowActions>
          <Button size="sm" variant="outline" onClick={() => setOpenReview(r)}>
            Open
          </Button>
        </RowActions>
      ),
    },
  ];
  const restoreCols: Column<SoftDelete>[] = [
    {
      key: "entity_ref",
      label: "Record",
      render: (r) => (
        <span className="font-medium text-foreground">
          {auditRecordNoun(r.entity_ref, lang) || tr("Record")}
          <span className="num ml-2 text-xs text-muted-foreground">{shortId(r.entity_ref.split(":").pop() || "")}</span>
        </span>
      ),
    },
    {
      key: "deleted_by",
      label: "Deleted By",
      render: (r) => actor(r.deleted_by),
    },
    {
      key: "deleted_at",
      label: "Deleted",
      render: (r) => <span className="num">{dateFmt(r.deleted_at)}</span>,
    },
    {
      key: "state",
      label: "State",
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
              Restore
            </Button>
          )}
        </RowActions>
        );
      },
    },
  ];

  const eventRows = (events.rows || []).filter((r) =>
    hit(`${r.event_type_key} ${r.entity_ref || ""} ${r.module_key || ""}`),
  );
  const highEvents = (events.rows || []).filter(
    (r) => String(r.priority).toUpperCase() === "HIGH",
  ).length;

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Control" to="/control" />}
        title="Audit Log"
        description="Append-only trail of every create, lock, post, reverse, permission change and AI action. Writes are blocked at the database, not just the API."
        action={
          tab === "reviews" && can("create") ? (
            <Button onClick={() => setNewReview(true)}>{tr("New Review")}</Button>
          ) : undefined
        }
      />
      <HubTabs />
      <Segmented
        label="Audit section"
        variant="solid"
        className="mb-4"
        value={tab}
        onChange={setTab}
        options={[
          { value: "ledger", label: "Log" },
          { value: "events", label: "Security Events" },
          { value: "reviews", label: "Access Reviews" },
          { value: "restores", label: "Restore Queue" },
        ]}
      />
      {error && (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      )}

      {tab === "ledger" && (
        <>
          {/* Control audit L-01: TEST keeps its own trail, and people, roles,
              access and portal logins are only ever changed in LIVE. */}
          {tokenStore.getEnv() === "sandbox" && (
            <div className="mb-3">
              <Callout tone="info" title={tr("This is the TEST log.")}>
                {tr("Users, roles, access and portal logins are always changed in LIVE, so their changes are in the LIVE log.")}
              </Callout>
            </div>
          )}
          <div className="mb-3 flex flex-wrap items-end justify-end gap-2">
            <NativeSelect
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
            </NativeSelect>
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
                    hint: "Entries appear as documents are locked, posted or reversed.",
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
              label="High Priority"
              value={num(highEvents)}
              /* @prose:keep says which alerts the number counts. */
              hint="Watch-the-Watcher alerts"
            />
          </KpiRow>
          <div className="mb-3 flex justify-end">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search event or entity…"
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
              title: "No security events",
              /* @prose:keep the audit ledger is LIVE even in Test mode. */
              hint: "These read from LIVE, so Test mode shows the same rows.",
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
            title: "No access reviews",
            /* @prose:keep the Reviews tab's empty state, and all it then shows. */
            hint: "Start one to snapshot every user's roles and recertify them.",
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
              title: "Nothing soft-deleted",
              /* @prose:keep where a deleted record goes, and who can destroy it. */
              hint: "Deleted records wait here until restored. Only Praxis can delete one for good.",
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
