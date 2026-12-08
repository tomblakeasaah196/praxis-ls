/**
 * Pick colleagues: the People box of New Conversation and of Add People.
 *
 * ── SEARCHED ON THE SERVER (audit K2, 09/12/2026) ─────────────────────────
 *
 * The box used to be the first fifty colleagues by name, filtered in the
 * browser. Past the fiftieth, a person could not be found at all. The search
 * now goes to the server (`q`), which matches every active colleague by name or
 * email, and **Load More People** asks for a longer page.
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ErrorState, Spinner } from "@/components/ui/states";
import { useResource } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import * as api from "@/lib/smartcomm-api";

/** A page, then a longer one. The server caps a page at 200; past that, the
 *  search finds anyone. */
const PAGE = 50;
const MAX = 200;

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
  const [limit, setLimit] = React.useState(PAGE);
  React.useEffect(() => setLimit(PAGE), [term]);
  const people = useResource(() => api.listColleagues({ q: term, limit }), [term, limit]);
  const skip = React.useMemo(() => new Set(exclude), [exclude]);
  const rows = (people.data || []).filter((c) => !skip.has(c.user_id));
  const chosen = new Set(selected.map((c) => c.user_id));
  const typing = find.trim() !== term;
  const mayHaveMore = (people.data || []).length >= limit && limit < MAX;

  return (
    <div className="space-y-2">
      <Input
        value={find}
        onChange={(e) => setFind(e.target.value)}
        placeholder={tr("Search colleagues…")}
        aria-label={tr("Search colleagues")}
      />
      <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
        {people.loading && !rows.length ? (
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
            {mayHaveMore && (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  loading={people.loading}
                  onClick={() => setLimit((n) => Math.min(n + PAGE, MAX))}
                >
                  {tr("Load More People")}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
