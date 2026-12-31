/**
 * "Attach a record" — one search box across every kind the reader may see.
 *
 * ── WHY THERE IS NO TYPE SELECTOR FIRST ───────────────────────────────────
 *
 * Somebody who types "SLAS-2026" does not necessarily know whether that is a
 * dossier ref or an invoice number, and making them choose before they search
 * is asking them to answer a question the product can answer for them. The list
 * of kinds NARROWS the search; it is not a required first step.
 *
 * It is a list, not a row of buttons (owner, 31/12/2026): everything the app's
 * search knows can be attached, about thirty kinds, and the server says which.
 *
 * A kind the reader cannot see never appears — not as a greyed row, not as a
 * "restricted" placeholder. A picker is a list of things you may attach, and
 * offering a row that turns into "you don't have access" the moment it is sent
 * is a worse answer than not offering it.
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { InfoHint } from "@/components/ui/info-hint";
import { localName, tr } from "@/lib/i18n";
import { cardTitle } from "./card-title";
import { kindName } from "./erp-card";
import { money, dateDmy, enumLabel } from "@/lib/format";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/smartcomm-api";
import type { ErpCard, ErpKind } from "@/lib/smartcomm-api";


/**
 * Focus this element once, on mount.
 *
 * Not the `autoFocus` attribute: that is banned by `jsx-a11y/no-autofocus`
 * because on a PAGE it yanks focus from wherever the reader was. Inside a panel
 * the reader has just opened by pressing a button, moving focus in is the
 * correct behaviour — and doing it in an effect makes that distinction explicit
 * rather than hiding it behind an attribute that means both things.
 */
function useFocusOnMount<T extends HTMLElement>() {
  const ref = React.useRef<T>(null);
  React.useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

export function ErpPicker({
  open,
  onClose,
  onPick,
  embedded = false,
}: {
  embedded?: boolean;
  open: boolean;
  onClose: () => void;
  onPick: (card: ErpCard) => void;
}) {
  const [term, setTerm] = React.useState("");
  const [kind, setKind] = React.useState<ErpKind>("");
  // Only the kinds this reader may open (audit K20). Without the list the search
  // still works, over all of them.
  const [offered, setOffered] = React.useState<{ kind: ErpKind; name: string }[]>([]);
  const [rows, setRows] = React.useState<ErpCard[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const searchRef = useFocusOnMount<HTMLInputElement>();

  // Debounced, and the in-flight request is abandoned when a newer one starts:
  // without that, a fast typist gets results for "SLA" arriving after results
  // for "SLAS-2026" and the list flickers backwards.
  React.useEffect(() => {
    if (!open) return undefined;
    const q = term.trim();
    if (q.length < 2) {
      setRows([]);
      setError(null);
      setLoading(false);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      api
        .searchErp(q, kind ? [kind] : undefined)
        .then((r) => { if (alive) { setRows(r); setError(null); } })
        .catch((e) => { if (alive) { setError(errMsg(e)); setRows([]); } })
        .finally(() => { if (alive) setLoading(false); });
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [term, kind, open]);

  // A fresh dialog every time. Reopening onto the previous search is a small
  // thing that reads as the product not having noticed it was closed.
  React.useEffect(() => {
    if (open) {
      setTerm("");
      setRows([]);
      setKind("");
      setError(null);
    }
  }, [open]);

  React.useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    api
      .erpKinds()
      .then((all) => {
        const named = all.map((k) => ({ kind: k.kind, name: localName(k.label.en, k.label.fr) }));
        if (alive) setOffered(named.sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch(() => {
        /* @silent:enrichment the search below works over every kind without the list */
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const content = (
    <>
      <div className="space-y-3">
        <Input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tr("A number, a client or a name…")}
          aria-label={tr("Search records")}
          ref={searchRef}
        />

        <div className="flex items-center gap-1.5">
          <Select value={kind} onValueChange={setKind} aria-label={tr("Kind of Record")} className="sm:max-w-xs">
            <option value="">{tr("Every Kind of Record")}</option>
            {offered.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.name}
              </option>
            ))}
          </Select>
          {/* Behind the ⓘ (audit K9), a sibling of what it explains. */}
          <InfoHint label={tr("About record cards")} className="ml-auto">
            {tr("The card reads live: whoever you send it to sees the record as it stands when they open it, and only if they have access to it.")}
          </InfoHint>
        </div>

        <div className="max-h-[320px] min-h-[160px] overflow-y-auto rounded-lg border border-border">
          {term.trim().length < 2 ? (
            <p className="p-4 text-center text-sm text-muted-foreground">
              {tr("Type at least two characters to search.")}
            </p>
          ) : loading ? (
            <p className="p-4 text-center text-sm text-muted-foreground">{tr("Searching…")}</p>
          ) : error ? (
            <p className="p-4 text-center text-sm text-muted-foreground">{error}</p>
          ) : rows.length === 0 ? (
            <p className="p-4 text-center text-sm text-muted-foreground">
              {/* Says what it searched. "No results" alone leaves the reader
                  wondering whether they lack access or the record is absent. */}
              {tr("Nothing matched, in the records you can see.")}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((c) => (
                <li key={`${c.kind}:${c.id}`}>
                  <button
                    type="button"
                    onClick={() => { onPick(c); onClose(); }}
                    className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-accent/60"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {cardTitle(c) || c.ref}
                      </span>
                      <span className="block truncate text-micro text-muted-foreground">
                        {/* The status in words, translated (audit K10). */}
                        {[kindName(c.kind), c.subtitle, c.status ? enumLabel(c.status) : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      {c.amount !== null && (
                        <span className="block text-sm tabular-nums text-foreground">
                          {money(c.amount, c.currency)}
                        </span>
                      )}
                      {c.date && (
                        <span className="block text-micro text-muted-foreground">{dateDmy(c.date)}</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="mt-4 flex justify-end">
        <Button variant="ghost" onClick={onClose}>{tr("Cancel")}</Button>
      </div>
    </>
  );
  return embedded ? content : <Dialog open={open} onClose={onClose} title={tr("Attach Record")} size="md">{content}</Dialog>;
}
