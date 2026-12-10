/**
 * What the service worker downloads BEFORE it can announce a new version
 * (APP-01, owner 10/12/2026).
 *
 * THE DEFECT. Workbox precached the whole build, 258 files, and a new service
 * worker only parks (and the "New version" banner only shows) once every one
 * of them has downloaded: about 40 seconds on office broadband, minutes on a
 * phone. The owner's target is 5 to 10 seconds after a release.
 *
 * THE RULE. Precache only the start-up files: the shell and what it names,
 * which is the entry script, its stylesheet and the chunks it preloads
 * (`<link rel="modulepreload">`). That is what the app needs to open, offline
 * included. Every other chunk is a screen, fetched the first time it is opened
 * and kept (vite.config.ts, runtime cache `praxis-assets`).
 *
 * THE REST IS STILL FETCHED, JUST AFTER. Once the app is open on a build,
 * `public/sw-warm.js` fetches that build's other chunks into the same cache in
 * the background, from `asset-list.json` (written here). Two things depend on
 * it: offline use of a screen not yet opened, and a tab left on the OLD build
 * after a deploy, whose chunks the server no longer has (lib/chunk-reload.ts).
 */
export type ManifestEntry = { url: string; revision: string | null; size: number };

/** Every `/assets/…` path a built index.html names, without the leading slash. */
export function startupAssets(indexHtml: string): Set<string> {
  const out = new Set<string>();
  const re = /(?:src|href)\s*=\s*["']\/?(assets\/[^"'?#]+)["']/gi;
  for (let m = re.exec(indexHtml); m; m = re.exec(indexHtml)) out.add(m[1]);
  return out;
}

/**
 * Split the full precache manifest: what is precached (the shell, the start-up
 * assets, and every small root file such as the favicon and the workbox
 * runtime), and what is warmed later (every other script and stylesheet).
 */
export function splitPrecache(
  entries: ManifestEntry[],
  indexHtml: string,
): { precache: ManifestEntry[]; later: string[] } {
  const startup = startupAssets(indexHtml);
  const precache: ManifestEntry[] = [];
  const later: string[] = [];
  for (const e of entries) {
    const url = e.url.replace(/^\//, "");
    if (!url.startsWith("assets/") || startup.has(url)) precache.push(e);
    else if (/\.(?:js|css)$/.test(url)) later.push("/" + url);
    // Anything else under assets/ (an svg) is fetched when drawn.
  }
  return { precache, later };
}
