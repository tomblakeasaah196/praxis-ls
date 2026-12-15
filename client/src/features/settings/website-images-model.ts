import * as React from "react";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/site-brand-api";

export type AltDraft = { en: string; fr: string };

export type AltDrafts = Record<string, AltDraft>;

/** Every slot, read once per card and re-read after an upload or removal. */
export function useSiteImageSlots() {
  const [slots, setSlots] = React.useState<api.ImageSlot[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const reload = React.useCallback(async () => {
    try {
      setSlots(await api.listImages());
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);
  React.useEffect(() => {
    void reload();
  }, [reload]);
  return { slots, error, reload };
}

export const altDraftsOf = (slots: api.ImageSlot[] | null): AltDrafts =>
  Object.fromEntries((slots || []).map((s) => [s.key, { en: s.alt_en || "", fr: s.alt_fr || "" }]));

/** The slots among `keys` whose description changed. */
export function changedAlts(slots: api.ImageSlot[] | null, drafts: AltDrafts, keys: string[]): string[] {
  return keys.filter((k) => {
    const s = (slots || []).find((x) => x.key === k);
    const d = drafts[k];
    if (!s || !d) return false;
    return d.en.trim() !== (s.alt_en || "") || d.fr.trim() !== (s.alt_fr || "");
  });
}

export async function saveChangedAlts(slots: api.ImageSlot[] | null, drafts: AltDrafts, keys: string[]) {
  for (const k of changedAlts(slots, drafts, keys)) {
    const d = drafts[k];
    await api.saveImageAlt(k, { alt_en: d.en.trim() || null, alt_fr: d.fr.trim() || null });
  }
}
