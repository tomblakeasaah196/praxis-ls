/**
 * The auditor's portal: the full Audit Log, read-only, and nothing else (SET-19,
 * owner decision of 10/12/2026: "For now let them see the full Audit Log.
 * Full."). Every recorded action, newest first, 50 at a time with Load More,
 * searched on the server and narrowed by day. It reads exactly what staff read
 * in Control > Audit Log, from the same handler (GET /portal/auditor/audit-log),
 * so nothing is summarised away and nothing is added.
 *
 * The server is the boundary: the auditor's login opens this one route and no
 * other (tests/unit/portal-auditor.test.js), and the route only reads. Access
 * ends on its last day without anyone having to remember.
 */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { portalAuditLog, type PortalAuditEntry } from "@/lib/portal-api";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { DateField } from "@/components/ui/date-field";
import { usePortal } from "../lib/portal-context";
import { usePageChrome, PageHeader } from "../shell/portal-shell";
import { Pill, EmptyState, ErrorCard, Shimmer, errorText, Busy } from "../ui/kit";
import { ClockIcon } from "../ui/icons";

const PAGE = 50;

/** "invoice.posted" becomes "Invoice posted": the stored action key, read as words. */
const actionWords = (a: string) => (a || "").replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase());

/** The day after an ISO day: the server's `to` is exclusive, the field is the last day shown. */
function nextDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** What a row is about: "Invoice: INV-0042" when the server could name it. */
function subjectOf(e: PortalAuditEntry): string {
  if (e.entity_label) return e.entity_noun ? `${e.entity_noun}: ${e.entity_label}` : e.entity_label;
  return e.entity_ref || "";
}

export function AuditorTerminal() {
  const { t } = useTranslation();
  const portal = usePortal();
  usePageChrome(null);
  const until = portal.me.grants.AUDITOR?.expires_at;

  const [q, setQ] = React.useState("");
  const [term, setTerm] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [rows, setRows] = React.useState<PortalAuditEntry[] | null>(null);
  const [hasMore, setHasMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [more, setMore] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);

  // The search runs on the server, a moment after typing stops.
  React.useEffect(() => {
    const h = window.setTimeout(() => setTerm(q.trim()), 350);
    return () => window.clearTimeout(h);
  }, [q]);

  const query = React.useCallback(
    (before?: string) =>
      portalAuditLog({
        q: term || undefined,
        from: from || undefined,
        to: to ? nextDay(to) : undefined,
        before,
        limit: PAGE,
      }),
    [term, from, to],
  );

  React.useEffect(() => {
    let live = true;
    setError(null);
    setRows(null);
    query()
      .then((r) => {
        if (!live) return;
        setRows(r.data);
        setHasMore(r.has_more);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [query, attempt]);

  async function loadMore() {
    if (!rows || !rows.length) return;
    setMore(true);
    setError(null);
    try {
      const r = await query(String(rows[rows.length - 1].ledger_id));
      setRows([...rows, ...r.data]);
      setHasMore(r.has_more);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setMore(false);
    }
  }

  const filtered = !!(term || from || to);

  return (
    <div>
      <PageHeader
        title={t("portal.audit.title")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone="mute">{t("portal.audit.readOnly")}</Pill>
            {until ? <Pill tone="warn">{t("portal.audit.until", { date: dateFmt(until) })}</Pill> : null}
          </div>
        }
      />

      <div className="pt-card mb-4 grid grid-cols-1 gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_11rem_11rem] sm:items-end">
        <div>
          <label htmlFor="audit-q" className="pt-label">
            {t("portal.audit.search")}
          </label>
          <input
            id="audit-q"
            type="search"
            className="pt-field"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("portal.audit.searchHint")}
            autoComplete="off"
          />
        </div>
        <div>
          <p className="pt-label">{t("portal.audit.from")}</p>
          <DateField
            inputClassName="pt-field"
            value={from}
            onChange={setFrom}
            max={to || undefined}
            placeholder={t("portal.common.datePlaceholder")}
            calendarLabel={t("portal.common.calendar")}
            aria-label={t("portal.audit.from")}
          />
        </div>
        <div>
          <p className="pt-label">{t("portal.audit.to")}</p>
          <DateField
            inputClassName="pt-field"
            value={to}
            onChange={setTo}
            min={from || undefined}
            placeholder={t("portal.common.datePlaceholder")}
            calendarLabel={t("portal.common.calendar")}
            aria-label={t("portal.audit.to")}
          />
        </div>
      </div>

      {error && !rows ? <ErrorCard message={error} onRetry={() => setAttempt((n) => n + 1)} /> : null}
      {!rows && !error ? <Shimmer className="h-96 rounded-[28px]" /> : null}
      {rows && rows.length ? (
        <section className="pt-card overflow-hidden">
          <ul className="pt-rows" aria-label={t("portal.audit.title")}>
            {rows.map((e) => (
              <li key={e.ledger_id} className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">
                    {e.actor_name || t("portal.audit.system")}
                    <span className="font-normal text-muted-foreground"> · {actionWords(e.action)}</span>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{subjectOf(e)}</p>
                </div>
                <p className="pt-num shrink-0 text-xs text-muted-foreground sm:text-right">{dateTimeFmt(e.created_at)}</p>
              </li>
            ))}
          </ul>
          {hasMore ? (
            <div className="border-t px-5 py-3">
              <button type="button" className="pt-btn pt-btn-soft pt-btn-block" onClick={() => void loadMore()} disabled={more}>
                <Busy busy={more}>{t("portal.audit.loadMore")}</Busy>
              </button>
            </div>
          ) : null}
          {error ? <p className="px-5 pb-3 text-sm text-[rgb(var(--bad))]">{error}</p> : null}
        </section>
      ) : null}
      {rows && !rows.length ? (
        <EmptyState icon={<ClockIcon size={28} />} title={filtered ? t("portal.audit.noMatch") : t("portal.audit.none")} />
      ) : null}
    </div>
  );
}
