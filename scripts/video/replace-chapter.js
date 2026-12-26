"use strict";
/**
 * Put one chapter, filmed again, into a finished film (doc/TRAINING_VIDEOS.md §4.3), when the takes of the
 * other chapters are gone: the finished MP4 is cut at the chapter's two ends, the new chapter goes between, and
 * everything said after it moves by the difference. The other chapters keep their picture, sound, words and times
 * to the hundredth, so a moment linked in the guide before the chapter still opens on the same line, and one after
 * it moves by `delta`.
 *
 * `splice` is the arithmetic, on the committed manifest; `replaceChapter` makes the files.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { checkManifest, screenOf } = require("../../packages/shared/guide/manifest");
const { vtt } = require("./manifest");

const round = (s) => Math.round(s * 100) / 100;
const ffmpeg = (args) => execFileSync(process.env.FFMPEG_PATH || "ffmpeg", ["-v", "error", "-y", ...args], { stdio: ["ignore", "inherit", "inherit"] });

/**
 * The manifest of `old` with chapter `n` replaced by `part`: `{ length, cues }`, its lines on the chapter's own
 * clock (0 where the chapter starts). Returns the manifest, how far the rest moved, and where the old film is cut.
 */
function splice(old, n, part) {
  const chapter = old.chapters.find((c) => c.n === n);
  if (!chapter) throw new Error(`${old.slug} has no chapter ${n}.`);
  const delta = round(part.length - (chapter.end - chapter.start));
  const moved = (c) => ({ ...c, start: round(c.start + delta), end: round(c.end + delta) });
  const clean = (t) => t.replace(/\|/g, " ").replace(/\s+/g, " ").trim();
  const manifest = {
    ...old,
    duration: round(old.duration + delta),
    chapters: old.chapters.map((c) => (c.n < n ? c : c.n === n ? { ...c, end: round(c.end + delta) } : moved(c))),
    cues: [
      ...old.cues.filter((c) => c.chapter < n),
      ...part.cues.map((c) => ({ start: round(chapter.start + c.start), end: round(chapter.start + c.end), chapter: n, route: c.route || null, ...(c.offer ? { offer: c.offer } : {}), fr: clean(c.fr), en: clean(c.en) })),
      ...old.cues.filter((c) => c.chapter > n).map(moved),
    ],
  };
  const spoken = new Set(manifest.cues.map((c) => c.route).filter(Boolean).map(screenOf));
  // A screen only the old chapter showed goes; one the scene itself declared stays.
  const was = new Set(old.cues.map((c) => c.route).filter(Boolean).map(screenOf));
  manifest.routes = [...new Set([...old.routes.filter((r) => spoken.has(r) || !was.has(r)), ...spoken])];
  const problems = checkManifest(manifest);
  if (problems.length) throw new Error(`The manifest of ${old.slug} would be refused:\n- ${problems.join("\n- ")}`);
  return { manifest, delta, from: chapter.start, to: chapter.end };
}

const seconds = (t) => t.split(":").reduce((n, x) => n * 60 + Number(x), 0);
/** The captions of a .vtt file as `[{ from, to, text }]`. */
const readVtt = (text) =>
  text.replace(/\r/g, "").split("\n\n").map((b) => /(\d[\d:.]+) --> (\d[\d:.]+)\n([\s\S]+)/.exec(b)).filter(Boolean)
    .map((m) => ({ from: seconds(m[1]), to: seconds(m[2]), text: m[3].trim() }));

/**
 * Make the film's files again in `out`, with chapter `n` from `part` (assemble's answer with `part: true`).
 * `dir` holds the finished film's MP4, two VTT files and poster, as they were delivered.
 */
function replaceChapter({ old, n, part, dir, out }) {
  const { manifest, delta, from, to } = splice(old, n, part);
  const at = (name) => path.join(dir, name);
  for (const f of [old.file, old.captions.en, old.captions.fr, old.poster]) if (!fs.existsSync(at(f))) throw new Error(`The finished film is not whole in ${dir}: ${f} is missing.`);
  const meta = path.join(out, "work", "meta-replaced.txt");
  const ms = (s) => Math.round(s * 1000);
  fs.writeFileSync(meta, [";FFMETADATA1", `title=${part.meta.title}`, `artist=${part.meta.artist || "JBS Praxis"}`, "language=fra",
    ...manifest.chapters.flatMap((c) => ["[CHAPTER]", "TIMEBASE=1/1000", `START=${ms(c.start)}`, `END=${ms(c.end)}`, `title=${c.title.fr} / ${c.title.en}`])].join("\n") + "\n");
  const final = path.join(out, old.file);
  // Cut on the picture's own frames, half a frame early, so no frame of the old chapter is left at a seam.
  const edge = 1 / 60;
  const v = (i, a, b) => `[${i}:v]trim=${a}:${b},setpts=PTS-STARTPTS,fps=30,format=yuv420p`;
  const s = (i, a, b) => `[${i}:a]atrim=${a}:${b},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=mono`;
  ffmpeg(["-i", at(old.file), "-i", part.final, "-i", meta, "-filter_complex",
    `${v(0, 0, from - edge)}[v0];${s(0, 0, from)}[a0];${v(1, 0, part.length)}[v1];${s(1, 0, part.length)}[a1];${v(0, to - edge, old.duration + 1)}[v2];${s(0, to, old.duration + 1)}[a2];` +
      "[v0][a0][v1][a1][v2][a2]concat=n=3:v=1:a=1[v][a]",
    "-map", "[v]", "-map", "[a]", "-map_metadata", "2", "-map_chapters", "2",
    "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30", "-movflags", "+faststart",
    "-ac", "1", "-c:a", "aac", "-b:a", "160k", "-metadata:s:a:0", "language=fra", "-t", manifest.duration.toFixed(3), final]);
  for (const lang of ["en", "fr"]) {
    const was = readVtt(fs.readFileSync(at(old.captions[lang]), "utf8"));
    const rows = [
      ...was.filter((r) => r.from < from),
      ...part.subtitles[lang].map((r) => ({ from: r.from + from, to: r.to + from, text: r.text })),
      ...was.filter((r) => r.from >= to).map((r) => ({ ...r, from: r.from + delta, to: r.to + delta })),
    ];
    fs.writeFileSync(path.join(out, old.captions[lang]), vtt(rows));
  }
  fs.copyFileSync(at(old.poster), path.join(out, old.poster));
  return { final, manifest, delta };
}

module.exports = { splice, readVtt, replaceChapter };
