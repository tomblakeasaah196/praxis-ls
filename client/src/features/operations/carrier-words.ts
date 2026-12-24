/** The kinds of carrier in words. */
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
