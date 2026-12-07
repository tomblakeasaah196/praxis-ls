/**
 * A guide picture as an object URL, revoked when it is no longer shown.
 *
 * Pictures are served to a signed-in reader only (doc/HELP_CENTER.md §6.3), so
 * they are fetched with the session like any other call; the server's
 * `Cache-Control: private` lets a picture scrolled back into view come from the
 * HTTP cache rather than the network.
 */
import * as React from "react";
import { fetchPicture } from "./help-api";

export function useHelpPicture(chapter: string, shot: string, device: "desktop" | "phone") {
  const [state, setState] = React.useState<{ url: string | null; error: boolean }>({ url: null, error: false });
  React.useEffect(() => {
    if (!chapter || !shot) return undefined;
    const ctl = new AbortController();
    let made: string | null = null;
    let alive = true;
    setState({ url: null, error: false });
    fetchPicture(chapter, shot, device, ctl.signal)
      .then((u) => {
        made = u;
        if (alive) setState({ url: u, error: false });
        else URL.revokeObjectURL(u);
      })
      .catch(() => {
        // Not silent: the figure shows its caption in place of the picture.
        if (alive) setState({ url: null, error: true });
      });
    return () => {
      alive = false;
      ctl.abort();
      if (made) URL.revokeObjectURL(made);
    };
  }, [chapter, shot, device]);
  return state;
}
