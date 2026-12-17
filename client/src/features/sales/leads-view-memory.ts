/**
 * Which Leads view opens, and what an empty one says (CRM-02).
 *
 * Leads used to open on My Next Steps. For someone with no next step of their
 * own that list is empty, and the CEO read "zero leads" while All Open held
 * them. Now the page opens on All Open, or on the view this person last chose
 * on this device. And an empty view counts the others, so it can say
 * "Nothing in My Next Steps. 3 in All Open" and switch in one click.
 */
import { tr, tv } from "@/lib/i18n";
import { VIEW_LABEL, type LeadView } from "@/lib/lead-api";

const KEY = "praxis.sales.leads.view";
export const DEFAULT_LEAD_VIEW: LeadView = "open";

/** The view to open on: the last one chosen here, else All Open. */
export function initialLeadView(valid: readonly LeadView[]): LeadView {
  try {
    const saved = localStorage.getItem(KEY) as LeadView | null;
    if (saved && valid.includes(saved)) return saved;
  } catch {
    /* @silent:storage — private window or blocked site data: All Open. */
  }
  return DEFAULT_LEAD_VIEW;
}

export function rememberLeadView(view: LeadView): void {
  try {
    localStorage.setItem(KEY, view);
  } catch {
    /* @silent:storage — the choice simply is not kept on this device. */
  }
}

/** The views worth pointing at from an empty one: never Archived, never itself. */
export function otherLeadViews(current: LeadView, all: readonly LeadView[]): LeadView[] {
  const rest = all.filter((v) => v !== current && v !== "archived");
  // All Open first: it is the one a reader most likely meant.
  return [...rest.filter((v) => v === "open"), ...rest.filter((v) => v !== "open")];
}

export type EmptyViewHint = { title: string; hint: string; switchTo: LeadView; switchLabel: string };

/**
 * The empty view's words, from the other views' totals, or null when every
 * other view is empty too (the page's ordinary empty state then stands).
 */
export function emptyViewHint(current: LeadView, totals: Partial<Record<LeadView, number>>, order: LeadView[]): EmptyViewHint | null {
  const found = order.filter((v) => (totals[v] ?? 0) > 0);
  if (!found.length) return null; // see nothingAnywhere: no view has a company to switch to
  const parts = found.map((v) => tv("{{n}} in {{view}}", { n: totals[v] ?? 0, view: tr(VIEW_LABEL[v]) }));
  return {
    title: tv("Nothing in {{view}}", { view: tr(VIEW_LABEL[current]) }),
    hint: `${parts.join(", ")}.`,
    switchTo: found[0],
    switchLabel: tv("Show {{view}}", { view: tr(VIEW_LABEL[found[0]]) }),
  };
}

/**
 * Every other view is empty too (and no search or filter narrows them): there is
 * no view to switch to, so the empty view says so and offers Capture Lead,
 * never a "Show All Open" that opens another empty list.
 */
export function nothingAnywhere(totals: Partial<Record<LeadView, number>> | null | undefined, order: LeadView[]): boolean {
  return !!totals && order.length > 0 && order.every((v) => (totals[v] ?? 0) === 0);
}
