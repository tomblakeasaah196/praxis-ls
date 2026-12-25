/** The title of a shared record's card. Most are a number or a client's name; these are Praxis's own words, for one with neither. */
import { tr } from "@/lib/i18n";

const OURS: Record<string, () => string> = {
  "Draft invoice": () => tr("Draft invoice"),
  "Draft purchase order": () => tr("Draft purchase order"),
  "Supplier invoice": () => tr("Supplier invoice"),
  "Restricted record": () => tr("Restricted record"),
};

export const cardTitle = (title?: string | null): string => (title && OURS[title]?.()) || title || "";
