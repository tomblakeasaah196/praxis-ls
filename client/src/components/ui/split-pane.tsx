/**
 * SplitPane — a resizable master-detail layout (Phase 5, audit F9).
 *
 * WHY. The four 360 screens (client, dossier, employee, location) all use
 * `lg:grid-cols-[260px_1fr]`: a fixed 260px index against a fluid detail. That
 * number was chosen once, for one viewport, and it is wrong in both directions —
 * too narrow for a list of French company names at 1280px, and absurd at 2560px
 * where the detail pane has room to spare and the index still truncates every
 * entry. A fixed pane on a screen whose whole job is comparison is the
 * "stretched mobile view" F2 opens with, one component down.
 *
 * IT IS A REAL SEPARATOR, NOT A DRAGGABLE DIV. `role="separator"` with
 * `aria-valuenow` / `aria-valuemin` / `aria-valuemax` and `aria-controls` is the
 * WAI-ARIA Window Splitter pattern: arrow keys move it in 16px steps, Home and
 * End take it to its limits, Enter collapses and restores. That matters because
 * a drag handle is the most common mouse-only-by-construction control on the
 * web — this app already shipped two (the FAB, the sales kanban) and both had to
 * be fixed after the fact. Building the third one operable was cheaper than
 * fixing it would have been.
 *
 * IT ONLY SPLITS ON DESKTOP. Below `lg` the separator is not rendered —
 * dragging a divider is not a phone gesture, and 260px of a 360px viewport is
 * not a layout. `lg` is where the existing grids already switched, so no screen
 * changes behaviour at a width it did not already change at.
 *
 * BELOW `lg`, PASS `onClose` AND THE RECORD OPENS IN A SHEET. Without it the
 * panes stack, which put the open record underneath the WHOLE list: tap a
 * client, then scroll past every other client to read it. With it, the list is
 * the page and the record is a full-screen `<RecordSheet>` over it, with a ✕
 * top right and Back to close it, landing exactly where the reader left the
 * list. `onClose` is how the sheet deselects, so it is also what makes the
 * sheet possible — which is why it is the opt-in. Pair it with a screen that
 * does NOT open its first row by itself on a phone (`isDesktopNow()`), or the
 * sheet covers the list the moment the page loads.
 *
 * @example
 * <SplitPane storageKey="master.clients" label="Client list width"
 *            activeKind={tr("Client")} active={!!selected}
 *            onClose={() => setSelId(null)} sheetTitle={selected?.name}>
 *   <ClientIndex … />
 *   <ClientDetail … />
 * </SplitPane>
 *
 * IT SAYS WHAT IS OPEN. `activeKind` bonds the two panes: the detail side grows
 * the same 3px accent rail that `<IndexRow>` draws on the selected row, plus an
 * eyebrow naming the KIND of record it holds. Before this, a split screen gave
 * the reader nothing — the open row was a 10% tint (invisible in the dark
 * theme) and the pane looked like an ordinary page that happened to sit on the
 * right. Two rails of one colour and one width read as ONE object, which is
 * what makes "this row opened that pane" legible at a glance rather than by
 * deduction.
 *
 * The eyebrow names the KIND and not the record. The record's own name is the
 * `<h1>` immediately below it, and printing it twice, 8px apart, is the
 * duplication `<Record360Header>` documents itself as avoiding. Pass
 * `activeKind` already translated — `tr("Service type")`, not "Service type".
 *
 * ON A DESKTOP NOTHING MOVES BUT THE RECORD. The page used to scroll as one, so
 * reading down a long 360 took the list away, and with it the row saying which
 * record was open. Both halves are now held at the height the screen has left
 * under the title: the title, its buttons and the list stay, and the record
 * scrolls in its own half. The list is a card of its own (`<IndexPane>` and
 * `<IndexList>` fill it), and another record starts at its top. Where the title
 * and filters leave too little room under them, they scroll away and the halves
 * take the whole screen: the list is never the thing that is lost. A screen that
 * gives its panes a height and a scroll of their own passes `ownHeight` (the
 * inbox).
 *
 * BEST PRACTICE. Give every instance its own `storageKey` — the right width for
 * a column of vehicle plates is not the right width for one of client names.
 * Set `min` at the point the index stops being READABLE, not merely visible.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";
import { useIsDesktop } from "@/lib/use-media-query";
import { RecordSheet } from "@/components/ui/record-sheet";
import { PinnedRecordContext } from "@/components/ui/pinned-record";
import { scrollParent } from "@/lib/scroll-parent";

const PREFIX = "praxis.split.";
const STEP = 16;

function read(key: string, fallback: number): number {
  try {
    const v = Number(localStorage.getItem(PREFIX + key));
    return Number.isFinite(v) && v > 0 ? v : fallback;
  } catch {
    return fallback;
  }
}

/** Under this there is no room for a list worth reading beside a record worth
 *  reading. */
