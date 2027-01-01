/**
 * Comms — the single Messaging workstation:
 *   /comms        → unified inbox / team chat (individual + group channels)
 *   /comms/mail   → the mailbox: the PR-1 unified inbox (threads, folders,
 *                   search, the Master Composer). Connecting and managing
 *                   mailboxes (Microsoft 365 / Google / IMAP-SMTP) lives under
 *                   Comms → Setup.
 *   /comms/clients → the Client inbox: one row per client and the open
 *                   conversation beside it, laid out as Chat is (client portal
 *                   PR 3, MOD-64C).
 *   /comms/calls  → the user's calls, and /comms/calls/:callId one call's
 *                   summary and transcript. Call settings live at
 *                   /settings/calls.
 *   /comms/setup  → everything about how email is configured, in two tabs:
 *                   My Mailbox (everyone, with your signature) and Company
 *                   Mail (administrators: mailboxes, sending addresses, system
 *                   email, signature templates).
 *
 * The hub draws its own Chat / Mailbox / Setup tab bar: `areas.ts` defines no
 * sections for Comms (so the ribbon's second row carries nothing here), and the
 * mailbox is a product surface that used to be reachable only by URL. The bar
 * is persistent — every page keeps it, so Mailbox is always one click away.
 */
import { useParams, NavLink, Navigate, useLocation } from "react-router-dom";
import { moduleNames } from "@praxis/shared";
import { ScrollStrip } from "@/components/ui/scroll-strip";
import { cn } from "@/lib/cn";
import { TeamChatPage } from "./team-chat";
import { InboxPage } from "./inbox";
import { CommsSetupPage } from "./setup/index";
import { CallsListPage } from "./call/calls-list";
import { CallRecordPage } from "./call/call-record";
import { useCallCapabilities } from "./call/call-capabilities";
import { ClientInboxPage } from "./client-inbox";
import { PageNotFound } from "@/features/access/page-not-found";
import { useCanOpenRoute } from "@/lib/route-access";
import { tr } from "@/lib/i18n";
import { useIsImmersive } from "@/lib/immersive";

/**
 * One tab per permission (owner, 08/12/2026): Chat, Mail, Client Inbox, Calls
 * and Email Setup each have their own switch in a person's access, named as
 * this bar names them, and a tab is drawn only for someone who holds it. The
 * list, its keys and its words are `@praxis/shared` (SMART_COMMS_TABS), the
 * same list the permissions screen and the server's grants are built from, so
 * a tab and its switch cannot be called two different things.
 */
const TABS = moduleNames.SMART_COMMS_TABS.map((t) => ({
  to: t.route,
  label: t.label,
  end: t.route === "/comms",
}));

/** What may follow `/comms/`: the address of each tab but Chat, which is `/comms` itself. */
const SECTIONS = TABS.map((t) => t.to.split("/")[2]).filter(Boolean);

/** The tab a path belongs to: `/comms/calls/8f2c` is the Calls tab. */
function tabOf(pathname: string): string {
  const path = pathname.replace(/\/+$/, "") || "/comms";
  const hit = TABS.filter((t) => t.to !== "/comms").find(
    (t) => path === t.to || path.startsWith(t.to + "/"),
  );
  return hit ? hit.to : "/comms";
}

