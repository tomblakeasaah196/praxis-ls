"use strict";
/**
 * The help videos in FOLDERS: a family of the top bar (Monitor, Configure, ...),
 * then a module of that family (Control Tower, Support & Feedback, ...), then the
 * videos (doc/HELP_CENTER.md §7.5, JBS Praxis 16/12/2026).
 *
 * NOTHING IS TYPED BY HAND. A video's modules are the areas of the chapters that
 * link to it (`video:<slug>@mm:ss`, the chapter's `area:`), so the chapter that
 * explains a screen also files its video: the Support & Feedback chapter links
 * Monitor part 2, so that video sits in Support & Feedback. A topic (a chapter
 * that covers several modules, `areas:`) files its videos in each of them. A
 * chapter with neither (Getting Started) files its videos in the Getting Started
 * folder, which comes before the families. A video that explains several modules is listed in
 * each of them (decision 32). A video no chapter links yet falls back to the
 * area most of its lines are filmed on: never to every area it passes through,
 * because Praxis AI part 1 is filmed on Finance and is not a Finance video.
 *
 * A MODULE'S FAMILY is the top bar's own answer: the vote of its screens'
 * modules over `platform.module_catalogue.group_key`, as `buildRibbon`
 * (client/src/app/layout/ribbon-model.ts) places an area, held to it by
 * `client/src/features/help/video-folders-twin.test.ts`. A reader's folders come
 * from their own ribbon in the client, so a module they cannot open is never a
 * folder for them (rule seven); the console places every module with the whole
 * catalogue, as a CEO's ribbon would.
 *
 * The ARTICLES sit in the same families and modules (doc/HELP_CENTER.md §5.5,
 * JBS Praxis 22/12/2026), filed in the client from the contents
 * (`client/src/features/help/article-folders.ts`): the console has no articles.
 * The names of the two folders that are no family live here, so there is one copy.
 *
 * Pure: give it parsed chapters, manifests and the route model.
 */
const { areaForPath } = require("./access");

/** The folder before the families: the chapters about no module, and their videos. */
const START = "start";
const START_LABEL = Object.freeze({ en: "Getting Started", fr: "Premiers pas" });

/** The folder after the families: the articles that cover several modules. */
const TOPICS = "topics";
const TOPICS_LABEL = Object.freeze({ en: "Topics", fr: "Sujets transversaux" });

/**
 * The six families as the top bar names them (ribbon-model.ts imports these, so
 * there is one copy). A key with no entry is its own name capitalised.
 */
const FAMILY_LABEL = Object.freeze({
  monitor: "Monitor",
  engage: "Engage",
  fulfill: "Fulfil",
  transact: "Transact",
  empower: "Empower",
  configure: "Configure",
});

const familyLabel = (key) => FAMILY_LABEL[key] || String(key).charAt(0).toUpperCase() + String(key).slice(1);

/** Every `video:` link of a parsed chapter, by slug, in the order met. */
function videoLinksOf(chapter) {
  const out = new Set();
  const visit = (v) => {
    if (Array.isArray(v)) { for (const x of v) visit(x); return; }
    if (!v || typeof v !== "object") return;
    if (v.t === "video" && typeof v.slug === "string") out.add(v.slug);
    for (const [k, x] of Object.entries(v)) if (k !== "shots" && x && typeof x === "object") visit(x);
  };
  visit(chapter && chapter.intro);
  visit(chapter && chapter.sections);
  return [...out];
}

/** The area most of a video's lines are spoken on, or null (a manifest of title cards). */
function mainAreaOf(manifest, model) {
  const count = new Map();
  for (const c of manifest.cues || []) {
    if (!c.route) continue;
    const area = areaForPath(model, String(c.route).split("?")[0].split("#")[0]);
    if (area) count.set(area.key, (count.get(area.key) || 0) + 1);
  }
  let best = null;
  for (const [key, n] of count) if (!best || n > count.get(best)) best = key;
  return best;
}

/**
 * slug → its modules (areas.ts keys, or START), in the areas' own order, START first.
 *
 * @param {{chapters: {area?: string|null, areas?: string[]}[], manifests: {slug: string, cues: object[]}[], model: object}} input
 *        `chapters`: parsed chapters (English); `model`: access.buildRouteModel's answer.
 */
