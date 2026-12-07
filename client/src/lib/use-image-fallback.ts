/**
 * Has this picture failed to load? For drawing initials instead of the
 * browser's broken-image frame.
 *
 * 7 Dec 2026: after the switch to R2 storage, a changed avatar drew a broken
 * frame on the sign-in and lock screens of every device (the cause is in
 * src/shared/http/media-delivery.js). The server now sends the picture; this
 * makes sure one that still fails, for any reason, falls back the way a missing
 * picture does.
 *
 * Through a ref and a DOM listener rather than `onError`, because the a11y lint
 * reads any handler on an <img> as a pointer or key handler on a non-interactive
 * element. The listener is attached at commit, before the browser can report a
 * failure (that event is always a later task), so none is missed.
 *
 * Keyed on the url: a NEW picture is tried afresh after an old one failed.
 *
 * @example
 * const pic = useImageFallback(url);
 * return url && !pic.failed ? <img ref={pic.ref} src={url} alt="" /> : <Initials />;
 */
import * as React from "react";

export function useImageFallback(src: string | null | undefined) {
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null);
  const ref = React.useCallback(
    (img: HTMLImageElement | null) => {
      if (!img || !src) return;
      img.addEventListener("error", () => setFailedSrc(src), { once: true });
    },
    [src],
  );
  return { ref, failed: !!src && failedSrc === src };
}
