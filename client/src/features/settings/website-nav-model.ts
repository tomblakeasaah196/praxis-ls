import { tr } from "@/lib/i18n";

export type WebsiteSection = { to: string; label: () => string };

export const WEBSITE_SECTIONS: WebsiteSection[] = [
  { to: "/settings/website", label: () => tr("Pages") },
  { to: "/settings/website/about", label: () => tr("About") },
  { to: "/settings/website/partners", label: () => tr("Proof") },
  { to: "/settings/website/articles", label: () => tr("Insights") },
  { to: "/settings/website/documents", label: () => tr("Documents") },
  { to: "/settings/website/social", label: () => tr("Social") },
  { to: "/settings/website/theme", label: () => tr("Theme") },
  { to: "/settings/website/copy", label: () => tr("Wording") },
];

/** The section a path belongs to: the longest section address it starts
 *  with. A page card (`/settings/website/pages/home`) belongs to Pages. */
export function sectionOf(pathname: string): string {
  const path = pathname.replace(/\/+$/, "");
  let best = WEBSITE_SECTIONS[0].to;
  for (const s of WEBSITE_SECTIONS) {
    if (s.to === WEBSITE_SECTIONS[0].to) continue;
    if ((path === s.to || path.startsWith(`${s.to}/`)) && s.to.length > best.length) best = s.to;
  }
  return best;
}
