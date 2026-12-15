import type * as api from "@/lib/site-settings-api";
import type { Key } from "./website-ai-profile";

/**
 * What About and Proof already say, per field. Each read is optional: a
 * reader who cannot open one simply gets no suggestion for its fields.
 */
export function suggestionsFrom(
  about: api.SiteAbout | null,
  leaders: api.Leader[],
  credentials: api.Credential[],
): Partial<Record<Key, string>> {
  const out: Partial<Record<Key, string>> = {};
  const summary = (about?.summary_en || about?.summary_fr || "").trim();
  if (summary) out.summary = summary;
  if (about?.founded_year) out.founded = String(about.founded_year);
  if (about?.headquarters?.trim()) out.offices = about.headquarters.trim();
  const people = leaders
    .filter((l) => l.is_active !== false && !l.entity_id)
    .map((l) => [l.full_name, l.role_en || l.role_fr].filter(Boolean).join(", "));
  if (people.length) out.leadership = people.join("\n");
  const creds = credentials
    .filter((c) => c.is_active !== false)
    .map((c) => [c.name, c.issuer].filter(Boolean).join(", "));
  if (creds.length) out.credentials = creds.join("\n");
  return out;
}
