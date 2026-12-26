/**
 * SearchSelect — debounced typeahead over a tenant list endpoint.
 *
 * Relocated from `features/sales/ui.tsx:164` (audit A2, F7). It was the only
 * implementation but lived in a feature folder, so Finance, Operations and two
 * Settings screens imported a form control *from Sales* — the clearest instance
 * of the sideways coupling F7 describes.
 *
 * Behaviour is unchanged from the original: it sends `?q=<term>` (server-side
 * ILIKE where the module supports it) AND narrows the returned rows client-side,
 * so it also works against endpoints that ignore `q`.
 *
 *  - Selecting a row calls `onSelect(row)`.
 *  - `allowFreeText`: the typed string can be committed as-is via `onFreeText`
 *    (for free-text columns like a lead's `company_name`).
 *  - `onCreate`: when a search yields no rows an "Add …" action appears, so the
 *    user can create the missing record inline.
 *
 * ACCESSIBILITY (new — the original had none). This now implements the
 * WAI-ARIA 1.2 combobox-with-listbox pattern: `role="combobox"` with
 * `aria-expanded` / `aria-controls` / `aria-activedescendant`, a `role="listbox"`
 * popup, Up/Down to move through results, Enter to commit the active one,
 * Escape to close. Previously the popup was an unlabelled `<div>` of buttons
 * reachable only by mouse, and the results arriving was announced nowhere —
 * the status line below the input is a live region so screen-reader users hear
 * "6 results" instead of silence.
 *
 * WHY THE RESULTS ARE A PORTALED POPOVER (live QA, 08/12/2026). The list used
 * to be an `absolute z-50` div inside the form. Inside a `<Dialog>` that put it
 * inside the dialog body's `overflow-auto`, so it was clipped: the Assigned To
 * picker on New Task showed one name of four unless the form was scrolled. And
 * Escape closed the WHOLE dialog, losing what had been typed, because Radix
 * Dialog listens for Escape on the document in the capture phase, before any
 * React `onKeyDown` here could stop it.
 *
 * Both are fixed the way `employee-picker.tsx` and `operations/file-picker.tsx`
 * already work: the list is a Radix Popover anchored to the input and portaled
 * to <body>, so no scroll container can clip it, it matches the input's width
 * and flips upward when there is no room below. Radix stacks dismissable
 * layers, so the first Escape closes only the list (the top layer) and a second
 * one closes the dialog.
 *
 * @example
 * <SearchSelect
 *   path="/clients"
 *   label="Client"
 *   value={form.client_name}
 *   placeholder="Search clients…"
 *   getKey={(r) => String(r.client_id)}
 *   getLabel={(r) => String(r.name)}
 *   onSelect={(r) => setForm({ ...form, client_id: String(r.client_id), client_name: String(r.name) })}
 * />
 *
 * BEST PRACTICE. Always pass `label` — it is the control's accessible name and,
 * inside a `<Field>`, should match the field's visible label. Use this over a
 * plain `<Select>` once a list can exceed ~20 rows or is tenant-scoped and
 * unbounded (clients, operations, employees); below that a `<Select>` is faster
 * to operate and needs no round trip.
 */
import * as React from "react";
import * as RadixPopover from "@radix-ui/react-popover";
import { PopoverAnchor } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { ClearButton } from "@/components/ui/clear-button";
import { tenant } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { useScrollWhenLocked } from "@/lib/use-scroll-when-locked";

export type Row = Record<string, unknown>;

