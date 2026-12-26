"use strict";
/**
 * The help video manifest's checks (packages/shared/guide/manifest.js, doc/HELP_CENTER.md §7.2), shared
 * by the video tooling, the API and the guide gate. Each refusal here is a cue that would otherwise
 * send a reader to the wrong second, or a word that should never have reached them.
 */
const fs = require("node:fs");
const path = require("node:path");
const { URLSearchParams } = require("node:url");
const m = require("../../packages/shared/guide/manifest");

const good = () => ({
  schema: 1,
  slug: "p1-first-steps",
  title: { fr: "Premiers pas", en: "First Steps" },
  series: "Introduction",
  part: 1,
  parts: 2,
  voice: "fr",
  duration: 40,
  file: "Praxis-LS-01-Premiers-Pas-FR-EN.mp4",
  captions: { en: "Praxis-LS-01-Premiers-Pas-FR-EN.en.vtt", fr: "Praxis-LS-01-Premiers-Pas-FR-EN.fr.vtt" },
  poster: "Praxis-LS-01-Premiers-Pas-FR-EN.jpg",
  audience: "all",
  routes: ["/"],
  chapters: [
    { n: 1, title: { fr: "Bienvenue", en: "Welcome" }, start: 0, end: 20 },
    { n: 2, title: { fr: "La tour", en: "The Tower" }, start: 20, end: 40 },
  ],
  cues: [
    { start: 0.35, end: 4, chapter: 1, route: null, fr: "Bienvenue.", en: "Welcome." },
    { start: 20.4, end: 25, chapter: 2, route: "/", fr: "Voici la tour.", en: "This is the tower." },
  ],
});

describe("checkManifest", () => {
  it("accepts a sound manifest", () => {
    expect(m.checkManifest(good())).toEqual([]);
  });

  it("refuses a slug that is not lowercase words and dashes, and a file that is not a bare name", () => {
    expect(m.checkManifest({ ...good(), slug: "P1 First" }).join(" ")).toMatch(/slug/);
    expect(m.checkManifest({ ...good(), file: "../x.mp4" }).join(" ")).toMatch(/file/);
    expect(m.checkManifest({ ...good(), captions: { en: "a.srt", fr: "b.vtt" } }).join(" ")).toMatch(/captions.en/);
  });

  it("refuses cues out of order, outside their chapter or past the end", () => {
    const g = good();
    g.cues.reverse();
    expect(m.checkManifest(g).join(" ")).toMatch(/starts before/);
    const h = good();
    h.cues[1].chapter = 1;
    expect(m.checkManifest(h).join(" ")).toMatch(/not inside chapter 1/);
    const k = good();
    k.cues[1].end = 41;
    expect(m.checkManifest(k).join(" ")).toMatch(/ends after the video/);
  });

  it("refuses chapters with a gap, or that stop before the video does", () => {
    const g = good();
    g.chapters[1].start = 22;
    expect(m.checkManifest(g).join(" ")).toMatch(/not where the one before ended/);
    const h = good();
    h.duration = 45;
    expect(m.checkManifest(h).join(" ")).toMatch(/last chapter ends/);
  });

  it("refuses a cue route the manifest's routes do not list, and a gated video with no routes", () => {
    const g = good();
    g.routes = [];
    expect(m.checkManifest(g).join(" ")).toMatch(/routes misses "\/"/);
    const h = good();
    delete h.audience;
    h.routes = [];
    h.cues[1].route = null;
    expect(m.checkManifest(h).join(" ")).toMatch(/no reader would ever see it/);
  });

  it("lets a cue name its tab, and nothing else in a query; the routes stay plain screens", () => {
    const g = good();
    g.cues[1].route = "/?tab=leave&view=requests";
    expect(m.checkManifest(g)).toEqual([]);
    g.cues[1].route = "/?id=5";
    expect(m.checkManifest(g).join(" ")).toMatch(/carries more than its tab/);
    const h = good();
    h.routes = ["/", "/?tab=leave"];
    expect(m.checkManifest(h).join(" ")).toMatch(/is not a route/);
  });

  it("lets a cue ask for another page, a plain one the app has", () => {
    const g = good();
    g.cues[1].offer = ["/workspace/tasks"];
    expect(m.checkManifest(g)).toEqual([]);
    expect(m.checkManifest(g, { routeExists: (r) => r === "/" }).join(" ")).toMatch(/offered route "\/workspace\/tasks" is not in the screen registry/);
    for (const wrong of ["/workspace/tasks", [], ["/workspace/tasks?tab=x"], ["tasks"]]) {
      g.cues[1].offer = wrong;
      expect(m.checkManifest(g).join(" ")).toMatch(/offer is a list of routes/);
    }
  });

  it("checks routes against the registry when asked", () => {
    expect(m.checkManifest(good(), { routeExists: () => false }).join(" ")).toMatch(/not in the screen registry/);
    expect(m.checkManifest(good(), { routeExists: (r) => r === "/" })).toEqual([]);
  });

  it("refuses an em dash, a double dash and the partner's name in anything a reader is given", () => {
    const g = good();
    g.cues[0].en = "Welcome — here.";
    g.chapters[1].title.fr = "La -- tour";
    g.cues[1].fr = "Bienvenue chez Smart LS.";
    const problems = m.checkManifest(g).join(" ");
    expect(problems).toMatch(/cues\[0\].en has an em dash/);
    expect(problems).toMatch(/chapters\[1\].title.fr has an em dash/);
    expect(problems).toMatch(/cues\[1\].fr names the partner/);
  });

  it("parses text, and says so when it is not JSON", () => {
    expect(m.parseManifest(JSON.stringify(good())).problems).toEqual([]);
    expect(m.parseManifest("{").manifest).toBeNull();
  });
});

