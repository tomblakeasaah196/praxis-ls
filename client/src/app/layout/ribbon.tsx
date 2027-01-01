/**
 * The ribbon — two rows of chrome that replace the old area-nav strip and every
 * hub's in-page tab bar.
 *
 *   Row A   the workflow families, from `GET /permissions/mine`. Up to six.
 *   Row B   left, the destinations of the family you are in; right, the
 *           commands the current screen has published.
 *
 * WHAT THIS REPLACES, AND WHY IT IS FEWER ROWS AND NOT MORE. Before this, a
 * desktop user looking at an operations file passed three bands of navigation
 * before the first row of data: the title bar, an area menubar, and the hub's
 * own tab strip. The tab strip is now row B, so the count goes from three to
 * two, and the second one is doing the job the third used to.
 *
 * IT MUST LOOK RESOLVED AT ANY TAB COUNT. Access is per-role, so one user gets
 * six families and another gets two, and the two-tab case must not read as a
 * six-tab ribbon with four missing. That is why row A is a bounded TRACK —
 * a recessed group sized to its contents, like a segmented control — rather
 * than a row of links that runs out. Two segments in a track is a control; two
 * links in a 1600px row is a mistake. The pin toggle holds the right end at
 * every count, so the row is a pair of objects rather than a left-weighted
 * fringe.
 *
 * HEIGHT follows the density preference, exactly as `.wco` does — see `.ribbon`
 * in index.css. Two rows at the default level is 92px of chrome.
 *
 * NOT ON MOBILE. Below `md` this renders nothing: a horizontally scrolling
 * ribbon is the tell of a web page wearing an app's clothes. The phone gets the
 * bottom nav and a family sheet (`family-sheet.tsx`).
 */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { Link, matchPath } from "react-router-dom";
import { navT, sectionT, tv, tr } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { areaRoute, sectionPath, sectionRoute, type Area, type AreaSection } from "./areas";
import {
  buildRibbon,
  iconForArea,
  locate,
  type RibbonArea,
  type RibbonFamily,
} from "./ribbon-model";
import { useShell } from "./shell-context";
import { useRibbonCommandList } from "./ribbon-commands";
import { RibbonSkeleton } from "./shell-skeleton";
import { readCachedRibbonPinned } from "@/lib/nav-access-cache";
import { ChevronIcon, MoreIcon } from "./nav-icons";
import {
  DropdownMenu,
  DropdownItem,
  DropdownLabel,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { ROOT_GAP, fitRow, givesWay, upTo } from "./ribbon-fit";

/** The link to the area's own page, at the other end of row B, and whether it makes room (`givesWay`). */
type LandingLink = { ref: React.RefObject<HTMLAnchorElement>; away: boolean; setAway: (away: boolean) => void };

/** Which of the `count` destinations the row has room for (`ribbon-fit.ts`), the one you are on (`active`) among them. */
function useRowFit(count: number, active: number, { ref: landingRef, setAway }: LandingLink) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const switcherRef = React.useRef<HTMLDivElement>(null);
  const ghostRef = React.useRef<HTMLDivElement>(null);
  const [fit, setFit] = React.useState(() => upTo(count));

  const refit = React.useCallback(() => {
    const root = rootRef.current;
    const ghost = ghostRef.current;
    if (!root || !ghost) return;
    const width = root.getBoundingClientRect().width;
    // Not laid out (a test renderer, a hidden row): offer everything.
    const show = (next: number[]) => setFit((was) => (was.join() === next.join() ? was : next));
    if (!width) {
      setAway(false);
      return show(upTo(count));
    }
    const cells = Array.from(ghost.children) as HTMLElement[];
    const widths = cells.slice(0, count).map((c) => c.getBoundingClientRect().width);
    const menu = cells[count]?.getBoundingClientRect().width ?? 36;
    const switcher = switcherRef.current ? switcherRef.current.getBoundingClientRect().width + ROOT_GAP : 0;
    // The room there is with the link in its place, whether or not it is there now.
    const link = landingRef.current;
    const linkWidth = link?.getBoundingClientRect().width ?? 0;
    const room = width - switcher - (link?.hasAttribute("data-away") ? linkWidth : 0);
    // Only the switcher opens the same page, so without one the link stays.
    const away = switcher > 0 && givesWay(widths, room, linkWidth);
    setAway(away);
    show(away ? upTo(count) : fitRow(widths, room, menu, active));
  }, [count, active, landingRef, setAway]);

  React.useLayoutEffect(() => {
    refit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => refit());
    if (rootRef.current) ro.observe(rootRef.current);
    if (ghostRef.current) ro.observe(ghostRef.current);
    return () => ro.disconnect();
  }, [refit]);

  return { rootRef, switcherRef, ghostRef, fit: fit.filter((i) => i < count) };
}

