/**
 * The website area's own navigation, and the frame every website screen sits in.
 *
 * ── EIGHT SECTIONS (D8) ────────────────────────────────────────────────────
 *
 * Pages, About, Proof, Insights, Documents, Social, Theme, Wording. Options,
 * Careers and Photographs moved onto the page cards that own them, Messages
 * became the Forms card on Contact and AI Profile the SEO and AI card; their
 * old addresses redirect (app.tsx).
 *
 * ── A SIDE LIST ON A DESKTOP, ONE PICKER ON A PHONE (D13) ─────────────────
 *
 * Thirteen links wrapping onto four rows were three navigation rows before any
 * content on a phone (WP-09). Below `md` the sections are one Section select
 * under the hub strip; from `md` up they are a side list beside the screen.
 * Links rather than a `<Tabs>`: each section is its own screen with its own
 * URL, so `aria-current` does the work `aria-selected` would have done.
 *
 * ── SAME IN TEST AND LIVE (D9) ─────────────────────────────────────────────
 *
 * The website is one LIVE copy: every editor here reads and writes it from
 * TEST or LIVE alike, and Publish decides what visitors see. Said on every
 * screen, in App & PWA's words, because the environment banner above would
 * otherwise suggest that TEST is a sandbox here too.
 */
import * as React from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import { useCanOpenRoute } from "@/lib/route-access";
import { Callout } from "@/components/ui/callout";
import { Select } from "@/components/ui/modal";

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

function useSections() {
  // Each section is its own registered screen: one the reader cannot open is
  // not offered (CLAUDE.md rule seven).
  const canOpen = useCanOpenRoute();
  return WEBSITE_SECTIONS.filter((s) => canOpen(s.to));
}

/** The desktop side list. Hidden below `md`, where `WebsiteNav` draws the picker. */
export function WebsiteSideNav() {
  const sections = useSections();
  const { pathname } = useLocation();
  const current = sectionOf(pathname);
  return (
    <nav aria-label={tr("Website Sections")} className="hidden md:block">
      <ul className="sticky top-4 flex flex-col gap-0.5">
        {sections.map((s) => (
          <li key={s.to}>
            <NavLink
              to={s.to}
              end
              aria-current={current === s.to ? "page" : undefined}
              className={cn(
                "flex h-9 items-center rounded-[calc(var(--radius)-2px)] border-l-2 px-3 text-sm font-medium transition-colors",
                "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
                current === s.to
                  ? "border-[var(--primary)] bg-muted text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {s.label()}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * What every website screen draws under its hub strip: the Section picker on
 * a phone, and the Same in Test and Live notice everywhere.
 */
export function WebsiteNav() {
  const sections = useSections();
  const { pathname } = useLocation();
  const nav = useNavigate();
  const current = sectionOf(pathname);
  const id = React.useId();
  return (
    <div className="mb-5 mt-4 flex flex-col gap-3">
      <div className="flex flex-col gap-1.5 md:hidden">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {tr("Section")}
        </label>
        <Select id={id} value={current} onChange={(e) => nav(e.target.value)}>
          {sections.map((s) => (
            <option key={s.to} value={s.to}>
              {s.label()}
            </option>
          ))}
        </Select>
      </div>
      <SameInTestAndLive />
    </div>
  );
}

export function SameInTestAndLive() {
  return (
    <Callout tone="info" title={tr("Same in Test and Live.")}>
      {tr(
        "Your company has one website, so there is nothing to sandbox here: saving changes the real website in both environments, and Publish decides what visitors see.",
      )}
    </Callout>
  );
}

/** The two columns: the side list and the screen. A phone gets one column. */
export function WebsiteFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-wide md:grid md:grid-cols-[11rem_minmax(0,1fr)] md:gap-8">
      <div className="hidden md:block md:pt-24">
        <WebsiteSideNav />
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
