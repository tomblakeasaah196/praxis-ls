/**
 * ScrollStrip — the one horizontally scrollable strip behind every tab bar.
 *
 * WHY. A tab strip is the only navigation in this app that is a list of
 * SIBLINGS with no natural order, and on a 390px screen a 12-section dossier
 * cannot show them all at once. The old answer was `flex-wrap`, which is why
 * the corporate-entity 360's strip occupied four rows on a phone (twelve tabs,
 * several of them two words) and why the master-data hub's occupied three: a
 * wrapped strip is not a strip, it is a wall of buttons between the record and
 * its content, and every wrap point moves when a label changes. Worse, the
 * wrapped version pushed the thing the reader came for — the record's actual
 * content — an entire screen further down.
 *
 * So: ONE row on a phone, scrolled horizontally, with the active tab brought
 * into view and a fade at each end that says "there is more, that way". The
 * fade is measured, not decorative — it appears only when that side genuinely
 * has tabs beyond the edge, because a fade over the first tab is a lie that
 * costs the reader a swipe to disprove. From `md` up the strip has room and
 * goes back to wrapping, which is what every screen already looked like.
 *
 * It is a LAYOUT primitive, not a control: it renders no buttons and owns no
 * state. Both tab flavours in the app put their own triggers inside it —
 * `tabs.tsx` (Radix, for sibling views of one screen) and `section-tabs.tsx`
 * (URL sections of a record, where the tag is `<nav>` and the state is
 * `?tab=`). One strip, two semantics, so the two cannot drift visually.
 *
 * THE ACTIVE TAB IS MARKED WITH `data-strip-active`. Not `data-state`, which is
 * Radix's own attribute and would tie this to one of the two callers. Whatever
 * the strip contains, the element carrying `data-strip-active="true"` is the one
 * scrolled into view when `activeKey` changes — which is what makes a deep link
 * to the eleventh section land with its tab visible rather than off-screen.
 *
 * @example
 * <ScrollStrip as="nav" label="Entity sections" activeKey={tab}>
 *   <button data-strip-active={tab === t || undefined} …>{t}</button>
 * </ScrollStrip>
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { scrollParent } from "@/lib/scroll-parent";
import { PinnedRecordContext, type PinnedRecord } from "@/components/ui/pinned-record";

/** The scroller's own classes. `scroll-strip` kills the scrollbar (see
 *  index.css) — a horizontal scrollbar drawn across a tab row reads as a broken
 *  layout, and the fades already communicate the overflow. */
const SCROLLER =
  "scroll-strip flex snap-x gap-1 overflow-x-auto overscroll-x-contain border-b md:flex-wrap md:overflow-x-visible";

/**
 * Pinned under whatever is above it: the menu on a page, the sheet's header on
 * a phone. Three things make that read as one bar and not as an overlap:
 *
 *   - IT TOUCHES. `--strip-top` is what scrolls, saying how much it pads its
 *     content: a box pinned at 0 stops below that padding, and the rows showed
 *     in the gap above. Every padded scroll box sets it (app-shell, `<Dialog>`,
 *     `<RecordSheet>`).
 *   - IT CHANGES SURFACE. At rest the strip is the page's own colour, because it
 *     is part of the page. Pinned, it is over the page, and in the page's colour
 *     a row passing under it looked cut in half. So it takes the card colour and
 *     a shadow, reaching out into the gutter. Drawn on `::before`, so the tabs
 *     never move by a pixel when it happens. It starts 1px ABOVE the scroller's
 *     edge: at a phone's fractional scale (2.625) the edge falls between two
 *     pixels, and a hairline of the row behind came through.
 *   - IT SAYS WHOSE TABS THEY ARE, on a desktop, where the record's name has
 *     scrolled away by then. `--strip-name` is the room held for it above the
 *     tabs (`pinned-record.ts`). A phone's sheet has it in the header.
 */
const STICKY = cn(
  "sticky top-[calc(var(--strip-top,0px)+var(--strip-name,0px))] z-20 bg-background",
  "[--strip-surface:var(--background)] data-[pinned=true]:[--strip-surface:var(--card)]",
  "before:pointer-events-none before:absolute before:-inset-x-4 before:bottom-0 before:top-[calc(var(--strip-name,0px)*-1-1px)] before:-z-10",
  "before:border-b before:border-border before:bg-card before:opacity-0 before:[box-shadow:var(--shadow-l)] before:transition-opacity before:duration-150 before:content-['']",
  "md:before:-inset-x-3 md:before:rounded-b-[var(--radius)]",
  "data-[pinned=true]:before:opacity-100 motion-reduce:before:transition-none",
);

/** Is this sticky element holding its pinned place, rather than its own? CSS
 *  has no answer every browser understands, so it is measured on scroll. */
