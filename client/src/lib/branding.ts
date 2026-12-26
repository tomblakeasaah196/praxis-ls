import type { paperSubjects } from "@shared";
import { tenant, tenantWithProgress } from "./api-client";

/** A partner/brand chip shown on the legacy landing hero. */
export type BrandPill = {
  label: string;
  iconUrl?: string | null;
};

/**
 * Tenant appearance — matches the backend `GET/PUT /branding` contract
 * (branding.service.js). The four core fields are always present (branding
 * context paints a default before the fetch); the rest of the token set is
 * optional so the default literal and pre-fetch state stay valid.
 */
export type Branding = {
  /** The Display Name, or the workspace slug when none is set (see nameIsSet). */
  name: string | null;
  /** False when `name` is only the slug fallback, so a form never saves it back
   *  as the Display Name (audit AP-11). Absent on old cached copies. */
  nameIsSet?: boolean;
  primary: string | null;
  primaryForeground: string | null;
  logoUrl: string | null;

  // Extended appearance token set (all persisted by PUT /branding).
  secondary?: string | null;
  accent?: string | null;
  accentDeep?: string | null;
  accentGlow?: string | null;
  info?: string | null;
  success?: string | null;
  warn?: string | null;
  danger?: string | null;
  logoAltUrl?: string | null;
  /** The homepage hero photograph. Its own slot since the website and the
   *  staff sign-in screen stopped sharing one picture. */
  siteHeroUrl?: string | null;
  faviconUrl?: string | null;
  fontDisplay?: string | null;
  fontBody?: string | null;
  fontMono?: string | null;
  radius?: string | null;
  theme?: "dark" | "light" | null;
  /** How the subject of an email about a paper is written (LAN-04). Null is the default, slashes. */
  emailSubjectStyle?: paperSubjects.Style | null;
  /** The company's Default Language (Corporate Entities): the sign-in page's. */
  defaultLanguage?: "en" | "fr";

  /**
   * Legacy landing hero — still read by landing-page.tsx as a fallback. Not
   * persisted by the current backend; live login content is in LoginConfig
   * (GET/PUT /branding/login). Kept optional for backward compatibility.
   */
  hero?: {
    eyebrow?: string | null;
    headline?: string | null;
    subheadline?: string | null;
    body?: string | null;
    imageUrl?: string | null;
    pills?: BrandPill[] | null;
  } | null;
};

/** Login-screen config — backend `GET/PUT /branding/login` (branding.service.js). */
export type LoginConfig = {
  backgroundUrl: string | null;
  headline: string | null;
  subtext: string | null;
  layout: "centered" | "split" | null;
  showLogo: boolean | null;
  accentOverride: string | null;
};

// ── Appearance ──
/** Public — resolved by Host, no auth. Brands the login pre-auth. */
export const fetchBranding = () =>
  tenant<Branding>("/branding", { auth: false });

/** Gated(edit). Upserts only the provided fields; returns the merged result. */
export const saveBranding = (patch: Partial<Branding>) =>
  tenant<Branding>("/branding", { method: "PUT", body: patch });

/**
 * Gated(edit). Uploads a base64 image data URL; returns its /media URL.
 *
 * Takes an optional progress callback: `tenantWithProgress` is XHR-backed, so a
 * JSON body reports real upload progress just as multipart does. That is what
 * lets these endpoints keep their transport and still drive a genuine 0→100%
 * bar rather than a spinner that guesses.
 */
export const uploadImage = (
  dataUrl: string,
  onProgress?: (percent: number) => void,
  /** Which picture this is, so a refusal names it ("Favicon must be…"). */
  field?: "logo" | "logoAlt" | "favicon",
) => {
  const body = field ? { dataUrl, field } : { dataUrl };
  return onProgress
    ? tenantWithProgress<{ logoUrl: string }>("/branding/logo", body, onProgress)
    : tenant<{ logoUrl: string }>("/branding/logo", {
        method: "POST",
        body,
      });
};

/** Gated(edit). Uploads the homepage hero photograph; returns its /media URL.
 *  The URL is stored by `saveBranding({ siteHeroUrl })`, so the website and the
 *  sign-in background can differ. */
export const uploadSiteHero = (
  dataUrl: string,
  onProgress?: (percent: number) => void,
) =>
  onProgress
    ? tenantWithProgress<{ siteHeroUrl: string }>(
        "/branding/site/hero",
        { dataUrl },
        onProgress,
      )
    : tenant<{ siteHeroUrl: string }>("/branding/site/hero", {
        method: "POST",
        body: { dataUrl },
      });

/** @deprecated alias kept for existing callers — use uploadImage. */
export const uploadLogo = uploadImage;

// ── Login screen ──
/** Public — the login page reads this pre-auth. */
export const fetchLogin = () =>
  tenant<LoginConfig>("/branding/login", { auth: false });

/** Gated(edit). */
export const saveLogin = (patch: Partial<LoginConfig>) =>
  tenant<LoginConfig>("/branding/login", { method: "PUT", body: patch });

/** Gated(edit). Uploads a base64 login background; returns its /media URL. */
export const uploadLoginBackground = (
  dataUrl: string,
  onProgress?: (percent: number) => void,
) =>
  onProgress
    ? tenantWithProgress<{ backgroundUrl: string }>(
        "/branding/login/background",
        { dataUrl },
        onProgress,
      )
    : tenant<{ backgroundUrl: string }>("/branding/login/background", {
        method: "POST",
        body: { dataUrl },
      });
