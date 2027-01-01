/**
 * Small shared pieces for the Operations screens.
 *
 * Pure helpers only — no React. The components that use them live in
 * `./components`, so a screen importing a formatter does not pull in JSX.
 *
 * Extracted in Phase 3 when `features/operations/pages.tsx` (928 lines, four
 * exported screens, a 200-line 360° modal and its five private sub-blocks) was
 * split one screen per file (audit F7 — 17 files over 400 lines, nothing inside
 * them reachable, testable or reusable from elsewhere).
 */
import type { Tone } from "@/components/ui/pill";
import { localName, tr } from "@/lib/i18n";
import type * as api from "@/lib/operations-api";

/**
 * Status → tone for the Operations vocabulary.
 *
 * Module-specific on purpose. `pill.statusTone` maps the generic lifecycle
 * words and would call OPEN "blue" everywhere; here OPEN is the start of an
 * operations file's life and IN_PROGRESS is the state that wants attention,
 * which is a different reading of the same tokens.
 */
const TONES: Record<string, Tone> = {
  OPEN: "blue",
  IN_PROGRESS: "warn",
  COMPLETED: "ok",
  CANCELLED: "bad",
  PENDING: "warn",
  DONE: "ok",
  DRAFT: "mute",
  SUBMITTED: "blue",
  CLEARED: "ok",
  DELIVERED: "ok",
};

export const tone = (s?: string | null): Tone =>
  TONES[String(s || "").toUpperCase()] || "mute";

/** "SEA_FREIGHT_IMPORT" → "Sea freight import". */
const humanizeKey = (k: string): string => {
  const s = String(k).replace(/_/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/*
 * The formatters below take STRUCTURAL subsets rather than `api.Dossier`.
 *
 * They are called with two different shapes now: the list row, and the 360's
 * own header (`DossierOverview["dossier"]`), which carries the same display
 * fields but is not the same type. Narrowing the parameter to the fields each
 * one actually reads lets both pass without a cast, and documents in the
 * signature what a caller has to supply.
 */
type ServiceNamed = Pick<
  api.Dossier,
  "service_key" | "service_name_en" | "service_name_fr"
>;
type Routed = Pick<api.Dossier, "pol" | "pod" | "place_receipt" | "place_delivery">;
type MilestoneCounted = Pick<api.Dossier, "milestone_total" | "milestone_done">;

/** The service in the reader's language. Empty when the file names none. */
export const serviceLabel = (r: ServiceNamed): string =>
  localName(r.service_name_en, r.service_name_fr) || (r.service_key ? humanizeKey(r.service_key) : "");

/** `/operations/files/<id>`, the file's own address, and one of its tabs. */
export const filePath = (fileId: string, tab?: string) =>
  `/operations/files/${encodeURIComponent(fileId)}${tab && tab !== "details" ? `?tab=${tab}` : ""}`;

/**
 * "Shanghai → Douala → N'Djamena": where a file goes, in order, with a "?" for an
 * end nobody has filled in. Empty when it names no place.
 *
 * A file whose goods we collect starts at the place of collection, whether or not
 * it has a port (OPS-4: an EXW file that began at the port read as if it had lost
 * it). The Details tab draws the same line from the service's own form
 * (`routeLabel` in shipment_details.rules.js), so change both.
 */
export function routeLabel(r: Routed): string {
  const stops = (...places: (string | null | undefined)[]) => places.filter((place, i, all) => place && place !== all[i - 1]);
  const from = stops(r.place_receipt, r.pol);
  const to = stops(r.pod, r.place_delivery);
  return from.length || to.length ? [...(from.length ? from : ["?"]), ...(to.length ? to : ["?"])].join(" → ") : "";
}

/**
 * What to say of a file whose service asks where the goods leave from and that
 * has no such place (OPS-13). The server says when (`origin_missing`); the word
 * follows how the goods travel, as the service's own form does.
 */
export const originMissingLabel = (serviceKey?: string | null): string => {
  const words = String(serviceKey || "").toUpperCase().split("_");
  if (words.includes("AIR")) return tr("Departure airport missing");
  if (words.includes("RAIL")) return tr("Departure station missing");
  return tr("Port of loading missing");
};

/** A file's milestone completion, 0-100. */
export const milestonePct = (r: MilestoneCounted): number =>
  r.milestone_total
    ? Math.round((100 * (r.milestone_done || 0)) / r.milestone_total)
    : 0;

/**
 * What to call the number of the file's transport document, by how the goods
 * travel: the word the service's own form uses, cut short because it rides on
 * one line with the client and the route.
 *
 * Read off the words of the service's key ("SEA_FREIGHT_IMPORT",
 * "END_TO_END_AIR_FREIGHT"), so a service a tenant adds under the same names is
 * covered. One that carries nothing never has a number to label.
 */
export const transportRefLabel = (serviceKey?: string | null): string => {
  const words = String(serviceKey || "").toUpperCase().split("_");
  if (words.includes("AIR")) return tr("AWB");
  if (words.includes("RAIL")) return tr("Rail Waybill");
  if (words.includes("INLAND") || words.includes("ROAD")) return tr("Waybill");
  if (words.includes("CUSTOMS")) return tr("BL/AWB");
  return tr("BL");
};
