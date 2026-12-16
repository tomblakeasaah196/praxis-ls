/**
 * Help Videos: the training videos this release ships, and their files
 * (doc/HELP_CENTER.md §7.4, §7.5).
 *
 * In FOLDERS, as the tenant app's top bar reads (owner, 16/12/2026): Getting
 * Started, then each family (Monitor, Configure, ...), then its modules (Control
 * Tower, Support & Feedback, ...), then the module's videos with their files.
 * Every family and module shows here, an empty one marked No Videos Yet, so what
 * is left to film is in view; the app shows only folders with something to
 * watch. A video's folders are worked out from the Help Center chapters that
 * link to it, so nothing is set here, and one that explains several modules is
 * in each. **Search Videos** looks through every folder, open or not, with the
 * app's forgiving match (lib/fuzzy-match.ts): folder names, titles, chapters.
 *
 * The folder open is the address's `?family=` and `?module=`, so Back works.
 *
 * A video is four files, uploaded together as one revision: the MP4, English and
 * French captions and the poster. They go up in pieces through the console's
 * copy of the upload engine, each counted to 100% and checked by the server
 * (type, size, the MP4's length against the manifest) before the revision
 * becomes current. A published video that gets new files stays published: its
 * readers get the new ones once all four pass (decision of 07/12/2026).
 */
import { useCallback, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Eye, Folder, Search, Trash2, Upload } from "lucide-react";
import {
  can,
  helpMediaUrl,
  helpVideos,
  type HelpPreview,
  type HelpVideoFileKind,
  type HelpVideoFolder,
  type HelpVideoRow,
} from "@/lib/api";
import { useAsync } from "@/lib/useAsync";
import { fmtDate } from "@/lib/format";
import { fuzzyMatches } from "@/lib/fuzzy-match";
import { useUpload, type UploadItem } from "@/lib/use-upload";
import { KINDS, KIND_LABEL, LIMIT, MB, STATE_LABEL, clock, kindOf } from "@/lib/help-videos";
import { Button, ConfirmModal, Empty, Loading, Modal, PageHeader, Pill } from "@/components/ui";
import { ActionMenu, Callout, type MenuItem } from "@/components/blocks";
import { FilePicker, UploadList, compressImage } from "@/components/ui/file-upload";
import { useToast } from "@/components/Toast";

/** The folder that holds files of a slug the release no longer ships, so they can still be removed. */
const ORPHANS = "not-in-this-release";
const START = "start";

type Place = { family: HelpVideoFolder; module: HelpVideoFolder["modules"][number] };

/** "Monitor · Control Tower", or "Getting Started" for the folder that holds its videos directly. */
const placeLine = (p: Place) => (p.family.key === START || p.family.key === ORPHANS ? p.family.label : `${p.family.label} · ${p.module.label}`);

/** Where a folder opens. */
function folderLink(family?: string, module?: string): string {
  if (!family) return "/help-videos";
  const q = new URLSearchParams({ family });
  if (module && module !== family) q.set("module", module);
  return `/help-videos?${q.toString()}`;
}

const countOf = (n: number) => (n === 0 ? "No Videos Yet" : `${n} ${n === 1 ? "Video" : "Videos"}`);

/** The release's folders, plus Not In This Release when files of a slug it no longer ships are stored. */
function withOrphans(folders: HelpVideoFolder[], rows: HelpVideoRow[]): HelpVideoFolder[] {
  const orphans = rows.filter((r) => r.state === "orphan").map((r) => r.slug);
  if (!orphans.length) return folders;
  return [...folders, { key: ORPHANS, label: "Not In This Release", modules: [{ key: ORPHANS, label: "Not In This Release", slugs: orphans }] }];
}

const flat = (f: HelpVideoFolder) => f.key === START || f.key === ORPHANS;
const videosIn = (f: HelpVideoFolder) => new Set(f.modules.flatMap((m) => m.slugs)).size;

function placesOf(folders: HelpVideoFolder[], slug: string): Place[] {
  const out: Place[] = [];
  for (const family of folders) for (const module of family.modules) if (module.slugs.includes(slug)) out.push({ family, module });
  return out;
}

