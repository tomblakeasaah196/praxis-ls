/**
 * The logo for the theme on screen (audit AP-05). Appearance's Alt Logo is the
 * version for the dark theme: it was saved and then used by nothing in the app
 * or on the sign-in page. In dark it wins when set; otherwise the main logo.
 *
 * Its own module rather than an export of branding-context, so a test that
 * mocks `useBranding` gets this hook working over its mock.
 */
import * as React from "react";
import { useBranding } from "@/app/branding/branding-context";

/** Whether <html> carries `.dark` right now, kept in step with theme-mode. */
export function useIsDark(): boolean {
  const [dark, setDark] = React.useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark"),
  );
  React.useEffect(() => {
    const el = document.documentElement;
    const sync = () => setDark(el.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/** Pick the logo for a theme: the alt logo in dark when there is one. */
export function logoFor(
  branding: { logoUrl?: string | null; logoAltUrl?: string | null },
  dark: boolean,
): string | null {
  return (dark && branding.logoAltUrl) || branding.logoUrl || null;
}

export function useBrandLogo(): string | null {
  const { branding } = useBranding();
  return logoFor(branding, useIsDark());
}
