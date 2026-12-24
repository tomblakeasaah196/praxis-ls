/** The kinds of carrier in words, and the code a carrier's name becomes. */
import { tr } from "@/lib/i18n";
import type { RateProviderKind } from "@/lib/masterdata-api";

const KIND: Record<RateProviderKind, string> = {
  SHIPPING_LINE: "Shipping Line",
  AIRLINE: "Airline",
  TRUCKING: "Road Haulier",
  RAIL: "Railway",
  BARGE: "Barge",
  COURIER: "Courier",
  PORT_AUTHORITY: "Port Authority",
  CUSTOMS_AUTHORITY: "Customs Authority",
  OTHER: "Other",
};

/** The kinds a field takes, from its definition (`TRUCKING,RAIL`). None means any. */
export const carrierKinds = (field: { ref_kind?: string | null } | null | undefined) =>
  (field?.ref_kind || "")
    .split(",")
    .map((k) => k.trim().toUpperCase())
    .filter(Boolean) as RateProviderKind[];

export const carrierKindLabel = (kind: RateProviderKind) => tr(KIND[kind] ?? kind);

/** Same rule as 0634's backfill, so the two cannot mint two rows for one name. */
export const codeFromName = (name: string) =>
  name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