const MIN_LOCKED = 280;

/**
 * How tall the two halves are: from the top of `ref` to the bottom of the
 * screen's content. Short of `MIN_LOCKED`, the whole of what the screen shows,
 * so the page scrolls by the height of the title and stops with both halves in
 * full view. Null (one long page) only where even that is too short. Measured, because what stands above the
 * panes differs by screen and changes on it: a title, filters, a warning that
 * appears. So everything between the panes and what scrolls is watched.
 */
function useLockedHeight(ref: React.RefObject<HTMLElement>, enabled: boolean) {
  const [height, setHeight] = React.useState<number | null>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    const box = enabled && el ? scrollParent(el) : null;
    if (!el || !box) {
      setHeight(null);
      return;
    }
    const read = () => {
      const top =
        el.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientTop + box.scrollTop;
      const pad = getComputedStyle(box);
      const end = parseFloat(pad.paddingBottom) || 0;
      const under = Math.floor(box.clientHeight - end - top);
      const whole = Math.floor(box.clientHeight - end - (parseFloat(pad.paddingTop) || 0));
      const room = under >= MIN_LOCKED ? under : whole;
      setHeight(room >= MIN_LOCKED ? room : null);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    for (let p = el.parentElement; p; p = p.parentElement) {
      ro.observe(p);
      if (p === box) break;
    }
    return () => ro.disconnect();
  }, [ref, enabled]);
  return enabled ? height : null;
}

