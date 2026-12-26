/**
 * The scroll area of a page opened without signing in (/sign, /v, /s).
 *
 * The app shell's <main> owns scrolling, so index.css gives html, body and
 * #root `overflow: hidden`. These pages render OUTSIDE the shell: with no
 * scroll area of their own, everything below the fold was unreachable, and on
 * an ordinary laptop that included the Sign button.
 *
 * `relative`, so a visually hidden control (`sr-only` is `position: absolute`)
 * scrolls inside this area. Without it, choosing a picture on the signing page
 * scrolled the document and the page went blank (SIG-05).
 */
import * as React from "react";

export function PublicPage({ children }: { children: React.ReactNode }) {
  return (
    <div data-testid="public-scroll" className="relative h-dvh w-full overflow-y-auto overscroll-contain bg-background">
      {children}
    </div>
  );
}
