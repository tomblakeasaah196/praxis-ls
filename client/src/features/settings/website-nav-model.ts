import { tr, trc } from "@/lib/i18n";

export type WebsiteSection = { to: string; label: () => string };

export const WEBSITE_SECTIONS: WebsiteSection[] = [
  { to: "/settings/website", label: () => tr("Pages") }, // @access:open drawn only inside the website screens, which need MOD-80 already
  { to: "/settings/website/about", label: () => trc("About", "page") }, // @access:open drawn only inside the website screens, which need MOD-80 already
  { to: "/settings/website/partners", label: () => trc("Proof", "site") }, // @access:open drawn only inside the website screens, which need MOD-80 already
  { to: "/settings/website/articles", label: () => trc("Insights", "site") }, // @access:open drawn only inside the website screens, which need MOD-80 already
  { to: "/settings/website/documents", label: () => tr("Documents") }, // @access:open drawn only inside the website screens, which need MOD-80 already
  { to: "/settings/website/social", label: () => trc("Social", "network") }, // @access:open drawn only inside the website screens, which need MOD-80 already
  { to: "/settings/website/theme", label: () => tr("Theme") }, // @access:open drawn only inside the website screens, which need MOD-80 already
  { to: "/settings/website/copy", label: () => tr("Wording") }, // @access:open drawn only inside the website screens, which need MOD-80 already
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
