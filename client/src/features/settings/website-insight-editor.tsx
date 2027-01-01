/**
 * One article: what it is called, where it lives, and what it says.
 *
 * ── ONE SAVE, NOT A SAVE PER FIELD ────────────────────────────────────────
 *
 * The pages editor autosaves each block as it is touched, because a block is a
 * small independent object and a writer rearranges ten of them in a minute. An
 * article is one long text somebody is in the middle of writing, and a save on
 * every keystroke-settled field would push half-written prose to the server and
 * make the undo story "whatever was last flushed". So: a dirty flag, one Save,
 * and a warning before leaving with unsaved work.
 *
 * ── WHY THE SLUG IS SUGGESTED AND NOT IMPOSED ─────────────────────────────
 *
 * It is the article's public address, so once it is published somewhere it is a
 * link somebody may have sent. The field is prefilled from the headline while it
 * is empty and left alone the moment a person types in it — the same behaviour
 * the service Website tab has, so the two do not teach different habits.
 *
 * ── THE COVER SAVES IMMEDIATELY, THE TEXT DOES NOT ────────────────────────
 *
 * Everything else on this screen waits for Save. The cover does not, and the
 * inconsistency is deliberate: an upload is a round trip that returns a
 * document id, and holding that id in local state until somebody presses Save
 * would mean a file already in the vault, already scoped for public serving,
 * that the article does not yet point at — an orphan if the tab is closed. So
 * the upload IS the save for that one field, and the response replaces the row.
 */
import * as React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { pageShell } from "@/lib/layout";
import { cn } from "@/lib/cn";
import { PageHeader } from "@/components/data-list";
import { HubCrumb } from "@/components/tabbed-hub";
import { SettingsCard } from "@/components/settings/controls";
import { Field } from "@/components/ui/modal";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateField } from "@/components/ui/date-field";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { PinDialog } from "./website-insight-pin";
import { ArticleActions } from "./website-insight-actions";
import { fmtDay } from "./website-insight-dates";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { FileDrop, fileDropProps } from "@/components/ui/file-drop";
import { useUpload } from "@/lib/use-upload";
import { fileToDataUrl } from "@/lib/image-compress";
import { Callout } from "@/components/ui/callout";
import { RecordDetails } from "@/components/record-details";
import { useResource, errMsg } from "@/lib/use-resource";
import { slug as suggestSlug, isValidSlug } from "@/lib/slug";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/insights-api";
import { useCan } from "@/lib/route-access";
import { SameInTestAndLive } from "./website-nav";

const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
/** Mirrors `GALLERY_MAX` in the insight service, which enforces it. Stated here
 *  so the button disables instead of the upload 422-ing. */
const GALLERY_MAX = 12;

/** The editable half of the row, as strings — every field the form writes.
 *  `null` upstream becomes "" here and "" becomes `null` on the way back, so a
 *  cleared field is a cleared field rather than a translated-to-nothing empty
 *  string on a public page. */
type Draft = {
  title_fr: string; title_en: string;
  slug_fr: string; slug_en: string;
  excerpt_fr: string; excerpt_en: string;
  body_fr: string; body_en: string;
  meta_title_fr: string; meta_title_en: string;
  meta_description_fr: string; meta_description_en: string;
  tags: string;
  kind: api.InsightKind;
  /* 14680. The byline as printed, and the article's date as a day. */
  byline_name: string;
  byline_role: string;
  published_at: string;
};

const EMPTY: Draft = {
  title_fr: "", title_en: "",
  slug_fr: "", slug_en: "",
  excerpt_fr: "", excerpt_en: "",
  body_fr: "", body_en: "",
  meta_title_fr: "", meta_title_en: "",
  meta_description_fr: "", meta_description_en: "",
  tags: "",
  kind: "article",
  byline_name: "",
  byline_role: "",
  published_at: "",
};

/** The stored instant as the day it prints as. Days are stored at noon UTC
 *  (see the validator), so the UTC date is the day in every time zone. */
const toDay = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
};