export function CommsHub() {
  const { section: sectionParam, callId } = useParams();
  const { search, hash, pathname } = useLocation();
  // `/comms/calls/:callId` has no `:section`; it is the Calls tab all the same.
  const section = callId ? "calls" : sectionParam;
  const isChat = !section || !SECTIONS.includes(section);
  /* The mailbox is a three-pane workstation from `lg` up and a scrolling page
     below it, so every class below is `lg:`-prefixed.
     
     The chain has to run unbroken from <main> to the pane that actually
     scrolls: <main> is already `min-h-0 flex-1 overflow-y-auto`, and from
     there it is this section, the page, the grid, the pane column, SplitPane
     and finally ThreadList / ThreadView. One `height: auto` link anywhere
     along it and `flex-1` becomes `flex-basis: 0` against an unconstrained
     parent, every `overflow-y-auto` below stops doing anything, and the panes
     go back to growing to their content, which is the defect this screen
     shipped with.
     
     <main> needs NO change for this, which was worth checking rather than
     assuming: an `overflow-hidden` was tried there first, on the model of the
     chat workstation, and measured to do nothing — the chain sizes the content
     to exactly <main>'s box, so it never scrolls. Keeping it would have cost
     something, too: `<PullToRefresh>` arms when its scroll container is at the
     top, and a <main> that can never scroll is a <main> that is always at the
     top, so the pull would be live under every swipe on a touch screen wide
     enough to get the three panes. e2e/mail-workstation.spec.ts asserts that
     <main> does not scroll, which is the property, rather than the class that
     was going to force it. */
  const isMail = section === "mail";
  /* The Client inbox is laid out as Chat is (17 Nov 2026): a list and a
     conversation that each scroll inside the space the shell has left, so it
     takes the same full-height chain Chat does, at every width. It used to be
     a width-capped page that grew with its content. */
  const isClients = section === "clients";
  // F10: no Calls tab while the tenant has calls off. A deep link to a call
  // still opens it — its record answers for itself.
  const callsOn = useCallCapabilities()?.calls === true;
  // Each tab only for someone who holds its permission (owner, 08/12/2026).
  const canOpen = useCanOpenRoute();
  // An open conversation on a phone takes the whole screen, this bar included.
  const immersive = useIsImmersive();
  const tabs = TABS.filter(
    (t) => canOpen(t.to) && (t.to !== "/comms/calls" || callsOn || section === "calls"),
  );
  const page =
    section === "setup" ? (
      <CommsSetupPage />
    ) : section === "calls" ? (
      callId ? <CallRecordPage /> : <CallsListPage />
    ) : section === "clients" ? (
      <ClientInboxPage />
    ) : section === "mail" ? (
      /* The legacy Mail page's mode switcher (inbox / message log / mailboxes)
         was deleted with the legacy composer: the inbox IS the mailbox now.
         Mailbox connection management moved to Comms → Setup.

         NO IN-PAGE TAB STRIP AND NO `pageShell.wide`. The strip was a THIRD bar of
         navigation on this one screen: the ribbon's row B, the Comms tab bar
         six inches above it, and then a copy of the Comms tab bar. TabbedHub's
         own header says the in-page strip exists as the fallback for when the
         ribbon is not carrying an area's sections — and `areas.ts` defines no
         sections for Comms at all, so here it was never a fallback for
         anything. It rendered the same six links the bar above it already had.

         No width cap either: the panes manage their own width now, and an
         `mx-auto max-w-*` box cannot be a link in a height chain. */
      <section className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
        <InboxPage />
      </section>
    ) : (
      <TeamChatPage />
    );
  /* Signatures was a tab of its own here, with four sub-tabs. It is part of
     Setup now (16 Nov 2026): My Signature under My Mailbox, the templates
     under Company Mail. The old address still arrives, query string and all,
     because the server's "fix this field" links and people's bookmarks point
     at it. */
  if (sectionParam === "signatures") {
    return <Navigate to={`/comms/setup${search}${hash}`} replace />;
  }
  if (section && !SECTIONS.includes(section)) return <PageNotFound />;
  /* A tab this person does not hold is never drawn, and never rendered either:
     the address of one (a bookmark, an old link, a permission taken away while
     the page was open) goes to the first tab they do hold, and with none of
     the five to their home page. Chat is what `/comms` shows, so someone with
     Mail and no Chat who presses Smart Comms in the menu lands on Mail. */
  if (!canOpen(tabOf(pathname))) {
    const first = tabs[0];
    return <Navigate to={first ? first.to : "/"} replace />;
  }
  return (
    <section
      className={cn(
        "animate-fade-in",
        (isChat || isClients) && "flex h-full min-h-0 flex-col",
        isMail && "lg:flex lg:h-full lg:min-h-0 lg:flex-col",
      )}
    >
      {/* The strip fades where there is more, and brings the open tab into view:
          on a phone the last tabs are off the screen, in French most of all. */}
      <ScrollStrip
        as="nav"
        label={tr("Comms sections")}
        // Calls joins the strip once the server says calls are on, and moves the open tab along.
        activeKey={`${tabOf(pathname)} ${tabs.length}`}
        wrapperClassName={cn("mb-4 shrink-0", immersive && "max-md:hidden")}
        className="items-end border-border whitespace-nowrap"
      >
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            data-strip-active={tabOf(pathname) === t.to || undefined}
            className={({ isActive }) =>
              cn(
                "-mb-px border-b-2 px-3 pb-2 pt-1 text-sm font-medium transition-colors",
                isActive
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
              )
            }
          >
            {tr(t.label)}
          </NavLink>
        ))}
      </ScrollStrip>
      {page}
    </section>
  );
}
