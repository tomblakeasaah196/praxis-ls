import * as React from "react";
import { useTranslation } from "react-i18next";
import { getLang } from "@/lib/i18n";
import { getPublicProof, pickBilingual, proofCounters, type PublicCredential } from "@/lib/site-api";
import { useHomePage } from "@/lib/use-site-page";
import { CountUp } from "@/components/ui/count-up";

/**
 * The proof strip — figures and credentials, directly under the hero.
 *
 * ── WHY THIS BAND EXISTS ───────────────────────────────────────────────────
 *
 * A visitor who scrolls one screen should have seen a number, a certification
 * and a network name. Without them the page is a well-mannered brochure that
 * asks to be trusted and offers nothing to trust — and a reader who has not
 * seen proof by the time they reach the services grid reads the whole page as
 * a new company.
 *
 * ── WHY EVERY WORD IN IT BELONGS TO THE TENANT ────────────────────────────
 *
 * `WEB_BUILD_BRIEF.md` N12, and it binds hardest here. A figure is the one
 * thing on a marketing page worth the most when true and costing the most when
 * not, and this is a white-label product: a "41,850 CBM managed" typed into
 * this file would be a claim on every tenant's public website that nobody at
 * that tenant ever made. So the strip renders the `stat_counters` block the
 * tenant authored on their own home page and the certifications they publish
 * in Proof (D10: one place to write a credential), and the server has already
 * replaced each figure with the live value where the block named a metric
 * (`site_content.metrics.js`) — which is the thing no web agency can sell them:
 * numbers that are true this morning rather than true on the day somebody typed
 * them.
 *
 * ── AND WHY IT DRAWS NOTHING RATHER THAN A PLACEHOLDER ────────────────────
 *
 * No page, no published page, no `website` package, no stat blocks: the band is
 * simply not there. The alternative — a row of dashes, or "statistics coming
 * soon" — is the same category of harm as an invented number, in the honest
 * direction: it advertises that the site is unfinished on the screen that
 * decides whether a reader keeps scrolling.
 *
 * It also means the band POPS IN on a slow connection rather than reserving
 * space, and that is the deliberate side of the trade. A skeleton here would
 * hold a hole open on every tenant who has no strip, which is most of them
 * until they write one; a band that appears when it has something to say holds
 * nothing open for anybody.
 *
 * ── CARBON, AND WHY THAT IS NOT A SECOND DARK BAND ────────────────────────
 *
 * It butts straight under the hero on the same `--hero` ground, separated by a
 * hairline rather than by a gap, so hero and strip read as one plate. The one
 * dark LANDMARK further down the page is the portal band; this is the bottom
 * edge of the first one.
 */
export function ProofStrip() {
  const { t } = useTranslation();
  const lang = getLang();
  /* The shared read, not a private one. This band used to fetch the home page
     in its own effect; three more bands override from that same page now, and
     four private effects would be four requests for one row, each settling on
     its own timeline. `use-site-page` holds the promise in module scope. */
  const { page } = useHomePage();

  /* THE FIGURES THE HERO DID NOT TAKE.
 
     This used to be the first four. The hero now carries a baseline rail of
     the first three (`HERO_FIGURE_COUNT`), so reading the same list from the
     top here would print the tenant's two best numbers twice inside one
     screenful — which reads as a bug in their data rather than as emphasis.
 
     So the two bands split one ordered list, and the editor's drag handles
     become the control over which figures are promoted. A tenant with exactly
     three authored figures gets a hero rail and a strip of credentials only,
     which is the composition this band's own note describes: the bottom edge
     of the hero plate. */
  const figures = proofCounters(page);
  // Six is two rows of pills at the narrowest useful width; past that the row
  // stops being a glance and starts being a list.
  const [credentials, setCredentials] = React.useState<PublicCredential[]>([]);
  React.useEffect(() => {
    let alive = true;
    void getPublicProof().then((p) => alive && setCredentials(p.credentials));
    return () => {
      alive = false;
    };
  }, []);
  const chips = credentials.slice(0, 6);

  if (!figures.length && !chips.length) return null;

  return (
    <section
      className="band-hero border-t border-[var(--hero-line)]"
      aria-label={t("site.proof.stripLabel")}
    >
      <div className="wrap py-10 md:py-12">
        {figures.length ? (
          <ul className="grid grid-cols-1 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
            {figures.map((f, i) => (
              <li
                key={`${pickBilingual(f.label, lang)}-${i}`}
                // Hairlines only where the row is actually a row. At sm the
                // grid wraps, and a left rule on the third cell would draw a
                // divider in the middle of nothing.
                className="lg:border-l lg:border-[var(--hero-line)] lg:pl-6 lg:first:border-l-0 lg:first:pl-0"
              >
                <p className="stat-figure">
                  <CountUp value={f.value} />
                  {f.unit ? (
                    <span className="ml-2 text-[0.6em] font-semibold uppercase text-[var(--hero-muted)]">
                      {f.unit}
                    </span>
                  ) : null}
                </p>
                <p className="stat-label mt-2">{pickBilingual(f.label, lang)}</p>
                {f.sublabel ? (
                  <p className="mt-1 text-xs text-[var(--hero-muted)]">
                    {pickBilingual(f.sublabel, lang)}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {chips.length ? (
          <ul
            className={`flex flex-wrap items-center gap-2 ${figures.length ? "mt-9 border-t border-[var(--hero-line)] pt-7" : ""}`}
          >
            {chips.map((c) => (
              <li key={c.id} className="credential-pill">
                <span className="font-semibold">{c.name}</span>
                {c.issuer && c.issuer !== c.name ? (
                  <span className="text-[var(--hero-muted)]">{c.issuer}</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
