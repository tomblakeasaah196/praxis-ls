/**
 * The console's map: every area, every page in it, and who may see it.
 *
 * ONE list drives everything a person uses to move around: the desktop sidebar,
 * the area tabs under the top bar, the phone's tab strip, its bottom bar and its
 * More sheet. Add a page here and it appears in all five; a page that is only
 * routed in App.tsx is reachable by nobody who does not know its address.
 *
 * `cap` hides a page from a role that lacks the capability. The server refuses
 * the API calls either way; this is about not offering what will be refused.
 *
 * Monitoring is the home of Status, Performance, Faults and Backups (owner's
 * brief, 3 Dec 2026). Performance is added here by the monitoring work, next to
 * the pages it joins.
 */
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Archive,
  Blocks,
  BookOpenText,
  Building2,
  CalendarClock,
  Clapperboard,
  ClipboardList,
  Cpu,
  Gauge,
  House,
  KeyRound,
  LifeBuoy,
  Layers,
  MailCheck,
  MessageSquareHeart,
  Phone,
  Plug,
  Server,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Users,
  Waves,
} from "lucide-react";
import { can } from "@/lib/api";

export type NavPage = {
  /** The route, as App.tsx declares it. */
  to: string;
  /** Title Case, the name the page has everywhere (sidebar, tabs, crumb). */
  label: string;
  icon: LucideIcon;
  /** Only for a role that holds this capability. */
  cap?: string;
  /** Match the route exactly (a page whose path prefixes its siblings'). */
  end?: boolean;
  /** Other paths that belong to this page (a record under its list). */
  also?: RegExp;
  /** A page below this one, named in the crumb after it: Organisations > Purge > New Purge. */
  leaves?: { match: RegExp; label: string }[];
};

export type NavArea = {
  key: string;
  /** Title Case; the sidebar's group name and the crumb's first word. */
  label: string;
  icon: LucideIcon;
  pages: NavPage[];
  /** In the phone's bottom bar (at most four areas; More is the fifth place). */
  bottom?: boolean;
};

export const AREAS: NavArea[] = [
  {
    key: "home",
    label: "Home",
    icon: House,
    bottom: true,
    pages: [{ to: "/overview", label: "Home", icon: House }],
  },
  {
    key: "organisations",
    label: "Organisations",
    icon: Building2,
    bottom: true,
    pages: [
      { to: "/tenants", label: "Organisations", icon: Building2, also: /^\/tenants\// },
      // Permanent removal of live records or a person, on the CEO's approval (PRG-01 to PRG-04).
      { to: "/purge", label: "Purge", icon: Trash2, cap: "purge.read", end: true, also: /^\/purge\/(new|requests)/, leaves: [{ match: /^\/purge\/new$/, label: "New Purge" }, { match: /^\/purge\/requests\//, label: "Purge Request" }] },
    ],
  },
  {
    key: "monitoring",
    label: "Monitoring",
    icon: Activity,
    bottom: true,
    pages: [
      { to: "/ops", label: "Status", icon: Activity, cap: "ops.read", end: true },
      { to: "/ops/performance", label: "Performance", icon: Cpu, cap: "ops.read" },
      { to: "/error-center", label: "Faults", icon: TriangleAlert, cap: "errors.read", also: /^\/error-center\// },
      { to: "/ops/backups", label: "Backups", icon: Archive, cap: "ops.read" },
      { to: "/ops/server", label: "Ops Server", icon: Server, cap: "ops.read" },
      { to: "/ops/uptime", label: "Uptime", icon: Waves, cap: "ops.read" },
      { to: "/ops/usage", label: "Usage", icon: Gauge, cap: "ops.read" },
      { to: "/ops/maintenance", label: "Maintenance", icon: CalendarClock, cap: "ops.read" },
      { to: "/ops/comms", label: "Calls", icon: Phone, cap: "ops.read" },
      { to: "/ops/deliverability", label: "Email Deliverability", icon: MailCheck, cap: "ops.read" },
    ],
  },
  {
    key: "support",
    label: "Support",
    icon: LifeBuoy,
    bottom: true,
    pages: [
      { to: "/support", label: "Support", icon: LifeBuoy },
      { to: "/help-videos", label: "Help Videos", icon: Clapperboard, cap: "help.read" },
      { to: "/reference-library", label: "Reference Library", icon: BookOpenText, cap: "reference.read" },
      // Feature Feedback (0149): short questionnaires about one feature, answered on Support & Feedback.
      { to: "/feedback", label: "Feature Feedback", icon: MessageSquareHeart, cap: "support.read" },
    ],
  },
  {
    key: "platform",
    label: "Platform",
    icon: Layers,
    pages: [
      { to: "/plans", label: "Plans", icon: Layers },
      { to: "/catalogue", label: "Catalogue", icon: Blocks },
      { to: "/integrations", label: "Integrations", icon: Plug },
    ],
  },
  {
    key: "access",
    label: "Access",
    icon: ShieldCheck,
    pages: [
      { to: "/users", label: "Users", icon: Users, cap: "users.read" },
      { to: "/roles", label: "Roles", icon: ShieldCheck, cap: "roles.read" },
      { to: "/audit", label: "Audit Trail", icon: ClipboardList },
    ],
  },
];

/**
 * Pages about YOU rather than the platform, opened from the account menu at the
 * bottom of the rail (and the phone's account sheet), never from the areas.
 * Listed so the top bar can still say where you are. Open to every role.
 */
export const ACCOUNT_PAGES: NavPage[] = [{ to: "/my-security", label: "My Security", icon: KeyRound }];

/** The account page a path is, if it is one. */
export function accountPage(path: string): NavPage | null {
  return ACCOUNT_PAGES.find((p) => pageMatches(p, path)) ?? null;
}

/** The areas and pages this person may open; an area with none left is dropped. */
export function visibleAreas(): NavArea[] {
  return AREAS.map((a) => ({ ...a, pages: a.pages.filter((p) => !p.cap || can(p.cap)) })).filter((a) => a.pages.length > 0);
}

export function pageMatches(p: NavPage, path: string): boolean {
  // `end` stops a page claiming its siblings' paths, but not the ones it names in `also`.
  if (p.end) return path === p.to || (!!p.also && p.also.test(path));
  return path === p.to || path.startsWith(p.to + "/") || (!!p.also && p.also.test(path));
}

/**
 * May this person open a console path? The same answer the menu gives: a page
 * the menu would hide is not offered as a link either (the console's form of
 * the seventh frontend rule). A path no page claims is open to all.
 */
export function canOpenPath(path: string): boolean {
  const bare = path.split("?")[0];
  const { page } = locate(AREAS, bare);
  return !page || !page.cap || can(page.cap);
}

/** The area and page a path belongs to; the most specific page wins. */
export function locate(areas: NavArea[], path: string): { area: NavArea | null; page: NavPage | null; leaf: string | null } {
  let best: { area: NavArea; page: NavPage } | null = null;
  for (const area of areas) {
    for (const page of area.pages) {
      if (pageMatches(page, path) && (!best || page.to.length > best.page.to.length)) best = { area, page };
    }
  }
  if (!best) return { area: null, page: null, leaf: null };
  const leaf = best.page.leaves?.find((l) => l.match.test(path))?.label ?? null;
  return { ...best, leaf };
}