export function SplitPane({
  children,
  storageKey,
  label,
  defaultSize = 280,
  min = 200,
  max = 560,
  activeKind,
  active,
  onClose,
  sheetTitle,
  selectionInUrl = false,
  recordKey,
  ownHeight = false,
  className,
}: {
  /** Exactly two: the index pane, then the detail pane. */
  children: [React.ReactNode, React.ReactNode];
  /** Per-screen. Two screens should not share a width. */
  storageKey: string;
  /** What the separator resizes, e.g. "Client list width". */
  label: string;
  defaultSize?: number;
  min?: number;
  max?: number;
  /**
   * What KIND of record the detail pane holds, e.g. "Service type". Setting it
   * turns on the bond — the accent rail and the eyebrow — and reserves the
   * rail's gutter. Pass it statically; `active` is what toggles the marking, so
   * the pane does not shift sideways the moment a record opens.
   */
  activeKind?: string;
  /** Is a record actually open? Usually `!!selected`. */
  active?: boolean;
  /**
   * Close the open record — usually `() => setSelId(null)`, or
   * `useRecordParam`'s `close`. Below `lg` this is what turns the detail pane
   * into a full-screen sheet over the list (see the header). Desktop ignores it.
   */
  onClose?: () => void;
  /** The open record's name, for the phone sheet's header. Falls back to
   *  `activeKind`. */
  sheetTitle?: string | null;
  /**
   * The selection is a URL parameter (`useRecordParam`'s `?focus=`), so opening
   * a record is already a step Back can undo. Otherwise the sheet adds that
   * step itself. See `RecordSheet.ownsHistory`.
   */
  selectionInUrl?: boolean;
  /** The open record's id. When it changes, the record's half starts at its top
   *  again: the next client is not opened halfway down. */
  recordKey?: string | null;
  /** The screen gives the panes their height and scrolls inside them itself. */
  ownHeight?: boolean;
  className?: string;
}) {
  const isDesktop = useIsDesktop();
  const [size, setSize] = React.useState(() => read(storageKey, defaultSize));
  /** The width to restore to. Non-null means the index pane is collapsed. */
  const [collapsedFrom, setCollapsedFrom] = React.useState<number | null>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const paneId = React.useId();
  const collapsed = collapsedFrom !== null;
  const detailRef = React.useRef<HTMLDivElement>(null);
  const lockedHeight = useLockedHeight(rootRef, isDesktop && !ownHeight);
  const locked = lockedHeight !== null;

  React.useLayoutEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }, [recordKey]);

  const clamp = React.useCallback(
    (n: number) => Math.min(max, Math.max(min, n)),
    [min, max],
  );

  const commit = React.useCallback(
    (n: number) => {
      const next = clamp(n);
      setSize(next);
      try {
        localStorage.setItem(PREFIX + storageKey, String(next));
      } catch {
        /* preference still applies for this session */
      }
    },
    [clamp, storageKey],
  );

  const toggleCollapse = React.useCallback(() => {
    setCollapsedFrom((from) => {
      if (from === null) return size;
      setSize(from);
      return null;
    });
  }, [size]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Primary button only: a right-click landing on the separator should open a
    // context menu, not begin a resize the user cannot see themselves starting.
    if (e.button !== 0) return;
    e.preventDefault();
    const left = rootRef.current?.getBoundingClientRect().left ?? 0;
    setCollapsedFrom(null);
    const move = (ev: PointerEvent) => setSize(clamp(ev.clientX - left));
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      commit(ev.clientX - left);
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
    };
    // Set on <body> for the duration of the drag: without it the cursor flickers
    // back to a text caret every time the pointer crosses a text node.
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const to: Record<string, number> = {
      ArrowLeft: size - STEP,
      ArrowRight: size + STEP,
      Home: min,
      End: max,
    };
    if (e.key in to) {
      e.preventDefault();
      setCollapsedFrom(null);
      commit(to[e.key]);
    } else if (e.key === "Enter") {
      e.preventDefault();
      toggleCollapse();
    }
  };

  // Whose tabs they are, once the record's own heading has scrolled away.
  const pinnedRecord = React.useMemo(
    () => (active && sheetTitle ? { kind: activeKind, name: sheetTitle } : null),
    [active, activeKind, sheetTitle],
  );

  // The phone's layout: the list IS the page, the record is a sheet over it.
  // Decided in JavaScript, not with `lg:hidden` — the sheet is a portal, and a
  // CSS wrapper hides nothing that renders into <body> (FRONTEND_GUIDE §3.11).
  if (!isDesktop && onClose) {
    return (
      <div className={className}>
        {children[0]}
        <RecordSheet
          open={!!active}
          onClose={onClose}
          eyebrow={activeKind}
          title={sheetTitle || activeKind || tr("Details")}
          ownsHistory={!selectionInUrl}
        >
          {children[1]}
        </RecordSheet>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      data-locked={locked}
      // One tree, two layouts. Below lg this is a single-column grid and the
      // panes stack; at lg the three-column template takes over. The width is a
      // live number, so it arrives as a custom property — a Tailwind arbitrary
      // value cannot hold one.
      style={
        {
          "--split-w": `${collapsed ? 0 : size}px`,
          height: lockedHeight ?? undefined,
        } as React.CSSProperties
      }
      className={cn(
        "group/split grid gap-5 lg:grid-cols-[var(--split-w)_auto_minmax(0,1fr)] lg:gap-0",
        locked && "grid-rows-[minmax(0,1fr)]",
        className,
      )}
    >
      {/* overflow-hidden so a collapsed 0px pane clips rather than spilling its
          content across the detail.

          `min-h-0` is what lets a caller that constrains this grid's HEIGHT get
          a pane that scrolls itself. A grid item's default `min-height: auto`
          refuses to shrink below its content, so an index pane holding a long
          list would push the overflow back up to the page however many
          `overflow-y-auto`s were set below it. It changes nothing for a caller
          whose grid is auto-height: the row sizes to its content either way. */}
      <div
        id={`${paneId}-pane`}
        className={cn(
          "min-w-0 min-h-0 overflow-hidden",
          // A panel of its own. Not while collapsed: its border and padding
          // would still draw a sliver in a column that is 0px wide.
          !ownHeight && !collapsed && "lg:rounded-xl lg:border lg:bg-card lg:p-3",
        )}
      >
        {children[0]}
      </div>

      {/*
        jsx-a11y classifies `separator` as non-interactive and therefore objects
        to the handlers. It is wrong for this case, and the ARIA spec is explicit
        about why: a separator is non-interactive UNLESS it is focusable, and a
        FOCUSABLE separator is the Window Splitter — a widget with a value, a
        range and arrow-key semantics. All of that is present here. The rule has
        no way to see `tabIndex={0}` and reclassify, so this is disabled with the
        reason rather than the pattern being bent to satisfy it.
      */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-controls={`${paneId}-pane`}
        aria-valuenow={collapsed ? 0 : size}
        aria-valuemin={0}
        aria-valuemax={max}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        onDoubleClick={toggleCollapse}
        title={tv("{{label}}: drag, or use the arrow keys", { label })}
        className={cn(
          "hidden lg:block",
          // A 9px hit strip around a 1px rule: the line stays hairline, the
          // target is wide enough to grab in the axis that matters.
          "group relative mx-2 w-[9px] shrink-0 cursor-col-resize",
          "before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-border before:transition-colors",
          "hover:before:bg-[rgb(var(--brand-blue))]",
          "focus-visible:outline-none focus-visible:before:w-0.5 focus-visible:before:bg-[rgb(var(--brand-blue))]",
        )}
      />

      <div
        className={cn(
          // `min-h-0` for the same reason the index pane carries it, above.
          "relative min-w-0 min-h-0",
          // The pane's half of the bond — the same 3px accent rail `<IndexRow>`
          // draws on the open row. It fades downward rather than running the
          // full height at full strength: the rail's job is to anchor the TOP of
          // the pane to the row, and a 2000px stripe of the tenant's accent down
          // a long dossier is livery, not a marker.
          //
          // Two stops, not three. A `via-primary/30` midpoint compiles to
          // NOTHING: `primary` is declared `var(--primary)` in the Tailwind
          // config, an opaque colour with no `<alpha-value>` slot, so every
          // slash-opacity utility on it is silently dropped. That is the same
          // mechanism that made the old selected row invisible — see
          // index-row.tsx.
          activeKind &&
            active &&
            "before:absolute before:inset-y-0 before:left-0 before:hidden before:w-[3px] before:rounded-full before:bg-gradient-to-b before:from-primary before:to-transparent before:content-[''] lg:before:block",
        )}
      >
        {/* What scrolls is INSIDE the rail, so the rail stays while the record
            moves. It reaches into the page's own right and bottom padding
            (app-shell.tsx: `md:p-6 2xl:px-8`), so the scrollbar is at the edge
            of the screen and rows run off its bottom, not into a blank band. */}
        <div
          ref={detailRef}
          data-split-detail
          className={cn(
            // The gutter is reserved by `activeKind`, not by `active`: a pane
            // that gained 16px of padding at the moment a record opened would
            // shove its own content sideways on every selection.
            activeKind && "lg:pl-4",
            // The screen scrolls inside its own panes, so their `h-full` needs a
            // height here too. Without it a long email could not be scrolled to
            // its end (24 Dec 2026).
            ownHeight && "h-full",
            locked &&
              "relative -mr-6 h-[calc(100%+1.5rem)] overflow-y-auto overscroll-y-contain pb-6 pr-6 [--strip-top:0px] 2xl:-mr-8 2xl:pr-8",
          )}
        >
        {activeKind && active && (
          <p className="micro mb-2 hidden items-center gap-1.5 text-primary-ink lg:flex">
            {/*
              A dot in the accent, and the KIND — not the word "open". `tr("Open")`
              resolves to "Ouvrir" in French, the VERB, so the eyebrow would have
              read "TYPE DE SERVICE · OUVRIR" — an instruction to open something
              that is already open. The dot carries the state, the rail carries
              the bond, and the caller passes `activeKind` already translated, so
              this line needs no string of its own in either language.
            */}
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
            />
            {activeKind}
          </p>
        )}
        <PinnedRecordContext.Provider value={pinnedRecord}>{children[1]}</PinnedRecordContext.Provider>
        </div>
      </div>
    </div>
  );
}
