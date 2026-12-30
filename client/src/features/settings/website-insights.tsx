/**
 * Insights — the tenant's articles, beside the pages they sit next to.
 *
 * ── WHY THIS SCREEN IS NEW AND THE FEATURE IS NOT ─────────────────────────
 *
 * `insight_article` (migration 12757), full CRUD at `/insights`, a publish verb
 * of its own, a public read at `/public/insights`, and two routes on the
 * marketing site — `/insights` and `/insights/:slug` — both of them in that
 * site's header navigation. Everything except a way to write one. The product
 * shipped a nav link to a page only curl could fill, and every tenant's
 * Insights page has been empty since.
 *
 * ── WHY IT LIVES UNDER /settings/website ──────────────────────────────────
 *
 * An article is website content. Putting it under a separate Content area would
 * mean a tenant learning that their site is edited in two unrelated places, and
 * the settings ribbon holds only the handful of editors an administrator opens
 * daily — a third card in the grid would have been as findable as the second
 * one was, which is to say not very. `WebsiteNav` makes pages and articles two
 * halves of one screen.
 *
 * ── PUBLISHING IS A ROW ACTION ────────────────────────────────────────────
 *
 * Same rule as the pages screen, for the same reason: the API gives publishing
 * its own endpoint precisely so an ordinary field edit cannot flip it, and it
 * stamps who and when. A deliberate action with a sentence naming the outcome,
 * never a toggle somebody brushes past on the way to fixing a typo.
 *
 * ── AND SO IS PINNING (13784, guide §6.4) ─────────────────────────────────
 *
 * An ANNOUNCEMENT is an article with `kind = 'announcement'` — the same editor,
 * the same publish verb, the same public URL, a different renderer. Pinning one
 * puts it in the band under the tenant's hero, and `pinned_until` is not a
 * column a PATCH may write, so it gets the same treatment publishing does: its
 * own action, its own endpoint, its own audit record.
 *
 * THE EXPIRY IS SHOWN IN THE LIST, NOT ONLY IN THE DIALOG. A pin is temporary
 * by construction (13784 chose a timestamp over a boolean precisely so a March
 * pin is not still on the front page in November) and the only person who can
 * notice it going stale is looking at THIS screen, because nobody reads their
 * own homepage. So the date is on the row, and a pin whose date has passed
 * reads as expired rather than as pinned.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { ListPage } from "@/components/list-page";
import { type Column } from "@/components/data-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { RowActions } from "@/components/ui/row-actions";
import { FormButtons } from "@/components/ui/form-buttons";
import { Segmented } from "@/components/ui/segmented";
import { Modal, ConfirmDialog, Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Callout } from "@/components/ui/callout";
import { HubCrumb } from "@/components/tabbed-hub";
import { useListOrder } from "@/lib/list-order";
import { useList, useRefresh, errMsg } from "@/lib/use-resource";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/insights-api";
import * as site from "@/lib/site-content-api";
import { WebsiteFrame, WebsiteNav } from "./website-nav";
/* One copy, shared with the editor — which now pins too, so a writer who has
   just made a piece an announcement does not have to come back here to put it
   on the home page. See website-insight-pin.tsx. */
import { PinDialog } from "./website-insight-pin";
import { fmtDay } from "./website-insight-dates";
import { useCan } from "@/lib/route-access";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { useUpload } from "@/lib/use-upload";
import { fileToDataUrl } from "@/lib/image-compress";
import { IMPORT_ACCEPT, coverKey, sortImportFiles } from "./website-insight-import";

/** Publishing needs a slug and a body, and the server refuses without them.
 *  Saying so in the list is cheaper than a 422 the writer reads after pressing
 *  a button they expected to work. */
const readyToPublish = (r: api.InsightArticle) =>
  Boolean((r.slug_fr || r.slug_en) && (r.body_fr || r.body_en));

/** The filter's three states. `all` is not a kind — it is the absence of the
 *  filter, which is why it cannot be typed as `InsightKind`. */
type KindFilter = "all" | api.InsightKind;

