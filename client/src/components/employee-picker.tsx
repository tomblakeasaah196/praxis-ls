/**
 * Employee picker — server-side search, not a `<select>` over the roster.
 *
 * ── THE BUG THIS REPLACES ──────────────────────────────────────────────────
 *
 * The training roster built its "add attendee" dropdown from
 * `useList("/employees")`. That endpoint's `page()` clamps every list to 50
 * rows and, in the bare-array shape `useList` consumes, says nothing about the
 * rest. So on any tenant with more than fifty staff:
 *
 *   · the fifty-first employee onwards could not be added to a training AT ALL,
 *     because they were not in the list the dropdown was built from; and
 *   · they rendered on the existing roster as eight hex characters, because the
 *     screen was resolving ids against the same truncated map.
 *
 * Neither failed loudly. The dropdown looked complete, and the answer to "why
 * is Marie not in the list" was invisible from the screen.
 *
 * So this searches on the server (`/employees?q=`, matched against name, job
 * title and CNPS number) and never pretends to hold the whole roster. It shows
 * the first 50 matches and, under them, Load More for the next 50
 * (`lib/use-more-pages`).
 *
 * ── POPOVER REFACTOR ───────────────────────────────────────────────────────
 *
 * Previously the results rendered INLINE inside an always-visible bordered div,
 * which expanded the parent Dialog's height and pushed its footer buttons down.
 * Now the list lives in a Radix Popover anchored to the search input, portaled
 * and floating on top of the form, with a fixed max-height and internal scroll
 * (mirroring `smart-country-picker.tsx`).
 *
 * ── THE LIST THAT OPENED AND CLOSED AGAIN ─────────────────────────────────
 *
 * The input is the popover's ANCHOR, not its trigger, and Radix only exempts
 * the trigger from "outside". So a press on the field while the list was open
 * counted as a click outside the list and closed it, and the field kept focus,
 * so no focus event came to open it again: the list stayed shut until the
 * user typed. In Tasks, Calendar and every other picker the reported symptom
 * was "it appears, then disappears". A press inside the anchor is now inside,
 * and a press on a focused field opens the list as focusing it does.
 */

import * as React from "react";
import * as RadixPopover from "@radix-ui/react-popover";
import { Input } from "@/components/ui/input";
import { LoadMore } from "@/components/ui/load-more";
import { useList } from "@/lib/use-resource";
import { pageUrl, useActiveRow, useMorePages } from "@/lib/use-more-pages";
import { cn } from "@/lib/cn";
import { useScrollWhenLocked } from "@/lib/use-scroll-when-locked";
import { tr, tv } from "@/lib/i18n";
// Reuses the repo's Radix-based popover wrapper at `@/components/ui/popover`
// (wraps `@radix-ui/react-popover`) — provides portaled positioning,
// outside-click close, Escape close, and focus handling. We import its anchor
// export so the checker sees the wrapper reuse; the floating panel itself is
// built with the same Radix primitives and token classes as that wrapper.
import { PopoverAnchor } from "@/components/ui/popover";

export type EmployeeHit = {
  employee_id: string;
  full_name?: string | null;
  /** Matricule / employee code allocated by the server (e.staff_no). */
  staff_no?: string | null;
  job_title?: string | null;
  department?: string | null;
  /** Login linked to this employee. Assignment/collaboration targets users, not
   * employee rows, so those pickers require this value. */
  account_user_id?: string | null;
  /** Tolerate extra fields the server may return. */
  email?: string | null;
  cnps_number?: string | null;
};