const s = (v: string | null | undefined) => v ?? "";
const orNull = (v: string) => (v.trim() ? v.trim() : null);

function toDraft(row: api.InsightArticle): Draft {
  return {
    title_fr: s(row.title_fr), title_en: s(row.title_en),
    slug_fr: s(row.slug_fr), slug_en: s(row.slug_en),
    excerpt_fr: s(row.excerpt_fr), excerpt_en: s(row.excerpt_en),
    body_fr: s(row.body_fr), body_en: s(row.body_en),
    meta_title_fr: s(row.meta_title_fr), meta_title_en: s(row.meta_title_en),
    meta_description_fr: s(row.meta_description_fr),
    meta_description_en: s(row.meta_description_en),
    tags: (row.tags || []).join(", "),
    /* A row written before 13784 can arrive without a `kind` — from a cache, or
       from a deploy mid-roll. It is an article: that is what everything was
       before the column existed, and it is the column's own default. */
    kind: row.kind === "announcement" ? "announcement" : "article",
    byline_name: s(row.byline_name),
    byline_role: s(row.byline_role),
    published_at: toDay(row.published_at),
  };
}

export function WebsiteInsightEditorPage() {
  const { articleId = "" } = useParams();
  const nav = useNavigate();
  // Every write on an article (save, pin, cover, byline photo, gallery) is
  // `edit` on the website module (insight.routes.js). A reader opens it to read.
  const can = useCan("MOD-80");
  const editable = can("edit");
  const { data, error, loading, reload } = useResource(
    () => api.fetchInsight(articleId),
    [articleId],
  );

  const [draft, setDraft] = React.useState<Draft>(EMPTY);
  const [dirty, setDirty] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [leaving, setLeaving] = React.useState(false);
  // Once somebody has typed in a slug box it is theirs, even if they clear it.
  const [slugTouched, setSlugTouched] = React.useState(false);
  const [coverBusy, setCoverBusy] = React.useState(false);
  const [coverError, setCoverError] = React.useState<string | null>(null);
  const [removingCover, setRemovingCover] = React.useState(false);
  const [pinning, setPinning] = React.useState(false);
  const [pinError, setPinError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (data) {
      setDraft(toDraft(data));
      setDirty(false);
      setSlugTouched(Boolean(data.slug_fr || data.slug_en));
    }
  }, [data]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setDirty(true);
  };

  /* Suggested from the headline while the writer has not touched either box.
     Not applied on save — shown in the field, so what they see is what will be
     stored and there is no surprise address on a published article. */
  const suggestedFr = suggestSlug(draft.title_fr, articleId);
  const suggestedEn = suggestSlug(draft.title_en || draft.title_fr, articleId);
  /* Only the address of the language the piece is written in is suggested. An
     English-only article given a French address too would carry a second URL
     for a page that does not exist in French. */
  const slugFr = slugTouched
    ? draft.slug_fr
    : draft.slug_fr || (draft.title_fr.trim() ? suggestedFr : "");
  const slugEn = slugTouched
    ? draft.slug_en
    : draft.slug_en || (draft.title_en.trim() ? suggestedEn : "");

  const slugFrBad = Boolean(slugFr) && !isValidSlug(slugFr);
  const slugEnBad = Boolean(slugEn) && !isValidSlug(slugEn);
  // 14680: a headline in EITHER language.
  const hasTitle = Boolean(draft.title_en.trim() || draft.title_fr.trim());
  const canSave = dirty && !busy && hasTitle && !slugFrBad && !slugEnBad;

  async function save() {
    setBusy(true);
    setSaveError(null);
    try {
      /* The date is sent only when the DAY changed. Sending it on every save
         would move an article first published at 14:23 to noon of the same
         day, which is harmless and also a write nobody asked for. */
      const dayChanged = draft.published_at !== toDay(data?.published_at);
      await api.updateInsight(articleId, {
        title_fr: orNull(draft.title_fr),
        title_en: orNull(draft.title_en),
        slug_fr: orNull(slugFr),
        slug_en: orNull(slugEn),
        excerpt_fr: orNull(draft.excerpt_fr),
        excerpt_en: orNull(draft.excerpt_en),
        body_fr: orNull(draft.body_fr),
        body_en: orNull(draft.body_en),
        meta_title_fr: orNull(draft.meta_title_fr),
        meta_title_en: orNull(draft.meta_title_en),
        meta_description_fr: orNull(draft.meta_description_fr),
        meta_description_en: orNull(draft.meta_description_en),
        // Split, trimmed, blanks dropped — "logistique, douane," is two tags.
        tags: draft.tags.split(",").map((t) => t.trim()).filter(Boolean),
        kind: draft.kind,
        byline_name: orNull(draft.byline_name),
        byline_role: orNull(draft.byline_role),
        ...(dayChanged ? { published_at: draft.published_at || null } : {}),
      });
      setDirty(false);
      reload();
    } catch (err) {
      setSaveError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  /** Refused here as well as in the vault, so the common mistakes cost a
   *  sentence rather than a round trip and a 422. */
  function imageProblem(file: File): string | null {
    if (!file.size) return tr("That image is empty.");
    if (file.size > IMAGE_MAX_BYTES) return tr("Images must be no larger than 10 MB.");
    // A browser reports an EMPTY type for a file whose extension the operating
    // system has no registry entry for, and `.webp` is the one that still hits
    // that on Windows — so treating "" as "not an image" refused genuine WebP
    // files with a message telling the person to pick a WebP. The vault sniffs the
    // magic bytes and is the authority (`document_vault.service.sniffContentType`);
    // only an outright mismatch is worth refusing here. Same rule as
    // `vault-file.scanFileProblem`.
    if (file.type && !IMAGE_ACCEPT.split(",").includes(file.type.toLowerCase())) {
      return tr("Choose a PNG, JPEG or WebP image.");
    }
    return null;
  }

  /* Immediate, like the cover and unlike the text: a pin is its own endpoint
     (13784 — it is an act with a stated expiry, not a field), so it has nothing
     to wait for a Save button for. */
  async function submitPin(pinnedUntil: string | null) {
    setBusy(true);
    setPinError(null);
    try {
      await api.pinInsight(articleId, pinnedUntil);
      setPinning(false);
      reload();
    } catch (err) {
      setPinError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Cover and gallery, each on its own engine instance.
   *
   * `profile: "photo"` — these are the images on a published article, so the
   * enhancement chain is wanted, and the compression matters: a writer drops a
   * 9 MB press photo in here and it becomes a few hundred KB before it leaves
   * the browser.
   */
  const coverUpload = useUpload({
    profile: "photo",
    send: async (file, ctx) =>
      api.setInsightCover(
        articleId,
        { data_url: await fileToDataUrl(file), original_name: file.name },
        ctx.onProgress,
      ),
    onAllComplete: () => reload(),
  });

  const galleryUpload = useUpload({
    profile: "photo",
    send: async (file, ctx) =>
      api.addInsightGalleryImage(
        articleId,
        { data_url: await fileToDataUrl(file), original_name: file.name },
        ctx.onProgress,
      ),
    onAllComplete: () => {
      reload();
      // The box clears — the gallery list below is where the image lives now.
      galleryReset.current?.();
    },
  });
  const galleryReset = React.useRef<(() => void) | null>(null);
  galleryReset.current = galleryUpload.reset;

  /* 14680. The byline photo: profile `avatar`, so a portrait is cropped and
     corrected like every other face in the product. */
  const bylineUpload = useUpload({
    profile: "avatar",
    send: async (file, ctx) =>
      api.setInsightBylinePhoto(
        articleId,
        { data_url: await fileToDataUrl(file), original_name: file.name },
        ctx.onProgress,
      ),
    onAllComplete: () => reload(),
  });

  function onPickBylinePhoto(file: File | null) {
    setCoverError(null);
    if (!file) return bylineUpload.reset();
    const problem = imageProblem(file);
    if (problem) return setCoverError(problem);
    void bylineUpload.pick([file]);
  }

  async function onRemoveBylinePhoto() {
    setCoverError(null);
    setCoverBusy(true);
    try {
      await api.removeInsightBylinePhoto(articleId);
      bylineUpload.reset();
      reload();
    } catch (err) {
      setCoverError(errMsg(err));
    } finally {
      setCoverBusy(false);
    }
  }

  /** An upload in flight. Separate from `coverBusy`, which also covers the
   *  reorder and remove calls that are not uploads. */
  const uploadBusy = [coverUpload.items[0], galleryUpload.items[0], bylineUpload.items[0]].some(
    (i) => i?.state === "uploading" || i?.state === "compressing",
  );

  function onPickCover(file: File | null) {
    setCoverError(null);
    if (!file) return coverUpload.reset();
    const problem = imageProblem(file);
    if (problem) return setCoverError(problem);
    void coverUpload.pick([file]);
  }

  function onPickGalleryImage(file: File | null) {
    setCoverError(null);
    if (!file) return galleryUpload.reset();
    const problem = imageProblem(file);
    if (problem) return setCoverError(problem);
    void galleryUpload.pick([file]);
  }

  /** Reorder and remove are one call: the array is the display order, so both
   *  are "store this list". */
  async function saveGallery(ids: string[]) {
    setCoverError(null);
    setCoverBusy(true);
    try {
      await api.setInsightGallery(articleId, ids);
      reload();
    } catch (err) {
      setCoverError(errMsg(err));
    } finally {
      setCoverBusy(false);
    }
  }

  async function onRemoveCover() {
    setCoverError(null);
    setCoverBusy(true);
    try {
      await api.removeInsightCover(articleId);
      setRemovingCover(false);
      reload();
    } catch (err) {
      setCoverError(errMsg(err));
    } finally {
      setCoverBusy(false);
    }
  }

  function leave() {
    if (dirty) {
      setLeaving(true);
      return;
    }
    nav("/settings/website/articles");
  }

  if (loading) return <LoadingRow />;
  if (error) return <ErrorState message={error} />;

  const published = Boolean(data?.is_published);
  const coverId = data?.cover_vault_id ?? null;
  const bylinePhotoId = data?.byline_photo_vault_id ?? null;
  const gallery = data?.gallery_vault_ids ?? [];

  return (
    <section className={cn(pageShell.standard, "pb-24")}>
      <PageHeader
        eyebrow={<HubCrumb area="Insights" to="/settings/website/articles" />}
        title={data ? api.headline(data) || tr("Article") : tr("Article")}
        description={tr("What it is called, where it lives on your site, and what it says.")}
        action={
          <div className="flex items-center gap-3">
            {data && api.isScheduled(data) ? (
              <Pill tone="blue">{tr("Scheduled")}</Pill>
            ) : (
              <Pill tone={published ? "ok" : "mute"}>
                {published ? tr("Published") : tr("Draft")}
              </Pill>
            )}
            <Button size="sm" variant="outline" onClick={leave}>
              {tr("All articles")}
            </Button>
            {editable && (
              <Button size="sm" variant={published || dirty ? "default" : "outline"} disabled={!canSave} loading={busy} onClick={save}>
                {tr("Save")}
              </Button>
            )}
            {data && (
              <ArticleActions
                article={data}
                dirty={dirty}
                onChanged={reload}
                onDeleted={() => nav("/settings/website/articles", { replace: true })}
                onError={setSaveError}
              />
            )}
          </div>
        }
      />
      <div className="mb-5">
        <SameInTestAndLive />
      </div>

      {published && (
        /* A published article is live while it is being edited, and a save goes
           straight to the public page. Saying so is the difference between a
           writer drafting a rewrite in the box and a writer publishing three
           half-finished paragraphs to their own site. */
        <Callout tone="warn" title={tr("This article is live")}>
          {tr("Every save goes straight to your public site. To rework it out of sight, unpublish it first, behind the three dots.")}
        </Callout>
      )}

      {/* ── WHAT THIS PIECE IS ────────────────────────────────────────────
       *
       * It lives here, above the headline, because it is the first decision a
       * writer makes and it changes what the piece is FOR — not a setting they
       * tune afterwards. `insight.repo`'s WRITABLE list says the same thing in
       * its own words: kind is writable "because it is a property of the piece
       * — a writer decides they are writing an announcement".
       *
       * ── AND WHY IT HAD TO BE BUILT ────────────────────────────────────────
       *
       * The API has accepted `kind` since 13784 and nothing in this app ever
       * sent it. So every piece written here was an article, the list's
       * Announcements filter could only ever be empty, and "Pin to home page"
       * — which renders only for an announcement — could never appear on any
       * row. The homepage band was reachable by seed script and by nothing a
       * person could click.
       *
       * The pin is deliberately NOT here. It has its own endpoint and its own
       * dialog on the list, for the reason 13784 gives: putting a piece on the
       * tenant's front page is a deliberate act with a stated expiry, not a
       * field somebody brushes past while fixing a typo. */}
      <SettingsCard
        title={tr("What this is")}
        desc={tr("An announcement is an article with a different job: a partnership, a certification, a corridor opening. Publish one and you can pin it to the band under your home page's hero, where it shows its headline until the pin expires.")}
      >
        <Segmented<api.InsightKind>
          label={tr("Kind")}
          value={draft.kind}
          onChange={(k) => set("kind", k)}
          options={[
            { value: "article", label: tr("Article") },
            { value: "announcement", label: tr("Announcement") },
          ]}
        />
      </SettingsCard>

      {/* ── THE HOME PAGE, THE MOMENT IT BECOMES REACHABLE ────────────────
       *
       * It appears as soon as the kind is Announcement, right under the control
       * that made it one, because that is when a writer wants it. Before this,
       * the only pin lived on the list — so deciding a piece was an announcement
       * and putting it on the home page were two screens apart, and the second
       * one was findable only by knowing it was there.
       *
       * The pin still needs the piece PUBLISHED, which is the server's rule and
       * a sound one: the band links to a page, and pinning a draft would put a
       * link to a 404 under the hero. So the control says so rather than 422-ing.
       *
       * The kind read here is `data.kind`, not `draft.kind` — the SAVED value.
       * A writer who flips the control but has not saved has not made this an
       * announcement yet, and offering to pin something the server still calls
       * an article is offering a button that fails. */}
      {data?.kind === "announcement" && (
        <SettingsCard
          title={tr("Home page")}
          desc={tr("Pinned announcements appear in the band under your hero, newest expiry first. At most five show at once, and the pin lapses on its own, so the band empties itself.")}
        >
          <div className="flex flex-wrap items-center gap-3">
            {api.isPinned(data) ? (
              <>
                <Pill tone="ok">{tr("On the home page")}</Pill>
                <span className="text-sm text-muted-foreground">
                  {tv("until {{date}}", { date: fmtDay(data.pinned_until) })}
                </span>
              </>
            ) : data.pinned_until ? (
              <>
                <Pill tone="warn">{tr("Pin expired")}</Pill>
                <span className="text-sm text-muted-foreground">
                  {fmtDay(data.pinned_until)}
                </span>
              </>
            ) : (
              <span className="text-sm text-muted-foreground">
                {tr("Not on the home page.")}
              </span>
            )}
            {editable && (
              <Button
                className="ms-auto"
                variant={api.isPinned(data) ? "outline" : "default"}
                disabled={busy || (!published && !api.isPinned(data))}
                onClick={() => {
                  setPinError(null);
                  setPinning(true);
                }}
              >
                {api.isPinned(data) ? tr("Edit pin") : tr("Pin to home page")}
              </Button>
            )}
          </div>
          {!published && !api.isPinned(data) && (
            <p className="mt-3 text-sm text-muted-foreground">
              {tr("Publish it first: the band links to its page.")}
            </p>
          )}
        </SettingsCard>
      )}

      <SettingsCard
        title={tr("Headline and Address")}
        desc={tr("A headline in English or French is required; the other language is optional and the public page falls back to the one that exists.")}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Headline (English)")}
            error={!hasTitle ? tr("A headline in English or French is required.") : undefined}>
            <Input value={draft.title_en} onChange={(e) => set("title_en", e.target.value)} />
          </Field>
          <Field label={tr("Headline (French)")}>
            <Input value={draft.title_fr} onChange={(e) => set("title_fr", e.target.value)} />
          </Field>
          <Field
            label={tr("Address (English)")}
            about={tr("The last part of the article's URL, suggested from the headline until you type here.")}
            error={slugEnBad ? tr("Lowercase letters, digits and hyphens.") : undefined}
          >
            <Input className="font-mono" value={slugEn}
              onChange={(e) => { setSlugTouched(true); set("slug_en", e.target.value); }} />
          </Field>
          <Field
            label={tr("Address (French)")}
            error={slugFrBad ? tr("Lowercase letters, digits and hyphens.") : undefined}
          >
            <Input className="font-mono" value={slugFr}
              onChange={(e) => { setSlugTouched(true); set("slug_fr", e.target.value); }} />
          </Field>
        </div>
      </SettingsCard>

      {/* ── BYLINE AND DATE (14680) ─────────────────────────────────────────
       *
       * A byline is what was printed: a name and the role held ON THE
       * ARTICLE'S DATE. It is typed here rather than picked from staff because
       * a library that runs back years is signed by people who have left, and
       * by people whose title has since changed; a join to today's HR record
       * would re-title old pieces every time somebody is promoted.
       *
       * The date is the one the article prints with. A past date backdates a
       * piece to the event it discusses; a future one schedules it, and the
       * public site shows it from that day. Left empty, publishing stamps today. */}
      <SettingsCard
        title={tr("Byline and Date")}
        desc={tr("The name and role printed under the headline, as they were on the article's date, and the date it prints with. A future date schedules the article: it is published but stays off the site until that day.")}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={tr("Byline")}>
            <Input value={draft.byline_name}
              onChange={(e) => set("byline_name", e.target.value)} />
          </Field>
          <Field label={trc("Role", "byline")}>
            <Input value={draft.byline_role}
              onChange={(e) => set("byline_role", e.target.value)} />
          </Field>
          <Field label={tr("Date")}>
            <DateField value={draft.published_at}
              onChange={(iso) => set("published_at", iso)} min="1990-01-01" />
          </Field>
        </div>
        {draft.published_at && published &&
          new Date(`${draft.published_at}T12:00:00Z`).getTime() > Date.now() && (
            <Callout className="mt-3" tone="info" title={tr("Scheduled")}>
              {tv("Published, and shown on your site from {{date}}.", { date: fmtDay(`${draft.published_at}T12:00:00Z`) })}
            </Callout>
          )}
        <div className="mt-4">
          {editable && (
            <FileDrop
              {...fileDropProps(bylineUpload.items[0])}
              onPick={onPickBylinePhoto}
              accept={IMAGE_ACCEPT}
              disabled={coverBusy || uploadBusy}
              label={bylinePhotoId ? tr("Replace the photo") : tr("Add a byline photo")}
            />
          )}
          {bylinePhotoId && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {published ? (
                <img
                  src={api.insightCoverUrl(bylinePhotoId) || undefined}
                  alt=""
                  className="h-14 w-14 rounded-full border object-cover"
                />
              ) : (
                <span className="text-xs text-muted-foreground">
                  {tr("Stored: visible once the article is published")}
                </span>
              )}
              {editable && (
                <Button size="sm" variant="outline" disabled={coverBusy || uploadBusy}
                  onClick={() => void onRemoveBylinePhoto()}>
                  {tr("Remove photo")}
                </Button>
              )}
            </div>
          )}
        </div>
      </SettingsCard>

      <SettingsCard
        title={tr("Cover image")}
        desc={tr("Shown on the Insights index and across the top of the article. Optional: an article without one reads as text, not as broken.")}
      >
        {editable && (
          <FileDrop
            {...fileDropProps(coverUpload.items[0])}
            onPick={onPickCover}
            accept={IMAGE_ACCEPT}
            disabled={coverBusy || uploadBusy}
            label={coverId ? tr("Replace the cover") : tr("Add a cover")}
            hint={tr("PNG, JPEG or WebP, up to 10 MB.")}
            error={coverError || undefined}
          />
        )}
        {coverId && (
          <div className="mt-4 flex flex-wrap items-start gap-4">
            {/* A preview only where one can exist.

                The public media route refuses a document whose article is not
                published, so a draft's cover would render as a broken frame —
                which reads as a failed upload rather than as the correct
                answer. Published: the image, from the same URL the site uses.
                Draft: the document id and a sentence saying it is stored and
                not yet public. */}
            {published ? (
              <img
                src={api.insightCoverUrl(coverId) || undefined}
                alt=""
                className="h-24 w-40 rounded-[calc(var(--radius)-2px)] border object-cover"
              />
            ) : (
              <div className="flex h-24 w-40 items-center justify-center rounded-[calc(var(--radius)-2px)] border border-dashed text-center text-xs text-muted-foreground">
                {tr("Stored: visible once the article is published")}
              </div>
            )}
            <div className="min-w-0">
              <p className="font-mono text-xs text-muted-foreground">
                {coverId.slice(0, 8)}…
              </p>
              {editable && (
                <Button
                  className="mt-2"
                  size="sm"
                  variant="outline"
                  disabled={coverBusy || uploadBusy}
                  onClick={() => setRemovingCover(true)}
                >
                  {tr("Remove cover")}
                </Button>
              )}
            </div>
          </div>
        )}
      </SettingsCard>

      <SettingsCard
        title={tr("Images in the article")}
        desc={tr("Drawn as a grid below the text, in the order here. They cannot be placed between paragraphs: the article body is plain text on purpose, so images live in one strip underneath.")}
      >
        {editable && (
          <FileDrop
            {...fileDropProps(galleryUpload.items[0])}
            onPick={onPickGalleryImage}
            accept={IMAGE_ACCEPT}
            disabled={coverBusy || uploadBusy || gallery.length >= GALLERY_MAX}
            label={tr("Add an image")}
            hint={
              gallery.length >= GALLERY_MAX
                ? tr("That is the most an article can carry.")
                : tr("PNG, JPEG or WebP, up to 10 MB.")
            }
          />
        )}
        {gallery.length > 0 && (
          <ul className="mt-4 space-y-2">
            {gallery.map((id, i) => (
              <li
                key={id}
                className="flex flex-wrap items-center gap-3 rounded-[calc(var(--radius)-2px)] border p-2"
              >
                {published ? (
                  <img
                    src={api.insightCoverUrl(id) || undefined}
                    alt=""
                    className="h-14 w-20 rounded-[calc(var(--radius)-4px)] border object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-20 items-center justify-center rounded-[calc(var(--radius)-4px)] border border-dashed text-[10px] text-muted-foreground">
                    {tr("Draft")}
                  </div>
                )}
                <span className="font-mono text-xs text-muted-foreground">
                  {i + 1}. {id.slice(0, 8)}…
                </span>
                {editable && (
                  <div className="ms-auto flex items-center gap-1">
                    <Button size="sm" variant="ghost" disabled={coverBusy || uploadBusy || i === 0}
                      onClick={() => {
                        const next = [...gallery];
                        [next[i - 1], next[i]] = [next[i], next[i - 1]];
                        void saveGallery(next);
                      }}
                    >
                      {tr("Up")}
                    </Button>
                    <Button size="sm" variant="ghost"
                      disabled={coverBusy || uploadBusy || i === gallery.length - 1}
                      onClick={() => {
                        const next = [...gallery];
                        [next[i + 1], next[i]] = [next[i], next[i + 1]];
                        void saveGallery(next);
                      }}
                    >
                      {tr("Down")}
                    </Button>
                    {/* No confirmation on a single image, unlike the cover.
                        Removing one of twelve is cheap to undo — upload it again —
                        and a dialog on every thumbnail turns arranging a gallery
                        into twelve dialogs. The file is archived, not deleted. */}
                    <Button size="sm" variant="ghost" disabled={coverBusy || uploadBusy}
                      onClick={() => void saveGallery(gallery.filter((g) => g !== id))}
                    >
                      {tr("Remove")}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </SettingsCard>

      <SettingsCard
        title={tr("The article")}
        desc={tr("The excerpt is the line under the headline on the Insights index. The body is the article itself.")}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Excerpt (English)")}>
            <Textarea rows={3} value={draft.excerpt_en}
              onChange={(e) => set("excerpt_en", e.target.value)} />
          </Field>
          <Field label={tr("Excerpt (French)")}>
            <Textarea rows={3} value={draft.excerpt_fr}
              onChange={(e) => set("excerpt_fr", e.target.value)} />
          </Field>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={tr("Body (English)")}
            hint={tr("Plain text and simple markdown. Blank lines separate paragraphs.")}>
            <Textarea rows={16} value={draft.body_en}
              onChange={(e) => set("body_en", e.target.value)} />
          </Field>
          <Field label={tr("Body (French)")}>
            <Textarea rows={16} value={draft.body_fr}
              onChange={(e) => set("body_fr", e.target.value)} />
          </Field>
        </div>
      </SettingsCard>

      <SettingsCard
        title={tr("Tags and search")}
        desc={tr("Tags filter the Insights index. The search fields are what a search engine and a shared link show; left blank, the headline and excerpt are used.")}
      >
        <Field label={tr("Tags")} hint={tr("Separated by commas.")}>
          <Input value={draft.tags} onChange={(e) => set("tags", e.target.value)}
            placeholder={tr("customs, transit, container")} />
        </Field>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={tr("Search Title (English)")}>
            <Input value={draft.meta_title_en}
              onChange={(e) => set("meta_title_en", e.target.value)} />
          </Field>
          <Field label={tr("Search Title (French)")}>
            <Input value={draft.meta_title_fr}
              onChange={(e) => set("meta_title_fr", e.target.value)} />
          </Field>
          <Field label={tr("Search Description (English)")}>
            <Textarea rows={2} value={draft.meta_description_en}
              onChange={(e) => set("meta_description_en", e.target.value)} />
          </Field>
          <Field label={tr("Search Description (French)")}>
            <Textarea rows={2} value={draft.meta_description_fr}
              onChange={(e) => set("meta_description_fr", e.target.value)} />
          </Field>
        </div>
      </SettingsCard>

      <RecordDetails kind="insight_article" id={articleId} readWith={data} />

      {saveError && <ErrorState message={saveError} />}

      {pinning && data && (
        <PinDialog
          row={data}
          busy={busy}
          error={pinError}
          onClose={() => {
            setPinning(false);
            setPinError(null);
          }}
          onSubmit={(until) => void submitPin(until)}
        />
      )}

      <ConfirmDialog
        open={removingCover}
        onClose={() => setRemovingCover(false)}
        busy={coverBusy}
        destructive
        title={tr("Remove the cover?")}
        confirmLabel={tr("Remove")}
        onConfirm={() => void onRemoveCover()}
        body={
          published
            ? tr("It comes off the live article straight away. The file is archived, not deleted, but you would upload it again to put it back.")
            : tr("The file is archived, not deleted, but you would upload it again to put it back.")
        }
      />

      <ConfirmDialog
        open={leaving}
        onClose={() => setLeaving(false)}
        destructive
        title={tr("Leave without saving?")}
        confirmLabel={tr("Discard changes")}
        onConfirm={() => {
          setLeaving(false);
          nav("/settings/website/articles");
        }}
        body={tr("The edits you have made to this article have not been saved and will be lost.")}
      />
    </section>
  );
}

export default WebsiteInsightEditorPage;
