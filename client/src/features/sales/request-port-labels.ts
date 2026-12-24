/**
 * What the two ends of a sea or air request are called, and the words for one
 * still to confirm (PRT-05). Beside the components that use them, so the request
 * card, the request panel and the request form say the same thing.
 */
import { quotePorts } from "@shared";
import { tr } from "@/lib/i18n";

export type RouteEnd = "origin" | "destination";
export type PortKind = "SEAPORT" | "AIRPORT";

/** SEAPORT on a sea service, AIRPORT on an air one, null for any other card. */
export const portKindOf = (card: string | null | undefined): PortKind | null => quotePorts.kindOfCard(card);

export function endLabel(kind: PortKind | null, end: RouteEnd): string {
  if (kind === "SEAPORT") return end === "origin" ? tr("Port of Loading") : tr("Port of Discharge");
  if (kind === "AIRPORT") return end === "origin" ? tr("Departure Airport") : tr("Arrival Airport");
  return end === "origin" ? tr("Origin") : tr("Destination");
}

export function portToConfirmLabel(kind: PortKind, count: number): string {
  if (kind === "AIRPORT") return count > 1 ? tr("Airports to Confirm") : tr("Airport to Confirm");
  return count > 1 ? tr("Ports to Confirm") : tr("Port to Confirm");
}
