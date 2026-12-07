/**
 * Help Videos: the training videos this release ships, and their files
 * (doc/HELP_CENTER.md §7.4).
 *
 * The list is the release's manifests (doc/manual/videos/*.json), each with
 * the state of its files here. A video is four files, uploaded together as one
 * revision: the MP4, English and French captions and the poster. They go up in
 * pieces through the console's copy of the upload engine, each counted to 100%
 * and checked by the server (type, size, the MP4's length against the
 * manifest) before the revision becomes current. A published video that gets
 * new files stays published: its readers get the new ones once all four pass
 * (decision of 07/12/2026).
 */
import { useCallback, useRef, useState } from "react";
import { Eye, Trash2, Upload } from "lucide-react";
import {
  can,
  helpMediaUrl,
  helpVideos,
  type HelpPreview,
  type HelpVideoFileKind,
  type HelpVideoRow,
} from "@/lib/api";
import { useAsync } from "@/lib/useAsync";
import { fmtDate } from "@/lib/format";
import { useUpload, type UploadItem } from "@/lib/use-upload";
import { KINDS, KIND_LABEL, LIMIT, MB, STATE_LABEL, clock, kindOf } from "@/lib/help-videos";
import { Button, ConfirmModal, Empty, Loading, Modal, PageHeader, Pill } from "@/components/ui";
import { ActionMenu, Callout, type MenuItem } from "@/components/blocks";
import { FilePicker, UploadList, compressImage } from "@/components/ui/file-upload";
import { useToast } from "@/components/Toast";

export function HelpVideos() {
  const list = useAsync<HelpVideoRow[]>(() => helpVideos.list());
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
      list.reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  if (list.loading && !list.data) return <Loading />;
  if (list.error) return <Empty title="Could not load the videos">{list.error.message}</Empty>;
  const rows = list.data || [];

  return (
    <>
      <PageHeader
        title="Help Videos"
        desc="The training videos this release ships. Each takes four files: the MP4, its English and French captions and its poster, made by scripts/video. A reader sees a video once it is published and they may open one of its screens."
      />
      {!rows.length ? (
        <Empty title="This release ships no videos">A video appears here once its manifest is in doc/manual/videos.</Empty>
      ) : (
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Video</th>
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
      )}

      {uploading && (
        <UploadFiles
          row={uploading}
          onClose={() => setUploading(null)}
          onDone={() => {
            setUploading(null);
            list.reload();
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
              list.reload();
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
