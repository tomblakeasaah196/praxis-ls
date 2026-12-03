/**
 * AttachmentPicker — the console's one file-upload surface (support tickets,
 * 0105). The whole reason this file exists is the repo's no-raw-upload rule:
 * a raw `<input type="file">` is only legal inside a file named
 * `components/ui/file-upload.tsx` (the rule's path exemption), and the console
 * has no image engine to import from `client/` — it installs its own
 * dependencies. So the engine's three non-negotiables are honoured here, in
 * miniature: a preview the moment the picker closes, an explicit
 * uploading/done/error state per file, and a cap enforced at the door.
 *
 * Compression is the one thing this file deliberately does NOT do: the
 * console's user is an admin on a corporate connection attaching a screenshot
 * to a reply, not a field operator on a corridor phone — and the TENANT side
 * (which IS on the phone) compresses through `client/`'s full engine.
 */
import * as React from "react";
import { Button } from "../ui";

export type ConsoleUploadItem<T> = {
  key: string;
  file: File;
  preview: string | null;
  state: "uploading" | "done" | "error";
  error: string | null;
  result: T | null;
};

let seq = 0;

export function AttachmentPicker<T>({
  send,
  accept = "image/png,image/jpeg,image/webp,image/gif",
  maxBytes,
  max = 5,
  label = "Attach an image",
  onItems,
  disabled = false,
}: {
  send: (file: File) => Promise<T>;
  accept?: string;
  maxBytes?: number;
  max?: number;
  label?: string;
  onItems: (items: ConsoleUploadItem<T>[]) => void;
  disabled?: boolean;
}) {
  const [items, setItems] = React.useState<ConsoleUploadItem<T>[]>([]);
  const itemsRef = React.useRef(items);
  itemsRef.current = items;
  const inputRef = React.useRef<HTMLInputElement>(null);
  const urls = React.useRef(new Set<string>());

  const publish = React.useCallback(
    (next: ConsoleUploadItem<T>[]) => {
      itemsRef.current = next;
      setItems(next);
      onItems(next);
    },
    [onItems],
  );

  const revoke = React.useCallback((url: string | null) => {
    if (!url) return;
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  }, []);

  // Every object URL dies with the component — a preview that is never
  // revoked pins the whole File for the life of the tab.
  React.useEffect(() => {
    const urlSet = urls.current;
    return () => {
      urlSet.forEach((u) => URL.revokeObjectURL(u));
      urlSet.clear();
    };
  }, []);

  const patch = (key: string, next: Partial<ConsoleUploadItem<T>>) =>
    publish(
      itemsRef.current.map((it) => (it.key === key ? { ...it, ...next } : it)),
    );

  async function handleFiles(files: FileList | null) {
    const list = Array.from(files || []);
    const room = max - itemsRef.current.length;
    if (room <= 0) return;
    const created: ConsoleUploadItem<T>[] = list.slice(0, room).map((file) => {
      const tooBig = maxBytes != null && file.size > maxBytes;
      const preview =
        file.type.startsWith("image/") && !tooBig
          ? URL.createObjectURL(file)
          : null;
      if (preview) urls.current.add(preview);
      return {
        key: `cu_${Date.now().toString(36)}_${(seq += 1)}`,
        file,
        preview,
        state: tooBig ? "error" : "uploading",
        error: tooBig
          ? `That image is larger than ${Math.round((maxBytes as number) / 1024 / 1024)} MB.`
          : null,
        result: null,
      };
    });
    if (!created.length) return;
    publish([...itemsRef.current, ...created]);
    await Promise.all(
      created
        .filter((c) => c.state !== "error")
        .map(async (c) => {
          try {
            const result = await send(c.file);
            patch(c.key, { state: "done", result });
          } catch (e) {
            patch(c.key, {
              state: "error",
              error: (e as Error)?.message || "That upload did not go through.",
            });
          }
        }),
    );
  }

  const remove = (key: string) => {
    const hit = itemsRef.current.find((it) => it.key === key);
    if (hit) revoke(hit.preview);
    publish(itemsRef.current.filter((it) => it.key !== key));
  };

  return (
    <div>
      {!disabled && (
        <Button
          size="sm"
          onClick={() => inputRef.current?.click()}
          disabled={items.length >= max}
          aria-label={label}
        >
          {items.length >= max ? `Up to ${max} images` : label}
        </Button>
      )}
      {/* The one raw input this file is allowed to own — the rule exempts
          components/ui/file-upload.tsx by path, and this is its whole
          justification. */}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple
        className="sr-only"
        style={{ display: "none" }}
        onChange={(e) => {
          void handleFiles(e.target.files);
          e.target.value = "";
        }}
        aria-hidden
        tabIndex={-1}
      />
      {items.length > 0 && (
        <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, display: "flex", flexWrap: "wrap", gap: 8 }}>
          {items.map((it) => (
            <li key={it.key} style={{ position: "relative" }}>
              {it.preview ? (
                <img
                  src={it.preview}
                  alt={it.file.name}
                  style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line)" }}
                />
              ) : (
                <div
                  style={{
                    width: 72,
                    height: 72,
                    borderRadius: 8,
                    border: "1px solid var(--line)",
                    display: "grid",
                    placeItems: "center",
                    fontSize: 20,
                  }}
                >
                  🖼
                </div>
              )}
              <span
                className="pill"
                style={{
                  position: "absolute",
                  left: 4,
                  bottom: 4,
                  fontSize: 10,
                  padding: "1px 6px",
                  background: it.state === "error" ? "var(--bad-tint)" : it.state === "done" ? "var(--ok-tint)" : "var(--panel-2)",
                }}
                title={it.error || undefined}
              >
                {it.state === "uploading" ? "…" : it.state === "done" ? "✓" : "✕"}
              </span>
              <button
                type="button"
                onClick={() => remove(it.key)}
                aria-label={`Remove ${it.file.name}`}
                style={{
                  position: "absolute",
                  right: 2,
                  top: 2,
                  borderRadius: 999,
                  border: "1px solid var(--line)",
                  background: "var(--panel-2)",
                  color: "var(--ink-2)",
                  width: 18,
                  height: 18,
                  lineHeight: "14px",
                  fontSize: 11,
                  cursor: "pointer",
                }}
              >
                ×
              </button>
              {it.error && (
                <div style={{ fontSize: 10.5, color: "var(--bad)", maxWidth: 110, marginTop: 3 }}>{it.error}</div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ── Profile photo ───────────────────────────────────────────────────────── */

/**
 * Shrink a photo before it leaves the device: longest edge 1024 px, JPEG.
 *
 * A phone photo is 3 to 6 MB; the stored avatar is 512 px. Sending the
 * original costs the person on a corridor connection a minute for bytes the
 * server throws away. The server still runs its own avatar pass (square
 * attention crop, enhancement), so this only has to be small, not final.
 * Anything the browser cannot draw is sent as it is and the server decides.
 */
async function compressPhoto(file: File, maxEdge = 1024, quality = 0.86): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

type PhotoState =
  | { kind: "idle" }
  | { kind: "uploading"; pct: number }
  | { kind: "done" }
  | { kind: "error"; message: string };

/**
 * A person's photo with Change and Remove. The engine's three promises, in
 * the console: the preview shows the moment the picker closes, the upload
 * counts 0 to 100% and ends on "Upload complete" once the server has answered,
 * and the photo is compressed before it is sent.
 */
export function AvatarUpload<T>({
  current,
  fallback,
  name,
  upload,
  onUploaded,
  onRemove,
  disabled = false,
}: {
  /** The photo now, or null for none. */
  current: string | null;
  /** What shows with no photo: the person's initials. */
  fallback: React.ReactNode;
  /** Whose photo, for the labels: "Change photo of Ada". */
  name: string;
  upload: (file: Blob, onProgress: (pct: number) => void) => Promise<T>;
  onUploaded: (result: T) => void;
  onRemove?: () => Promise<void>;
  disabled?: boolean;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [preview, setPreview] = React.useState<string | null>(null);
  const [state, setState] = React.useState<PhotoState>({ kind: "idle" });

  React.useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  async function pick(files: FileList | null) {
    const file = files && files[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
      setState({ kind: "error", message: "Use a JPEG, PNG or WebP photo." });
      return;
    }
    setPreview(URL.createObjectURL(file));
    setState({ kind: "uploading", pct: 0 });
    try {
      const small = await compressPhoto(file);
      const result = await upload(small, (pct) => setState({ kind: "uploading", pct }));
      setState({ kind: "done" });
      onUploaded(result);
    } catch (e) {
      setState({ kind: "error", message: (e as Error)?.message || "That upload did not go through." });
    }
  }

  const shown = preview || current;
  const busy = state.kind === "uploading";
  return (
    <div className="row" style={{ gap: 14, alignItems: "center" }}>
      <span className="avatar lg" aria-hidden="true" style={{ overflow: "hidden", padding: 0 }}>
        {shown ? <img src={shown} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : fallback}
      </span>
      <div className="stack" style={{ gap: 6, minWidth: 0 }}>
        <div className="row" style={{ gap: 8 }}>
          <Button size="sm" disabled={disabled || busy} onClick={() => inputRef.current?.click()} aria-label={`Change photo of ${name}`}>
            {shown ? "Change Photo" : "Add Photo"}
          </Button>
          {onRemove && current && !busy && (
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                setPreview(null);
                setState({ kind: "idle" });
                void onRemove().catch((e) => setState({ kind: "error", message: (e as Error)?.message || "Could not remove it." }));
              }}
            >
              Remove
            </Button>
          )}
        </div>
        {busy && (
          <div role="progressbar" aria-label="Uploading photo" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.pct}>
            <div style={{ height: 4, width: 160, background: "var(--line)", borderRadius: 4, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${state.pct}%`, background: "var(--accent)" }} />
            </div>
            <span className="muted" style={{ fontSize: 12 }}>{state.pct}%</span>
          </div>
        )}
        <span role="status" className="muted" style={{ fontSize: 12 }}>
          {state.kind === "done" ? "Upload complete" : ""}
        </span>
        {state.kind === "error" && (
          <span role="alert" style={{ fontSize: 12, color: "var(--bad)" }}>{state.message}</span>
        )}
      </div>
      {/* The raw input this file is allowed to own (no-raw-upload exempts it by path). */}
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        style={{ display: "none" }}
        onChange={(e) => {
          void pick(e.target.files);
          e.target.value = "";
        }}
        aria-hidden
        tabIndex={-1}
      />
    </div>
  );
}
