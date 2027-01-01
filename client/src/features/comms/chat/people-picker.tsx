/**
 * Pick colleagues: the People box of New Conversation and of Add People.
 *
 * ── SEARCHED ON THE SERVER (audit K2, 09/12/2026) ─────────────────────────
 *
 * The box used to be the first fifty colleagues by name, filtered in the
 * browser. Past the fiftieth, a person could not be found at all. The search
 * now goes to the server (`q`), which matches every active colleague by name or
 * email, and Load More brings the next fifty (`lib/use-more-pages`).
 *
 * ── IT SAYS WHAT IT IS DOING (audit K12) ──────────────────────────────────
 *
 * An empty box used to mean loading, failed and "nobody matches" alike. Each
 * one now says which. The reader is never in the list (K3): a chat with
 * yourself is not a conversation, and the server leaves them out.
 *
 * The picked people are held here with their names, so a direct message can be
 * named after its person even when a later search no longer shows them.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { LoadMore } from "@/components/ui/load-more";
import { ErrorState, Spinner } from "@/components/ui/states";
import { useList } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { pageUrl, useMorePages } from "@/lib/use-more-pages";
import type * as api from "@/lib/smartcomm-api";

export function PeoplePicker({
  selected,
  onToggle,
  exclude = [],
  avatar,
}: {
  selected: api.Colleague[];
  onToggle: (person: api.Colleague) => void;
  /** People already in the conversation: not offered again. */
  exclude?: string[];
  /** How a person's photo is drawn, from the page that owns the look. */
  avatar?: (person: api.Colleague) => React.ReactNode;
}) {
  const [find, setFind] = React.useState("");
  const term = useDebounced(find.trim(), 250);
  const url = pageUrl("/smartcomm/colleagues", { q: term });
  const people = useList<api.Colleague>(url);
  const pages = useMorePages(url, people.rows, { keyOf: (c) => c.user_id, keep: (c) => !exclude.includes(c.user_id) });
  const rows = pages.rows;
  const chosen = new Set(selected.map((c) => c.user_id));
  const typing = find.trim() !== term;

  return (
    <div className="space-y-2">
      <Input
        type="search"
        value={find}
        onChange={(e) => setFind(e.target.value)}
        placeholder={tr("Search colleagues…")}
        aria-label={tr("Search colleagues")}
      />
      <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
        {(people.loading || pages.loading) && !rows.length ? (
          <p role="status" className="flex items-center justify-center gap-2 p-3 text-sm text-muted-foreground">
            <Spinner className="h-3.5 w-3.5" />
            {tr("Loading people…")}
          </p>
        ) : people.error ? (
          <ErrorState message={people.error} />
        ) : !rows.length ? (
          <p className="p-3 text-center text-sm text-muted-foreground">
            {typing ? tr("Searching…") : term ? tr("No one matches.") : tr("No one to add.")}
          </p>
        ) : (
          <>
            {rows.map((c) => (
              <div key={c.user_id} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-accent">
                <Checkbox
                  checked={chosen.has(c.user_id)}
                  onCheckedChange={() => onToggle(c)}
                  label={
                    <span className="flex min-w-0 items-center gap-2">
                      {avatar?.(c)}
                      <span className="min-w-0 truncate">{c.full_name || c.email}</span>
                    </span>
                  }
                />
              </div>
            ))}
            <LoadMore pages={pages} />
          </>
        )}
      </div>
    </div>
  );
}