export function WebsiteInsightsPage() {
  const can = useCan("MOD-80");
  const { sort, ...order } = useListOrder("/insights", "-published_at");
  const { rows, error, loading } = useList<api.InsightArticle>("/insights", { sort });
  const refresh = useRefresh();
  const nav = useNavigate();
  const [creating, setCreating] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const [publishing, setPublishing] = React.useState<api.InsightArticle | null>(null);
  const [pinning, setPinning] = React.useState<api.InsightArticle | null>(null);
  const [deleting, setDeleting] = React.useState<api.InsightArticle | null>(null);
  /* Filtered HERE rather than by re-fetching with `?kind=`.
     The server accepts the parameter — the settings list is a page of a few
     dozen rows a tenant has written, so narrowing it is a local concern, and a
     round trip per segment press would make the control feel like navigation.
     The query parameter earns its keep for the PUBLIC read, where the row count
     is unbounded. */
  const [kind, setKind] = React.useState<KindFilter>("all");

  /* A row written before 13784 has no `kind` on it if it came from a cache;
     the column's DEFAULT means the server always sends one, and treating a
     missing value as `article` is what stops such a row vanishing from every
     segment of the filter. */
  const shown = React.useMemo(
    () =>
      (rows ?? []).filter((r) => kind === "all" || (r.kind || "article") === kind),
    [rows, kind],
  );
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [meta, setMeta] = React.useState<site.SiteMeta | null>(null);

  React.useEffect(() => {
    let alive = true;
    // Uncached, like the pages screen: a screen ABOUT the website should notice
    // the package being switched on without a reload. A 403 (website edit but
    // not view) simply leaves the notice undrawn.
    site
      .fetchSiteMeta()
      .then((m) => alive && setMeta(m))
      .catch(() => alive && setMeta(null));
    return () => {
      alive = false;
    };
  }, []);

  async function run(fn: () => Promise<unknown>, done: () => void) {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      refresh();
      done();
    } catch (err) {
      // errMsg, never String(err): it turns the 403 into the permission
      // sentence and the 422 into the field list the API actually sent.
      setActionError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<api.InsightArticle>[] = [
    {
      key: "title_en",
      label: tr("Title"),
      // English first, French when that is all there is (14680).
      render: (r) => (
        <span className="font-medium text-foreground">{api.headline(r)}</span>
      ),
    },
    {
      key: "published_at",
      label: tr("Date"),
      sort: "published_at",
      /* The article's date: the one it prints with. A library dated to the
         events it discusses is sorted and read by this column, so it is on
         the row rather than one click away. */
      render: (r) =>
        r.published_at ? (
          <span className="num whitespace-nowrap text-xs">{fmtDay(r.published_at)}</span>
        ) : (
          <span className="text-muted-foreground">{tr("Not set")}</span>
        ),
    },
    {
      key: "byline_name",
      label: tr("Byline"),
      render: (r) =>
        r.byline_name ? (
          <span className="text-xs">
            {r.byline_name}
            {r.byline_role ? <span className="text-muted-foreground">{", " + r.byline_role}</span> : null}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "slug_fr",
      label: tr("Address"),
      // The slug is what the URL is made of, so it is set in the mono face like
      // every other machine value in the product. No slug is a normal state for
      // a draft and says so, rather than showing an empty cell that reads as
      // missing data.
      render: (r) =>
        r.slug_fr || r.slug_en ? (
          <span className="font-mono text-xs">{r.slug_fr || r.slug_en}</span>
        ) : (
          <span className="text-muted-foreground">{tr("Not set")}</span>
        ),
    },
    {
      key: "tags",
      label: tr("Tags"),
      render: (r) =>
        r.tags?.length ? (
          <span className="text-xs">{r.tags.join(", ")}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "kind",
      label: tr("Kind"),
      render: (r) =>
        r.kind === "announcement" ? (
          <Pill tone="blue">{tr("Announcement")}</Pill>
        ) : (
          <span className="text-muted-foreground">{tr("Article")}</span>
        ),
    },
    {
      key: "is_published",
      label: tr("State"),
      /* Three states since 14680: a published piece whose date is still ahead
         is SCHEDULED, and the public site does not show it yet. Calling it
         Published would send somebody to their site to look for it. */
      render: (r) =>
        api.isScheduled(r) ? (
          <Pill tone="blue">{tr("Scheduled")}</Pill>
        ) : (
          <Pill tone={r.is_published ? "ok" : "mute"}>
            {r.is_published ? tr("Published") : tr("Draft")}
          </Pill>
        ),
    },
    {
      key: "pinned_until",
      label: tr("Home Page"),
      /* THE EXPIRY, INLINE. Three states, and the middle one is the reason this
         column exists: an expired pin looks exactly like a live pin in the
         database and means the opposite on the site. Showing "until 4 March"
         beside a live pin is what lets somebody notice it is nearly up; showing
         "expired" is what lets them notice it already is. */
      render: (r) => {
        if (api.isPinned(r)) {
          return (
            <span className="whitespace-nowrap text-xs">
              <Pill tone="ok">{tr("Pinned")}</Pill>{" "}
              <span className="text-muted-foreground">
                {tv("until {{date}}", { date: fmtDay(r.pinned_until) })}
              </span>
            </span>
          );
        }
        if (r.pinned_until) {
          return (
            <span className="whitespace-nowrap text-xs">
              <Pill tone="warn">{tr("Pin expired")}</Pill>{" "}
              <span className="text-muted-foreground">{fmtDay(r.pinned_until)}</span>
            </span>
          );
        }
        return <span className="text-muted-foreground">—</span>;
      },
    },
    {
      key: "_a",
      label: "",
      // Edit, Publish, Pin and Delete are all `edit` on the website module
      // (insight.routes.js); a reader gets no cell at all.
      render: (r) =>
        can("edit") ? (
        <RowActions>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => nav(`/settings/website/articles/${r.insight_article_id}`)}
          >
            {tr("Edit")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            // Disabled rather than hidden: a writer needs to know the button
            // exists and what it is waiting for, which the title says.
            disabled={!r.is_published && !readyToPublish(r)}
            title={
              !r.is_published && !readyToPublish(r)
                ? tr("Give it an address and a body first.")
                : undefined
            }
            onClick={() => setPublishing(r)}
          >
            {r.is_published ? tr("Unpublish") : tr("Publish")}
          </Button>
          {/* Offered only on an announcement, because only an announcement can
              be pinned — the server refuses the rest, and a button that exists
              to produce a 422 is a button that teaches people the screen is
              unreliable. Disabled rather than hidden on an unpublished one, so
              a writer can see the action and what it is waiting for. */}
          {r.kind === "announcement" && (
            <Button
              size="sm"
              variant="ghost"
              disabled={!r.is_published && !api.isPinned(r)}
              title={
                !r.is_published && !api.isPinned(r)
                  ? tr("Publish it first: the band only shows published announcements.")
                  : undefined
              }
              onClick={() => setPinning(r)}
            >
              {api.isPinned(r) ? tr("Edit pin") : tr("Pin to home page")}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setDeleting(r)}>
            {tr("Delete")}
          </Button>
        </RowActions>
        ) : null,
    },
  ];

  return (
    <WebsiteFrame>
    <ListPage<api.InsightArticle>
      eyebrow={<HubCrumb area={tr("Settings & Admin")} to="/settings" />}
      title={trc("Insights", "site")}
      description={tr("Articles on your public site: what they are called, whether they are live, and what is in them.")}
      width="wide"
      tabs={<WebsiteNav />}
      action={
        can("edit") && (
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => setImporting(true)}>
              {trc("Import", "action")}
            </Button>
            <Button onClick={() => setCreating(true)}>{tr("New Article")}</Button>
          </div>
        )
      }
      toolbar={
        <div className="flex w-full flex-col gap-3">
          <Segmented<KindFilter>
            label={tr("Show")}
            value={kind}
            onChange={setKind}
            options={[
              { value: "all", label: tr("Everything") },
              { value: "article", label: tr("Articles") },
              { value: "announcement", label: tr("Announcements") },
            ]}
          />
          {meta && !meta.website_enabled ? (
            <Callout className="w-full" tone="warn" title={tr("The public site is off")}>
              {tr("Articles can be written and published here, but nothing serves them until the website package is switched on for this workspace.")}
            </Callout>
          ) : null}
        </div>
      }
      columns={columns}
      rows={shown}
      error={error}
      loading={loading}
      order={order}
      rowKey={(r) => r.insight_article_id}
      onRowClick={(r) => nav(`/settings/website/articles/${r.insight_article_id}`)}
      empty={
        /* Two different emptinesses. "Nothing written yet" and "nothing of this
           kind" need different sentences, and offering "New article" to
           somebody who has narrowed to Announcements and found none is an
           offer to make the wrong thing. */
        kind !== "all" && (rows ?? []).length
          ? {
              title:
                kind === "announcement"
                  ? tr("No announcements yet")
                  : tr("No articles yet"),
              hint:
                kind === "announcement"
                  ? tr("An announcement is an article with its kind set to Announcement: a partnership, a certification, a corridor opening. Pin one and it appears in the band under your home page's hero.")
                  : tr("Everything here is currently an announcement. Clear the filter to see them."),
              action: (
                <Button variant="outline" onClick={() => setKind("all")}>
                  {tr("Show everything")}
                </Button>
              ),
            }
          : {
              title: tr("No articles yet"),
              /* @prose:keep Insights is already linked from the public site. */
              hint: tr("Insights is already in your site's navigation, so it is a live link."),
              action: can("edit") ? (
                <Button onClick={() => setCreating(true)}>{tr("New Article")}</Button>
              ) : undefined,
            }
      }
    >
      {creating && (
        <ArticleForm onClose={() => setCreating(false)} onSaved={refresh} />
      )}

      {importing && (
        <ImportArticlesDialog onClose={() => setImporting(false)} onImported={refresh} />
      )}

      <ConfirmDialog
        open={!!publishing}
        onClose={() => setPublishing(null)}
        busy={busy}
        title={
          publishing?.is_published
            ? tr("Take this article off the site?")
            : tr("Publish this article?")
        }
        confirmLabel={
          publishing?.is_published ? tr("Unpublish") : tr("Publish")
        }
        destructive={Boolean(publishing?.is_published)}
        onConfirm={() =>
          run(
            () =>
              api.publishInsight(
                publishing!.insight_article_id,
                !publishing!.is_published,
              ),
            () => setPublishing(null),
          )
        }
        body={
          <>
            {publishing?.is_published
              ? tr("It stays here as a draft and its address stops answering. Anyone holding the link gets a not-found.")
              : publishing && publishing.published_at && new Date(publishing.published_at).getTime() > Date.now()
                ? tv("Its date is still ahead, so it is scheduled: it appears on your site on {{date}}.", { date: fmtDay(publishing.published_at) })
                : tr("It goes live at its address and appears on the Insights page of your site, under its date.")}
            {actionError && <ErrorState message={actionError} />}
          </>
        }
      />

      {pinning && (
        <PinDialog
          row={pinning}
          busy={busy}
          error={actionError}
          onClose={() => {
            setPinning(null);
            setActionError(null);
          }}
          onSubmit={(until) =>
            run(() => api.pinInsight(pinning.insight_article_id, until), () =>
              setPinning(null),
            )
          }
        />
      )}

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        busy={busy}
        destructive
        title={tr("Delete this article?")}
        confirmLabel={tr("Delete")}
        onConfirm={() =>
          run(
            () => api.deleteInsight(deleting!.insight_article_id),
            () => setDeleting(null),
          )
        }
        body={
          <>
            {tr("The text goes with it and cannot be brought back. To take a published article off the site without losing it, unpublish it instead.")}
            {actionError && <ErrorState message={actionError} />}
          </>
        }
      />
    </ListPage>
    </WebsiteFrame>
  );
}

/** A pin's expiry, as a reader of this list wants it: a day, in their locale,
 *  with no time of day. The hour a pin lapses is not a decision anybody makes
 *  and showing it invites somebody to try. */
/**
 * Creation asks for the headline and nothing else.
 *
 * The table has sixteen writable columns and the server requires one of them.
 * A new-article dialog demanding a slug, an excerpt and an SEO description is a
 * dialog somebody abandons — and every one of those fields can be set on the
 * article's own screen a moment later, which is where a writer will be anyway.
 */
function ArticleForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = React.useState("");
  /* 14680: English or French, the writer's choice. French was required until
     an English-only tenant had to invent a French headline to begin. */
  const [lang, setLang] = React.useState<"en" | "fr">("en");
  /* ASKED FIRST, AND ASKED HERE.
     It decides what the piece is for, so it belongs before the headline rather
     than in a settings card the writer meets afterwards — and a dialog whose
     only question is the headline is a dialog that silently made every piece an
     article. It stays changeable in the editor: a draft that turns out to be an
     announcement halfway through is a normal thing to happen. */
  const [kind, setKind] = React.useState<api.InsightKind>("article");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const nav = useNavigate();
  const isAnnouncement = kind === "announcement";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const row = await api.createInsight(
        lang === "fr" ? { title_fr: title.trim(), kind } : { title_en: title.trim(), kind },
      );
      onSaved();
      onClose();
      // Straight into the editor. A writer who has just typed a headline wants
      // to write; sending them back to a list to find the row they created is
      // a step that exists only because the code was easier that way.
      nav(`/settings/website/articles/${row.insight_article_id}`);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isAnnouncement ? tr("New Announcement") : tr("New Article")}
      description={tr("It starts as a draft. Nothing is served until you publish it.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Segmented<api.InsightKind>
          label={tr("What are you writing?")}
          value={kind}
          onChange={setKind}
          options={[
            { value: "article", label: tr("Article") },
            { value: "announcement", label: tr("Announcement") },
          ]}
        />
        {/* Said once, where the choice is made, rather than left for the writer
            to discover when a Pin button does or does not appear on a row. */}
        <p className="text-sm text-muted-foreground">
          {isAnnouncement
            ? tr(
                "An announcement can be pinned to the band under your home page's hero, where it shows its headline until the pin expires.",
              )
            : tr(
                "An article lives on your Insights page. Announcements are the ones that can reach your home page.",
              )}
        </p>
        <Segmented<"en" | "fr">
          label={tr("Written In")}
          value={lang}
          onChange={setLang}
          options={[
            { value: "en", label: tr("English") },
            { value: "fr", label: tr("French") },
          ]}
        />
        <Field label={tr("Headline")} required>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !title.trim()}
          onCancel={onClose}
          saveLabel={isAnnouncement ? tr("Create announcement") : tr("Create article")}
        />
      </form>
    </Modal>
  );
}

/**
 * Settings › Website › Insights › Import (14680).
 *
 * Markdown files with front matter become DRAFTS, one request per file through
 * the upload engine, so each file shows its own percentage and its own answer
 * and one bad file in a folder of eighteen costs that file only. The text is
 * read in the browser (`file.text()`); no bytes reach the vault.
 *
 * COVERS COME IN THE SAME SELECTION. Images picked with the articles are held
 * until the articles have landed, then each goes to the article whose
 * front matter names it in `cover:`, through the cover endpoint with profile
 * `photo`. So a whole folder is one Ctrl+A. An image that no imported article
 * names fails visibly in the list with the reason; it is never dropped.
 *
 * Deferred (`autoStart: false`): the writer sees the list of what they picked
 * and presses Import, because importing a folder is a batch and a batch should
 * be looked at once before it lands. Nothing here publishes; the server refuses
 * to, whatever a file says.
 */
const MARKDOWN_MAX_BYTES = 200 * 1024;
const COVER_MAX_BYTES = 10 * 1024 * 1024;

function ImportArticlesDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => void;
}) {
  const [done, setDone] = React.useState<api.InsightImportResult[]>([]);
  const [coversOn, setCoversOn] = React.useState<string[]>([]);
  const [skipped, setSkipped] = React.useState<string[]>([]);
  /* cover key → article id, filled as each article lands. A ref, because the
     cover engine's `send` runs after the article engine has finished and must
     read the map as it is then, not as it was when this render ran. */
  const coverFor = React.useRef(new Map<string, string>());

  const articles = useUpload<api.InsightImportResult>({
    profile: "document",
    multiple: true,
    autoStart: false,
    maxBytes: MARKDOWN_MAX_BYTES,
    send: async (file, ctx) => {
      const result = await api.importInsight(
        { name: file.name, text: await file.text() },
        ctx.onProgress,
      );
      if (result.cover) {
        coverFor.current.set(coverKey(result.cover), result.article.insight_article_id);
      }
      setDone((d) => [...d, result]);
      return result;
    },
  });

  const covers = useUpload<api.InsightArticle>({
    profile: "photo",
    multiple: true,
    autoStart: false,
    maxBytes: COVER_MAX_BYTES,
    send: async (file, ctx) => {
      const id = coverFor.current.get(coverKey(file.name));
      if (!id) {
        throw new Error(tr("Not imported: no article in this import names this image as its cover."));
      }
      const row = await api.setInsightCover(
        id,
        { data_url: await fileToDataUrl(file), original_name: file.name },
        ctx.onProgress,
      );
      setCoversOn((c) => [...c, api.headline(row)]);
      return row;
    },
  });

  const items = [...articles.items, ...covers.items];
  const pending = items.filter((i) => i.state === "idle" || i.state === "error").length;
  const running = items.some((i) => i.state === "uploading" || i.state === "compressing");

  async function runImport() {
    // Articles first: a cover can only land on an article that exists.
    await articles.start();
    await covers.start();
    onImported();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Import Articles")}
      description={tr("Markdown files with front matter (title, slug, date, kind, tags, byline, role, excerpt, meta and cover), with their cover images in the same selection. Each article becomes a draft for you to read before it is published; each image becomes the cover of the article that names it.")}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void runImport();
        }}
      >
        <FilePicker
          multiple
          accept={IMPORT_ACCEPT}
          label={tr("Choose Files")}
          hint={tr("Markdown up to 200 KB, cover images up to 10 MB.")}
          disabled={running}
          onPaste={false}
          onPick={(files) => {
            const sorted = sortImportFiles(Array.from(files || []));
            if (sorted.markdown.length) void articles.pick(sorted.markdown);
            if (sorted.images.length) void covers.pick(sorted.images);
            if (sorted.other.length) setSkipped((s) => [...s, ...sorted.other.map((f) => f.name)]);
          }}
        />
        <UploadList items={articles.items} onRemove={articles.remove} onRetry={articles.retry} />
        <UploadList items={covers.items} onRemove={covers.remove} onRetry={covers.retry} />
        {skipped.length > 0 && (
          <Callout tone="warn" title={tr("Not imported")}>
            {tv("Only Markdown and JPEG, PNG or WebP images can be imported: {{typed}}", { typed: skipped.join(", ") })}
          </Callout>
        )}
        {done.length > 0 && (
          <Callout tone="ok" title={tr("Imported as drafts")}>
            <ul className="mt-1 space-y-1 text-sm">
              {done.map((r) => (
                <li key={r.article.insight_article_id}>
                  <span className="font-medium">{api.headline(r.article)}</span>
                  {r.article.published_at ? " · " + fmtDay(r.article.published_at) : ""}
                  {coversOn.includes(api.headline(r.article)) ? " · " + tr("cover on") : ""}
                  {r.ignored.length
                    ? " · " + tv("not imported: {{typed}}", { typed: r.ignored.join(", ") })
                    : ""}
                </li>
              ))}
            </ul>
          </Callout>
        )}
        <FormButtons
          busy={running}
          disabled={running || pending === 0}
          onCancel={onClose}
          cancelLabel={done.length ? tr("Close") : tr("Cancel")}
          saveLabel={pending > 1 ? tr("Import Files") : tr("Import File")}
        />
      </form>
    </Modal>
  );
}

export default WebsiteInsightsPage;
