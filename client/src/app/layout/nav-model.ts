/**
 * The grouped nav map — data, not markup.
 *
 * WHAT STILL READS THIS, now that the ribbon exists. Two surfaces: the ⌘K
 * command palette and the `< md` hamburger drawer. Both are grouped by AREA
 * (the sixteen headings below), not by the six workflow verbs the ribbon
 * partitions on, and both filter this list through `canOpenRoute` before they
 * draw it, so a person is offered only what their role can open. This file is
 * the full index; it is never drawn as it stands. The ribbon's own map is
 * `areas.ts` + `GET /permissions/mine`.
 *
 * The tiered `TOPBAR` table that used to live here went with the menubar it
 * described — the ribbon's second row shows what fits by measuring
 * (`useRowFit` in ribbon.tsx), and a list nothing renders is a list nobody
 * maintains.
 *
 * Mirrors the target IA map (doc/FE_IA_HANDOFF.md).
 */
export type NavItem = { to: string; label: string };
export type NavGroup = { heading: string; items: NavItem[]; prefix?: string };

export const NAV: NavGroup[] = [
  {
    heading: "Monitor",
    prefix: "/",
    items: [
      { to: "/", label: "Control Tower" },
      { to: "/workspace", label: "My Workspace" },
      { to: "/ai", label: "Praxis AI" },
      { to: "/support", label: "Support & Feedback" },
      { to: "/help", label: "Help Center" },
    ],
  },
  {
    heading: "Commercial",
    prefix: "/commercial",
    items: [{ to: "/commercial", label: "Commercial" }],
  },
  {
    heading: "Sales & CRM",
    prefix: "/sales",
    items: [{ to: "/sales", label: "Sales & CRM" }],
  },
  {
    heading: "Operations",
    prefix: "/operations",
    items: [{ to: "/operations", label: "Operations" }],
  },
  {
    heading: "Procurement",
    prefix: "/procurement",
    items: [{ to: "/procurement", label: "Procurement" }],
  },
  {
    heading: "Costing",
    prefix: "/costing",
    items: [{ to: "/costing", label: "Costing" }],
  },
  {
    heading: "Billing",
    prefix: "/billing",
    items: [{ to: "/billing", label: "Billing" }],
  },
  {
    heading: "Payments",
    prefix: "/payments",
    items: [{ to: "/payments", label: "Payments" }],
  },
  {
    heading: "Accounting",
    prefix: "/accounting",
    items: [{ to: "/accounting", label: "Accounting" }],
  },
  {
    heading: "Treasury",
    prefix: "/treasury",
    items: [{ to: "/treasury", label: "Treasury" }],
  },
  {
    heading: "Warehouse",
    prefix: "/wms",
    items: [{ to: "/wms", label: "Warehouse" }],
  },
  {
    heading: "Fleet",
    prefix: "/fleet",
    items: [{ to: "/fleet", label: "Fleet" }],
  },
  {
    heading: "People & HR",
    prefix: "/hr",
    items: [{ to: "/hr", label: "People & HR" }],
  },
  {
    heading: "Master data",
    prefix: "/master",
    items: [{ to: "/master", label: "Master Data" }],
  },
  {
    heading: "Library",
    prefix: "/library",
    items: [{ to: "/library", label: "Library" }],
  },
  {
    heading: "Control",
    prefix: "/control",
    items: [{ to: "/control", label: "Control" }],
  },
  {
    heading: "Comms",
    prefix: "/comms",
    items: [
      { to: "/comms", label: "Smart Comms" },
      { to: "/comms/mail", label: "Mailbox" },
    ],
  },
  {
    heading: "Settings & Admin",
    prefix: "/settings",
    items: [{ to: "/settings", label: "Settings & Admin" }],
  },
];

/**
 * Every destination in the product, flattened.
 *
 * `Overview` is a grouping, not a destination, so its four screens appear as
 * themselves; the other fifteen areas are hubs and appear once each. The result
 * is a COMPLETE map — which is the property worth keeping: an index that holds
 * only what did not fit somewhere else makes a user work out which bucket a
 * destination is in, and this one never does.
 */
export function areaEntries(nav: NavGroup[]): NavItem[] {
  return nav.flatMap((g) =>
    g.items.length === 1 ? [{ to: g.items[0].to, label: g.heading }] : g.items,
  );
}
