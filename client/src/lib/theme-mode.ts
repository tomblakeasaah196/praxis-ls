/**
 * Light / dark / system theme mode. Tailwind is darkMode:"class", so this just
 * toggles the `dark` class on <html> — every token in index.css flips, tenant
 * colour included (applyBrand's inline vars apply in both modes). Persists the
 * choice; when set to "system" it follows the OS and live-updates if the OS
 * preference changes. Call initThemeMode() once at boot.
 *
 * THE COMPANY DEFAULT (owner decision D6, 15/12/2026). Appearance's Theme Mode
 * changed nothing in the app: a person who had never chosen followed the OS
 * (audit AP-01). It is now the default for anyone who has not picked their own.
 * The branding read stores it under COMPANY_KEY on this device; a person's own
 * choice (KEY, "system" included) always wins over it. index.html's pre-paint
 * script reads the same two keys so the first frame agrees.
 */
export type ThemeMode = "light" | "dark" | "system";

const KEY = "praxis.theme";
export const COMPANY_KEY = "praxis.theme.company";
const mql = () => window.matchMedia("(prefers-color-scheme: dark)");
/** The OS prefers dark. False where matchMedia is missing (old engines, jsdom). */
const osDark = () =>
  typeof window.matchMedia === "function" ? mql().matches : false;

const valid = (v: string | null): v is ThemeMode =>
  v === "light" || v === "dark" || v === "system";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // @silent:storage private mode: fall through to the OS
  }
}

/** True when this person has picked a mode of their own on this device. */
export function hasOwnMode(): boolean {
  return valid(read(KEY));
}

/** The company's default, or null when it has none (or none is known yet). */
export function companyMode(): "light" | "dark" | null {
  const v = read(COMPANY_KEY);
  return v === "light" || v === "dark" ? v : null;
}

export function getMode(): ThemeMode {
  const v = read(KEY);
  if (valid(v)) return v;
  return companyMode() ?? "system";
}

/** The concrete appearance a mode resolves to right now. */
export function resolved(mode: ThemeMode = getMode()): "light" | "dark" {
  return mode === "system" ? (osDark() ? "dark" : "light") : mode;
}

function apply(mode: ThemeMode) {
  const dark = resolved(mode) === "dark";
  document.documentElement.classList.toggle("dark", dark);
  // `color-scheme` is what the BROWSER paints its own surfaces from — scrollbars,
  // form controls, and in an installed window the caption-button glyphs. It was
  // written once by the pre-paint script in index.html and never again, so it
  // went stale the moment anyone used the toggle, and never moved at all for a
  // "system" user whose OS preference flipped under them. Set alongside `.dark`,
  // which is the only place that knows the appearance actually changed.
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

export function setMode(mode: ThemeMode) {
  localStorage.setItem(KEY, mode);
  apply(mode);
}

/**
 * Record the company's Theme Mode (from Appearance) and repaint anyone who has
 * not chosen their own. Someone who chose keeps their choice untouched.
 */
export function setCompanyMode(mode: "light" | "dark" | null | undefined) {
  try {
    if (mode === "light" || mode === "dark") localStorage.setItem(COMPANY_KEY, mode);
    else localStorage.removeItem(COMPANY_KEY);
  } catch {
    /* @silent:storage private mode: the default still applies for this page */
  }
  if (!hasOwnMode()) apply(mode === "light" || mode === "dark" ? mode : "system");
}

/** Apply the stored mode and keep "system" in sync with OS changes. */
export function initThemeMode() {
  apply(getMode());
  mql().addEventListener("change", () => {
    if (getMode() === "system") apply("system");
  });
}