function usePinned(ref: React.RefObject<HTMLElement>, enabled: boolean) {
  const [pinned, setPinned] = React.useState(false);
  React.useEffect(() => {
    const el = ref.current;
    const box = enabled && el ? scrollParent(el) : null;
    if (!el || !box) return;
    const read = () => {
      const pad = parseFloat(getComputedStyle(box).paddingTop) || 0;
      const top = parseFloat(getComputedStyle(el).top) || 0;
      const at = el.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientTop;
      setPinned(box.scrollTop > 0 && at <= pad + top + 0.5);
    };
    read();
    box.addEventListener("scroll", read, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    ro?.observe(box);
    return () => {
      box.removeEventListener("scroll", read);
      ro?.disconnect();
    };
  }, [ref, enabled]);
  return enabled && pinned;
}

function mergeRefs<T>(...refs: (React.Ref<T> | undefined)[]) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(node);
      else if (ref) (ref as React.MutableRefObject<T | null>).current = node;
    }
  };
}

type ScrollStripProps = Omit<React.HTMLAttributes<HTMLDivElement>, "ref"> & {
  /**
   * The wrapper element. `nav` for a strip of URL sections, where the landmark
   * is the honest tag; `div` (default) when the element carries a role of its
   * own — Radix's `Tabs.List` arrives through `asChild` with `role="tablist"`,
   * and the wrapper must not compete with it for the accessible name.
   */
  as?: "div" | "nav";
  /** Accessible name. Goes on the `nav` wrapper when `as="nav"`, and is
   *  otherwise left to the caller's own attributes on the scroller. */
  label?: string;
  /** Pin under the app bar while the page scrolls. */
  sticky?: boolean;
  /** When this changes, `[data-strip-active="true"]` is scrolled into view. */
  activeKey?: string | number | null;
  /** Classes for the outer, non-scrolling wrapper (margins, sticky surface). */
  wrapperClassName?: string;
  /** Whose tabs these are, once pinned. Defaults to the open record of the
   *  `<SplitPane>` around it. */
  record?: PinnedRecord | null;
  /** Something that sits at the end of the strip and is pinned with it: an ⓘ.
   *  A strip put in a flex row beside one cannot stick, because the row is only
   *  as tall as the strip and there is nowhere to go. */
  aside?: React.ReactNode;
};

