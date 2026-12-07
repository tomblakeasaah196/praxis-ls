/**
 * useUpload, the console's copy of the client's upload engine state machine
 * (client/src/lib/use-upload.ts). The console installs only its own
 * dependencies and cannot import from client/, so the engine is copied, as
 * public-web's is. Keep the two in step: what one gains, the other should.
 *
 * What a call site gets, as in the client:
 *
 *   idle → preparing → uploading (0…100) → success        ↺ retry
 *                                        ↘ error
 *
 * One difference, stated so nobody "fixes" it: the client compresses images
 * through its image engine before upload. The console has no image engine, so
 * a call site that sends an image passes `prepare` (the Help Videos poster
 * goes through `compressImage` in components/ui/file-upload.tsx). A video and
 * a caption file are not compressible and pass nothing.
 */
import * as React from "react";

export type UploadState = "idle" | "preparing" | "uploading" | "success" | "error";

export type UploadItem<T = unknown> = {
  id: string;
  file: File;
  /** What will be sent: the prepared file, once ready. */
  prepared: File | null;
  /** Object URL for an image preview, or null. */
  previewUrl: string | null;
  state: UploadState;
  /** 0 to 100. Held at 99 until the server has answered. */
  percent: number;
  error: string | null;
  errorCause: unknown;
  result: T | null;
  originalBytes: number;
  bytes: number;
};

export type UseUploadOptions<T> = {
  maxBytes?: number;
  multiple?: boolean;
  /** Upload on pick (the default), or wait for `start()`. */
  autoStart?: boolean;
  /** Shrinks a file before it is sent (an image); the original is kept if this throws. */
  prepare?: (file: File) => Promise<File>;
  /** Refuses a file before anything is sent: return the reason, or null. */
  check?: (file: File) => string | null;
  send: (file: File, ctx: { onProgress: (percent: number) => void; signal: AbortSignal }) => Promise<T>;
  onAllComplete?: (results: T[]) => void;
};

let seq = 0;
const nextId = () => `up_${Date.now().toString(36)}_${(seq += 1)}`;

export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const PREVIEWABLE = /^image\/(png|jpeg|webp|gif)$/i;

