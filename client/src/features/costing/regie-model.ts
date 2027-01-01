/** How an advance (régie) says its state: its tone and its words, shared by every screen that lists one. */
import { tr, trc } from "@/lib/i18n";
import type { Regie, RegieRetirementKind } from "@/lib/costing-api";
import type { Tone } from "@/components/ui/pill";

const STATE_TONE: Record<string, Tone> = {
  ISSUED: "blue",
  PARTIALLY_JUSTIFIED: "warn",
  JUSTIFIED: "ok",
  AGED_UNJUSTIFIED: "bad",
  QUERIED: "orange",
};
export const regieTone = (s?: string | null): Tone =>
  STATE_TONE[String(s || "").toUpperCase()] || "mute";

const STATE_LABEL: Record<string, string> = {
  ISSUED: "Issued",
  PARTIALLY_JUSTIFIED: "Partly Justified",
  JUSTIFIED: "Justified",
  AGED_UNJUSTIFIED: "Aged Unjustified",
  QUERIED: "Queried",
};
/** An advance's state in words. They agree with « avance » in French. */
export const regieStateLabel = (s?: string | null) =>
  trc(STATE_LABEL[String(s || "").toUpperCase()] || String(s || "—"), "advance");

/** Where a cash advance lives. */
export const CASH_ADVANCE_BASE = "/payments/advances";

/** What an advance is called: its number, or what it is until it has one. */
export const advanceName = (a: Pick<Regie, "doc_number" | "ref">): string => a.doc_number || a.ref || tr("Cash Advance");

/** What accounts for a part of an advance. */
export const KIND_LABEL: Record<RegieRetirementKind, string> = {
  RECEIPT: "Receipt",
  CASH_RETURN: "Cash Returned",
  WRITE_OFF: "Written Off",
};