export const ScrollStrip = React.forwardRef<HTMLDivElement, ScrollStripProps>(
  function ScrollStrip(
    {
      as: Wrapper = "div",
      label,
      sticky = false,
      activeKey,
      className,
      wrapperClassName,
      record: ownRecord,
      aside,
      children,
      ...rest
    },
    forwardedRef,
  ) {
    const scroller = React.useRef<HTMLDivElement | null>(null);
    const [edges, setEdges] = React.useState({ start: false, end: false });
    const reduced = usePrefersReducedMotion();
    const wrapper = React.useRef<HTMLDivElement | null>(null);
    const pinned = usePinned(wrapper, sticky);
    const inherited = React.useContext(PinnedRecordContext);
    const record = sticky ? (ownRecord ?? inherited) : null;

    const measure = React.useCallback(() => {
      const el = scroller.current;
      if (!el) return;
      // jsdom reports 0 for all three, so this is also the "not scrollable"
      // fallback: no fades, which is what a strip that fits should show.
      const overflow = el.scrollWidth - el.clientWidth > 1;
      setEdges((prev) => {
        const next = {
          start: overflow && el.scrollLeft > 1,
          end: overflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
        };
        return prev.start === next.start && prev.end === next.end ? prev : next;
      });
    }, []);

    /*
     * MEASURED AFTER EVERY RENDER, not only on scroll and resize.
     *
     * The content changes without the box changing: a count settles from the
     * server ("Documents 2" → "Documents 1200"), a tab is renamed, a permission
     * reveals a section. `overflow-x: auto` keeps the scroller's own box the
     * same width, so a ResizeObserver on the element sees nothing — and the
     * fades end up describing a strip that no longer exists.
     *
     * No dependency array is deliberate and is not a loop: `measure` compares
     * before it sets, and returns the previous object when nothing moved, which
     * React treats as a bail-out. Reading `scrollWidth` forces layout, which is
     * the cost of the whole effect — one layout read per render of a tab strip.
     */
    React.useEffect(() => {
      measure();
    });

    React.useEffect(() => {
      const el = scroller.current;
      if (!el || typeof ResizeObserver === "undefined") return;
      // The BOX changing is a different event: a rotation, a sidebar
      // collapsing, the phone sheet resizing under the strip (which is what the
      // 360 modal does when the keyboard opens).
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }, [measure]);

    // Bring the active tab into view. `block: "nearest"` on purpose: this must
    // never scroll the page vertically — a reader who taps a tab halfway down a
    // dossier stays exactly where they were looking.
    //
    // A LAYOUT effect, and INSTANT on the first run. A hub's strip is drawn by
    // each section's page, so it mounts afresh on every section change — and
    // as a plain effect with a smooth scroll that meant a frame painted at the
    // far left (the active tab off-screen, nothing lit) followed by a slide
    // across. The reader is not watching the strip move on arrival; they are
    // asking where they are. So: in view before the first paint, and the smooth
    // scroll kept for a change of tab while the strip is already on screen.
    const centred = React.useRef(false);
    React.useLayoutEffect(() => {
      if (activeKey === undefined) return;
      const el = scroller.current;
      if (!el) return;
      const active = el.querySelector<HTMLElement>('[data-strip-active="true"]');
      if (!active) return;
      // Nothing to do when the strip fits: scrollIntoView on a non-overflowing
      // container still walks up the tree and can nudge the page.
      if (el.scrollWidth - el.clientWidth <= 1) return;
      const first = !centred.current;
      centred.current = true;
      active.scrollIntoView({
        inline: "center",
        block: "nearest",
        behavior: reduced || first ? "auto" : "smooth",
      });
      measure();
      // NOT keyed on `children`. That array is a fresh identity every render, so
      // a strip that depended on it would re-centre the active tab — with a
      // smooth animation — every time anything else on the screen re-rendered,
      // including every keystroke in that screen's search box. The section you
      // are on only needs finding when it CHANGES, or when this strip mounts
      // (which is what makes a deep link to `?tab=Renewals` land with Renewals
      // visible rather than scrolled off the right-hand edge).
    }, [activeKey, reduced, measure]);

    const strip = (
      <>
        {edges.start && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-6 bg-gradient-to-r from-[var(--strip-surface,var(--background))] to-transparent"
          />
        )}
        <div
          ref={mergeRefs(scroller, forwardedRef)}
          className={cn(SCROLLER, className)}
          {...rest}
          // After `{...rest}`, so the fades stay correct even when a caller
          // brings its own scroll handler — theirs runs first, this one is not
          // replaced by it.
          onScroll={(e) => {
            rest.onScroll?.(e);
            measure();
          }}
        >
          {children}
        </div>
        {edges.end && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-gradient-to-l from-[var(--strip-surface,var(--background))] to-transparent"
          />
        )}
      </>
    );

    return (
      <Wrapper
        ref={wrapper}
        className={cn("relative", sticky && STICKY, record && "lg:[--strip-name:2rem]", wrapperClassName)}
        data-pinned={pinned ? "true" : undefined}
        {...(Wrapper === "nav" && label ? { "aria-label": label } : {})}
      >
        {/* Hidden from assistive tech: it repeats the record's own heading. */}
        {record && pinned && (
          <p
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-full hidden h-8 animate-fade-in items-end gap-2 px-3 text-sm lg:flex"
          >
            <span className="min-w-0 truncate font-semibold text-foreground">{record.name}</span>
            {record.kind && <span className="micro shrink-0 text-muted-foreground">{record.kind}</span>}
          </p>
        )}
        {aside ? (
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">{strip}</div>
            {aside}
          </div>
        ) : (
          strip
        )}
      </Wrapper>
    );
  },
);

/**
 * The classes one tab trigger wears, shared by both flavours so an active tab in
 * a Radix strip and an active section in a `<nav>` are the same object.
 *
 * The active state is styled off `data-strip-active` rather than
 * `data-[state=active]` for the same reason `ScrollStrip` reads that attribute:
 * `section-tabs.tsx`'s buttons are not Radix triggers and have no `data-state`.
 */
export const TAB_TRIGGER = cn(
  "-mb-px snap-start whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground transition-colors",
  "hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50",
  "data-[strip-active=true]:border-primary data-[strip-active=true]:font-semibold data-[strip-active=true]:text-foreground",
);

/**
 * The count badge a tab may carry — "Documents 12".
 *
 * A NODE, not a number: most counts are how many rows a section holds, but the
 * operations file's Milestones tab carries "3/7" — done of total — and that is
 * the same badge doing the same job. `null`/`undefined` renders nothing, which
 * is how a section with no count stays a plain label.
 *
 * It rides inside the tab's label rather than sitting beside it as a separate
 * control, so the tab stays ONE tap target (a badge that is its own button is a
 * 20px mis-tap next to the 44px one the reader meant), and so
 * `getByRole("button", { name: /^Banks/ })` still matches the tab it named.
 */
export function TabCount({ count }: { count?: React.ReactNode }) {
  if (count == null) return null;
  return <span className="num ml-1.5 text-[11px] font-medium">{count}</span>;
}
