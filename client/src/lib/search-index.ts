/**
 * What ⌘K can find without asking the server — every page, hub and 360 tab in
 * `screen-registry.json`, in English and French (tenant review, meeting 6,
 * PR 4 — G5). Records come from `/search` (lib/search-api.ts).
 *
 * The registry is the single list: `scripts/check-search-registry.js` fails
 * the build on a routed screen, a hub section or a `?tab=` tab it does not
 * carry, so "registered" and "findable" are one set.
 *
 * What is NOT offered: the public surfaces (a verification page, the website)
 * and routes that need a record id (`/operations/files/:fileId`) — those are
 * reached through their record, which the record search finds.
 */
import registry from "@/app/screen-registry.json";
import { AREAS } from "@/app/layout/areas";
import { conceptsIn, type Searchable } from "./search-match";

type RegScreen = {
  id: string;
  title: string;
  title_fr?: string;
  route: string;
  area: string;
  module_key: string | null;
  public?: boolean;
  app?: string;
  synonyms?: string[];
};
type RegHub = { id: string; route: string; title: string; title_fr: string; synonyms?: string[] };
type RegTab = {
  id: string;
  source: string;
  value: string;
  title: string;
  title_fr: string;
  record_types: string[];
  /** A view of a page, not a tab of a record: it opens on this route by itself. */
  route?: string;
  synonyms?: string[];
  /** The module(s) the tab shows, when it is not the host record's own: the
   *  client 360's Messages is the Client Inbox (MOD-64C). Any one is enough. */
  module_key?: string | string[];
};

export type PageEntry = Searchable & {
  key: string;
  kind: "page" | "hub";
  title: string;
  titleFr: string;
  /** The area heading, in English (translate with navT). */
  area: string;
  to: string;
};

export type TabEntry = Searchable & {
  key: string;
  kind: "tab";
  value: string;
  title: string;
  titleFr: string;
  /** The record types this tab is a tab OF — what "which one?" searches. */
  recordTypes: string[];
  /** Offered only to a reader holding one of these (owner, 08/12/2026). */
  modules?: string[];
};

/**
 * Record types as a person names them — the tab rows ("Clients › Contacts")
 * and the record groups' fallback heading. The server's group labels win when
 * a group arrives; these cover the tabs, which are offered before any record.
 */
export const TYPE_LABEL: Record<string, { en: string; fr: string; one: string; oneFr: string; route: string }> = {
  client: { en: "Clients", fr: "Clients", one: "client", oneFr: "client", route: "/master/clients" },
  supplier: { en: "Suppliers", fr: "Fournisseurs", one: "supplier", oneFr: "fournisseur", route: "/master/suppliers" },
  employee: { en: "Employees", fr: "Employés", one: "employee", oneFr: "employé", route: "/hr/employees" },
  applicant: { en: "Candidates", fr: "Candidats", one: "candidate", oneFr: "candidat", route: "/hr/recruitment" },
  treasury_account: { en: "Treasury accounts", fr: "Comptes de trésorerie", one: "account", oneFr: "compte", route: "/master/treasury-accounts" },
  invoice: { en: "Invoices", fr: "Factures", one: "invoice", oneFr: "facture", route: "/billing/invoices" },
  treasury_transfer: { en: "Transfers", fr: "Virements internes", one: "transfer", oneFr: "virement", route: "/treasury/transfers" },
  debt_engagement: { en: "Loans and bank credits", fr: "Emprunts et prêts", one: "loan", oneFr: "emprunt ou prêt", route: "/treasury/financing" },
  corporate_entity: { en: "Corporate entities", fr: "Entités juridiques", one: "entity", oneFr: "entité", route: "/master/corporate-entities" },
  dictionary_item: { en: "Dictionary lines", fr: "Lignes du catalogue", one: "dictionary line", oneFr: "ligne du catalogue", route: "/master/financial-dictionary" },
  service_type: { en: "Service types", fr: "Types de service", one: "service type", oneFr: "type de service", route: "/master/service-types" },
  file: { en: "Operations files", fr: "Dossiers", one: "file", oneFr: "dossier", route: "/operations/files" },
  transit_order: { en: "Transit orders", fr: "Ordres de transit", one: "transit order", oneFr: "ordre de transit", route: "/operations/transit-orders" },
  delivery_note: { en: "Delivery notes", fr: "Bons de livraison", one: "delivery note", oneFr: "bon de livraison", route: "/operations/delivery-notes" },
  deposit_invoice: { en: "Deposit invoices", fr: "Factures d'acompte", one: "deposit invoice", oneFr: "facture d'acompte", route: "/billing/proformas" },
  // The Lead 360's four tabs (lean revamp PR 3): one company row.
  lead: { en: "Leads", fr: "Prospects", one: "company", oneFr: "société", route: "/sales/leads" },
  vehicle: { en: "Vehicles", fr: "Véhicules", one: "vehicle", oneFr: "véhicule", route: "/fleet/vehicles" },
};

