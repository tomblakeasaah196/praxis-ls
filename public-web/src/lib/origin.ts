import type { PlaceKind, PortChoice } from "./port-search";

/**
 * Where a client's goods leave from, asked as they accept (OPS-13): what the
 * server asks, and what it is answered. The field is
 * `components/ui/origin-question.tsx`. Nothing of the port search is imported
 * here but its types, so a page can ask without carrying it.
 */

/** The shortest name the server takes (`@praxis/shared` shipmentStart). */
const MIN_LETTERS = 2;

export type OriginAsked = {
  /** The service's own question: "Port of Loading (POL)", "Origin Airport". */
  label: string;
  /** The library it is picked from; null for a station or a place, which is typed. */
  kind: PlaceKind | null;
};
export type OriginValue = { text: string; choice: PortChoice | null; unknown: boolean };
export const NO_ORIGIN: OriginValue = { text: "", choice: null, unknown: false };

export type OriginAnswer = { origin_port?: string; origin_place_id?: string; origin_unknown?: true };

/** The answer as the server takes it, or null while there is none. */
export function originAnswer(v: OriginValue): OriginAnswer | null {
  if (v.unknown) return { origin_unknown: true };
  const port = v.text.trim();
  if (port.length < MIN_LETTERS) return null;
  return { origin_port: port, ...(v.choice ? { origin_place_id: v.choice.geo_place_id } : {}) };
}
