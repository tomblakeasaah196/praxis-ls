/**
 * Container types, read the same way everywhere.
 *
 * `dictionary_ref` kind CONTAINER_TYPE is now read by three screens — the
 * dossier's container editor, the expense-rate grid, and the finder's equipment
 * step — and each of them wants the same two things: the list grouped by
 * `extra.family` (twenty-two flat options is a list nobody reads to the bottom
 * of) and one label to show. Three copies of that is how two of them end up
 * grouping "OTHER" differently, so it lives here once.
 */
import type { DictRef } from "@/lib/masterdata-api";
import { localName, tr } from "@/lib/i18n";

/** The seeded families in words. A family a tenant invented keeps its own text. */
const FAMILY: Record<string, string> = {
  DRY: "Dry",
  REEFER: "Reefer",
  FLATRACK: "Flat Rack",
  OPENTOP: "Open Top",
  ISOTANK: "ISO Tank",
  VENTILATED: "Ventilated",
  BULK: "Dry Bulk",
  OTHER: "Other Types",
};

/** A family as a person reads it: "Flat Rack", not FLATRACK. */
export const familyName = (code: string): string => (FAMILY[code] ? tr(FAMILY[code]) : code);

/** Group by family, preserving the server's sort order within each group, each
 *  group named as the reader's language has it.
 *  A type with no `family` lands in OTHER rather than vanishing — a tenant
 *  row created before the field was captured is still pickable. */
export function groupTypes(types: DictRef[]): [string, DictRef[]][] {
  const out = new Map<string, DictRef[]>();
  for (const t of types) {
    const fam = t.extra?.family || "OTHER";
    if (!out.has(fam)) out.set(fam, []);
    out.get(fam)!.push(t);
  }
  return [...out].map(([family, list]) => [familyName(family), list]);
}

/** The name to show, in the reader's language, then the code. The code is never
 *  blank, so a row always renders as something a person can point at. */
export const typeLabel = (t: Pick<DictRef, "name_en" | "name_fr" | "code">) =>
  localName(t.name_en, t.name_fr) || t.code;

/** The same name for a container joined onto a line, a request or a file:
 *  "40' HC", never FT40HC. Blank when the line has no container. */
export const boxName = (l: {
  container_type_en?: string | null;
  container_type_fr?: string | null;
  container_type_code?: string | null;
}) => localName(l.container_type_en, l.container_type_fr) || l.container_type_code || "";

/** What people call a refrigerated box in either language. Never shown: only
 *  searched, so it is not translated. */
const REEFER_WORDS = "reefer frigo frigorifique réfrigéré refrigerated"; // @french:keep search words in both languages

/** The other words a type is found by in a list's search (FIL-08): the
 *  dictionary row's own aliases, and the reefer words for the reefer family. */
export const searchWords = (t: Pick<DictRef, "code" | "extra">) =>
  [
    ...(t.extra?.aliases ?? []),
    t.extra?.family === "REEFER" || t.code === "REEFER" ? REEFER_WORDS : "",
  ].join(" ").trim();

/** TEU for one type, 0 when the registry row never got one. Callers total on
 *  this, which is exactly why the API refuses to create a type without it. */
export const teuOf = (t?: DictRef | null) => Number(t?.extra?.teu) || 0;
