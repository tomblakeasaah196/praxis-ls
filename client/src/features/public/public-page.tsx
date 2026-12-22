/**
 * The scroll area of a page opened without signing in (/sign, /v, /s).
 *
 * The app shell's <main> owns scrolling, so index.css gives html, body and
 * #root `overflow: hidden`. These pages render OUTSIDE the shell: with no
 * scroll area of their own, everything below the fold was unreachable, and on
 * an ordinary laptop that included the Sign button.
 */
import * as React from "react";

export function PublicPage({ children }: { children: React.ReactNode }) {
  return (
    <div data-testid="public-scroll" className="h-dvh w-full overflow-y-auto overscroll-contain bg-background">
      {children}
    </div>
  );
}
