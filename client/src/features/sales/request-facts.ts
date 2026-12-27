/**
 * How the lead, request and costing request screens write a request's facts
 * (end-to-end test of 17/12/2026, rows E2E-18 and E2E-31).
 *
 *   - An Incoterm is written ONE way, the ICC's: "FCA (Free Carrier)",
 *     "DAP (Delivered at Place)". The shared label put a dash between the code
 *     and its name, and the file forms said "Delivered At Place", so the same
 *     term read two ways on two screens.
 *   - An empty value is empty. A dash a reader has to decode is not a value.
 *   - Containers read as a person counts them: "2 × 40' High Cube".
 */
import { incoterms, officeRegion, packageSizes } from "@shared";
import type { PackageSize } from "@praxis/shared/rules/packages";
import { tr, currentLocale } from "@/lib/i18n";
import { num } from "@/lib/format";

const isFr = () => currentLocale().startsWith("fr");

/** "FCA (Free Carrier)", "To be determined", "Not applicable", or "" for none. */
export function incotermText(code: string | null | undefined): string {
  const c = String(code || "").trim().toUpperCase();
  if (!c) return "";
  if (c === incoterms.NOT_SURE) return tr("To be determined");
  if (c === incoterms.NOT_APPLICABLE) return tr("Not applicable");
  const row = incoterms.INCOTERMS.find((i) => i.code === c);
  if (!row) return String(code);
  return `${row.code} (${isFr() ? row.name_fr : row.name_en})`;
}

/**
 * The office a client asked for in the portal (16030): "European Office", or that
 * they left it to us, which is an answer too. "" when nobody asked them.
 */
export function officeText(choice: string | null | undefined): string {
  if (choice === officeRegion.TEAM) return tr("Left to the team to choose");
  return officeRegion.nameOf(choice, isFr() ? "fr" : "en");
}

/** One line of the equipment a request asks for (15610). */
export type RequestContainer = { container_type_ref_id: string; qty: number };

/** The containers a row carries, whatever shape the API sent them in. */
export function containersOf(raw: unknown): RequestContainer[] {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is { container_type_ref_id: unknown; qty: unknown } => !!x && typeof x === "object")
    .map((x) => ({ container_type_ref_id: String(x.container_type_ref_id || ""), qty: Number(x.qty) || 0 }))
    .filter((x) => x.container_type_ref_id && x.qty > 0);
}

/** "2 × 40' High Cube, 1 × 20' Dry" from the lines and the type names. */
export function containersText(lines: RequestContainer[], nameOf: (id: string) => string | null | undefined): string {
  return lines
    .map((l) => {
      const name = nameOf(l.container_type_ref_id);
      return name ? `${l.qty} × ${name}` : "";
    })
    .filter(Boolean)
    .join(", ");
}

/** "4 of 120 × 80 × 100 cm", or the count alone when the client gave no size (E2E-19). */
export const packagesText = (count: unknown, sizes: unknown): string =>
  packageSizes.describe(count as number, sizes as PackageSize[], isFr() ? "fr" : "en", num);

/** A number with its unit, or "" when there is none: never a dash. */
export function withUnit(v: unknown, unit: string): string {
  if (v === null || v === undefined || v === "") return "";
  const n = Number(v);
  if (!Number.isFinite(n)) return "";
  return `${num(n)} ${unit}`;
}
