/**
 * Select: choose one option from a list the screen already has.
 *
 * NEVER A NATIVE <select>. This file used to say the opposite, and gave a
 * reason: the native control "opens the OS picker, which is genuinely better
 * than any custom widget". In a white-label product it is not. The list of a
 * native select belongs to Android, iOS or the browser: a tenant's form opened
 * a black system panel in another typeface, with a blue radio button, over
 * their own colours (24/12/2026). It is not only a phone problem either. On a
 * computer the closed box was ours and the open list was still the browser's.
 * `praxis/no-native-select` keeps it from coming back.
 *
 * WHAT IT IS INSTEAD. One trigger that looks like every other field, and a list
 * drawn from the tenant's tokens:
 *
 *   the list        a dropdown attached to the field, on a phone as on a computer
 *                   (Radix Popover: portaled, so no dialog clips it, and flipped
 *                   upward when there is no room below)
 *   under a finger  the same list with rows tall enough for a thumb, and the
 *                   page behind held still until it closes. Back closes it
 *   a long list     over SEARCH_OVER options, a search box above it. It ignores
 *                   accents, so "depot" finds "Dépôt"
 *
 * The phone's version was a bottom sheet first, and the owner chose the dropdown
 * over it (24/12/2026): the list stays beside the field it belongs to.
 *
 * TWO WAYS TO GIVE IT OPTIONS, one component. `<option>` / `<optgroup>`
 * children, which every screen written against a native select already has, or
 * an `options` array when a choice shows more than words (a status pill, a
 * second line). `onChange` receives `{ target: { value } }`; `onValueChange`
 * receives the value itself.
 *
 * A VALUE THAT IS NOT IN THE LIST IS NOT SHOWN AS THE FIRST OPTION. A native
 * select with nothing matching displays its first option while the form holds
 * something else, so "Low" sat on screen over an empty field and could not even
 * be picked (choosing what is already shown fires nothing). Here the list's own
 * blank choice is shown if it has one, else the placeholder.
 *
 * For a list that is long, tenant-scoped or unbounded (clients, operations
 * files, employees) use `<SearchSelect>`, which queries the server. The search
 * box here only narrows what the screen has already loaded.
 *
 * @example  // the common case
 * <Field label="Currency" required>
 *   <Select value={ccy} onChange={(e) => setCcy(e.target.value)}>
 *     <option value="XAF">XAF</option>
 *     <option value="EUR">EUR</option>
 *   </Select>
 * </Field>
 *
 * @example  // rich options
 * <Field label="Status">
 *   <Select
 *     value={status}
 *     onValueChange={setStatus}
 *     placeholder="Any status"
 *     options={[
 *       { value: "OPEN", label: <Pill tone="blue">Open</Pill>, text: "Open" },
 *       { value: "WON", label: <Pill tone="ok">Won</Pill>, text: "Won" },
 *     ]}
 *   />
 * </Field>
 *
 * BEST PRACTICE. Render it inside a `<Field>`: that supplies the accessible
 * name, for the field and for its open list. Outside one, pass `aria-label`. In a test, `choose(control, "Won")` from `@/test/choose` picks
 * an option the way a person does.
 */
import * as React from "react";
import * as RadixPopover from "@radix-ui/react-popover";
import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";
import { fromNotice } from "@/lib/overlay";
import { useIsTouch } from "@/lib/use-media-query";
import { useScrollWhenLocked } from "@/lib/use-scroll-when-locked";
import { CheckIcon, ChevronIcon, SearchIcon } from "@/components/ui/icons";
import { useOnTop } from "@/components/ui/on-top";

/** A list longer than this gets a search box. Ten rows fit without scrolling. */
export const SEARCH_OVER = 10;

/** How long a pause ends a word typed on a list that has no search box. */
const TYPE_AHEAD_MS = 700;

export type SelectOption = {
  value: string;
  label: React.ReactNode;
  /** The option in plain words, for search, type-ahead and screen readers, when
   *  `label` is not a string. */
  text?: string;
  /** More words the search box finds it by, never shown. On an `<option>`
   *  child, write it as `data-keywords`. */
  keywords?: string;
  disabled?: boolean;
  /** Secondary line under the label, shown only in the open list, so a one-line
   *  field does not become two when the option is chosen. */
  hint?: React.ReactNode;
  /** Heading this option sits under. Consecutive options sharing one are drawn
   *  as a labelled group. Order the array by group: this splits on runs, it
   *  does not sort. */
  group?: string;
};

