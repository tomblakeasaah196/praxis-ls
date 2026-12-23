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
import type * as api from "@/lib/operations-api";
import { readerName } from "@/lib/dict-label";
import { tr, trc, tv } from "@/lib/i18n";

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

/** An operations file's state, in words and in the reader's language. "Open" is
 *  also the verb on a button, hence its context (see `trc`). */
const FILE_STATUS: Record<string, string> = {
  DRAFT: "Draft",
  IN_PROGRESS: "In Progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};
export const fileStatus = (s?: string | null): string => {
  const k = String(s || "").toUpperCase();
  if (k === "OPEN") return trc("Open", "state");
  return FILE_STATUS[k] ? tr(FILE_STATUS[k]) : humanizeKey(s);
};

/** "SEA_FREIGHT_IMPORT" → "Sea freight import". Empty when there is none. */
export const humanizeKey = (k?: string | null): string => {
  if (!k) return "";
  const s = String(k).replace(/_/g, " ").toLowerCase();
  return tr(s.charAt(0).toUpperCase() + s.slice(1));
};

/** id → name lookup from a list payload. */
export const nameMap = <T extends Record<string, unknown>>(
  rows: T[] | null,
  idKey: string,
  nameKey: string,
) => {
  const m: Record<string, string> = {};
  (rows || []).forEach((r) => {
    m[String(r[idKey])] = String(r[nameKey] ?? "");
  });
  return m;
};

/*
 * The three formatters below take STRUCTURAL subsets rather than `api.Dossier`.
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
type Routed = Pick<api.Dossier, "pol" | "pod">;
type MilestoneCounted = Pick<api.Dossier, "milestone_total" | "milestone_done">;

/** How far a forecast sits from what was promised: "2 days later", "1 day earlier". */
export const gapLabel = (days: number): string => {
  if (!days) return "";
  if (days > 0) return days === 1 ? tr("1 day later") : tv("{{n}} days later", { n: days });
  return days === -1 ? tr("1 day earlier") : tv("{{n}} days earlier", { n: -days });
};

/** Service label for an operations file: the service type's name, in the
 *  reader's language. */
export const serviceLabel = (r: ServiceNamed): string =>
  readerName(r.service_name_en, r.service_name_fr) || humanizeKey(r.service_key);

/** "Shanghai → Douala", or nothing when neither end is recorded. */
export const routeLabel = (r: Routed): string =>
  r.pol || r.pod ? `${r.pol || "?"} → ${r.pod || "?"}` : "";

/** A file's milestone completion, 0-100. */
export const milestonePct = (r: MilestoneCounted): number =>
  r.milestone_total
    ? Math.round((100 * (r.milestone_done || 0)) / r.milestone_total)
    : 0;

/**
 * The short label for the transport document — what to say next to the number
 * on a header meta line. A sea file's document is a Bill of Lading, an air
 * file's is a MAWB, a road file's is a Waybill, a rail file's is a CIM. The
 * legacy string "BL / MAWB" was correct for none of them, and read as "we did
 * not care which".
 *
 * Kept short (2-4 characters where possible) because it rides on a comma-
 * separated meta strip beside client / route / ETA and has to stay readable at
 * that density. The full label ("Bill of Lading") lives on the shipment-details
 * form, driven by the service-type field seed (9092).
 */
export const transportRefLabel = (serviceKey?: string | null): string => {
  const k = String(serviceKey || "").toUpperCase();
  if (k === "AIR") return "MAWB";
  if (k === "INLAND" || k === "ROAD") return "Waybill";
  if (k.startsWith("RAIL") || k === "END_TO_END_RAIL") return "CIM";
  if (k === "SEA" || k === "HINTERLAND" || k === "PROJECT") return "BL";
  // A service type without a transport document (WAREHOUSING, CUSTOMS-only,
  // brokerage) never carries a `bl_mawb`, so this branch is only reached by a
  // service we have not named — the neutral word is truer than a wrong one.
  return "Transport ref";
};

/**
 * The TRANSIT ORDER lifecycle tones, and what each state means in words.
 *
 * Deliberately NOT `tone` above, which maps the generic operations vocabulary:
 * here ISSUED means "out for signature, waiting on someone else" (warn) rather
 * than the neutral it would otherwise read as, and LODGED is the successful end
 * of the road rather than merely another status.
 *
 * Here rather than in the screen because three files now render this lifecycle
 * — the list, the 360 and the form — and a status colour that disagrees with
 * itself across two of them is worse than no colour at all.
 */
const TRANSIT_TONES: Record<string, Tone> = {
  DRAFT: "mute",
  ISSUED: "warn",
  SIGNED: "blue",
  LODGED: "ok",
  CANCELLED: "bad",
};

export const transitTone = (s?: string | null): Tone =>
  TRANSIT_TONES[String(s || "")] || "mute";

export const TRANSIT_STATUS_HINT: Record<string, string> = {
  DRAFT: "Not numbered yet. Nothing is sent until you issue it.",
  ISSUED: "Numbered and out for the client's signature.",
  SIGNED: "Client-signed copy on file: you may lodge the declaration.",
  LODGED: "Declaration filed. This order is final.",
  CANCELLED: "Withdrawn. The number is retained and not re-used.",
};

/**
 * The DELIVERY NOTE lifecycle tone.
 *
 * ISSUED is `warn` — goods are out and nobody has signed yet, which is an open
 * obligation rather than a neutral fact. DELIVERED is the successful end of the
 * road. Here, not in the screen, for the same reason as the transit order's:
 * the list, the 360 and the progress panel all render it.
 */
const DELIVERY_TONES: Record<string, Tone> = {
  DRAFT: "mute",
  ISSUED: "warn",
  DELIVERED: "ok",
  CANCELLED: "bad",
};

export const deliveryTone = (s?: string | null): Tone =>
  DELIVERY_TONES[String(s || "")] || "mute";