export function SearchSelect({
  path,
  value,
  label,
  placeholder,
  disabled,
  getLabel,
  getKey,
  onSelect,
  allowFreeText,
  onFreeText,
  onCreate,
  createLabel,
  noMatch,
  filter,
  narrow = true,
  queryParam = "q",
  limit = 20,
  id,
  renderRow,
  onClear,
  "aria-invalid": invalid,
  "aria-describedby": describedBy,
}: {
  path: string;
  value?: string | null;
  /** Accessible name for the control. Match the surrounding `<Field>` label. */
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  getLabel: (row: Row) => string;
  getKey: (row: Row) => string;
  onSelect: (row: Row) => void;
  allowFreeText?: boolean;
  onFreeText?: (text: string) => void;
  onCreate?: (term: string) => void;
  createLabel?: (term: string) => string;
  /** What to say when nothing matches, where there is more to say than that: who
   *  adds one, and where. */
  noMatch?: string;
  filter?: (row: Row) => boolean;
  /** False when the server's answer to `?q=` is the answer: it searched more
   *  than the label, so narrowing by the label would hide what it found. */
  narrow?: boolean;
  queryParam?: string;
  limit?: number;
  id?: string;
  /**
   * Render one result as something richer than its label.
   *
   * A file reference on its own is not recognisable — "SBX-2026-0004" tells an
   * operator nothing about which of nine open files it is. A row that also
   * carries the client, the title and the air waybill is. `getLabel` still
   * decides what the CLOSED control shows and what the client-side narrowing
   * matches on, so a picker with this stays searchable the same way.
   */
  renderRow?: (row: Row) => React.ReactNode;
  /** Take the choice off again. Pass it where the answer is optional: without it
   *  a wrong pick could be replaced and never removed. */
  onClear?: () => void;
  /** What the surrounding `<Field>` says about it: an error, and where to read it. */
  "aria-invalid"?: React.AriaAttributes["aria-invalid"];
  "aria-describedby"?: string;
}) {
  const reactId = React.useId();
  const baseId = id ?? reactId;
  const listId = `${baseId}-listbox`;

  const [term, setTerm] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  // A failed read is NOT "No matches." (08/12/2026): a refusal or an outage
  // shown as an empty list tells the person the thing they want does not
  // exist. The reason is kept and shown, with a Retry.
  const [failure, setFailure] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [active, setActive] = React.useState(0);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    setFailure(null);
    const h = setTimeout(() => {
      const sep = path.includes("?") ? "&" : "?";
      // No search word, no `q` at all. `?q=&limit=20` on opening asked for
      // "matches for nothing", which list endpoints with `q: min(1)` refuse:
      // the costing picker on Quotation Lines opened empty every time
      // (VALIDATION_ERROR: q, 21 Nov 2026), its 422 swallowed below as "no
      // results". Absent is what every list endpoint reads as "all".
      const word = term.trim();
      const qs = word
        ? `${sep}${queryParam}=${encodeURIComponent(word)}&limit=${limit}`
        : `${sep}limit=${limit}`;
      tenant<Row[]>(`${path}${qs}`)
        .then((d) => {
          if (!live) return;
          const raw = Array.isArray(d) ? d : [];
          const list = filter ? raw.filter(filter) : raw;
          const t = term.trim().toLowerCase();
          // Client-side narrowing safety net for endpoints that ignore ?q=.
          setRows(
            t && narrow
              ? list.filter((r) => getLabel(r).toLowerCase().includes(t))
              : list,
          );
          setActive(0);
        })
        .catch((e: unknown) => {
          if (!live) return;
          setRows(null);
          setFailure(errMsg(e));
        })
        .finally(() => live && setLoading(false));
    }, 250);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [term, open, path, queryParam, limit, getLabel, filter, narrow, attempt]);

  const listRef = useScrollWhenLocked();

  function close(restoreFocus = true) {
    setOpen(false);
    setTerm("");
    // Focus restoration: the input unmounts when the popup closes, so without
    // this the user is dropped back to <body> (the same WCAG 2.4.3 failure the
    // Modal has — see PR2).
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function pick(row: Row) {
    onSelect(row);
    close();
  }

  function commitFreeText() {
    const t = term.trim();
    if (allowFreeText && onFreeText && t) {
      onFreeText(t);
      close();
    }
  }

  const showCreate =
    !!onCreate &&
    !!term.trim() &&
    rows !== null &&
    rows.length === 0 &&
    !loading;

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const n = rows?.length ?? 0;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!n) return;
      e.preventDefault();
      setActive((i) => (((i + (e.key === "ArrowDown" ? 1 : -1)) % n) + n) % n);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const row = rows?.[active];
      if (row) pick(row);
      else commitFreeText();
      return;
    }
    // The popover layer normally closes the list first (onEscapeKeyDown below)
    // and marks the event handled; this covers the case where it did not.
    if (e.key === "Escape" && !e.nativeEvent.defaultPrevented) {
      e.preventDefault();
      close();
    }
  }

  // An empty list whose way out is typing a name has to say so: the button that
  // adds one appears only once there is a name to add.
  const nothing = onCreate && !term.trim() ? tr("Nothing here yet. Type a name to add it.") : noMatch || tr("No matches.");

  /** Announced to screen readers as results arrive. */
  const status = loading
    ? tr("Searching…")
    : failure
      ? tr("Couldn't load the choices.")
      : rows === null
      ? ""
      : rows.length === 0
        ? nothing
        : rows.length === 1
          ? tr("1 result.")
          : tv("{{n}} results.", { n: rows.length });

  return (
    <RadixPopover.Root
      open={open}
      // Outside press or focus: the list closes and the field keeps its term,
      // as the inline list always did. Escape goes through close() below.
      onOpenChange={(next) => {
        if (!next) setOpen(false);
      }}
    >
      <PopoverAnchor asChild>
        <div ref={boxRef} className="relative">
          {!open ? (
            <div className="flex items-center gap-1">
              <button
                ref={triggerRef}
                type="button"
                id={baseId}
                disabled={disabled}
                aria-label={label}
                data-invalid={invalid}
                aria-describedby={describedBy}
                onClick={() => {
                  setOpen(true);
                  setRows(null);
                }}
                className="flex min-w-0 flex-1 items-center min-h-10 justify-between gap-2 rounded-[10px] border border-input bg-background px-3 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className={cn("min-w-0 truncate", value ? "text-foreground" : "text-muted-foreground")}>
                  {value || placeholder || tr("Search…")}
                </span>
                <span aria-hidden className="text-muted-foreground">
                  ▾
                </span>
              </button>
              {value && onClear && !disabled ? <ClearButton label={label} onClear={onClear} /> : null}
            </div>
          ) : (
            <input
              /*
               * Focus management, not an unsolicited focus grab. Opening the combobox
               * REPLACES the trigger <button> with this input, so the element the
               * user was focused on ceases to exist — without this, focus falls to
               * <body> and a keyboard user is dumped at the top of the page. The APG
               * combobox pattern requires focus to be on the input while it is open.
               */
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              id={baseId}
              role="combobox"
              aria-label={label}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-activedescendant={
                rows?.[active] ? `${baseId}-opt-${active}` : undefined
              }
              value={term}
              placeholder={placeholder || tr("Type to search…")}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={onKeyDown}
              className="min-h-10 w-full rounded-[10px] border border-input bg-background px-3 py-2 text-sm"
            />
          )}
          {/* Kept beside the input rather than in the portaled panel, so the
              live region exists before the results it announces. */}
          <p role="status" aria-live="polite" className="sr-only">
            {open ? status : ""}
          </p>
        </div>
      </PopoverAnchor>

      <RadixPopover.Portal>
        <RadixPopover.Content
          ref={listRef}
          // The listbox inside is the combobox's popup. Radix's default
          // role="dialog" on this wrapper would announce a second, unnamed
          // dialog around it (and inside a Dialog, a dialog in a dialog).
          role="presentation"
          align="start"
          side="bottom"
          sideOffset={4}
          collisionPadding={12}
          /*
           * Radix moves focus into the panel on open. For a combobox the caret
           * must stay in the input so the user can keep typing while the list
           * updates beneath it, so both focus defaults are prevented.
           */
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          // The field is part of this control. Without this a press on it
          // reads as "outside" and closes the list it was meant to keep open.
          onInteractOutside={(e) => {
            const target = e.target as Node | null;
            if (target && boxRef.current?.contains(target)) e.preventDefault();
          }}
          // First Escape closes only the list (Radix marks it handled, so a
          // surrounding Dialog stays open); the next one reaches the Dialog.
          onEscapeKeyDown={() => close()}
          className={cn(
            "z-50 w-[var(--radix-popover-trigger-width)] overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg",
            // Never taller than the room Radix found on the side it chose.
            "max-h-[min(16rem,var(--radix-popover-content-available-height))]",
          )}
        >
          {loading && (
            <p className="px-3 py-2 text-sm text-muted-foreground">
              {tr("Searching…")}
            </p>
          )}

          <ul
            id={listId}
            role="listbox"
            aria-label={label ? tv("{{label}} results", { label }) : tr("Results")}
            className="m-0 list-none p-0"
          >
            {!loading &&
              rows?.map((r, i) => (
                <li key={getKey(r)} role="none">
                  <button
                    type="button"
                    id={`${baseId}-opt-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseEnter={() => setActive(i)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(r);
                    }}
                    className={cn(
                      "block w-full rounded-md px-3 py-2 text-left text-sm",
                      i === active ? "bg-muted" : "hover:bg-muted",
                    )}
                  >
                    {renderRow ? renderRow(r) : getLabel(r)}
                  </button>
                </li>
              ))}
          </ul>

          {!loading && failure && (
            <div className="px-3 py-2">
              <p className="text-sm text-foreground">{tr("Couldn't load the choices.")}</p>
              <p className="micro text-muted-foreground">{failure}</p>
              <Button
                variant="outline"
                className="mt-2"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setAttempt((n) => n + 1)}
              >
                {tr("Retry")}
              </Button>
            </div>
          )}

          {!loading &&
            rows &&
            rows.length === 0 &&
            !showCreate &&
            !allowFreeText && (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                {nothing}
              </p>
            )}
          {allowFreeText && term.trim() && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                commitFreeText();
              }}
              className="block w-full rounded-md px-3 py-2 text-left text-sm text-foreground hover:bg-muted"
            >
              {tv("Use “{{text}}”", { text: term.trim() })}
            </button>
          )}
          {showCreate && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onCreate?.(term.trim());
                close(false);
              }}
              // --primary-ink, not --primary: this is a text label (F13).
              className="block w-full rounded-md px-3 py-2 text-left text-sm font-medium text-primary-ink hover:bg-primary/10"
            >
              ＋{" "}
              {createLabel ? createLabel(term.trim()) : tv("Add “{{text}}”", { text: term.trim() })}
            </button>
          )}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
