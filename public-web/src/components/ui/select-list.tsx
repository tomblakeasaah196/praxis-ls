/**
 * The list a `<Select>` opens (select.tsx, which says why there is one). Mounted
 * only while open, so a closed select is one button. Fetched just after the page is
 * painted: a form is complete without it until somebody opens a list.
 *
 * This is a COPY of `platform-console/src/components/ui/select-list.tsx`: change both.
 */
import * as React from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { CheckIcon, SearchIcon } from "./icons";
import type { SelectOption } from "./select";
import "./select-list.css";

/** A list longer than this gets a search box. Ten rows fit without scrolling. */
export const SEARCH_OVER = 10;

/** How long a pause ends a word typed on a list that has no search box. */
const TYPE_AHEAD_MS = 700;

/** Between the field and its list, and between the list and the window's edge. */
const GAP = 4;
const EDGE = 12;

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
  return labelled || el.getAttribute("aria-label") || Array.from(el.labels ?? []).map(read).join(" ").trim();
}

/** The nearest option that can be chosen, from `from` in direction `step`. */
function nextEnabled(list: SelectOption[], from: number, step: 1 | -1): number {
  for (let i = from; i >= 0 && i < list.length; i += step) if (!list[i].disabled) return i;
  return -1;
}

/** Consecutive options under the same heading. */
function runs(list: SelectOption[]): { group?: string; from: number; items: SelectOption[] }[] {
  const out: { group?: string; from: number; items: SelectOption[] }[] = [];
  list.forEach((o, i) => {
    const last = out[out.length - 1];
    if (last && last.group === o.group) last.items.push(o);
    else out.push({ group: o.group, from: i, items: [o] });
  });
  return out;
}

/** Close on the phone's Back, as the system's own picker did, instead of leaving the screen. */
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

/**
 * Hang the list from its field and keep it there while anything scrolls, the
 * window changes size or a phone's keyboard opens (the visual viewport is what is
 * left above it). Written to the element itself: this runs on every scroll.
 */
function useAttached(popRef: React.RefObject<HTMLDivElement>, triggerRef: React.RefObject<HTMLButtonElement>) {
  React.useLayoutEffect(() => {
    const put = (e?: Event) => {
      const pop = popRef.current;
      const at = triggerRef.current?.getBoundingClientRect();
      if (!pop || !at || (e?.target instanceof Node && pop.contains(e.target))) return;
      const seen = window.visualViewport;
      const page = document.documentElement;
      const top = (seen?.offsetTop ?? 0) + EDGE;
      const bottom = (seen?.offsetTop ?? 0) + (seen?.height ?? page.clientHeight) - EDGE;
      const right = page.clientWidth - EDGE;
      pop.style.minWidth = `${Math.min(at.width, right - EDGE)}px`;
      pop.style.maxHeight = "";
      const height = pop.offsetHeight;
      const below = bottom - at.bottom - GAP;
      const above = at.top - GAP - top;
      const up = below < height && above > below;
      pop.style.maxHeight = `${Math.max(0, Math.min(height, up ? above : below))}px`;
      pop.style.left = `${Math.max(EDGE, Math.min(at.left, right - pop.offsetWidth))}px`;
      pop.style.top = up ? "auto" : `${at.bottom + GAP}px`;
      pop.style.bottom = up ? `${page.clientHeight - at.top + GAP}px` : "auto";
    };
    put();
    const seen = window.visualViewport;
    window.addEventListener("resize", put);
    window.addEventListener("scroll", put, true);
    seen?.addEventListener("resize", put);
    seen?.addEventListener("scroll", put);
    return () => {
      window.removeEventListener("resize", put);
      window.removeEventListener("scroll", put, true);
      seen?.removeEventListener("resize", put);
      seen?.removeEventListener("scroll", put);
    };
  }, [popRef, triggerRef]);
}

