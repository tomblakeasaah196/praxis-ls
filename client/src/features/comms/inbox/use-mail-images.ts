/**
 * The pictures of one email, as object URLs its frame can draw: the inline
 * parts it came with, and the remote ones once the reader asked for them.
 *
 * Mail and a lead's Emails tab both draw emails, for readers with different
 * rights, so each hands over how it fetches (`load`) and the rest is one code.
 */
import * as React from "react";
import { matchInlineParts, referencedCids, remoteImageRefs, type InlineCandidate } from "./message-body";

/** Bytes of ours, as an object URL. The caller revokes it. */
export type LoadPart = (attachmentId: string, signal: AbortSignal) => Promise<string>;
export type LoadImage = (messageId: string, url: string, signal: AbortSignal) => Promise<string>;

/**
 * Object URLs for the inline images the body references, revoked on unmount.
 *
 * `load` must keep its identity between renders: a new one fetches again.
 * Only the parts the body actually draws are fetched, and they are fetched
 * whether or not remote images are allowed: an inline part arrived WITH the
 * message and is served from our own store, so it reports to nobody.
 */
export function useInlineImages(rows: InlineCandidate[] | null, html: string, load: LoadPart) {
  const cids = React.useMemo(() => referencedCids(html), [html]);
  const matches = React.useMemo(() => matchInlineParts(rows || [], cids), [rows, cids]);
  const [urls, setUrls] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!matches.length) {
      setUrls({});
      return undefined;
    }
    let live = true;
    const controller = new AbortController();
    const made: string[] = [];
    Promise.all(
      matches.map(({ cid, part }) =>
        load(part.email_attachment_id, controller.signal)
          .then((url) => {
            made.push(url);
            return [cid, url] as const;
          })
          .catch(() => {
            /* @silent:parse the defined fallback: this cid stays unresolved and
               draws as the broken image it always was, without costing the
               other images in the message */
            return null;
          }),
      ),
    ).then((pairs) => {
      if (!live) return;
      setUrls(Object.fromEntries(pairs.filter((p): p is readonly [string, string] => p !== null)));
    });
    return () => {
      live = false;
      controller.abort();
      for (const u of made) URL.revokeObjectURL(u);
    };
  }, [matches, load]);

  const drawn = React.useMemo(() => new Set(matches.map((m) => m.part.email_attachment_id)), [matches]);
  return { urls, drawn };
}

/** How many remote images are fetched at once: a newsletter can carry sixty. */
const REMOTE_IMAGE_CONCURRENCY = 6;
/** Images that land within this long of each other are drawn in one redraw of the frame. */
const REMOTE_IMAGE_BATCH_MS = 150;

/**
 * Object URLs for the remote images the body draws, fetched through OUR server
 * once they are shown, and revoked on unmount.
 *
 * The reader's browser never contacts the sender: each image comes from a route
 * of ours (`load`), which serves only a URL this message references
 * (`remote-image.service.js`). Results are drawn as they land, a
 * short batch at a time, because every change to the frame's document reloads
 * it and sixty reloads for sixty images would flicker. An image that fails
 * stays an empty box and costs the others nothing.
 */
export function useRemoteImages(messageId: string, html: string, wanted: boolean, load: LoadImage) {
  const refs = React.useMemo(() => (wanted && html ? remoteImageRefs(html) : []), [wanted, html]);
  const [urls, setUrls] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    setUrls({});
    if (!refs.length) return undefined;
    let live = true;
    const controller = new AbortController();
    const made: string[] = [];
    let pending: Record<string, string> = {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const batch = pending;
      pending = {};
      if (live) setUrls((prev) => ({ ...prev, ...batch }));
    };

    let next = 0;
    const worker = async () => {
      while (live && next < refs.length) {
        const url = refs[next];
        next += 1;
        try {
          const objectUrl = await load(messageId, url, controller.signal);
          if (!live) {
            URL.revokeObjectURL(objectUrl);
            return;
          }
          made.push(objectUrl);
          pending[url] = objectUrl;
          if (!timer) timer = setTimeout(flush, REMOTE_IMAGE_BATCH_MS);
        } catch {
          /* @silent:parse the defined fallback: an image the proxy would not
             serve (refused, gone, not an image) is dropped from the frame and
             draws as its empty box, without costing the other images */
        }
      }
    };
    for (let i = 0; i < Math.min(REMOTE_IMAGE_CONCURRENCY, refs.length); i += 1) void worker();

    return () => {
      live = false;
      controller.abort();
      if (timer) clearTimeout(timer);
      for (const u of made) URL.revokeObjectURL(u);
    };
  }, [messageId, refs, load]);

  return urls;
}
