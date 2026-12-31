/**
 * The operations-file picker. ONE of them, for the whole product.
 *
 * ── WHAT IT REPLACES ────────────────────────────────────────────────────────
 *
 * Three spellings of the same control, and one of them was broken.
 *
 * Most screens used a `<select>` built from `useList("/operations")`. That
 * endpoint's `page()` clamps every list to 50 rows and says nothing about the
 * rest, so on any tenant past its fiftieth file the fifty-first onward were
 * NOT IN THE DROPDOWN AT ALL. Costing, Fleet, WMS, Procurement, Finance and
 * Commercial each carried their own copy of that bug. It fails silently and in
 * the most convincing way possible: the list looks complete, and the answer to
 * "why can't I pick the Brasseries file" is invisible from the screen.
 *
 * A handful of newer screens used `<SearchSelect path="/operations">`, which
 * searches the server properly — and two of those hand-rolled their own row
 * rendering, so the same file read differently depending on which screen you
 * opened.
 *
 * ── WHY A POPOVER AND NOT AN INLINE DROPDOWN ────────────────────────────────
 *
 * `SearchSelect` renders its results in an `absolute z-50` div INSIDE the
 * form. Inside a `<Dialog>` that grows the dialog: the results push the footer
 * — and therefore Save — down and out of reach, which is exactly the defect
 * `employee-picker.tsx` was rebuilt as a Radix Popover to fix. This follows
 * that proven pattern rather than inventing a second one: the panel is
 * PORTALED, so it floats above the form and the dialog never changes height,
 * and it has a fixed max-height with internal scroll, so a tenant with four
 * thousand files gets the same layout as one with four.
 *
 * ── WHY IT RESOLVES ITS OWN VALUE ───────────────────────────────────────────
 *
 * A form editing an existing invoice holds a `dossier_id` and, very often, no
 * reference to go with it — the API did not join one. The old screens covered
 * that by looking the id up in the clamped list, which is why a file past the
 * fiftieth rendered as a raw uuid.
 *
 * So the picker takes the id alone and names it itself, through
 * `/operations?ids=…` (13930). One request, cached and deduplicated by
 * TanStack Query, shared with every other picker and table on the page. Call
 * sites stay one line and cannot show a stale or wrong label, because there is
 * no second field to get out of step.
 *
 * A file just picked is named from its own row, and any other through the list
 * it was offered from (`path`): asking `/operations` answered "A file you
 * cannot view" to somebody who may not open Operations and had just picked it
 * (CST-20).
 *
 * ── WHAT A ROW SHOWS, AND WHY EACH PART EARNS ITS PLACE ─────────────────────
 *
 *   reference     what the file is called everywhere else, so the pick is
 *                 verifiable against an email or a printed sheet
 *   client        which customer — the first thing anybody narrows by
 *   title         the short name the file was opened with ("Export of Beer"),
 *                 and the goods once they are described
 *   service       Sea Freight Export / Air Freight Import
 *   B/L or AWB    the transport reference, because that is what a client
 *                 quotes down the phone and what a driver has on his paperwork
 *   opened        the date, to separate this year's file from last year's when
 *                 a repeat customer ships the same commodity every quarter
 *
 * ── SEARCHING ───────────────────────────────────────────────────────────────
 *
 * The server matches the reference, the client name, the B/L and the
 * vessel/flight (`operations_file.repo.listPaged`), including the canonical
 * spelling of a reference typed with or without its separators — so
 * `SL-7Z3K9QW2M4XB-SM` and `SL7Z3K9QW2M4XBSM` both find the same file. This
 * component sends the term and renders what comes back, 50 at a time with Load
 * More under them (`lib/use-more-pages`); it never searches a truncated page in
 * the browser, which is the habit that produced the bug above.
 */
import * as React from "react";
import * as RadixPopover from "@radix-ui/react-popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { LoadMore } from "@/components/ui/load-more";
import { PopoverAnchor } from "@/components/ui/popover";
import { useList } from "@/lib/use-resource";
import { pageUrl, useActiveRow, useMorePages } from "@/lib/use-more-pages";
import { dateFmt } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useScrollWhenLocked } from "@/lib/use-scroll-when-locked";
import type { Dossier } from "@/lib/operations-api";