/** A drawing pin, filled when the ribbon is held open. */
function PinIcon({ pinned }: { pinned: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={15}
      height={15}
      aria-hidden
      fill={pinned ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 3h6l-1 5 3 3v2H7v-2l3-3z" />
      <path d="M12 13v8" fill="none" />
    </svg>
  );
}

/** Row B's left cluster: what this family contains, scoped to where you are. */
function NavCluster({
  family,
  active,
  pathname,
  landing,
}: {
  family: RibbonFamily;
  active?: RibbonArea;
  pathname: string;
  landing: LandingLink;
}) {
  const { t } = useTranslation();
  const area = active ?? family.areas[0];
  if (!area) return null;

  // An area with no sections of its own (the Control Tower, Help Center) has
  // nothing to list, so the row lists the family's AREAS instead. That is the
  // right answer for `monitor`, whose four members are each a single screen —
  // and it means the row is never a lone dropdown with nothing beside it.
  const asAreas = area.sections.length === 0;
  const items: { key: string; label: string; to: string; end?: boolean }[] =
    asAreas
      ? family.areas.map((a) => ({
          key: a.area.key,
          label: navT(t, a.area.label),
          to: areaRoute(a.area),
          // The Control Tower is "/", which every address begins with. Any
          // other area stays lit on the pages inside it: Smart Comms on its
          // Mail, the Help Center on its Videos.
          end: areaRoute(a.area) === "/",
        }))
      : area.sections.map((s: AreaSection) => ({
          key: s.key,
          label: sectionT(t, s.label),
          to: sectionRoute(area.area, s),
        }));

  return <NavRow family={family} area={area} open={!!active} asAreas={asAreas} items={items} pathname={pathname} landing={landing} />;
}

function NavRow({
  family,
  area,
  open,
  asAreas,
  items,
  pathname,
  landing,
}: {
  family: RibbonFamily;
  area: RibbonArea;
  /** Is the reader in this area, or is it only the family's first? */
  open: boolean;
  asAreas: boolean;
  items: { key: string; label: string; to: string; end?: boolean }[];
  pathname: string;
  landing: LandingLink;
}) {
  const { t } = useTranslation();
  const at = sectionPath(pathname);
  // The page you are on; of two that match, the closer one.
  const matched = items.reduce(
    (best, it, i) =>
      matchPath({ path: it.to, end: it.end ?? false }, at) && (best < 0 || it.to.length > items[best].to.length) ? i : best,
    -1,
  );
  // The module's own address (/operations, where its menu entry leads) opens the
  // first page the reader has (`<TabbedHub>`), so that is the one that lights.
  // No page's address matches it, and the row said nothing was open.
  const here = matched < 0 && !asAreas && matchPath(area.area.basePath, pathname) ? 0 : matched;
  const { rootRef, switcherRef, ghostRef, fit } = useRowFit(items.length, here, landing);
  const hidden = fit.length < items.length;
  const name = asAreas ? navT(t, family.label) : navT(t, area.area.label);

  return (
    <div ref={rootRef} className="relative flex min-w-0 flex-1 items-center gap-1">
      {!asAreas && family.areas.length > 1 && (
        <div ref={switcherRef} className="flex-none">
          <AreaSwitcher family={family} current={area.area} open={open} />
        </div>
      )}
      <nav
        className="flex min-w-0 items-center gap-0.5"
        aria-label={asAreas ? tv("{{name}} areas", { name }) : tv("{{name}} sections", { name })}
      >
        {items.map((it, i) => (
          <Link
            key={it.key}
            to={it.to}
            aria-current={i === here ? "page" : undefined}
            className={cn(
              "ribbon-item",
              // A row of modules, not of one module's pages: the open one wears
              // the module's mark.
              asAreas && "ribbon-module",
              !fit.includes(i) && "hidden",
              i === here && "active",
            )}
          >
            {it.label}
          </Link>
        ))}
      </nav>
      {(hidden || items.length > 4) && (
        <DropdownMenu
          align="start"
          className="grid w-[min(30rem,calc(100vw-8rem))] grid-cols-2 gap-0.5"
          trigger={
            <button
              type="button"
              className={cn("ribbon-item", !hidden && "hidden")}
              aria-label={tv("All {{name}} destinations", { name })}
            >
              <MoreIcon />
            </button>
          }
        >
          <DropdownLabel>
            <span className="micro">{name}</span>
          </DropdownLabel>
          {items.map((it, i) => (
            <DropdownItem key={it.key} to={it.to} current={i === here}>
              <span className="truncate">{it.label}</span>
            </DropdownItem>
          ))}
        </DropdownMenu>
      )}
      {/* The ruler: every label at the active weight, then the menu button,
          measured and never seen. Out of the layout and the accessibility
          tree. */}
      <div
        ref={ghostRef}
        aria-hidden
        className="pointer-events-none invisible absolute left-0 top-0 flex h-0 w-max overflow-hidden"
      >
        {items.map((it) => (
          <span key={it.key} className="ribbon-item active flex-none">
            {it.label}
          </span>
        ))}
        <span className="ribbon-item flex-none">
          <MoreIcon />
        </span>
      </div>
    </div>
  );
}

/** Which area of the family you are in, and how to reach its siblings. */
function AreaSwitcher({
  family,
  current,
  open,
}: {
  family: RibbonFamily;
  current: Area;
  open: boolean;
}) {
  const { t } = useTranslation();
  const CurrentIcon = iconForArea(current.label);
  return (
    <DropdownMenu
      align="start"
      trigger={
        <button
          type="button"
          className={cn("ribbon-area", open && "active")}
          aria-current={open ? "true" : undefined}
        >
          <CurrentIcon className="shrink-0" />
          <span className="truncate">{navT(t, current.label)}</span>
          <ChevronIcon />
        </button>
      }
    >
      <DropdownLabel>
        <span className="micro">{navT(t, family.label)}</span>
      </DropdownLabel>
      {family.areas.map(({ area }) => {
        const Icon = iconForArea(area.label);
        return (
          <DropdownItem key={area.key} to={areaRoute(area)} current={open && area.key === current.key}>
            <Icon />
            <span className="truncate">{navT(t, area.label)}</span>
          </DropdownItem>
        );
      })}
    </DropdownMenu>
  );
}

/**
 * The words on the link back to an area's landing page: "Finance Overview"
 * where the area has an overview of its own; "All Documents" where it opens on
 * one of its sections instead, as Library does (audit X-05, decision D5): an
 * "Overview" link that opened a list nobody calls an overview read as broken.
 * `say` puts a name of the menu in the reader's language.
 */
export function landingLabel(
  area: Pick<Area, "label" | "basePath" | "to" | "sections">,
  say: (label: string) => string = (label) => label,
): string {
  const landing = area.to ?? area.basePath;
  const section = area.sections.find((s) => sectionRoute(area as Area, s) === landing);
  return section ? tv("All {{section}}", { section: say(section.label) }) : tv("{{area}} Overview", { area: say(area.label) });
}

/** Row B's right cluster. Right-aligned, and never empty while you are inside
 *  an area — getting back to a hub's landing page previously meant finding the
 *  breadcrumb. */
function CommandCluster({
  area,
  pathname,
  link,
}: {
  area?: RibbonArea;
  pathname: string;
  link: LandingLink;
}) {
  const { t } = useTranslation();
  const commands = useRibbonCommandList();
  const landing = area ? areaRoute(area.area) : "";
  const showLanding =
    !!area && area.sections.length > 0 && pathname !== landing;

  /*
   * NOTHING TO SAY, SO SAY NOTHING.
   *
   * Only one screen publishes commands today, so on an area's landing page —
   * and on the five areas that are a single screen — this cluster had no
   * children and rendered an empty box. That is what made the row look
   * half-built: a region reserved for something that never arrives reads as a
   * missing feature, whereas a nav row with no commands beside it is simply a
   * nav row. Office does the same thing with its contextual tabs; they are
   * absent, not empty.
   *
   * Returning null also lets the row's `justify-between` collapse to a plain
   * left-aligned list rather than holding a spacer against nothing.
   */
  if (!showLanding && commands.length === 0) return null;

  return (
    <div className="relative flex flex-none items-center gap-1.5">
      {showLanding && (
        // Away, it is out of the row and still measured, so it knows when to come back.
        <Link
          ref={link.ref}
          to={landing}
          data-away={link.away ? "" : undefined}
          className={cn("ribbon-item", link.away && "invisible absolute right-0")}
        >
          {landingLabel(area.area, (label) => navT(t, label))}
        </Link>
      )}
      {commands.map((c) => (
        <button
          key={c.key}
          type="button"
          onClick={c.onSelect}
          className={cn("ribbon-cmd", c.primary && "primary")}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

export function Ribbon({ pathname }: { pathname: string }) {
  const { t } = useTranslation();
  const { access, resolved, prefs, setPrefs } = useShell();
  const families = React.useMemo(() => buildRibbon(access), [access]);
  const { family: routeFamily, area: routeArea } = React.useMemo(
    () => locate(families, pathname),
    [families, pathname],
  );

  // Which family row B is describing. Normally the route decides. `chosen` only
  // carries you across a screen that is not in the ribbon at all — My
  // appearance, a document viewer — so the row does not snap back to the first
  // family the moment you open one.
  const [chosen, setChosen] = React.useState<string | null>(null);
  const family =
    routeFamily ?? families.find((f) => f.key === chosen) ?? families[0];

  const landingRef = React.useRef<HTMLAnchorElement>(null);
  const [landingAway, setLandingAway] = React.useState(false);
  const landingLink: LandingLink = { ref: landingRef, away: landingAway, setAway: setLandingAway };

  // Read once per mount, not per render: the live value is `prefs.ribbonPinned`
  // the moment it exists, so re-reading storage would only ever return the same
  // answer the mirror was seeded with.
  const [cachedPinned] = React.useState(readCachedRibbonPinned);
  // `?? cached ?? true`, and the middle term is the one doing work. The API's
  // `null` means BOTH "still loading" and "never chosen", so a shell that fell
  // straight to `true` would open row B for a user who had collapsed it and
  // then shut it again when the preference landed — a 46px jump in the chrome,
  // which is precisely the shift the optimistic access cache exists to remove.
  // The local mirror is written by ShellProvider; see PINNED_KEY in
  // lib/nav-access-cache.ts for why it is not a second source of truth.
  const pinned = prefs.ribbonPinned ?? cachedPinned ?? true;
  // Unpinned, row B is summoned by clicking a family and dismissed by using it.
  // It overlays rather than expands, so summoning it never reflows the table
  // underneath — the reason Office's unpinned ribbon floats.
  const [peek, setPeek] = React.useState(false);
  React.useEffect(() => setPeek(false), [pathname]);
  React.useEffect(() => {
    if (!peek) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPeek(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [peek]);

  // A CACHE MISS IS A SKELETON, NOT A HOLE. `resolved` is false only when this
  // device has never seen an answer for this user — a genuine first login. Every
  // other load draws the previous session's ribbon on the first frame and
  // reconciles behind it, so this branch is rare and is the only one where the
  // band's height would otherwise be zero.
  //
  // `families.length === 0` AFTER resolving is a different statement: the read
  // answered, and the answer is that there is nothing to show (a failed fetch,
  // or a user with no visible module). That stays blank — a permanent skeleton
  // over a ribbon that is never coming is worse than no ribbon.
  if (!resolved) return <RibbonSkeleton />;
  if (families.length === 0) return null;

  const showRowB = pinned || peek;

  return (
    <header
      className="ribbon relative z-30 hidden flex-none flex-col md:flex"
      aria-label={tr("Ribbon")}
    >
      <div className="ribbon-row flex items-center gap-3 px-4 md:px-6">
        {/*
          LINKS, NOT `role="tab"`. It looks like a segmented control and it
          behaves like one, so tab semantics are tempting — and they would be a
          lie: `role="tab"` promises arrow-key traversal and an associated
          `tabpanel`, and this has neither. That exact mismatch is what audit
          F13 caught across three hand-rolled tab bars in this codebase
          ("declared menu semantics with zero keyboard handling"), and the fix
          there was to stop claiming a pattern rather than to fake it.

          These ARE navigation: each family has a landing area, so each is a
          real href that middle-clicks and opens in a new tab. `aria-current`
          carries which one you are in.
        */}
        <nav className="ribbon-track" aria-label={tr("Workflow")}>
          {families.map((f) => {
            const on = f.key === family?.key;
            const first = f.areas[0];
            return (
              <Link
                key={f.key}
                to={first ? areaRoute(first.area) : "/"}
                aria-current={on ? "page" : undefined}
                className={cn("ribbon-tab", on && "active")}
                onClick={() => {
                  setChosen(f.key);
                  if (!pinned) setPeek(true);
                }}
              >
                <f.Icon />
                <span>{navT(t, f.label)}</span>
              </Link>
            );
          })}
        </nav>

        <div className="flex-1" />

        <Tooltip
          content={pinned ? tr("Collapse the ribbon") : tr("Keep the ribbon open")}
        >
          <button
            type="button"
            aria-pressed={pinned}
            aria-label={pinned ? tr("Collapse the ribbon") : tr("Keep the ribbon open")}
            onClick={() => {
              setPrefs({ ribbonPinned: !pinned });
              setPeek(false);
            }}
            className={cn("ribbon-pin", pinned && "active")}
          >
            <PinIcon pinned={pinned} />
          </button>
        </Tooltip>
      </div>

      {showRowB && family && (
        <div
          className={cn(
            // `justify-between` rather than a spacer div: when the command
            // cluster has nothing to show it renders null, and a row built
            // around a spacer would still be holding one against nothing.
            "ribbon-row flex items-center justify-between gap-3 px-4 md:px-6",
            // Unpinned, the row floats over the content instead of pushing it
            // down — a table that jumps 46px because you glanced at the nav is
            // the thing an unpinned ribbon exists to avoid.
            !pinned &&
              "absolute left-0 right-0 top-full border-b bg-card shadow-[var(--shadow-l)]",
          )}
        >
          <NavCluster family={family} active={routeArea} pathname={pathname} landing={landingLink} />
          <CommandCluster area={routeArea} pathname={pathname} link={landingLink} />
        </div>
      )}
    </header>
  );
}