export function useUpload<T = unknown>({
  maxBytes,
  multiple = false,
  autoStart = true,
  prepare,
  check,
  send,
  onAllComplete,
}: UseUploadOptions<T>) {
  const [items, setItems] = React.useState<UploadItem<T>[]>([]);
  const itemsRef = React.useRef(items);
  itemsRef.current = items;
  const sendRef = React.useRef(send);
  sendRef.current = send;
  const prepareRef = React.useRef(prepare);
  prepareRef.current = prepare;
  const doneRef = React.useRef(onAllComplete);
  doneRef.current = onAllComplete;

  const controllers = React.useRef(new Map<string, AbortController>());
  const urls = React.useRef(new Set<string>());

  const revoke = React.useCallback((url: string | null) => {
    if (!url) return;
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  }, []);

  // An object URL never revoked pins its whole File for the life of the tab.
  React.useEffect(() => {
    const urlSet = urls.current;
    const ctrls = controllers.current;
    return () => {
      urlSet.forEach((u) => URL.revokeObjectURL(u));
      urlSet.clear();
      ctrls.forEach((c) => c.abort());
      ctrls.clear();
    };
  }, []);

  const patch = React.useCallback((id: string, next: Partial<UploadItem<T>>) => {
    setItems((prev) => {
      const out = prev.map((it) => (it.id === id ? { ...it, ...next } : it));
      itemsRef.current = out;
      return out;
    });
  }, []);

  /** Prepare, then send, one item. 100% only once the server has answered. */
  const run = React.useCallback(
    async (item: UploadItem<T>, options: { upload: boolean } = { upload: true }) => {
      const controller = new AbortController();
      controllers.current.set(item.id, controller);
      try {
        let toSend = item.prepared;
        if (!toSend) {
          patch(item.id, { state: "preparing", percent: 0 });
          toSend = item.file;
          if (prepareRef.current) {
            try {
              toSend = await prepareRef.current(item.file);
            } catch {
              toSend = item.file; // @silent:parse: a file the browser cannot redraw is sent as it is
            }
          }
          patch(item.id, { prepared: toSend, bytes: toSend.size });
        }
        if (!options.upload) {
          patch(item.id, { state: "idle", percent: 0, error: null });
          return { ok: true as const, result: null };
        }
        patch(item.id, { state: "uploading", percent: 0, error: null, errorCause: null });
        const result = await sendRef.current(toSend, {
          onProgress: (percent) => patch(item.id, { percent: Math.max(0, Math.min(99, Math.round(percent))) }),
          signal: controller.signal,
        });
        patch(item.id, { state: "success", percent: 100, result, error: null, errorCause: null });
        return { ok: true as const, result };
      } catch (err) {
        const aborted = controller.signal.aborted;
        patch(item.id, {
          state: aborted ? "idle" : "error",
          percent: 0,
          error: aborted ? null : (err as Error)?.message || "That upload did not go through.",
          errorCause: aborted ? null : err,
        });
        return { ok: false as const, result: null };
      } finally {
        controllers.current.delete(item.id);
      }
    },
    [patch],
  );

  const pick = React.useCallback(
    async (picked: FileList | File[] | null) => {
      const files = Array.from(picked || []);
      if (!files.length) return;
      const accepted = multiple ? files : files.slice(0, 1);
      const created: UploadItem<T>[] = accepted.map((file) => {
        // The preview exists the instant the picker closes, before anything is sent.
        const previewUrl = PREVIEWABLE.test(file.type) ? URL.createObjectURL(file) : null;
        if (previewUrl) urls.current.add(previewUrl);
        const tooBig = maxBytes != null && file.size > maxBytes;
        const refused = tooBig
          ? `That file is ${humanSize(file.size)}. The limit here is ${humanSize(maxBytes as number)}.`
          : check
            ? check(file)
            : null;
        return {
          id: nextId(),
          file,
          prepared: null,
          previewUrl,
          state: refused ? "error" : "idle",
          percent: 0,
          error: refused,
          errorCause: null,
          result: null,
          originalBytes: file.size,
          bytes: file.size,
        };
      });
      setItems((prev) => {
        let out: UploadItem<T>[];
        if (multiple) out = [...prev, ...created];
        else {
          prev.forEach((p) => revoke(p.previewUrl));
          out = created;
        }
        itemsRef.current = out;
        return out;
      });
      const runnable = created.filter((c) => c.state !== "error");
      const results = await Promise.all(runnable.map((c) => run(c, { upload: autoStart })));
      if (autoStart && results.length && results.every((r) => r.ok)) doneRef.current?.(results.map((r) => r.result as T));
    },
    [autoStart, check, maxBytes, multiple, revoke, run],
  );

  /** Send everything waiting; the caller's button awaits it. */
  const start = React.useCallback(async () => {
    const pending = itemsRef.current.filter((i) => i.state === "idle" || (i.state === "error" && !!i.errorCause));
    if (!pending.length) return { ok: true as const, results: [] as T[] };
    const outcomes = await Promise.all(pending.map((p) => run(p)));
    const ok = outcomes.every((o) => o.ok);
    const results = outcomes.filter((o) => o.ok).map((o) => o.result as T);
    if (ok) doneRef.current?.(results);
    return { ok, results };
  }, [run]);

  const remove = React.useCallback(
    (id: string) => {
      controllers.current.get(id)?.abort();
      controllers.current.delete(id);
      setItems((prev) => {
        const hit = prev.find((p) => p.id === id);
        if (hit) revoke(hit.previewUrl);
        const out = prev.filter((p) => p.id !== id);
        itemsRef.current = out;
        return out;
      });
    },
    [revoke],
  );

  const retry = React.useCallback(
    (id: string) => {
      const hit = itemsRef.current.find((p) => p.id === id);
      if (hit) void run(hit);
    },
    [run],
  );

  const reset = React.useCallback(() => {
    controllers.current.forEach((c) => c.abort());
    controllers.current.clear();
    setItems((prev) => {
      prev.forEach((p) => revoke(p.previewUrl));
      itemsRef.current = [];
      return [];
    });
  }, [revoke]);

  const busy = items.some((i) => i.state === "preparing" || i.state === "uploading");

  return {
    items,
    pick,
    remove,
    retry,
    reset,
    start,
    busy,
    complete: items.length > 0 && items.every((i) => i.state === "success"),
  };
}
