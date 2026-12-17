/**
 * Which Leads view opens, and what an empty one says (CRM-02, ENG-07).
 *
 * Leads used to open on My Next Steps. For someone with no next step of their
 * own that list is empty, and the CEO read "zero leads" while All Open held
 * them. Then it remembered the last view per device. Now it always opens on
 * All, the whole pipeline, and Mine is one click (owner 17/12/2026). An empty
 * view counts the others, so it can say "Nothing in Mine. 3 in All" and switch
 * in one click.
 */
import { tr, tv } from "@/lib/i18n";
import { VIEW_LABEL, type LeadView } from "@/lib/lead-api";

export const DEFAULT_LEAD_VIEW: LeadView = "open";

/** The views worth pointing at from an empty one: never Archived, never itself. */
export function otherLeadViews(current: LeadView, all: readonly LeadView[]): LeadView[] {
  const rest = all.filter((v) => v !== current && v !== "archived");
  // All first: it is the one a reader most likely meant.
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