/** What `onChange` is handed: the part of a change event a select has. */
export type SelectChangeEvent = {
  target: { value: string; name: string };
  currentTarget: { value: string; name: string };
};

export type SelectProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "value" | "onChange" | "type" | "role" | "children"
> & {
  /** The chosen option's value. */
  value: string | number | null | undefined;
  onChange?: (event: SelectChangeEvent) => void;
  onValueChange?: (value: string) => void;
  /** Options as data. Leave out to write them as `<option>` children. */
  options?: SelectOption[];
  /** `<option>` and `<optgroup>` elements, in fragments and arrays as needed. */
  children?: React.ReactNode;
  /** Shown while nothing in the list is chosen. */
  placeholder?: string;
  required?: boolean;
};

type Entry = SelectOption & { text: string };

/** The words inside a node, as the DOM's textContent would give them. */
function textOf(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

type OptionElement = React.ReactElement<{
  value?: string | number;
  label?: string;
  disabled?: boolean;
  children?: React.ReactNode;
  "data-keywords"?: string;
}>;

/** `<option>` children, read as data. */
function readOptions(children: React.ReactNode, out: Entry[] = [], group?: string, off = false): Entry[] {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const el = child as OptionElement;
    if (el.type === React.Fragment) {
      readOptions(el.props.children, out, group, off);
    } else if (el.type === "optgroup") {
      readOptions(el.props.children, out, el.props.label, off || !!el.props.disabled);
    } else if (el.type === "option") {
      const text = textOf(el.props.children).replace(/\s+/g, " ").trim();
      const value = el.props.value === undefined ? text : String(el.props.value);
      out.push({ value, label: text, text, keywords: el.props["data-keywords"], group, disabled: off || !!el.props.disabled });
    } else if (import.meta.env.DEV) {
      // Its options would be missing from the list with nothing to say so.
      throw new Error("<Select> reads <option> and <optgroup> children. Call the component that returns them as a function, or pass `options`.");
    }
  });
  return out;
}

const toEntry = (o: SelectOption): Entry => ({ ...o, text: o.text ?? (textOf(o.label) || o.value) });

/** Lower case, without accents. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The control's name as a person reads it: the field's label, without its asterisk. */
function nameOf(el: HTMLButtonElement | null): string {
  if (!el) return "";
  const read = (node: Element | null) => {
    if (!node) return "";
    const copy = node.cloneNode(true) as Element;
    copy.querySelectorAll('[aria-hidden="true"], button').forEach((n) => n.remove());
    return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
  };
  const ids = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
  const labelled = ids.map((id) => read(document.getElementById(id))).filter(Boolean).join(" ");
  const own = labelled || el.getAttribute("aria-label") || Array.from(el.labels ?? []).map(read).join(" ").trim();
  // A `<Field>` holding more than one thing names the group around them.
  const group = own ? null : el.closest('[role="group"][aria-labelledby]')?.getAttribute("aria-labelledby");
  return own || read(document.getElementById(group ?? ""));
}

/** The nearest option that can be chosen, from `from` in direction `step`. */
function nextEnabled(list: Entry[], from: number, step: 1 | -1): number {
  for (let i = from; i >= 0 && i < list.length; i += step) if (!list[i].disabled) return i;
  return -1;
}

/** Consecutive options under the same heading. */
function runs(list: Entry[]): { group?: string; from: number; items: Entry[] }[] {
  const out: { group?: string; from: number; items: Entry[] }[] = [];
  list.forEach((o, i) => {
    const last = out[out.length - 1];
    if (last && last.group === o.group) last.items.push(o);
    else out.push({ group: o.group, from: i, items: [o] });
  });
  return out;
}

