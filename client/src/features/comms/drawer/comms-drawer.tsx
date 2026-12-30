/**
 * The Chat and Mail drawer (COMMS-02, owner 17/12/2026).
 *
 * The CEO wanted to keep a conversation open while working on another screen.
 * The Messages shortcut used to leave the screen for the Chat page; it now
 * opens this panel on the right, over whatever is on screen, with two tabs:
 * Chat and Mail. It holds the SAME screens as the full pages (TeamChatPage,
 * InboxPage), drawn one pane at a time as on a phone (comms-surface.ts), with
 * an address of their own (isolated-router.tsx) so the page underneath never
 * moves.
 *
 *   Minimise  a small bar at the bottom with the unread counts, like the
 *             in-call bar. Esc minimises too, and so does a click anywhere on
 *             the page (the CEO, 24/12/2026): the same click also does what it
 *             was for, so nothing is pressed twice.
 *   Pin       a click on the page leaves the drawer open, for reading a
 *             conversation while filling in a form beside it.
 *   Enlarge   from the bar, back as it was: same tab, same conversation.
 *   Close     gone until the shortcut is pressed again.
 *
 * Calls keep their own bar; the drawer's bar sits above it while a call runs.
 * On a phone the drawer is the whole screen. The full Chat and Mail pages are
 * unchanged, and while one of them is on screen the drawer stands aside rather
 * than drawing the same screen twice.
 *
 * IT STARTS UNDER THE APP'S TOP BAR (`top: var(--titlebar-h)`, index.css), as
 * the Praxis AI drawer does. It first ran from the very top of the window, and
 * in the installed app (window-controls-overlay) the browser's own buttons,
 * extensions, minimise, maximise and close, sit over that corner: they hid the
 * Chat and Mail tabs and Enlarge, Minimise and Close (owner, 17/12/2026).
 * `--titlebar-h` is the bar's height never shorter than the caption buttons',
 * so the drawer clears them in an installed window and sits under the bar in a
 * tab. On a phone screen in immersive mode the bar is hidden and the variable
 * is 0, so the drawer takes the top, padded past the notch.
 *
 * Layer 45: over the page and the phone's bottom bar, under every dialog, menu
 * and tooltip (50), which the screens inside open from here.
 *
 * Minimised or closed, the screens are unmounted, not hidden: a conversation
 * nobody can see must not mark its messages read. Where each tab was is kept
 * (drawer-store.ts) and restored on Enlarge.
 */
import * as React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { tenant } from "@/lib/api-client";
import * as mailApi from "@/lib/mail-api";
import { useResource } from "@/lib/use-resource";
import { useCanOpenRoute } from "@/lib/route-access";
import { Tooltip } from "@/components/ui/tooltip";
import { ExpandIcon, MinimizeIcon, PanelCloseIcon } from "@/components/ui/icons";
import { PinIcon } from "@/components/ai/icons";
import { fromNotice } from "@/lib/overlay";
import { TeamChatPage } from "../team-chat";
import { InboxPage } from "../inbox";
import { useCall } from "../call/call-session";
import { groupIsHere } from "../call/group-here";
import { useGroupPart } from "../call/group-session";
import { CommsSurfaceProvider } from "./comms-surface";
import { IsolatedRouter } from "./isolated-router";
import {
  TAB_BASE,
  closeCommsDrawer,
  drawerIsHeld,
  minimiseCommsDrawer,
  openCommsDrawer,
  rememberDrawerEntry,
  setDrawerPinned,
  setDrawerTab,
  tabOfEntry,
  useCommsDrawer,
  type DrawerState,
  type DrawerTab,
} from "./drawer-store";

const COMPACT = { compact: true, inDrawer: true };
const TAB_LABEL: Record<DrawerTab, string> = { chat: "Chat", mail: "Mail" };

/** `/smartcomm/unread` is per-channel rows; the badge is their sum. */
function sumUnread(v: unknown): number {
  if (!Array.isArray(v)) return 0;
  return v.reduce((s: number, r) => s + (Number((r as { unread?: number })?.unread) || 0), 0);
}

/** Unread chats and unread mail in the inbox, while the drawer is in use. */
function useDrawerUnread(chatOn: boolean, mailOn: boolean, active: boolean) {
  const res = useResource(
    async () => {
      if (!active) return { chat: 0, mail: 0 };
      const [c, m] = await Promise.allSettled([
        chatOn ? tenant("/smartcomm/unread") : Promise.resolve([]),
        mailOn ? mailApi.listFolders() : Promise.resolve(null),
      ]);
      const folders = m.status === "fulfilled" && m.value ? m.value.folders || [] : [];
      return {
        chat: c.status === "fulfilled" ? sumUnread(c.value) : 0,
        mail: folders.filter((f) => f.canonical === "INBOX").reduce((s, f) => s + (Number(f.unread_count) || 0), 0),
      };
    },
    [chatOn, mailOn, active],
    { poll: 60_000 },
  );
  return res.data || { chat: 0, mail: 0 };
}

