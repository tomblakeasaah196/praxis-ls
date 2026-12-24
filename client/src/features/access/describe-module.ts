/** What the access pages can honestly say about a module, shared by the no-access and switched-off pages. */
import { screenName, screensForModule } from "@/app/screen-registry";
import { AREAS } from "@/app/layout/areas";
import { moduleNames } from "@praxis/shared";
import i18n, { navT } from "@/lib/i18n";
import { readerName } from "@/lib/dict-label";

/** An area or a permission, named as the menu names it. */
const menuName = (label: string) => navT((k, o) => String(i18n.t(k, o)), label);

/**
 * What we can honestly say about a module, from the static registry alone.
 *
 * The catalogue's own name for a module lives in `platform.module_catalogue`
 * and is served by `GET /catalogue/modules`, which is MOD-67 gated — so the one
 * user who most needs this page is precisely the user who cannot read it. The
 * registry is the answer: it maps every module to the screens it gates.
 *
 * What the module is FOR comes from the shared module names, which are written
 * for people and in both languages. A screen's own `purpose` is a note for the
 * people who build it, so it is never read out here.
 */
export function describeModule(
  moduleKey: string,
  pathname = "",
): {
  /** Its name for the reader, as the menu writes it. */
  title: string;
  /** What it is for, in the reader's language; null when nothing says it. */
  about: string | null;
  screens: string[];
} {
  const screens = screensForModule(moduleKey);
  const words = moduleNames.moduleText(moduleKey);
  const about = words ? readerName(words.about, words.about_fr) || null : null;
  const names = screens.map(screenName);

  const path = pathname.replace(/[?#].*$/, "").replace(/\/+$/, "");
  const here = path ? screens.find((s) => s.route === path) : undefined;

  // The area MOST of this module's screens live in. Most rather than first,
  // because several modules span two — MOD-07 gates the Tax center under
  // Finance and a handful of Settings editors — and naming the minority one
  // sends the user looking in the wrong place. AREAS order breaks a tie, so the
  // answer does not depend on registry ordering.
  let area: (typeof AREAS)[number] | undefined;
  let best = 0;
  for (const a of AREAS) {
    if (!a.basePath) continue;
    const n = screens.filter(
      (s) => s.route === a.basePath || s.route.startsWith(a.basePath + "/"),
    ).length;
    if (n > best) {
      best = n;
      area = a;
    }
  }

  // The page the person tried to open is named for itself when the area would
  // mislead (Control audit X-01, 15/12/2026): when the module gates only that
  // one page of the area (Finance was told "Control is not part of your
  // access" on Audit Log while Control's Overview was open to them), or when
  // the page sits in another area than most of the module's screens (AI
  // Control read "Settings & Admin").
  if (here && (best < 2 || !area || !(here.route === area.basePath || here.route.startsWith(area.basePath + "/")))) {
    return {
      title: screenName(here),
      // The module's own sentence describes its other pages, not this one.
      about: screens.length === 1 ? about : null,
      screens: names,
    };
  }

  // A permission whose shared name is not "<area>: <screen>" is a thing of its
  // own ("Website", "Praxis AI"), and its name beats the area it is filed in:
  // a website screen said "Settings & Admin is not part of your access" to a
  // person who holds Settings (WS-10).
  const own = words?.name;
  const named = (own && !own.includes(":") ? own : undefined) ?? area?.label;

  return {
    // The area reads better than a screen title when a module gates several
    // ("Finance" rather than "Invoices"), and the screen title is the right
    // answer when it gates one. Falling back to the raw key is deliberate: a
    // module with no screen in this client is a real state, and "MOD-73" is a
    // more useful thing to quote to an administrator than "this area".
    title: named ? menuName(named) : screens[0] ? screenName(screens[0]) : moduleKey,
    about,
    screens: names,
  };
}

/** The one screen a path names, for a refusal that is about that page and not its module. */
export function describeScreen(moduleKey: string, pathname: string): ReturnType<typeof describeModule> {
  const path = pathname.replace(/[?#].*$/, "").replace(/\/+$/, "");
  const here = screensForModule(moduleKey).find((s) => s.route === path);
  // The page's own name says it; its `purpose` is a note for whoever builds it.
  return here ? { title: screenName(here), about: null, screens: [screenName(here)] } : describeModule(moduleKey, pathname);
}