export const Select = React.forwardRef<HTMLButtonElement, SelectProps>(function Select(
  {
    value,
    onChange,
    onValueChange,
    options,
    children,
    placeholder,
    name,
    required,
    disabled,
    className,
    onClick,
    onKeyDown,
    onBlur,
    ...rest
  },
  ref,
) {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  React.useImperativeHandle(ref, () => triggerRef.current as HTMLButtonElement);
  const uid = React.useId();
  const listId = `${uid}-list`;
  /** The open list: what it is called, and the letter that opened it, if one did. */
  const [open, setOpen] = React.useState<{ title: string; typed: string } | null>(null);

  const entries = options ? options.map(toEntry) : readOptions(children);
  const current = value === null || value === undefined ? "" : String(value);
  const blank = entries[0]?.value === "" ? entries[0] : undefined;
  const chosen = entries.find((o) => o.value === current) ?? blank;
  const widest = entries.reduce((w, o) => (o.text.length > w.length ? o.text : w), "");

  const show = (typed = "") => setOpen({ title: nameOf(triggerRef.current), typed });

  function choose(next: string) {
    setOpen(null);
    if (next === current) return;
    const target = { value: next, name: name ?? "" };
    onValueChange?.(next);
    onChange?.({ target, currentTarget: target });
  }

  return (
    <>
      <button
        {...rest}
        ref={triggerRef}
        type="button"
        role="combobox"
        name={name}
        value={current}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={!!open}
        aria-controls={open ? listId : undefined}
        aria-required={required || rest["aria-required"] || undefined}
        onClick={(e) => {
          onClick?.(e);
          if (e.defaultPrevented) return;
          if (open) setOpen(null);
          else show();
        }}
        // The list taking the focus is not the reader leaving the field, and a
        // form that checks a field on leaving it would call it empty too soon.
        onBlur={(e) => {
          if (!open) onBlur?.(e);
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented || open || e.ctrlKey || e.metaKey) return;
          const letter = /^[\p{L}\p{N}]$/u.test(e.key) && !e.altKey;
          if (!letter && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          // Handled here, so a screen's own single-key shortcuts do not also run.
          e.preventDefault();
          e.stopPropagation();
          show(letter ? e.key : "");
        }}
        className={cn(
          "flex h-10 w-full touch-manipulation items-center justify-between gap-2 rounded-[10px] border border-input bg-background px-3 py-2 text-left text-[13px] text-foreground",
          "transition-colors focus-visible:border-[color-mix(in_srgb,var(--primary)_50%,transparent)] focus-visible:outline-none",
          "aria-expanded:border-[color-mix(in_srgb,var(--primary)_50%,transparent)]",
          "disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
      >
        {/* `data-widest` keeps an auto-width select as wide as its longest
            option, as a native one is, so choosing never moves the toolbar. It
            is drawn by CSS and has no height: not text a reader or a test meets.
            The words may wrap and are clamped to one line, rather than being
            `truncate`d, so a long option cannot force its column wider. */}
        <span
          data-widest={widest}
          className={cn(
            "min-w-0 flex-1 before:block before:h-0 before:overflow-hidden before:content-[attr(data-widest)]",
            !chosen && "text-muted-foreground",
          )}
        >
          <span className="line-clamp-1 [overflow-wrap:anywhere]">
            {chosen ? chosen.label : (placeholder ?? tr("Select…"))}
          </span>
        </span>
        <ChevronIcon className="shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <SelectList
          entries={entries}
          current={chosen?.value ?? null}
          listId={listId}
          title={open.title || placeholder || tr("Choose")}
          typed={open.typed}
          triggerRef={triggerRef}
          onChoose={choose}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
});

/**
 * Close on the phone's Back, as the system's own picker did. Without it, Back on
 * an open list leaves the screen underneath and takes the half-filled form with
 * it. `CloseWatcher` is Chrome's (every Android browser we meet); a browser
 * without it has no Back button to press.
 */
function useCloseOnBack(active: boolean, onClose: () => void) {
  const latest = React.useRef(onClose);
  latest.current = onClose;
  React.useEffect(() => {
    const Watcher = (window as { CloseWatcher?: new () => { onclose: (() => void) | null; destroy: () => void } }).CloseWatcher;
    if (!active || !Watcher) return undefined;
    const watcher = new Watcher();
    watcher.onclose = () => latest.current();
    return () => watcher.destroy();
  }, [active]);
}

/** The open list. Mounted only while open, so a closed select is one button. */
function SelectList({
  entries,
  current,
  listId,
  title,
  typed,
  triggerRef,
  onChoose,
  onClose,
}: {
  entries: Entry[];
  current: string | null;
  listId: string;
  title: string;
  typed: string;
  triggerRef: React.RefObject<HTMLButtonElement>;
  onChoose: (value: string) => void;
  onClose: () => void;
}) {
  const touch = useIsTouch();
  const searchable = entries.length > SEARCH_OVER;
  const [term, setTerm] = React.useState(searchable ? typed : "");
  const matching = (search: string) => {
    const words = fold(search).split(/\s+/).filter(Boolean);
    if (!words.length) return entries;
    return entries.filter((o) => {
      const hay = fold(`${o.text} ${textOf(o.hint)} ${o.group ?? ""} ${o.keywords ?? ""}`);
      return words.every((w) => hay.includes(w));
    });
  };
  const shown = matching(term);
  const searching = !!term.trim();

  /** Where the highlight starts: on what is chosen, or the first match of a search. */
  const startAt = (list: Entry[], search: string) => {
    const at = search.trim() ? -1 : list.findIndex((o) => o.value === current && !o.disabled);
    return at >= 0 ? at : nextEnabled(list, 0, 1);
  };
  const typeAhead = React.useRef({ text: "", at: 0 });
  const [active, setActive] = React.useState(() => {
    const from = startAt(shown, term);
    if (searchable || !typed) return from;
    const hit = matchTyped(typed, current === null ? -1 : from);
    return hit < 0 ? from : hit;
  });

  /** Jump to the option starting with what was typed; the same letter again moves on. */
  function matchTyped(letter: string, from: number): number {
    const now = Date.now();
    const held = now - typeAhead.current.at < TYPE_AHEAD_MS ? typeAhead.current.text : "";
    const text = held + fold(letter);
    typeAhead.current = { text, at: now };
    const same = [...text].every((c) => c === text[0]);
    const find = same ? text[0] : text;
    const start = same ? from + 1 : Math.max(from, 0);
    for (let n = 0; n < shown.length; n += 1) {
      const i = (start + n) % shown.length;
      if (!shown[i].disabled && fold(shown[i].text).startsWith(find)) return i;
    }
    return from;
  }

  const searchRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const keepScrolling = useScrollWhenLocked();
  const setList = React.useCallback(
    (el: HTMLDivElement | null) => {
      listRef.current = el;
      keepScrolling(el);
    },
    [keepScrolling],
  );

  // Scrolls the list alone. `scrollIntoView` would also move the page behind it.
  React.useLayoutEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!list || !row) return;
    const box = list.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    if (at.top < box.top) list.scrollTop -= box.top - at.top + 4;
    else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom + 4;
  }, [active, term]);

  useCloseOnBack(touch, onClose);

  const optionId = (i: number) => `${listId}-${i}`;
  const activeId = shown[active] ? optionId(active) : undefined;

  function choose(o: Entry) {
    if (o.disabled) return;
    // Before the screen hears of it: if it moves the focus on, that stands.
    // Under a finger the list holds the focus until it has closed.
    if (!touch) triggerRef.current?.focus();
    onChoose(o.value);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    // A portal's events still climb the React tree: without this the row or the
    // form around the field would act on every key pressed in the list.
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    const typing = e.target === searchRef.current;
    const move = (from: number, step: 1 | -1) => {
      e.preventDefault();
      const i = nextEnabled(shown, Math.min(Math.max(from, 0), shown.length - 1), step);
      if (i >= 0) setActive(i);
    };
    if (e.key === "ArrowDown") move(active + 1, 1);
    else if (e.key === "ArrowUp" && e.altKey) onClose();
    else if (e.key === "ArrowUp") move(active - 1, -1);
    else if (e.key === "PageDown") move(active + SEARCH_OVER, -1);
    else if (e.key === "PageUp") move(active - SEARCH_OVER, 1);
    else if (e.key === "Home" && !typing) move(0, 1);
    else if (e.key === "End" && !typing) move(shown.length - 1, -1);
    else if (e.key === "Enter" || (e.key === " " && !typing)) {
      e.preventDefault();
      if (shown[active]) choose(shown[active]);
    } else if (e.key === "Tab") {
      // Back to the field first, so Tab goes to the one after it.
      if (touch) e.preventDefault();
      else triggerRef.current?.focus();
      onClose();
    } else if (e.key.length === 1 && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (searchable) searchRef.current?.focus();
      else setActive(matchTyped(e.key, active));
    }
  }

  const row = (o: Entry, i: number) => (
    <button
      key={`${o.value}-${i}`}
      id={optionId(i)}
      type="button"
      role="option"
      tabIndex={-1}
      data-index={i}
      data-value={o.value}
      aria-selected={o.value === current}
      aria-disabled={o.disabled || undefined}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse" && i !== active && !o.disabled) setActive(i);
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => choose(o)}
      className={cn(
        "flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm text-foreground outline-none",
        touch && "min-h-11",
        i === active && "bg-accent",
        o.value === current && "font-medium",
        o.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
      )}
    >
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {o.label}
        {o.hint && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{o.hint}</span>}
      </span>
      {o.value === current && <CheckIcon className="shrink-0 text-primary-ink" />}
    </button>
  );

  const search = searchable && (
    <div className="flex shrink-0 items-center gap-2 border-b px-3">
      <SearchIcon className="shrink-0 text-muted-foreground" />
      <input
        ref={searchRef}
        type="text"
        role="combobox"
        aria-label={tr("Search")}
        aria-expanded
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        autoComplete="off"
        enterKeyHint="done"
        placeholder={tr("Search…")}
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
          setActive(startAt(matching(e.target.value), e.target.value));
        }}
        // 16px under a finger: anything smaller and iOS zooms in on focus.
        className={cn(
          "w-full min-w-0 bg-transparent text-foreground outline-none placeholder:text-muted-foreground",
          touch ? "h-11 text-base" : "h-10 text-sm",
        )}
      />
    </div>
  );

  const list = (
    <>
      {search}
      <div
        ref={setList}
        id={listId}
        role="listbox"
        tabIndex={-1}
        aria-label={title}
        aria-activedescendant={activeId}
        // A finger on the results is done typing: give the list the keyboard's room.
        onTouchMove={() => searchRef.current?.blur()}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 outline-none"
      >
        {runs(shown).map((run) =>
          run.group ? (
            <div key={`${run.group}-${run.from}`} role="group" aria-label={run.group}>
              <div aria-hidden className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {run.group}
              </div>
              {run.items.map((o, i) => row(o, run.from + i))}
            </div>
          ) : (
            run.items.map((o, i) => row(o, run.from + i))
          ),
        )}
      </div>
      {shown.length === 0 && (
        <p className="shrink-0 px-3 pb-3 text-sm text-muted-foreground">{tr("No matches.")}</p>
      )}
      <p role="status" className="sr-only">
        {!searching ? "" : shown.length === 1 ? tr("1 result.") : shown.length ? tv("{{n}} results.", { n: shown.length }) : tr("No matches.")}
      </p>
    </>
  );

  const onTop = useOnTop();
  return (
    <RadixPopover.Root
      open
      // Under a finger, modal: the page behind stays put while the list is
      // scrolled, and the press that closes the list does nothing else.
      modal={touch}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <RadixPopover.Anchor virtualRef={triggerRef} />
      <RadixPopover.Portal container={onTop}>
        <RadixPopover.Content
          // The listbox inside is the popup. Radix's default role="dialog" would
          // announce an unnamed dialog around it.
          role="presentation"
          align="start"
          sideOffset={4}
          collisionPadding={12}
          onKeyDown={onKeyDown}
          onClick={(e) => e.stopPropagation()}
          onInteractOutside={(e) => {
            // The field is part of this control: its own click closes the list.
            if (fromNotice(e) || (e.target instanceof Node && triggerRef.current?.contains(e.target))) e.preventDefault();
            // Pressing elsewhere leaves by way of the field, so it hears its own blur.
            else if (!touch && [listRef.current, searchRef.current].includes(document.activeElement as HTMLInputElement)) {
              triggerRef.current?.focus({ preventScroll: true });
            }
          }}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            // Not the search box under a finger: the phone's keyboard would cover
            // the list before it has been read.
            (touch ? listRef.current : (searchRef.current ?? listRef.current))?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            // Back to the field, unless something else has taken the focus since.
            const trigger = triggerRef.current;
            const now = document.activeElement;
            if (trigger?.isConnected && (!now || now.contains(trigger))) trigger.focus({ preventScroll: true });
          }}
          className={cn(
            "z-50 flex animate-fade-in flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-[var(--shadow-l)] outline-none",
            // One size while searching: results narrowing must not move the box
            // being typed in.
            searchable
              ? "h-[min(22rem,var(--radix-popover-content-available-height))] w-[max(var(--radix-popover-trigger-width),18rem)]"
              : "max-h-[min(26rem,var(--radix-popover-content-available-height))] w-max min-w-[var(--radix-popover-trigger-width)]",
            "max-w-[min(max(28rem,var(--radix-popover-trigger-width)),var(--radix-popover-content-available-width))]",
          )}
        >
          {list}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