export function HelpVideos() {
  const list = useAsync<HelpVideoRow[]>(() => helpVideos.list());
  const tree = useAsync<HelpVideoFolder[]>(() => helpVideos.folders());
  const [params] = useSearchParams();
  const [query, setQuery] = useState("");

  if ((list.loading && !list.data) || (tree.loading && !tree.data)) return <Loading />;
  if (list.error) return <Empty title="Could not load the videos">{list.error.message}</Empty>;
  if (tree.error) return <Empty title="Could not load the folders">{tree.error.message}</Empty>;
  const rows = list.data || [];
  const folders = withOrphans(tree.data || [], rows);
  const bySlug = new Map(rows.map((r) => [r.slug, r]));

  const family = folders.find((f) => f.key === params.get("family"));
  const module = family ? (flat(family) ? family.modules[0] : family.modules.find((m) => m.key === params.get("module"))) : undefined;
  const typed = query.trim().length > 0;

  let body;
  if (!rows.length) {
    body = <Empty title="This release ships no videos">A video appears here once its manifest is in doc/manual/videos.</Empty>;
  } else if (typed) {
    const modules: Place[] = [];
    for (const f of folders) for (const m of f.modules) if (fuzzyMatches(query, flat(f) ? [f.label] : [f.label, m.label])) modules.push({ family: f, module: m });
    const videos = rows.filter((r) => {
      const places = placesOf(folders, r.slug);
      return fuzzyMatches(query, [
        r.title?.en,
        r.title?.fr,
        r.slug,
        r.series,
        ...(r.chapter_titles || []).flatMap((c) => [c.en, c.fr]),
        ...places.flatMap((p) => [p.family.label, p.module.label]),
      ]);
    });
    body =
      !modules.length && !videos.length ? (
        <Empty title="No video matches this search." action={<Button onClick={() => setQuery("")}>Clear Search</Button>} />
      ) : (
        <div className="stack" style={{ gap: 16 }}>
          {modules.length > 0 && (
            <section className="stack" style={{ gap: 8 }} aria-label="Modules">
              <h3 style={{ margin: 0 }}>Modules</h3>
              <div className="tbl-wrap">
                <table>
                  <tbody>
                    {modules.map((p) => (
                      <tr key={`${p.family.key}/${p.module.key}`}>
                        <td>
                          <Link to={folderLink(p.family.key, flat(p.family) ? undefined : p.module.key)} style={{ fontWeight: 600 }}>
                            {placeLine(p)}
                          </Link>
                        </td>
                        <td className="dim" style={{ textAlign: "right" }}>{countOf(p.module.slugs.length)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {videos.length > 0 && (
            <section className="stack" style={{ gap: 8 }} aria-label="Videos">
              <h3 style={{ margin: 0 }}>Videos</h3>
              <VideoTable rows={videos} reload={list.reload} folderOf={(slug) => placesOf(folders, slug).map(placeLine).join(", ")} />
            </section>
          )}
        </div>
      );
  } else if (module) {
    const shown = module.slugs.map((s) => bySlug.get(s)).filter((r): r is HelpVideoRow => !!r);
    body = shown.length ? (
      <VideoTable rows={shown} reload={list.reload} />
    ) : (
      <Empty title="No Videos Yet">A video lands in this folder once a Help Center chapter about the module links to it.</Empty>
    );
  } else {
    const tiles = family
      ? family.modules.map((m) => ({ key: m.key, label: m.label, count: m.slugs.length, to: folderLink(family.key, m.key) }))
      : folders.map((f) => ({ key: f.key, label: f.label, count: videosIn(f), to: folderLink(f.key) }));
    body = (
      <ul aria-label={family ? "Modules" : "Folders"} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
        {tiles.map((t) => (
          <li key={t.key}>
            <Link to={t.to} className="card" style={{ display: "flex", alignItems: "center", gap: 12, padding: 14, textDecoration: "none", color: "inherit", opacity: t.count ? 1 : 0.7 }}>
              <Folder size={22} aria-hidden="true" />
              <span>
                <span style={{ display: "block", fontWeight: 600 }}>{t.label}</span>
                <span className="muted" style={{ fontSize: 12 }}>{countOf(t.count)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <>
      <PageHeader
        title="Help Videos"
        desc="The training videos this release ships, in the folders of the app's top bar. Each takes four files: the MP4, its English and French captions and its poster, made by scripts/video. A video's folders come from the Help Center chapters that link to it. A reader sees a video once it is published and they may open one of its screens."
      />
      <div className="toolbar" style={{ justifyContent: "space-between" }}>
        <Trail family={family} module={family && !flat(family) ? module : undefined} />
        <div className="searchbox">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search Videos"
            placeholder="Search Videos"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
              }
            }}
          />
        </div>
      </div>
      {body}
    </>
  );
}

/** Help Videos › Monitor › Control Tower: each step but the last opens its folder. */
function Trail({ family, module }: { family?: HelpVideoFolder; module?: { key: string; label: string } }) {
  const steps: { label: string; to?: string }[] = [{ label: "All Folders", to: family ? folderLink() : undefined }];
  if (family) steps.push({ label: family.label, to: module ? folderLink(family.key) : undefined });
  if (family && module) steps.push({ label: module.label });
  return (
    <nav aria-label="Folders">
      <ol className="row" style={{ listStyle: "none", margin: 0, padding: 0, gap: 6, flexWrap: "wrap" }}>
        {steps.map((s, i) => (
          <li key={`${i}-${s.label}`} className="row" style={{ gap: 6 }}>
            {i > 0 && <span aria-hidden="true" className="muted">›</span>}
            {s.to ? <Link to={s.to}>{s.label}</Link> : <span aria-current="page" style={{ fontWeight: 600 }}>{s.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** A module's videos (or a search's): each with its state, its files and what can be done to it. */
function VideoTable({ rows, reload, folderOf }: { rows: HelpVideoRow[]; reload: () => void; folderOf?: (slug: string) => string }) {
  const { toast, fail } = useToast();
  const writable = can("help.write");
  const [uploading, setUploading] = useState<HelpVideoRow | null>(null);
  const [previewing, setPreviewing] = useState<HelpVideoRow | null>(null);
  const [removing, setRemoving] = useState<HelpVideoRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const setState = async (row: HelpVideoRow, state: "draft" | "published") => {
    setBusy(row.slug);
    try {
      await helpVideos.setState(row.slug, state);
      toast(state === "published" ? "Published. Readers see it now." : "Unpublished. Readers no longer see it.");
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Video</th>
              {folderOf && <th>Folder</th>}
              <th>Series</th>
              <th>Length</th>
              <th>State</th>
              <th>Uploaded</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const st = STATE_LABEL[row.state];
              const items: MenuItem[] = [];
              if (row.file) items.push({ label: "Preview", icon: Eye, onSelect: () => setPreviewing(row) });
              if (writable && row.state !== "orphan") items.push({ label: row.file ? "Replace Files" : "Upload Files", icon: Upload, onSelect: () => setUploading(row) });
              if (writable && (row.file || row.state === "orphan")) {
                items.push({ kind: "separator" }, { label: "Remove", icon: Trash2, danger: true, onSelect: () => setRemoving(row) });
              }
              return (
                <tr key={row.slug}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{row.title ? row.title.en : row.slug}</div>
                    <div className="muted mono" style={{ fontSize: 12 }}>{row.slug}</div>
                  </td>
                  {folderOf && <td className="dim">{folderOf(row.slug)}</td>}
                  <td className="dim">{row.series ? `${row.series}${row.part ? `, Part ${row.part} of ${row.parts}` : ""}` : ""}</td>
                  <td className="mono">{clock(row.duration)}</td>
                  <td>
                    <Pill tone={st.tone}>{st.label}</Pill>
                  </td>
                  <td className="dim">{row.file ? fmtDate(row.file.uploaded_at) : ""}</td>
                  <td>
                    <div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                      {writable && row.state === "draft" && (
                        <Button size="sm" variant="primary" loading={busy === row.slug} onClick={() => setState(row, "published")}>
                          Publish
                        </Button>
                      )}
                      {writable && (row.state === "published" || (row.state === "stale" && !!row.published_at)) && (
                        <Button size="sm" loading={busy === row.slug} onClick={() => setState(row, "draft")}>
                          Unpublish
                        </Button>
                      )}
                      {writable && row.state === "none" && (
                        <Button size="sm" variant="primary" onClick={() => setUploading(row)}>
                          Upload Files
                        </Button>
                      )}
                      {items.length > 0 && <ActionMenu label="More" items={items} />}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {uploading && (
        <UploadFiles
          row={uploading}
          onClose={() => setUploading(null)}
          onDone={() => {
            setUploading(null);
            reload();
          }}
        />
      )}
      {previewing && <PreviewVideo row={previewing} onClose={() => setPreviewing(null)} />}
      {removing && (
        <ConfirmModal
          title={`Remove ${removing.title ? removing.title.en : removing.slug}?`}
          danger
          confirmLabel="Remove Video Files"
          body="Its four files are deleted and readers stop seeing it at once. The manifest stays in the release, so it reads No File until new files are uploaded."
          onConfirm={async () => {
            try {
              await helpVideos.remove(removing.slug);
              toast("Video files removed.");
              reload();
            } catch (e) {
              fail(e);
            }
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}

/** The four files of one video, uploaded together as a revision. */
function UploadFiles({ row, onClose, onDone }: { row: HelpVideoRow; onClose: () => void; onDone: () => void }) {
  const { toast, fail } = useToast();
  const revision = useRef<string | null>(null);
  const kinds = useRef(new Map<File, HelpVideoFileKind>());
  const [finishing, setFinishing] = useState(false);

  const kindFor = useCallback(
    (file: File) => {
      const known = kinds.current.get(file);
      if (known) return known;
      const k = kindOf(file, row.files);
      if (k) kinds.current.set(file, k);
      return k;
    },
    [row.files],
  );

  const upload = useUpload<{ kind: HelpVideoFileKind }>({
    multiple: true,
    autoStart: false,
    check: (file) => {
      const k = kindFor(file);
      if (!k) return "This is not one of the video's four files. Use the MP4, the two .vtt files and the poster that scripts/video made.";
      if (file.size > LIMIT[k]) return `${KIND_LABEL[k]} is limited to ${LIMIT[k] / MB} MB.`;
      return null;
    },
    // The poster is an image, so it is shrunk before it leaves the machine; the rest cannot be.
    prepare: async (file) => (kindFor(file) === "poster" ? compressImage(file) : file),
    send: async (file, ctx) => {
      if (!revision.current) throw new Error("The upload was not started.");
      const original = [...kinds.current.keys()].find((f) => f.name === file.name || f === file);
      const kind = (original && kinds.current.get(original)) || kindOf(file, row.files);
      if (!kind) throw new Error("This is not one of the video's four files.");
      return helpVideos.uploadFile(row.slug, revision.current, kind, file, ctx);
    },
  });

  // One file per kind: a second MP4 replaces the first rather than queueing beside it.
  const pick = (files: FileList | File[] | null) => {
    const picked = Array.from(files || []);
    for (const f of picked) {
      const k = kindFor(f);
      if (!k) continue;
      upload.items.filter((it) => kindFor(it.file) === k).forEach((it) => upload.remove(it.id));
    }
    void upload.pick(picked);
  };

  const ready = upload.items.filter((it) => it.state !== "error" || !!it.errorCause);
  const have = new Set(ready.map((it) => kindFor(it.file)));
  const missing = KINDS.filter((k) => !have.has(k));

  const go = async () => {
    setFinishing(true);
    try {
      if (!revision.current) revision.current = (await helpVideos.startRevision(row.slug)).revision_id;
      const sent = await upload.start();
      if (!sent.ok) return;
      await helpVideos.finishRevision(row.slug, revision.current);
      toast(row.state === "published" ? "Files checked. Readers get the new video now." : "Files checked. Publish it when you are ready.");
      onDone();
    } catch (e) {
      fail(e);
    } finally {
      setFinishing(false);
    }
  };

  const tag = (it: UploadItem<{ kind: HelpVideoFileKind }>) => {
    const k = kindFor(it.file);
    return k ? <Pill tone="mute">{KIND_LABEL[k]}</Pill> : null;
  };

  return (
    <Modal
      title={`${row.file ? "Replace Files" : "Upload Files"}: ${row.title ? row.title.en : row.slug}`}
      maxWidth={620}
      onClose={() => {
        if (!upload.busy && !finishing) onClose();
      }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={upload.busy || finishing}>
            Cancel
          </Button>
          <Button variant="primary" onClick={go} loading={upload.busy || finishing} disabled={missing.length > 0}>
            Upload 4 Files
          </Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        {row.state === "published" && <Callout tone="warn">This video is published. Readers get the new files as soon as all four pass their checks.</Callout>}
        <FilePicker
          label="Drop the Four Files Here"
          hint={row.files ? Object.values(row.files).join(", ") : "MP4, two VTT files, a poster"}
          accept=".mp4,.vtt,.jpg,.jpeg,.png,.webp,video/mp4,text/vtt,image/jpeg,image/png,image/webp"
          multiple
          disabled={upload.busy || finishing}
          onPick={pick}
        />
        <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} tag={tag} />
        {missing.length > 0 && upload.items.length > 0 && (
          <span className="muted" style={{ fontSize: 12 }}>
            Still needed: {missing.map((k) => KIND_LABEL[k]).join(", ")}
          </span>
        )}
      </div>
    </Modal>
  );
}

/** The video as a reader will see it, through the same ticketed addresses. */
function PreviewVideo({ row, onClose }: { row: HelpVideoRow; onClose: () => void }) {
  const p = useAsync<HelpPreview>(() => helpVideos.preview(row.slug), [row.slug]);
  return (
    <Modal title={`Preview: ${row.title ? row.title.en : row.slug}`} maxWidth={860} onClose={onClose}>
      {p.loading ? (
        <Loading />
      ) : p.error || !p.data ? (
        <Callout tone="bad">{p.error ? p.error.message : "Could not load the preview."}</Callout>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          <video
            controls
            preload="metadata"
            crossOrigin="anonymous"
            poster={helpMediaUrl(p.data.media.poster)}
            src={helpMediaUrl(p.data.media.video)}
            style={{ width: "100%", borderRadius: 8, background: "var(--ink)" }}
          >
            <track kind="subtitles" srcLang="en" label="English" src={helpMediaUrl(p.data.media.captions.en)} default />
            <track kind="subtitles" srcLang="fr" label="Français" src={helpMediaUrl(p.data.media.captions.fr)} />
          </video>
          <ol style={{ margin: 0, paddingLeft: 18 }}>
            {p.data.chapters.map((c) => (
              <li key={c.n} className="dim">
                <span className="mono">{clock(c.start)}</span> {c.title.en}
              </li>
            ))}
          </ol>
        </div>
      )}
    </Modal>
  );
}
