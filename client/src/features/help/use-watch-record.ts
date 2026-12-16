/**
 * Records this opening of a training video for the Viewers list (MOD-81) and
 * the reader's own Watched mark (help-video-views.service.js).
 *
 * The page opens a view when it loads, then sends what `WatchCounter` counted:
 * every `FLUSH_MS` while something changed, when the video pauses or ends, when
 * the tab is hidden, and when the reader leaves. Only seconds the video PLAYS in
 * a visible tab count: a paused tab left open all afternoon adds nothing, and
 * the server never lets the count run ahead of its own clock either.
 *
 * Recording never gets in the reader's way: a failure is dropped and the next
 * flush carries the totals again (they are totals, not steps, so nothing is
 * lost or counted twice).
 */
import * as React from "react";
import { WatchCounter, openView, sendProgress } from "./video-api";

export const FLUSH_MS = 15_000;

export function useWatchRecord(ref: React.RefObject<HTMLVideoElement | null>, slug: string) {
  const counter = React.useRef(new WatchCounter());
  const viewId = React.useRef<string | null>(null);
  const sent = React.useRef("");
  const ended = React.useRef(false);

  const flush = React.useCallback(
    (closing = false) => {
      const id = viewId.current;
      if (!id) return;
      const p = { ...counter.current.snapshot(), ...(ended.current ? { ended: true } : {}) };
      const key = JSON.stringify(p);
      if (key === sent.current) return;
      sent.current = key;
      void sendProgress(slug, id, p, closing).catch(() => {
        /* @silent:teardown: recording is best effort; the next flush sends the totals again */
        sent.current = "";
      });
    },
    [slug],
  );

  React.useEffect(() => {
    let live = true;
    counter.current = new WatchCounter();
    viewId.current = null;
    sent.current = "";
    ended.current = false;
    openView(slug)
      .then((v) => {
        if (live && v?.view_id) viewId.current = v.view_id;
      })
      .catch(() => {
        /* @silent:teardown: no view this time; the video plays the same */
      });
    const timer = window.setInterval(() => flush(), FLUSH_MS);
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        counter.current.reset();
        flush(true);
      }
    };
    const onLeave = () => flush(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onLeave);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onLeave);
      flush(true);
    };
  }, [slug, flush]);

  /** Handlers for the <video> element. */
  return React.useMemo(
    () => ({
      onTimeUpdate: () => {
        const v = ref.current;
        if (!v) return;
        const visible = typeof document === "undefined" || document.visibilityState !== "hidden";
        counter.current.tick(v.currentTime, !v.paused && !v.seeking && visible);
      },
      onSeeking: () => counter.current.reset(),
      onPause: () => {
        counter.current.reset();
        flush();
      },
      onEnded: () => {
        ended.current = true;
        flush();
      },
    }),
    [ref, flush],
  );
}
