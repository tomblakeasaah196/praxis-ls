"use strict";
/**
 * A video's words for the Help Center (doc/HELP_CENTER.md §7.2): the manifest, and the two WebVTT
 * caption files the player loads. Written by `assemble.js` beside the MP4, from the same clock the
 * subtitles are cut on, then copied to `doc/manual/videos/<slug>.json` in the scene's PR.
 *
 * A cue's ROUTE is the screen the line was spoken over. `film.js` records the address on screen as
 * each frame is taken; a line's route is the registered screen that was on camera for most of the
 * line (a press on "Sign In" is spoken over the sign-in page, even though the line ends on the
 * Control Tower). Nobody types routes, so nobody types them wrong. A line keeps the tab it was
 * spoken over (`/workspace/my-hr?tab=leave`), so Video Moments follow the tab (HLP-06); the
 * manifest's own `routes` stay plain screens. A scene's line can say `offer: ["/workspace/tasks"]`, the
 * pages it is also worth showing on; that one is typed, and the manifest check knows the routes.
 */
const fs = require("node:fs");
const path = require("node:path");
const { URLSearchParams } = require("node:url");
const { checkManifest, screenOf, TAB_PARAMS, SCHEMA } = require("../../packages/shared/guide/manifest");

const REGISTRY = path.resolve(__dirname, "../../client/src/app/screen-registry.json");

let registered = null;
/** Every route the screen registry names, longest first. */
function registeredRoutes() {
  if (!registered) {
    const reg = JSON.parse(fs.readFileSync(REGISTRY, "utf8"));
    registered = [...(reg.screens || []), ...(reg.hubs || [])]
      .map((s) => s.route)
      .filter((r) => typeof r === "string")
      .sort((a, b) => b.length - a.length);
  }
  return registered;
}

/** The tab an address names, as a query ("?tab=leave&view=requests"), or "". The rest of a query is dropped. */
function tabQuery(address) {
  const from = new URLSearchParams(address.split("#")[0].split("?")[1] || "");
  const kept = new URLSearchParams(TAB_PARAMS.filter((p) => from.get(p)).map((p) => [p, from.get(p)]));
  return kept.size ? `?${kept}` : "";
}

/**
 * The route a path is, as the registry names it: `/operations/files/8f2c…` is `/operations/files`,
 * `/` is `/`. The screen's own tab stays with it; a record's page under it does not lend it the
 * record's tab. A path no registered route covers (a hub landing page) is kept as it is; `/login` and
 * the other signed-out pages are not screens of the product and read as null.
 */
function routeFor(address, routes = registeredRoutes()) {
  // `about:blank`, where a scene draws a page of its own (the invitation email), has the pathname
  // "blank": not a screen of the product.
  if (typeof address !== "string" || !address.startsWith("/")) return null;
  const p = address.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  if (p === "/") return routes.includes("/") ? "/" : null;
  const hit = routes.find((r) => r !== "/" && (p === r || p.startsWith(r + "/")));
  if (hit) return p === hit ? hit + tabQuery(address) : hit;
  if (/^\/(login|reset-password|set-password|accept-invite|invite|lock)\b/.test(p)) return null;
  return p;
}

/**
 * The route on camera for most of [from, to), from a take's samples `[{ t, path }]` (each holds
 * until the next). Null when nothing was sampled or the screen was signed out for most of it.
 */
function dominantRoute(samples, from, to, routes) {
  if (!samples || !samples.length || !(to > from)) return null;
  const time = new Map();
  for (let i = 0; i < samples.length; i++) {
    const a = Math.max(from, samples[i].t);
    const b = Math.min(to, i + 1 < samples.length ? samples[i + 1].t : Infinity);
    if (b <= a) continue;
    const r = routeFor(samples[i].path, routes);
    time.set(r, (time.get(r) || 0) + (b - a));
  }
  // A line spoken before the first sample (the shot's lead-in) is on the first sample's screen.
  if (!time.size) return routeFor(samples[0].path, routes);
  return [...time.entries()].sort((x, y) => y[1] - x[1])[0][0];
}

const round = (s) => Math.round(s * 100) / 100;

/**
 * The manifest of a plan: `cues` are `{ start, end, chapter, route, fr, en }` on the video's clock,
 * `chapters` `{ number, start }`, `length` the video's length. Checked before it is returned: a
 * manifest the gate would refuse is not written.
 */
function buildManifest(plan, { cues, chapters, length }) {
  const help = plan.help || {};
  const duration = round(length);
  const manifest = {
    schema: SCHEMA,
    slug: plan.id,
    title: help.title || { fr: plan.opening.title, en: plan.opening.english },
    ...(help.series ? { series: help.series } : {}),
    ...(help.part ? { part: help.part, parts: help.parts } : {}),
    voice: "fr",
    duration,
    file: `${plan.file}.mp4`,
    captions: { en: `${plan.file}.en.vtt`, fr: `${plan.file}.fr.vtt` },
    poster: `${plan.file}.jpg`,
    ...(help.audience ? { audience: help.audience } : {}),
    routes: [],
    chapters: chapters.map((c, i) => ({
      n: i + 1,
      title: { fr: c.name, en: c.en },
      start: round(c.start),
      end: round(i + 1 < chapters.length ? chapters[i + 1].start : length),
    })),
    cues: cues.map((c) => ({
      start: round(c.start),
      end: round(Math.min(c.end, length)),
      chapter: c.chapter,
      route: c.route || null,
      ...(c.offer ? { offer: c.offer } : {}),
      fr: c.fr.replace(/\|/g, " ").replace(/\s+/g, " ").trim(),
      en: c.en.replace(/\|/g, " ").replace(/\s+/g, " ").trim(),
    })),
  };
  manifest.chapters[manifest.chapters.length - 1].end = duration;
  manifest.routes = [...new Set([...(help.routes || []), ...manifest.cues.map((c) => c.route).filter(Boolean).map(screenOf)])];
  const problems = checkManifest(manifest);
  if (problems.length) throw new Error(`The manifest of ${plan.id} would be refused:\n- ${problems.join("\n- ")}`);
  return manifest;
}

/** 00:01:02.500 */
function vttStamp(sec) {
  const t = Math.max(0, sec);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  let ms = Math.round((t - Math.floor(t)) * 1000);
  if (ms === 1000) ms = 999;
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)}.${p(ms, 3)}`;
}

/** A WebVTT file of `[{ from, to, text }]`. A "-->" in a line would end the cue early, so it cannot pass. */
function vtt(rows) {
  const out = ["WEBVTT", ""];
  rows.forEach((r, i) => {
    out.push(String(i + 1), `${vttStamp(r.from)} --> ${vttStamp(r.to)}`, r.text.replace(/-->/g, "→"), "");
  });
  return out.join("\n");
}

module.exports = { tabQuery, routeFor, dominantRoute, buildManifest, vtt, vttStamp };
