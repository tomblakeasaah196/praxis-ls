/**
 * The website's photographs, one slot at a time, drawn on the card of the
 * page they appear on (D8): the Home hero and steps on Home, each page's hero
 * on its own card, the About bands in About.
 *
 * ── UPLOAD ON PICK, DESCRIPTION ON SAVE ───────────────────────────────────
 *
 * A picture goes up the moment it is picked (`ImageUpload`, the upload
 * engine), because an upload that waited for Save would leave a stored file
 * nothing points at. Its description is text like the rest of the card and is
 * saved with the card's Save (`saveChangedAlts`).
 *
 * ── GENERATED IMAGERY IS ALLOWED HERE, AND ONLY HERE ──────────────────────
 *
 * Every slot here is an atmosphere slot (13789): it pictures no named person
 * and no company's mark, so a generated scene is honest. A portrait never is,
 * which is why portraits are uploaded on the person, in About.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ImageUpload } from "@/components/ui/image-upload";
import { Field } from "@/components/settings/controls";
import { tr } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { fileToDataUrl } from "@/lib/image-compress";
import * as api from "@/lib/site-brand-api";
import { useCan } from "@/lib/route-access";
import { useRequiredSiteLanguage, languageName } from "@/lib/site-languages";

const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));

/** The smallest derivative there is, or the original: a thumbnail. */
function thumbUrl(slot: api.ImageSlot): string | null {
  if (!slot.doc_id) return null;
  const v = slot.variants;
  const base = `/api/tenant/public/site/media/${encodeURIComponent(slot.doc_id)}`;
  if (v && v.widths.length && v.formats.includes("webp")) return `${base}/${v.widths[0]}.webp`;
  return base;
}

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

type Confirm = (o: {
  title: string;
  body?: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
}) => Promise<boolean>;

/**
 * One photograph: the picture, where it came from, the upload, and its
 * description in the site's languages.
 */
export function PhotoSlot({
  slot,
  alt,
  onAlt,
  onChanged,
  confirm,
  fallbackUrl,
}: {
  slot: api.ImageSlot;
  alt: AltDraft;
  onAlt: (next: AltDraft) => void;
  onChanged: () => void;
  confirm: Confirm;
  /** What the site shows while the slot is empty (the Home hero's earlier
   *  photograph, kept in branding). */
  fallbackUrl?: string | null;
}) {
  const [provenance, setProvenance] = React.useState<api.ImageProvenance>(slot.provenance || "generated");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const id = React.useId();
  // Uploading, describing and removing a photograph are `edit` on the website
  // module (site_brand.routes.js).
  const can = useCan("MOD-80");
  const editable = can("edit");
  const required = useRequiredSiteLanguage();
  const halves: ("en" | "fr")[] = required === "fr" ? ["fr", "en"] : ["en", "fr"];
  const thumb = thumbUrl(slot) || fallbackUrl || null;

  async function remove() {
    const ok = await confirm({
      title: tr("Take This Photograph Off the Website?"),
      body: tr("The band shows no picture until another is uploaded. The file is archived, not deleted."),
      confirmLabel: tr("Remove Photograph"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setErr(null);
    try {
      await api.removeImage(slot.key);
      onChanged();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-[180px_1fr]">
      <div className="space-y-2">
        <div className="aspect-[4/3] w-full overflow-hidden rounded-md border border-[var(--border)] bg-[var(--muted)]">
          {thumb ? (
            <img src={thumb} alt={tr("Current photograph")} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
              {tr("No photograph")}
            </div>
          )}
        </div>
        <p className="micro">{`${tr(slot.label)} · ${slot.aspect}`}</p>
      </div>

      <div className="min-w-0 space-y-3">
        {editable && (
          <>
            <Field
              label={tr("Where This Photograph Came From")}
              about={tr("A generated scene is fine in these bands: none of them shows a named person or another company's mark. Portraits are uploaded on the person, in About, and must be real photographs.")}
            >
              <select
                id={`${id}-prov`}
                className="h-9 w-full max-w-md rounded-md border border-input bg-card px-2 text-sm"
                value={provenance}
                disabled={busy}
                onChange={(e) => setProvenance(e.target.value as api.ImageProvenance)}
              >
                <option value="owned">{tr("Ours: we took it")}</option>
                <option value="licensed">{tr("Licensed: we have the right to use it")}</option>
                <option value="generated">{tr("Generated: an illustration of the scene")}</option>
              </select>
            </Field>
            <ImageUpload<{ doc_id: string }>
              profile="photo"
              accept="image/png,image/jpeg,image/webp"
              maxBytes={api.IMAGE_LIMITS.maxBytes}
              disabled={busy}
              label={slot.doc_id ? tr("Replace Photograph") : tr("Upload Photograph")}
              hint={`JPEG, PNG or WebP · ${slot.aspect} · ${api.IMAGE_LIMITS.minWidth} px · ${mb(api.IMAGE_LIMITS.maxBytes)} MB`}
              send={async (file, ctx) =>
                api.uploadImage(
                  slot.key,
                  {
                    provenance,
                    data_url: await fileToDataUrl(file),
                    original_name: file.name,
                    alt_en: alt.en.trim() || null,
                    alt_fr: alt.fr.trim() || null,
                  },
                  ctx.onProgress,
                )
              }
              onAllComplete={() => onChanged()}
            />
          </>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {halves.map((half, i) => (
            <Field
              key={half}
              label={`${tr("Description")} (${languageName(half)})`}
              about={
                i === 0
                  ? tr("What a screen reader says for the picture, and what a search engine reads. Describe the scene in a few words: a container quay at dusk, a truck on a laterite road.")
                  : undefined
              }
            >
              <Input
                id={`${id}-alt-${half}`}
                value={alt[half]}
                maxLength={200}
                readOnly={!editable}
                onChange={(e) => onAlt({ ...alt, [half]: e.target.value })}
              />
            </Field>
          ))}
        </div>

        {editable && slot.doc_id ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove()}>
            {tr("Remove Photograph")}
          </Button>
        ) : null}

        {err ? (
          <p role="alert" className="text-xs text-destructive">
            {err}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The photographs among `keys`, each with its description, for a card that
 * owns them. A slot the server does not list (an older API) is skipped.
 */
export function PhotoSlots({
  keys,
  slots,
  drafts,
  onDrafts,
  onChanged,
  confirm,
  fallbackUrls,
}: {
  keys: string[];
  slots: api.ImageSlot[] | null;
  drafts: AltDrafts;
  onDrafts: (next: AltDrafts) => void;
  onChanged: () => void;
  confirm: Confirm;
  fallbackUrls?: Record<string, string | null | undefined>;
}) {
  const shown = keys
    .map((k) => (slots || []).find((s) => s.key === k))
    .filter((s): s is api.ImageSlot => Boolean(s));
  if (!shown.length) return null;
  return (
    <ul className="flex flex-col divide-y divide-[var(--border)]">
      {shown.map((slot) => (
        <li key={`${slot.key}-${slot.doc_id || "none"}`} className="py-4 first:pt-0 last:pb-0">
          <PhotoSlot
            slot={slot}
            alt={drafts[slot.key] ?? { en: slot.alt_en || "", fr: slot.alt_fr || "" }}
            onAlt={(next) => onDrafts({ ...drafts, [slot.key]: next })}
            onChanged={onChanged}
            confirm={confirm}
            fallbackUrl={fallbackUrls?.[slot.key]}
          />
        </li>
      ))}
    </ul>
  );
}