export function SelectList({
  entries,
  current,
  listId,
  fallbackName,
  typed,
  triggerRef,
  onChoose,
  onClose,
}: {
  entries: SelectOption[];
  current: string | null;
  listId: string;
  fallbackName?: string;
  typed: string;
  triggerRef: React.RefObject<HTMLButtonElement>;
  onChoose: (value: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [touch] = React.useState(() => !!window.matchMedia?.("(pointer: coarse)").matches);
  const [title] = React.useState(() => nameOf(triggerRef.current) || fallbackName);
  const searchable = entries.length > SEARCH_OVER;
  const [term, setTerm] = React.useState(searchable ? typed : "");
  const matching = (search: string) => {
    const words = fold(search).split(/\s+/).filter(Boolean);
    if (!words.length) return entries;
    return entries.filter((o) => {
      const hay = fold(`${o.label} ${o.hint ?? ""} ${o.group ?? ""}`);
      return words.every((w) => hay.includes(w));
    });
  };
  const shown = matching(term);

  /** Where the highlight starts: on what is chosen, or the first match of a search. */
  const startAt = (list: SelectOption[], search: string) => {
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
      if (!shown[i].disabled && fold(shown[i].label).startsWith(find)) return i;
    }
    return from;
  }

  const popRef = React.useRef<HTMLDivElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  useAttached(popRef, triggerRef);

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

  // Not the search box under a finger: the phone's keyboard would cover the list
  // before it has been read.
  React.useEffect(() => {
    (touch ? listRef.current : (searchRef.current ?? listRef.current))?.focus({ preventScroll: true });
  }, [touch]);

  /** Close by way of the field, so it has the focus and hears its own blur. */
  const leave = () => {
    triggerRef.current?.focus({ preventScroll: true });
    onClose();
  };
  const leaveRef = React.useRef(leave);
  leaveRef.current = leave;
  useCloseOnBack(touch, leave);

  // A press elsewhere closes the list. Under a finger the shield below catches it
  // instead, so that the press does nothing else.
  React.useEffect(() => {
    const press = (e: Event) => {
      const on = e.target as Node;
      if (!popRef.current?.contains(on) && !triggerRef.current?.contains(on)) leaveRef.current();
    };
    if (touch) return undefined;
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, [touch, triggerRef]);

  const optionId = (i: number) => `${listId}-${i}`;
  const activeId = shown[active] ? optionId(active) : undefined;

  function choose(o: SelectOption) {
    if (o.disabled) return;
    // Before the screen hears of it: if it moves the focus on, that stands.
    triggerRef.current?.focus({ preventScroll: true });
    onChoose(o.value);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    // Tab goes on to a window's own focus trap, which reads the field it left from.
    if (e.key === "Tab") return leave();
    // Everything else stops here: Escape would close the window behind as well.
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return undefined;
    const typing = e.target === searchRef.current;
    const move = (from: number, step: 1 | -1) => {
      e.preventDefault();
      const i = nextEnabled(shown, Math.min(Math.max(from, 0), shown.length - 1), step);
      if (i >= 0) setActive(i);
    };
    if (e.key === "Escape") leave();
    else if (e.key === "ArrowDown") move(active + 1, 1);
    else if (e.key === "ArrowUp" && e.altKey) leave();
    else if (e.key === "ArrowUp") move(active - 1, -1);
    else if (e.key === "PageDown") move(active + SEARCH_OVER, -1);
    else if (e.key === "PageUp") move(active - SEARCH_OVER, 1);
    else if (e.key === "Home" && !typing) move(0, 1);
    else if (e.key === "End" && !typing) move(shown.length - 1, -1);
    else if (e.key === "Enter" || (e.key === " " && !typing)) {
      e.preventDefault();
      if (shown[active]) choose(shown[active]);
    } else if (e.key.length === 1 && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (searchable) searchRef.current?.focus();
      else setActive(matchTyped(e.key, active));
    }
    return undefined;
  }

  const row = (o: SelectOption, i: number) => (
    <button
      key={`${o.value}-${i}`}
      id={optionId(i)}
      type="button"
      role="option"
      tabIndex={-1}
      data-index={i}
      data-value={o.value}
      data-active={i === active || undefined}
      aria-selected={o.value === current}
      aria-disabled={o.disabled || undefined}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse" && i !== active && !o.disabled) setActive(i);
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => choose(o)}
      className="select-option"
    >
      <span className="select-option-words">
        <span>{o.label}</span>
        {o.hint && <span className="select-hint">{o.hint}</span>}
      </span>
      {o.value === current && <CheckIcon size={18} className="select-check" />}
    </button>
  );

  return createPortal(
    // A portal's events still climb the React tree: without this the row or the
    // window around the field would act on every press in the list.
    <div role="presentation" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
      {touch && <div className="select-shield" aria-hidden="true" onClick={leave} />}
      <div
        ref={popRef}
        role="presentation"
        onKeyDown={onKeyDown}
        className={`select-pop${searchable ? " is-long" : ""}${touch ? " is-touch" : ""}`}
      >
        {searchable && (
          <div className="select-search">
            <SearchIcon size={18} />
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              aria-label={t("common.select.search")}
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={activeId}
              autoComplete="off"
              enterKeyHint="done"
              placeholder={t("common.select.search")}
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setActive(startAt(matching(e.target.value), e.target.value));
              }}
            />
          </div>
        )}
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label={title}
          aria-activedescendant={activeId}
          // A finger on the results is done typing: give the list the keyboard's room.
          onTouchMove={() => searchRef.current?.blur()}
          className="select-list"
        >
          {runs(shown).map((run) =>
            run.group ? (
              <div key={`${run.group}-${run.from}`} role="group" aria-label={run.group}>
                <div aria-hidden="true" className="select-group">{run.group}</div>
                {run.items.map((o, i) => row(o, run.from + i))}
              </div>
            ) : (
              run.items.map((o, i) => row(o, run.from + i))
            ),
          )}
        </div>
        {shown.length === 0 && <p className="select-none-found">{t("common.select.none")}</p>}
        <p role="status" className="sr-only">
          {!term.trim() ? "" : shown.length ? t("common.select.found", { n: shown.length }) : t("common.select.none")}
        </p>
      </div>
    </div>,
    document.body,
  );
}
