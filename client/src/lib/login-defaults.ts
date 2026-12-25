/**
 * What the sign-in page prints when the Login Screen leaves a field empty. One
 * copy, read by the page (features/landing/landing-page.tsx) and by the editor
 * (features/settings/login-editor.tsx), so the editor's placeholders ARE the
 * defaults (audit LS-05) and its layout default is the page's (LS-01).
 */
import { branding as brandingRules } from "@shared";
import { labelOn } from "@/lib/theme";
import { tr, tv } from "@/lib/i18n";

export type LoginLayout = "centered" | "split";

/** Split, as the page has always drawn with nothing saved. */
export const LOGIN_LAYOUT_DEFAULT = brandingRules.LOGIN_LAYOUT_DEFAULT as LoginLayout;

export const defaultLoginHeadline = (brandName: string) =>
  tv("Everything {{brandName}} runs, in one workspace.", { brandName });

export const defaultLoginSubtext = () =>
  tr("Sign in to manage operations end to end, from the floor to global dispatch.");

/**
 * The CSS for an Accent Override (audit LS-03): the fill, its ring, and a label
 * colour worked out from it. Setting only `--primary` left the button's text in
 * the company colour's foreground, which an override can make unreadable.
 */
export function accentOverrideStyle(
  accent: string | null | undefined,
): Record<string, string> | undefined {
  if (!accent || !brandingRules.isColour(accent)) return undefined;
  const fg = labelOn(accent);
  return {
    "--primary": accent,
    "--ring": accent,
    ...(fg ? { "--primary-foreground": fg } : {}),
  };
}