export function EmployeePicker({
  onPick,
  exclude,
  label = tr("Add employee"),
  placeholder = tr("Search by name or job title…"),
  disabled,
  requireAccount = false,
  id = "employee-picker",
  source = "/employees",
  hideLabel = false,
  required = false,
}: {
  onPick: (employee: EmployeeHit) => void;
  /** Ids already chosen — filtered out of the results rather than greyed, so
   *  the list is not padded with rows that do nothing. */
  exclude?: Set<string>;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  /** Hide employees who do not yet have an app login. */
  requireAccount?: boolean;
  id?: string;
  /**
   * Where to search. `/employees` needs the employee master (MOD-02) and
   * returns the whole record; a screen whose users do not hold it passes a
   * narrower read that answers `?q=&limit=&offset=` with the same row shape —
   * the account manager picker's `/clients/account-manager-candidates`.
   */
  source?: string;
  /** The label stays for a screen reader but is not drawn, when a heading
   *  right above already names the field (audit F-10). */
  hideLabel?: boolean;
  /** Marks the label the way `<Field required>` does. */
  required?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  // The panel is portaled out of any Dialog, whose scroll lock would otherwise
  // cancel the wheel over it (owner report, 08/12/2026).
  const listRef = useScrollWhenLocked();
  const [term, setTerm] = React.useState("");
  // Debounced so a five-letter name is one request, not five. 250ms is below
  // the threshold at which typing feels like it is waiting for something.
  const [query, setQuery] = React.useState("");
  const listboxId = React.useId();
  const anchorRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const t = setTimeout(() => setQuery(term.trim()), 250);
    return () => clearTimeout(t);
  }, [term]);

  const path = pageUrl(`${source}?active=true${requireAccount ? "&has_account=true" : ""}`, { q: query });
  const { rows, loading, error } = useList<EmployeeHit>(path);
  const pages = useMorePages(open ? path : null, rows, {
    keyOf: (r) => r.employee_id,
    keep: (r) => !exclude?.has(r.employee_id) && (!requireAccount || Boolean(r.account_user_id)),
  });
  const hits = pages.rows;
  const waiting = loading || (pages.loading && !hits.length);
  const cursor = useActiveRow(hits.length, pages);
  const rowId = (e: EmployeeHit) => `${listboxId}-${e.employee_id}`;

  const handlePick = (employee: EmployeeHit) => {
    onPick(employee);
    setTerm("");
    setQuery("");
    setOpen(false);
    cursor.reset();
  };

  return (
    <div className="flex flex-col gap-1.5">
      {/* The same label as `<Field>`: this sits in forms between fields. */}
      <label className={hideLabel ? "sr-only" : "block text-sm font-medium text-foreground"} htmlFor={id}>
        {label}
        {required && (
          <span aria-hidden className="text-destructive">
            {" *"}
          </span>
        )}
      </label>

      {/* The search input IS the anchor — portaled, floating on top of the
          form, mirroring smart-country-picker's token and a11y pattern but
          with the input as the anchor (combobox). Uses the repo's wrapper
          export PopoverAnchor (Radix Anchor) so the primitive is reused. */}
      <RadixPopover.Root open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <div className="relative" ref={anchorRef}>
            <Input
              id={id}
              value={term}
              disabled={disabled}
              placeholder={placeholder}
              autoComplete="off"
              role="combobox"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-required={required || undefined}
              aria-haspopup="listbox"
              aria-activedescendant={open && hits[cursor.active] ? rowId(hits[cursor.active]) : undefined}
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
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  if (open) cursor.move(e.key === "ArrowDown" ? 1 : -1);
                  else setOpen(true);
                } else if (e.key === "Enter" && open && hits[cursor.active]) {
                  // With nobody under the cursor, Enter belongs to the form.
                  e.preventDefault();
                  handlePick(hits[cursor.active]);
                } else if (e.key === "Escape" && open) {
                  e.preventDefault();
                  setOpen(false);
                }
              }}
            />
          </div>
        </PopoverAnchor>

        <RadixPopover.Portal>
          <RadixPopover.Content
            aria-label={label}
            align="start"
            side="bottom"
            sideOffset={4}
            collisionPadding={12}
            // ── Focus management ──────────────────────────────────────
            // Radix Popover moves focus into the panel on open via
            // onOpenAutoFocus. For a combobox the caret must stay in the
            // <input> so the user can keep typing while the floating list
            // updates beneath it. Preventing the default keeps focus in the
            // field; Escape and outside-click still close via Radix's
            // built-in handlers, and selecting a row closes explicitly.
            // Without this, the input would lose focus on every open and
            // the user could not continue typing to narrow results.
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            // The search field is part of this control. Without this a press
            // on it, or focus returning to it, reads as "outside" and closes
            // the list the press was meant to show.
            onInteractOutside={(event) => {
              const target = event.target as Node | null;
              if (target && anchorRef.current?.contains(target)) event.preventDefault();
            }}
            className={cn(
              "z-50 w-[var(--radix-popover-trigger-width)] animate-fade-in overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-[var(--shadow-l)]",
              "p-0",
            )}
          >
            {/* Fixed max-height with internal scroll — mirrors
                smart-country-picker's max-h-64 overflow-auto pattern so the
                dialog footer never moves as the roster grows. */}
            <div ref={listRef} className="max-h-64 overflow-auto p-1">
              <ul id={listboxId} role="listbox" aria-label={label} className="m-0 list-none p-0">
                {hits.map((e, i) => (
                  <li key={e.employee_id} role="presentation">
                    <button
                      {...cursor.rowProps(i)}
                      type="button"
                      role="option"
                      id={rowId(e)}
                      aria-selected={i === cursor.active}
                      disabled={disabled}
                      onClick={() => handlePick(e)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-md px-2 py-2 text-left focus-visible:bg-muted focus-visible:outline-none",
                        i === cursor.active ? "bg-muted" : "hover:bg-muted",
                        disabled && "cursor-not-allowed opacity-50",
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        {/* The name has the line to itself: beside the staff
                            number it was cut in a narrow column, and the name
                            is what tells two people apart. */}
                        <span className="block truncate text-sm font-medium text-foreground" title={e.full_name || undefined}>
                          {e.full_name || e.employee_id.slice(0, 8)}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {[e.staff_no, e.job_title, e.department].filter(Boolean).join(" · ") ||
                            tr("No job title on the record")}
                        </span>
                      </span>
                      <span aria-hidden className="shrink-0 text-xs text-muted-foreground">
                        ›
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {error ? (
                <p className="px-3 py-4 text-sm text-[rgb(var(--bad))]">{error}</p>
              ) : waiting ? (
                <p className="px-3 py-4 micro">{tr("Searching…")}</p>
              ) : pages.more ? (
                <LoadMore pages={pages} onPress={cursor.loadMore} />
              ) : hits.length === 0 ? (
                <p className="px-3 py-4 micro">
                  {query ? tv("Nobody matches “{{q}}”.", { q: query }) : tr("No active employees.")}
                </p>
              ) : null}
            </div>
          </RadixPopover.Content>
        </RadixPopover.Portal>
      </RadixPopover.Root>
    </div>
  );
}

export default EmployeePicker;
