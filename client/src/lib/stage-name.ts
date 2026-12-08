/**
 * A file stage's name in the reader's language (live QA 08/12/2026, OUT-3).
 *
 * `milestone_instance.label` is the chain's French name and `label_en` its
 * English one. A French reader gets the French name, everyone else the English
 * one, falling back to whichever exists when a tenant's own stage has only one.
 *
 * The same rule as `stageName()` in features/workspace/labels.ts, which the My
 * Workspace screens use; this copy sits in lib/ so screens outside Workspace
 * (Control Tower, client 360, service types, Q-Tickets) need not import from a
 * feature folder.
 */
import i18n from "i18next";

export function stageLabel(
  label: string | null | undefined,
  labelEn?: string | null,
): string {
  const fr = (i18n.language || "").toLowerCase().startsWith("fr");
  return (fr ? label || labelEn : labelEn || label) || "";
}
