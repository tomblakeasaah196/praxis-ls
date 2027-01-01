/** What a trip is called and how it is coloured, on its list and on its page. */
import type { Tone } from "@/components/ui/pill";
import type { Dispatch } from "@/lib/fleet-api";
import { dateFmt, labelOf, num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";

export const DISPATCH_LIST = "/fleet/dispatch";

export const TRIP_TONE: Record<string, Tone> = {
  ASSIGNED: "blue",
  OUT: "warn",
  RETURNED: "ok",
  CANCELLED: "bad",
};

const STATES: Record<string, string> = {
  ASSIGNED: "Assigned",
  OUT: "Out",
  RETURNED: "Returned",
  CANCELLED: "Cancelled",
};
export const tripState = (status: string): string => labelOf(STATES, status, "trip");

/** Its number, or its vehicle on one made before they were numbered. */
export const tripTitle = (d: Pick<Dispatch, "doc_number" | "registration">): string =>
  d.doc_number || (d.registration ? `${tr("Trip")} ${d.registration}` : tr("Trip"));

/** The day, and what the odometer read: "30 Dec 2026 · 48,200 km". Empty until it happened. */
export const passage = (at?: string | null, odometer?: number | null): string =>
  at ? [dateFmt(at), odometer != null && tv("{{n}} km", { n: num(odometer) })].filter(Boolean).join(" · ") : "";
