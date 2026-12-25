/**
 * CLIENT HEADINGS on screen — the twin of
 * src/services/documents/templates/client-headings.js, which prints them.
 *
 * A quotation and an invoice print one line per family ("Customs
 * Formalities"), also when it mixes disbursements with our own fees (owner,
 * 23/12/2026, QUO-02): the taxed and untaxed parts stand under the total. The
 * costing keeps every detailed line; its "By family" view shows the pricer
 * exactly what the client will read.
 * Change the rule here and in the template together.
 */
import { dictLabel } from "@/lib/dict-label";

export type HeadingRef = { code: string; name_fr?: string | null; name_en?: string | null; sort_order?: number | null };

/** What a line needs to be placed in a family. */
export type HeadedLine = {
  client_heading?: string | null;
  client_heading_code?: string | null;
  client_heading_fr?: string | null;
  client_heading_en?: string | null;
  is_disbursement?: boolean;
};

export type Heading = { key: string; fr: string; en: string; sort: number; custom: boolean };

export const OTHER_HEADING: Heading = { key: "OTHER", fr: "Autres Frais", en: "Other Charges", sort: 1000, custom: false };

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/** Override → registry match → custom; else the catalogue's heading; else Other. */
export function resolveHeading(l: HeadedLine, registry: HeadingRef[] = []): Heading {
  const custom = text(l.client_heading);
  if (custom) {
    const lc = custom.toLowerCase();
    const hit = registry.find(
      (r) => text(r.name_fr).toLowerCase() === lc || text(r.name_en).toLowerCase() === lc || text(r.code).toLowerCase() === lc,
    );
    if (hit)
      return {
        key: hit.code,
        fr: text(hit.name_fr) || text(hit.name_en),
        en: text(hit.name_en) || text(hit.name_fr),
        sort: Number.isFinite(Number(hit.sort_order)) && hit.sort_order != null ? Number(hit.sort_order) : 900,
        custom: false,
      };
    return { key: `custom:${lc}`, fr: custom, en: custom, sort: 500, custom: true };
  }
  const fr = text(l.client_heading_fr);
  const en = text(l.client_heading_en);
  if (fr || en)
    return { key: text(l.client_heading_code) || `ref:${(en || fr).toLowerCase()}`, fr: fr || en, en: en || fr, sort: 900, custom: false };
  return OTHER_HEADING;
}

/** A heading in the reader's language. */
export const headingLabel = (h: Heading) => dictLabel({ label_fr: h.fr, label_en: h.en }) || h.en;

export type Family<T> = {
  heading: Heading;
  /** What the family is made of: all paid for the client, all our own fees, or some of each. */
  nature: "disbursement" | "service" | "mixed";
  lines: { line: T; index: number }[];
};

/**
 * The rank of a family under a document's own order (meeting 6, G2) — the twin
 * of `familyRank` in the template's client-headings.js. Families the order
 * names come first, in its order; the rest follow in the registry's order.
 */
export function familyRanker(order: readonly string[] | null | undefined, sortOf: (h: Heading) => number) {
  const keys = (order || []).map((k) => String(k || "").trim().toLowerCase()).filter(Boolean);
  return (h: Heading) => {
    const at = keys.indexOf(h.key.toLowerCase());
    return at >= 0 ? at : keys.length + 1 + sortOf(h) / 10000;
  };
}

/** Group lines as the client document will print them, keeping each line's
 *  index so the view can edit the line in place. `order` is the document's own
 *  family order (G2); absent, the registry's. */
export function groupByFamily<T extends HeadedLine>(lines: T[], registry: HeadingRef[] = [], order: readonly string[] | null = null): Family<T>[] {
  const out = new Map<string, Family<T>>();
  lines.forEach((line, index) => {
    const heading = resolveHeading(line, registry);
    const nature = line.is_disbursement ? "disbursement" : "service";
    const f = out.get(heading.key);
    if (!f) out.set(heading.key, { heading, nature, lines: [{ line, index }] });
    else {
      f.lines.push({ line, index });
      if (f.nature !== nature) f.nature = "mixed";
    }
  });
  const sortOf = (h: Heading) => {
    const r = registry.find((x) => x.code === h.key);
    return r && r.sort_order != null ? Number(r.sort_order) : h.sort;
  };
  const rank = familyRanker(order, sortOf);
  return [...out.values()].sort((a, b) => rank(a.heading) - rank(b.heading) || headingLabel(a.heading).localeCompare(headingLabel(b.heading)));
}

/** The families of a document, in the order it prints them. */
export function familyKeysInOrder<T extends HeadedLine>(lines: T[], registry: HeadingRef[] = [], order: readonly string[] | null = null): Heading[] {
  return groupByFamily(lines, registry, order).map((f) => f.heading);
}

/** The value a line's `client_heading` takes to join a family: a registry
 *  heading is stored by its CODE (it survives a rename); a made-up one by its
 *  text; the catalogue default as null. */
export function headingValue(h: Heading | null): string | null {
  if (!h) return null;
  return h.custom ? h.en : h.key;
}