describe("moments", () => {
  it("reads and writes mm:ss", () => {
    expect(m.parseMoment("02:14")).toBe(134);
    expect(m.parseMoment("1:02:14")).toBe(3734);
    expect(m.parseMoment("2:75")).toBeNull();
    expect(m.formatMoment(134.9)).toBe("02:14");
    expect(m.formatMoment(3734)).toBe("1:02:14");
  });

  it("knows the chapter of a second, whether a moment is inside, and whether a file's length matches", () => {
    expect(m.chapterAt(good(), 21).n).toBe(2);
    expect(m.holdsMoment(good(), 39.9)).toBe(true);
    expect(m.holdsMoment(good(), 40)).toBe(false);
    expect(m.lengthMatches(good(), 40.4)).toBe(true);
    expect(m.lengthMatches(good(), 40.6)).toBe(false);
  });

  it("shows a video to everyone for audience all, otherwise to whoever opens one of its routes", () => {
    expect(m.visibleTo(good(), () => false)).toBe(true);
    const gated = { ...good(), audience: undefined, routes: ["/billing/invoices"] };
    expect(m.visibleTo(gated, () => false)).toBe(false);
    expect(m.visibleTo(gated, (r) => r === "/billing/invoices")).toBe(true);
  });
});

describe("the committed manifests", () => {
  const dir = path.join(__dirname, "..", "..", "doc", "manual", "videos");
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
  const registry = require("../../client/src/app/screen-registry.json");
  const known = new Set([...registry.screens, ...registry.hubs].map((s) => s.route));

  it.each(files.length ? files : ["(none yet)"])("%s is sound and named after its slug", (file) => {
    if (!files.length) return;
    const { manifest, problems } = m.parseManifest(fs.readFileSync(path.join(dir, file), "utf8"), { routeExists: (r) => known.has(r) });
    expect(problems).toEqual([]);
    expect(`${manifest.slug}.json`).toBe(file);
  });

  it("name only tabs the app has: a tab renamed there would leave its lines behind", () => {
    const tabs = new Set(registry.tabs.map((t) => t.value));
    const unknown = files.flatMap((file) => JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).cues
      .flatMap((c) => [...new URLSearchParams((c.route || "").split("?")[1] || "").values()])
      .filter((v) => !tabs.has(v)).map((v) => `${file}: ${v}`));
    expect(unknown).toEqual([]);
  });

  it("offers My Notes' line becoming a task second on My Tasks, and the Control Tower its own films", () => {
    const engine = require("../../packages/shared/guide");
    const library = engine.buildLibrary(files.map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))));
    const on = (route) => engine.momentsForRoute(library, route, { canOpen: () => true, canSeeVideo: () => true });
    const tasks = on("/workspace/tasks");
    expect(tasks.map((x) => x.slug)).toEqual(["ws1-your-day", "nt1-my-notes", "ws1-your-day"]);
    expect(tasks[1].line).toMatch(/Make a Task/);
    expect(on("/").map((x) => x.slug)).not.toContain("nt1-my-notes");
  });

  it("offers leave on My HR, Leave", () => {
    const engine = require("../../packages/shared/guide");
    const library = engine.buildLibrary(files.map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))));
    const found = engine.momentsForRoute(library, "/workspace/my-hr?tab=leave", { canOpen: () => true, canSeeVideo: () => true });
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].slug).toBe("ws2-your-hr");
    for (const f of found) expect(f.route).toMatch(/\?tab=leave/);
  });
});