function Count({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span aria-hidden className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
      {n > 99 ? "99+" : n}
    </span>
  );
}

/**
 * Did the press land on the page itself? Not on the drawer, nor on anything the
 * drawer opened: its menus, pickers and dialogs are drawn at the end of <body>,
 * outside the app's root, which is how they are told apart. Notices and calls
 * float above the page and are answered without putting the drawer away, and the
 * Messages shortcut opens and shrinks the drawer itself.
 */
function onThePage(target: EventTarget | null, panel: HTMLElement | null): boolean {
  if (!panel || !(target instanceof Element) || panel.contains(target)) return false;
  if (fromNotice({ target }) || target.closest("[data-comms-toggle]")) return false;
  let root = panel;
  while (root.parentElement && root.parentElement !== document.body) root = root.parentElement;
  return root.contains(target);
}

/** Further than this between press and release is a drag (text being selected, a
 *  card being moved), not a click. */
const DRAG_PX = 8;

function IconButton({
  label,
  tip,
  onClick,
  pressed,
  className,
  children,
}: {
  label: string;
  /** What the tooltip says when it is not the name: what a press would do now. */
  tip?: string;
  onClick: () => void;
  /** For a button that stays on or off, such as the pin. */
  pressed?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Tooltip content={tip || label} side="bottom">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        aria-pressed={pressed}
        className={cn(
          "grid h-9 w-9 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

export function CommsDrawer() {
  const drawer = useCommsDrawer();
  // Closed, it is nothing at all: no counts polled, nothing mounted.
  if (drawer.mode === "closed") return null;
  return <OpenDrawer drawer={drawer} />;
}

function OpenDrawer({ drawer }: { drawer: DrawerState }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  const chatOn = canOpen(TAB_BASE.chat);
  const mailOn = canOpen(TAB_BASE.mail);
  const tabs = (["chat", "mail"] as DrawerTab[]).filter((t) => (t === "chat" ? chatOn : mailOn));
  const tab: DrawerTab | null = tabs.includes(drawer.tab) ? drawer.tab : tabs[0] || null;
  const call = useCall();
  const onGroup = useGroupPart(groupIsHere);
  const onCall = onGroup || (call.phase !== "idle" && call.phase !== "ended" && call.phase !== "incoming");

  // The full Chat or Mail page is on screen: the drawer stands aside.
  const onFullPage = tabOfEntry(pathname) !== null;
  const shown = drawer.mode !== "closed" && !!tab && !onFullPage;
  const unread = useDrawerUnread(chatOn, mailOn, shown);

  /* Focus: into the drawer when it opens, back to what opened it when it
     minimises or closes (FRONTEND_GUIDE keyboard rules). */
  const panelRef = React.useRef<HTMLElement | null>(null);
  const opener = React.useRef<HTMLElement | null>(null);
  // Shrunk by a click on the page: focus is already where the person clicked.
  const byPageClick = React.useRef(false);
  const isOpen = shown && drawer.mode === "open";
  React.useEffect(() => {
    if (!isOpen) return undefined;
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && !panelRef.current?.contains(active) ? active : null;
    panelRef.current?.focus();
    return () => {
      const clicked = byPageClick.current;
      byPageClick.current = false;
      const back = opener.current;
      if (!clicked && back && document.contains(back)) back.focus();
    };
  }, [isOpen]);

  const leaveTo = React.useCallback(
    (to: string) => {
      // Pinned, it stays beside the page it opened. On a phone it would cover it.
      if (!drawer.pinned || !window.matchMedia?.("(min-width: 768px)").matches) minimiseCommsDrawer();
      navigate(to);
    },
    [navigate, drawer.pinned],
  );

  const openFull = (to: string) => {
    closeCommsDrawer();
    navigate(to);
  };

  // Esc minimises (COMMS-02). Listened for on the document, not the panel:
  // picking a conversation replaces the row that had focus, so focus falls back
  // to the page body and the panel never sees the key. Esc counts when it comes
  // from the drawer's own DOM or from nowhere in particular (the body). A dialog
  // or menu, in the drawer or on the page, holds focus and handles its own Esc.
  const panelOpen = shown && !!tab && drawer.mode === "open";
  React.useEffect(() => {
    if (!panelOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target;
      const fromPanel = t instanceof Node && !!panelRef.current?.contains(t);
      const fromNowhere = t === document.body || t === document.documentElement;
      if (!fromPanel && !fromNowhere) return;
      e.preventDefault();
      minimiseCommsDrawer();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [panelOpen]);

  // A click on the page minimises too. Heard on the way down (capture), before
  // the page's own handlers, because a row's button often stops the click there.
  // It is never swallowed: the button, link or row still gets it. Where the
  // press STARTED decides, so selecting text out of the drawer does not count.
  const pinned = drawer.pinned;
  React.useEffect(() => {
    if (!panelOpen || pinned) return undefined;
    let press: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      press = e.button === 0 && onThePage(e.target, panelRef.current) ? { x: e.clientX, y: e.clientY } : null;
    };
    const onClick = (e: MouseEvent) => {
      const from = press;
      press = null;
      // detail 0 is a click made by the keyboard (Enter on a page's button).
      if (!from || e.detail === 0 || drawerIsHeld()) return;
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_PX) return;
      byPageClick.current = true;
      minimiseCommsDrawer();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("click", onClick, true);
    };
  }, [panelOpen, pinned]);

  if (!shown || !tab) return null;

  if (drawer.mode === "minimised") {
    return (
      <section
        aria-label={tr("Chat and Mail")}
        data-comms-drawer="bar"
        className={cn(
          "fixed inset-x-2 z-[45] flex items-center gap-1 rounded-2xl border border-border bg-background px-2 py-1.5 text-foreground shadow-[var(--shadow-l)] md:inset-x-auto md:right-4 md:w-[320px]",
          // Above the in-call bar while a call runs: calls keep their own bar.
          onCall ? "bottom-[5.5rem] md:bottom-[5.75rem]" : "bottom-2 md:bottom-4",
        )}
      >
        <button
          type="button"
          onClick={() => openCommsDrawer()}
          aria-label={tv("Open Chat and Mail, {{chat}} unread chats, {{mail}} unread emails", { chat: unread.chat, mail: unread.mail })}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {tabs.map((t) => (
            <span key={t} className="flex items-center gap-1.5">
              {tr(TAB_LABEL[t])}
              <Count n={t === "chat" ? unread.chat : unread.mail} />
            </span>
          ))}
        </button>
        <IconButton label={tr("Enlarge")} onClick={() => openCommsDrawer()}>
          <ExpandIcon width={17} height={17} />
        </IconButton>
        <IconButton label={tr("Close")} onClick={closeCommsDrawer}>
          <PanelCloseIcon width={17} height={17} />
        </IconButton>
      </section>
    );
  }

  return (
    <aside
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-label={tr("Chat and Mail")}
      data-comms-drawer="panel"
      tabIndex={-1}
      className={cn(
        "fixed inset-x-0 bottom-0 z-[45] flex flex-col bg-background text-foreground shadow-[var(--shadow-l)] focus:outline-none md:left-auto md:right-0 md:w-[440px] md:border-l md:border-t md:border-border animate-fade-in",
        "top-[var(--titlebar-h)]",
      )}
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5 pt-[calc(0.375rem+var(--below-titlebar-pad))]">
        <div role="tablist" aria-label={tr("Chat and Mail")} className="flex min-w-0 flex-1 items-center gap-1">
          {tabs.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={t === tab}
              onClick={() => setDrawerTab(t)}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                t === tab ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tr(TAB_LABEL[t])}
              <Count n={t === "chat" ? unread.chat : unread.mail} />
            </button>
          ))}
        </div>
        {/* No pin on a phone: the drawer is the whole screen, with no page beside it. */}
        <IconButton
          label={tr("Keep Open")}
          tip={pinned ? tr("Unpin") : undefined}
          pressed={pinned}
          onClick={() => setDrawerPinned(!pinned)}
          className={cn("hidden md:grid", pinned && "text-primary-ink hover:text-primary-ink")}
        >
          <PinIcon fill={pinned ? "currentColor" : "none"} />
        </IconButton>
        {/* The order a computer's own windows use: minimise, full, close. */}
        <IconButton label={tr("Minimise")} onClick={minimiseCommsDrawer}>
          <MinimizeIcon width={17} height={17} />
        </IconButton>
        <IconButton label={tr("Open Full Page")} onClick={() => openFull(drawer.entries[tab])}>
          <ExpandIcon width={17} height={17} />
        </IconButton>
        <IconButton label={tr("Close")} onClick={closeCommsDrawer}>
          <PanelCloseIcon width={17} height={17} />
        </IconButton>
      </header>
      <div role="tabpanel" aria-label={tr(TAB_LABEL[tab])} className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
        <CommsSurfaceProvider value={COMPACT}>
          <IsolatedRouter
            key={tab}
            tab={tab}
            entry={drawer.entries[tab]}
            onEntry={(entry) => rememberDrawerEntry(tab, entry)}
            onSwitch={(t) => setDrawerTab(t)}
            onLeave={leaveTo}
          >
            {tab === "chat" ? <TeamChatPage /> : <InboxPage />}
          </IsolatedRouter>
        </CommsSurfaceProvider>
      </div>
    </aside>
  );
}
