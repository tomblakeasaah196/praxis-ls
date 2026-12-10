"use strict";
/**
 * The app's areas and their sections, read from `client/src/app/layout/areas.ts`
 * as SOURCE (Help Center PR 1).
 *
 * The client imports `AREAS` as TypeScript. The server, the search gate and the
 * guide gate cannot, so they read the file. One reader, here, rather than one per
 * script: `scripts/check-search-registry.js` had the only copy, and the Help
 * Center's server twin of `canOpenRoute` needs the same answer, because a hub
 * landing page (`/finance`) is gated by its sections and only `areas.ts` lists
 * them. `client/src/lib/route-access-twin.test.ts` compares what this reads with
 * the real `AREAS`, so a change to the file's shape fails a test rather than
 * quietly opening a hub.
 *
 * Pure: give it the file's text. No file system here, so the package stays
 * bundle-safe.
 */

/**
 * Comments out: a route or a section named in prose is not one. A small scanner
 * rather than a regex, because a regex reads `accept="image/*"` as the start of
 * a block comment and swallows half a screen.
 */
function stripComments(src) {
  let out = "";
  let i = 0;
  let quote = null;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (quote) {
      out += ch;
      if (ch === "\\") { out += next || ""; i += 2; continue; }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; out += ch; i += 1; continue; }
    if (ch === "/" && next === "/") { while (i < src.length && src[i] !== "\n") i += 1; continue; }
    if (ch === "/" && next === "*") { const end = src.indexOf("*/", i + 2); i = end < 0 ? src.length : end + 2; continue; }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * @param {string} source  the text of areas.ts
 * @returns {{key: string, label: string, basePath: string, route: string, family?: string,
 *            sections: {key: string, label: string, route: string, to?: string}[]}[]}
 */
function parseAreas(source) {
  const src = stripComments(String(source || ""));
  const start = src.indexOf("export const AREAS");
  if (start < 0) return [];
  const body = src.slice(start);
  const out = [];
  const areaRe = /\{\s*key:\s*"([^"]+)",\s*label:\s*"([^"]+)",\s*basePath:\s*"([^"]*)"(?:,\s*to:\s*"([^"]*)")?(?:,\s*family:\s*"([^"]*)")?\s*,\s*sections:\s*\[([\s\S]*?)\]\s*,?\s*\}/g;
  let m;
  while ((m = areaRe.exec(body))) {
    const [, key, label, basePath, to, family, sectionsSrc] = m;
    const sections = [];
    const secRe = /\{\s*key:\s*"([^"]+)",\s*label:\s*"([^"]+)"(?:,\s*to:\s*"([^"]+)")?\s*\}/g;
    let s;
    while ((s = secRe.exec(sectionsSrc))) {
      const section = { key: s[1], label: s[2], route: s[3] || `${basePath}/${s[1]}` };
      if (s[3]) section.to = s[3];
      sections.push(section);
    }
    const area = { key, label, basePath, route: to || basePath || "/", sections };
    if (to) area.to = to;
    // An area open to everyone names its family (areas.ts `family`).
    if (family) area.family = family;
    out.push(area);
  }
  return out;
}

exports.parseAreas = parseAreas;
exports.stripComments = stripComments;
