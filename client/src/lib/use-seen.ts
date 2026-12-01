import * as React from "react";

/**
 * True once the element has come within a screen of the viewport, and true for
 * good after that. Where there is no IntersectionObserver (old browsers) it is
 * true at once, so nothing is ever withheld.
 *
 * A CALLBACK ref, not a ref object read in an effect. The first version read
 * `ref.current` once on mount, but this tab mounts showing a loading
 * placeholder, so the element was not there yet; the effect never ran again
 * and the live preview stayed a grey skeleton for good (1 Dec 2026). The
 * callback fires whenever the element appears.
 */
export function useSeen(): [boolean, (el: HTMLElement | null) => void] {
  const [seen, setSeen] = React.useState(() => typeof IntersectionObserver === "undefined");
  const ioRef = React.useRef<IntersectionObserver | null>(null);
  const attach = React.useCallback((el: HTMLElement | null) => {
    ioRef.current?.disconnect();
    ioRef.current = null;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: "400px 0px" },
    );
    io.observe(el);
    ioRef.current = io;
  }, []);
  React.useEffect(() => () => ioRef.current?.disconnect(), []);
  return [seen, attach];
}
