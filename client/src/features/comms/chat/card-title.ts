/** The title of a shared record's card. Most are a number or a client's name; these are Praxis's own words, for one with neither. */
import { localName, tr } from "@/lib/i18n";
import { recordLabel } from "@/lib/record-label";
import type { ErpCard } from "@/lib/smartcomm-api";

const OURS: Record<string, () => string> = {
  "Draft invoice": () => tr("Draft invoice"),
  "Draft purchase order": () => tr("Draft purchase order"),
  "Supplier invoice": () => tr("Supplier invoice"),
  "Restricted record": () => tr("Restricted record"),
};

export const cardTitle = (card: Pick<ErpCard, "title" | "title_fr">): string => {
  const title = localName(card.title, card.title_fr);
  return OURS[title]?.() ?? (title && recordLabel(title));
};