function videoModules({ chapters, manifests, model }) {
  const known = new Set(model.areas.map((a) => a.key));
  const linked = new Map();
  for (const c of chapters || []) {
    const areas = (c.area ? [c.area] : c.areas || []).filter((k) => known.has(k));
    for (const slug of videoLinksOf(c)) {
      if (!linked.has(slug)) linked.set(slug, new Set());
      for (const where of areas.length ? areas : [START]) linked.get(slug).add(where);
    }
  }
  const rank = new Map([[START, -1], ...model.areas.map((a, i) => [a.key, i])]);
  const out = new Map();
  for (const m of manifests || []) {
    let mods = linked.get(m.slug);
    if (!mods || !mods.size) {
      const main = mainAreaOf(m, model);
      mods = new Set(main ? [main] : [START]);
    }
    out.set(m.slug, [...mods].sort((a, b) => rank.get(a) - rank.get(b)));
  }
  return out;
}

const areaRoute = (area) => area.to || area.basePath;
const sectionRoute = (area, s) => s.to || `${area.basePath}/${s.key}`;

/**
 * The family an area sits in, for an access with `groups` (the verbs in catalogue
 * order) and `byGroup` (verb → visible module keys): buildRibbon's vote. Null when
 * the top bar would not show the area at all.
 */
function familyOfArea(area, access, model) {
  const verbOf = new Map();
  for (const [verb, keys] of Object.entries((access && access.byGroup) || {})) {
    for (const key of keys) verbOf.set(String(key).toUpperCase(), verb);
  }
  const groups = (access && access.groups) || [];
  const rank = new Map(groups.map((g, i) => [g, i]));
  const votes = new Map();
  const counted = new Set();
  for (const route of [areaRoute(area), ...area.sections.map((s) => sectionRoute(area, s))]) {
    const mod = model.exact.get(route);
    if (!mod || counted.has(mod)) continue;
    counted.add(mod);
    const verb = verbOf.get(String(mod).toUpperCase());
    if (verb) votes.set(verb, (votes.get(verb) || 0) + 1);
  }
  if (votes.size === 0) return area.family && rank.has(area.family) ? area.family : null;
  let family = "";
  for (const [verb, n] of votes) {
    const best = votes.has(family) ? votes.get(family) : -1;
    if (n > best || (n === best && (rank.has(verb) ? rank.get(verb) : 99) < (rank.has(family) ? rank.get(family) : 99))) family = verb;
  }
  if (area.family && rank.has(area.family)) family = area.family;
  return family;
}

/** The whole catalogue as an access, as a CEO's ribbon reads it: `[{module_key, group_key}]` in catalogue order. */
function catalogueAccess(catalogue) {
  const groups = [];
  const byGroup = {};
  for (const m of catalogue || []) {
    if (!m || !m.group_key) continue;
    if (!byGroup[m.group_key]) { byGroup[m.group_key] = []; groups.push(m.group_key); }
    byGroup[m.group_key].push(String(m.module_key).toUpperCase());
  }
  return { groups, byGroup };
}

/**
 * Every folder the console shows, empty ones included (decision 34): Getting
 * Started, then each family in catalogue order with every module the top bar
 * places in it, in the areas' order. Each module lists its videos' slugs.
 *
 * @returns {{key: string, label: string, modules: {key: string, label: string, slugs: string[]}[]}[]}
 */
function folderTree({ modulesBySlug, model, access }) {
  const slugsOf = (key) => [...modulesBySlug].filter(([, mods]) => mods.includes(key)).map(([slug]) => slug);
  const tree = [{ key: START, label: START_LABEL.en, modules: [{ key: START, label: START_LABEL.en, slugs: slugsOf(START) }] }];
  const byFamily = new Map();
  for (const area of model.areas) {
    const fam = familyOfArea(area, access, model);
    if (!fam) continue;
    if (!byFamily.has(fam)) byFamily.set(fam, []);
    byFamily.get(fam).push({ key: area.key, label: area.label, slugs: slugsOf(area.key) });
  }
  for (const fam of access.groups || []) {
    if (byFamily.has(fam)) tree.push({ key: fam, label: familyLabel(fam), modules: byFamily.get(fam) });
  }
  return tree;
}

/** Where a video sits in a tree: `[{family, family_label, module, module_label}]`. */
function placesOf(tree, slug) {
  const out = [];
  for (const f of tree) {
    for (const m of f.modules) {
      if (m.slugs.includes(slug)) out.push({ family: f.key, family_label: f.label, module: m.key, module_label: m.label });
    }
  }
  return out;
}

module.exports = {
  START,
  START_LABEL,
  TOPICS,
  TOPICS_LABEL,
  FAMILY_LABEL,
  familyLabel,
  videoLinksOf,
  mainAreaOf,
  videoModules,
  familyOfArea,
  catalogueAccess,
  folderTree,
  placesOf,
};
