/**
 * A person's sign-in history, a page at a time, searchable.
 *
 * Both lists of sessions (My Security, and a person's page under Governance &
 * Security) draw this. It was `useList("/sessions/mine")`, which has no limit: at
 * about seven sign-ins a day, a year in, every visit fetched and drew some 2,500
 * rows. The endpoint now serves 25 at a time (live sessions first, then newest),
 * keeps twelve months, and takes `q` (an IP, the device text, or a date) and
 * `state` (active, ended or revoked), so a search reaches every kept row, not
 * only the ones already loaded.
 *
 * "Load more" and not infinite scroll, so it works from the keyboard and the
 * count stays visible. The count says what the search matched, not what is
 * drawn: "Showing 25 of 212".
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { num } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { DataList, type Column } from "@/components/data-list";
import { SearchField } from "@/features/workspace/search-field";
import { type Session } from "./shared";
import { type SessionHistoryState, type SessionState } from "./use-session-history";

export function SessionHistory({
  history,
  columns,
  emptyTitle,
  labels,
}: {
  history: SessionHistoryState;
  columns: Column<Session>[];
  /** What an empty, unfiltered list says ("Signed in on this device only"). */
  emptyTitle: string;
  /** The words the rows use for each state, so the filter matches the pills. */
  labels: { ended: string; revoked: string };
}) {
  const { rows, total, filtered } = history;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <SearchField
          value={history.q}
          onChange={history.setQ}
          label={tr("Search sessions")}
          placeholder={tr("IP, device or date")}
        />
        <Segmented<SessionState>
          label={tr("Session state")}
          value={history.state}
          onChange={history.setState}
          options={[
            { value: "all", label: tr("All") },
            { value: "active", label: tr("Active") },
            { value: "ended", label: labels.ended },
            { value: "revoked", label: labels.revoked },
          ]}
        />
      </div>
      <DataList
        columns={columns}
        rows={rows}
        error={history.error}
        loading={history.loading}
        rowKey={(r) => r.session_id}
        empty={{ title: filtered ? tr("No sessions match that search") : emptyTitle }}
      />
      {rows !== null && rows.length > 0 && (
        <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
          <span className="num" aria-live="polite">
            {tv("Showing {{shown}} of {{total}}", { shown: num(rows.length), total: num(total) })}
          </span>
          {history.hasMore && (
            <Button size="sm" variant="outline" loading={history.loadingMore} onClick={history.loadMore}>
              {tr("Load More")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