/** What a picked file is, to the screen that picked it. */
export type PickedFile = {
  dossier_id: string;
  ref: string;
  client_name?: string | null;
  title?: string | null;
};

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** `ref · client`, the shortest phrase that identifies a file unambiguously. */
export function fileLabel(file: { ref?: string | null; client_name?: string | null } | null) {
  if (!file) return "";
  return [str(file.ref), str(file.client_name)].filter(Boolean).join(" · ");
}

export function OperationsFilePicker({
  value,
  onSelect,
  onClear,
  label = tr("Operations File"),
  labelClassName = "block text-sm font-medium text-foreground",
  placeholder,
  disabled,
  id,
  required,
  error,
  hint,
  about,
  path = "/operations",
  filter,
  exclude,
}: {
  /** The dossier_id currently chosen. The picker names it itself — callers do
   *  NOT pass a reference, and must not keep one in step with this. */
  value?: string | null;
  onSelect: (file: PickedFile, row: Dossier) => void;
  /** Offered as a Clear button once a file is chosen. Omit on a required field
   *  whose form has no meaning without one. */
  onClear?: () => void;
  label?: string;
  /** The label's look, where the field sits in a row of filters whose labels are small. */
  labelClassName?: string;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  required?: boolean;
  /** Validation message, rendered under the control and wired to aria-invalid. */
  error?: string | null;
  hint?: string;
  /** What the file is for here, behind the ⓘ beside the label, as on `<Field about>`. */
  about?: string;
  /** A different source of files — e.g. an eligibility-filtered endpoint. It
   *  must accept `q`, `ids`, `limit` and `offset` and return dossier-shaped rows. */
  path?: string;
  /** Narrow the list — e.g. to one entity, or to files that move goods. */
  filter?: (row: Dossier) => boolean;
  /** Ids already chosen, dropped from the results rather than greyed. */
  exclude?: Set<string>;
}) {
  const reactId = React.useId();
  const baseId = id ?? reactId;
  const listboxId = `${baseId}-listbox`;
  const statusId = `${baseId}-status`;
  const errorId = `${baseId}-error`;

  const [open, setOpen] = React.useState(false);
  const [term, setTerm] = React.useState("");
  const [query, setQuery] = React.useState("");
  // The panel is portaled out of any Dialog, whose scroll lock would otherwise
  // cancel the wheel over it (owner report, 08/12/2026).
  const listRef = useScrollWhenLocked();
  const anchorRef = React.useRef<HTMLDivElement>(null);

  // Debounced so a five-letter reference is one request, not five. 250ms is
  // below the threshold at which typing feels like it is waiting.
  React.useEffect(() => {
    const t = setTimeout(() => setQuery(term.trim()), 250);
    return () => clearTimeout(t);
  }, [term]);

  /*
   * NAMING THE CURRENT VALUE.
   *
   * `ids=` rather than `/operations/:id`: it is the same query key shape the
   * search uses, so one cache serves both, and a table resolving twenty rows
   * plus three pickers on the same screen collapses into one request rather
   * than twenty-three. `useList` is null-pathed when there is nothing to
   * resolve, so an empty picker costs no request at all.
   */
  const [picked, setPicked] = React.useState<Dossier | null>(null);
  const known = value && picked && str(picked.dossier_id) === value ? picked : null;
  const { rows: valueRows, loading: valueLoading } = useList<Dossier>(
    value && !known ? `${path.split("?")[0]}?ids=${encodeURIComponent(value)}&limit=1` : null,
  );
  const chosen = value ? known || (valueRows || [])[0] || null : null;

  const searchPath = open ? pageUrl(path, { q: query }) : null;
  const { rows, loading, error: searchError } = useList<Dossier>(searchPath);
  const pages = useMorePages(searchPath, rows, {
    keyOf: (r) => str(r.dossier_id),
    keep: (r) => !exclude?.has(str(r.dossier_id)) && (!filter || filter(r)),
  });
  const hits = pages.rows;
  const waiting = loading || (pages.loading && !hits.length);
  const cursor = useActiveRow(hits.length, pages);
  const { active } = cursor;

  function choose(row: Dossier) {
    setPicked(row);
    onSelect(
      {
        dossier_id: str(row.dossier_id),
        ref: str(row.ref),
        client_name: row.client_name ?? null,
        title: row.title ?? null,
      },
      row,
    );
    setTerm("");
    setQuery("");
    setOpen(false);
    cursor.reset();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (open) cursor.move(e.key === "ArrowDown" ? 1 : -1);
      else setOpen(true);
    } else if (e.key === "Enter") {
      // Only when the list is open AND has a row under the cursor: otherwise
      // Enter belongs to the form, and swallowing it would stop a one-field
      // dialog submitting.
      if (open && hits[active]) {
        e.preventDefault();
        choose(hits[active]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
      }
    }
  }

  const describedBy = [hint ? `${baseId}-hint` : null, error ? errorId : null]
    .filter(Boolean)
    .join(" ");

  const name = (
    <label className={labelClassName} htmlFor={baseId}>
      {label}
      {required && <span aria-hidden="true" className="text-destructive"> *</span>}
    </label>
  );
  // The ⓘ is a sibling of the label, never inside it: a click on it would focus the box.
  const heading = about ? (
    <div className="flex items-center gap-1">
      {name}
      <InfoHint label={tv("About {{title}}", { title: label })}>{about}</InfoHint>
    </div>
  ) : (
    name
  );

  /* ── Chosen: name the file, and offer the way out ───────────────────────── */
  if (value) {
    // `min-w-0`: in a form's grid a long client name would otherwise widen the
    // column past the edge of a phone instead of being cut short.
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        {heading}
        <div
          id={baseId}
          className="flex min-h-10 items-center justify-between gap-2 rounded-md border px-3 py-0.5 text-sm"
        >
          <span className="min-w-0 truncate">
            {valueLoading && !chosen ? (
              <span className="text-muted-foreground">{tr("Loading…")}</span>
            ) : chosen ? (
              <>
                <span className="num font-medium">{str(chosen.ref)}</span>
                {chosen.client_name && (
                  <span className="text-muted-foreground"> · {str(chosen.client_name)}</span>
                )}
              </>
            ) : (
              /* Resolved to nothing: the file was deleted, or this reader may
                 not see it. Saying so beats a raw uuid, and beats an empty
                 control that looks like nothing was ever chosen. */
              <span className="text-muted-foreground">{tr("A file you cannot view")}</span>
            )}
          </span>
          {onClear && (
            <Button type="button" variant="ghost" size="sm" className="-mr-2 h-8" disabled={disabled} onClick={onClear}>
              {tr("Change")}
            </Button>
          )}
        </div>
        {hint && (
          <p id={`${baseId}-hint`} className="micro">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} className="micro text-[rgb(var(--bad))]">
            {error}
          </p>
        )}
      </div>
    );
  }

  /* ── Empty: the search ──────────────────────────────────────────────────── */
  return (
    <div className="flex flex-col gap-1.5">
      {heading}

      <RadixPopover.Root open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <div ref={anchorRef} className="relative">
            <Input
              id={baseId}
              value={term}
              disabled={disabled}
              placeholder={placeholder || tr("Search by reference, client, B/L or AWB…")}
              autoComplete="off"
              role="combobox"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-required={required || undefined}
              aria-invalid={error ? true : undefined}
              aria-describedby={describedBy || undefined}
              aria-activedescendant={
                open && hits[active] ? `${baseId}-opt-${str(hits[active].dossier_id)}` : undefined
              }
              onFocus={() => {
                if (!disabled) setOpen(true);
              }}
              // A field that already has focus gets no focus event, so the
              // press itself opens the list (after Escape or a pick).
              onPointerDown={() => {
                if (!disabled) setOpen(true);
              }}
              onChange={(e) => {
                setTerm(e.target.value);
                cursor.reset();
                if (!disabled) setOpen(true);
              }}
              onKeyDown={onKeyDown}
            />
          </div>
        </PopoverAnchor>

        <RadixPopover.Portal>
          <RadixPopover.Content
            // The list names itself below. Radix would call this wrapper a
            // dialog, and inside a window that is a dialog in a dialog.
            role="presentation"
            align="start"
            side="bottom"
            sideOffset={4}
            collisionPadding={12}
            /*
             * Radix moves focus into the panel on open. For a combobox the
             * caret must stay in the input so the user can keep typing while
             * the list updates beneath it — preventing both defaults keeps it
             * there. Escape and outside-click still close via Radix; choosing
             * a row closes explicitly.
             */
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            // The search field is part of this control. Without this a press
            // on it reads as "outside" and closes the list it was meant to
            // show: a click opened nothing until somebody typed.
            onInteractOutside={(e) => {
              const target = e.target as Node | null;
              if (target && anchorRef.current?.contains(target)) e.preventDefault();
            }}
            className={cn(
              "z-50 w-[var(--radix-popover-trigger-width)] animate-fade-in overflow-hidden",
              "rounded-lg border bg-popover p-0 text-popover-foreground shadow-[var(--shadow-l)]",
            )}
          >
            <div ref={listRef} className="max-h-72 overflow-auto p-1">
              <ul id={listboxId} role="listbox" aria-label={label} className="m-0 list-none p-0">
                {hits.map((row, i) => {
                  const service = localName(row.service_name_en, row.service_name_fr);
                  // A file carries a B/L or a vessel/flight, never both, so
                  // there is nothing to disambiguate.
                  const transport = row.bl_mawb || row.vessel_flight;
                  const what = [row.title, row.commodity_desc || row.commodity].filter(Boolean).map(str).join(" · ");
                  return (
                    <li key={str(row.dossier_id)} role="presentation">
                      <button
                        {...cursor.rowProps(i)}
                        type="button"
                        role="option"
                        id={`${baseId}-opt-${str(row.dossier_id)}`}
                        aria-selected={i === active}
                        disabled={disabled}
                        onClick={() => choose(row)}
                        className={cn(
                          "block w-full rounded-md px-3 py-2 text-left text-sm",
                          i === active ? "bg-muted" : "hover:bg-muted",
                        )}
                      >
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="num truncate font-medium text-foreground">
                            {str(row.ref)}
                          </span>
                          {row.created_at && (
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {dateFmt(row.created_at)}
                            </span>
                          )}
                        </span>
                        {row.client_name && (
                          <span className="block truncate text-foreground">{str(row.client_name)}</span>
                        )}
                        {what && <span className="block truncate text-xs text-muted-foreground">{what}</span>}
                        {(service || transport) && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {[service, transport].filter(Boolean).map(str).join(" · ")}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {searchError ? (
                <p className="px-3 py-4 text-sm text-[rgb(var(--bad))]">{searchError}</p>
              ) : waiting ? (
                <p className="micro px-3 py-4">{tr("Searching…")}</p>
              ) : pages.more ? (
                <LoadMore pages={pages} onPress={cursor.loadMore} />
              ) : hits.length === 0 ? (
                <p className="micro px-3 py-4">
                  {query ? tr("No operations file matches that.") : tr("No operations files yet.")}
                </p>
              ) : null}
            </div>
          </RadixPopover.Content>
        </RadixPopover.Portal>
      </RadixPopover.Root>

      {hint && (
        <p id={`${baseId}-hint`} className="micro">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="micro text-[rgb(var(--bad))]">
          {error}
        </p>
      )}

      {/* A live region, so a screen-reader user hears "6 files" instead of
          silence — and hears that there are more rather than believing they
          have heard them all. Only heard: the open list covers this spot, and a
          line that came and went here pushed the field up in a row of filters. */}
      <p id={statusId} role="status" aria-live="polite" className="sr-only">
        {!open ? (
          ""
        ) : waiting ? (
          tr("Searching…")
        ) : pages.more ? (
          tv("{{n}} operations files, and there are more", { n: hits.length })
        ) : hits.length === 0 ? (
          tr("No matches")
        ) : hits.length === 1 ? (
          tr("1 operations file")
        ) : (
          tv("{{n}} operations files", { n: hits.length })
        )}
      </p>
    </div>
  );
}