const AREA_LABEL = new Map<string, string>(AREAS.map((a) => [a.key, a.label]));
AREA_LABEL.set("home", "Overview");
AREA_LABEL.set("master", "Master data");

const areaOf = (key: string) =>
  AREA_LABEL.get(key) ?? key.replace(/[-_]/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/**
 * The texts a candidate answers to — its names first (English, French, then
 * its registry synonyms), its context last — and its synonym groups. Groups
 * come from the NAMES only: "Settings" in an area's name must not make every
 * page in that area a settings page.
 */
function searchable(names: (string | undefined | null)[], context?: string): Searchable {
  const clean = names.filter((t): t is string => !!t && !!t.trim());
  const concepts = new Set<string>();
  for (const n of clean) for (const k of conceptsIn(n)) concepts.add(k);
  return { texts: context ? [...clean, context] : clean, concepts };
}

let pagesCache: PageEntry[] | null = null;
let tabsCache: TabEntry[] | null = null;

/** Every page a person can open by its address alone, the views of one that have
 *  an address too, and every hub. */
export function pageEntries(): PageEntry[] {
  if (pagesCache) return pagesCache;
  const screens = (registry.screens as RegScreen[]).filter(
    (s) => !s.public && s.app !== "public-web" && !s.route.includes(":") && !s.route.includes("?"),
  );
  const hubs = (registry as unknown as { hubs?: RegHub[] }).hubs ?? [];
  const views = ((registry as unknown as { tabs?: RegTab[] }).tabs ?? []).filter((t): t is RegTab & { route: string } => !!t.route);
  const out: PageEntry[] = [
    ...hubs.map((h) => ({
      key: `hub:${h.id}`,
      kind: "hub" as const,
      title: h.title,
      titleFr: h.title_fr,
      area: h.title,
      to: h.route,
      ...searchable([h.title, h.title_fr, ...(h.synonyms ?? [])]),
    })),
    ...screens.map((s) => ({
      key: `page:${s.id}`,
      kind: "page" as const,
      title: s.title,
      titleFr: s.title_fr || s.title,
      area: areaOf(s.area),
      to: s.route,
      ...searchable([s.title, s.title_fr, ...(s.synonyms ?? [])], areaOf(s.area)),
    })),
    ...views.map((v) => {
      const host = screens.find((s) => s.route === v.route);
      return {
        key: `page:${v.id}`,
        kind: "page" as const,
        title: v.title,
        titleFr: v.title_fr,
        area: host?.title ?? "",
        to: withTab(v.route, v.value),
        ...searchable([v.title, v.title_fr, ...(v.synonyms ?? [])], host ? `${host.title} ${host.title_fr ?? ""}` : undefined),
      };
    }),
  ];
  pagesCache = out;
  return out;
}

/** Every URL-addressable 360 tab, as "the X tab of a <record type>". */
export function tabEntries(): TabEntry[] {
  if (tabsCache) return tabsCache;
  const tabs = (registry as unknown as { tabs?: RegTab[] }).tabs ?? [];
  tabsCache = tabs.map((t) => ({
    key: `tab:${t.id}`,
    kind: "tab" as const,
    value: t.value,
    title: t.title,
    titleFr: t.title_fr,
    recordTypes: t.record_types,
    ...(t.module_key ? { modules: ([] as string[]).concat(t.module_key) } : {}),
    ...searchable(
      [t.title, t.title_fr, ...(t.synonyms ?? [])],
      t.record_types.map((r) => `${TYPE_LABEL[r]?.en ?? r} ${TYPE_LABEL[r]?.fr ?? ""}`).join(" "),
    ),
  }));
  return tabsCache;
}

/** A record's URL with the tab added — `?focus=x` or `/x`, either way. */
export function withTab(url: string, value: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}tab=${encodeURIComponent(value)}`;
}
