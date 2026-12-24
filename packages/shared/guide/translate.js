"use strict";
/**
 * A chapter's French (doc/HELP_CENTER.md §5.4, JBS Praxis 15/12/2026).
 *
 * `doc/manual/<chapter>.fr.md` sits beside `<chapter>.md` and is the SAME
 * chapter in French words: the same sections and tasks with the same ids,
 * screens and grants, the same steps, bullets, notes, table rows and pictures
 * in the same places, the same links, the same video moments. Only the words
 * change, and of the words, NOT the names in bold: a button is **Save** in both
 * files, as the training videos say it over a French voice, followed by the
 * name the French screen shows in « » (doc/manual/README.md §8.2). The pictures
 * are the English chapter's, taken once; their captions are given in French in
 * ```legend <id>``` blocks.
 *
 *   translateChapter(en, source)  → { chapter, problems }
 *
 * The chapter returned is the French one joined to its English: the English
 * area (or areas), order and covers, the English pictures with the French captions. It is
 * served only when `problems` is empty; otherwise the reader gets the English
 * (help.service), and the gate names every problem (scripts/check-guide.js).
 *
 * IN STEP is checked block by block, so a French file can never describe a
 * different screen from its English: a section gained in English and not in
 * French, a step dropped, a picture moved, a grant missing, a link to another
 * place, or a bold name that is not the English one is a problem.
 */

const { parseChapter } = require("./parse");

/** The links of some inlines, as a sorted list: their order follows the sentence. */
function targetsOf(inlines) {
  const out = [];
  const go = (xs) => {
    for (const x of xs || []) {
      if (x.t === "link") out.push(`link ${x.to}`);
      else if (x.t === "ref") out.push(`#${x.id}`);
      else if (x.t === "video") out.push(`video:${x.slug}@${x.at}`);
      else if (x.t === "ext") out.push(`ext ${x.href}`);
      if (Array.isArray(x.text)) go(x.text);
    }
  };
  go(inlines);
  return out.sort().join(", ");
}

const needOf = (x) => (x && x.needs ? ` needs="${x.needs}"` : "");

/**
 * The chapter's shape: one entry per section, task and block, each saying what
 * must be the same in both languages, with the line it is on.
 */
function shapeOf(chapter) {
  const out = [];
  const push = (key, line) => out.push({ key, line: line || 1 });
  const blocks = (bs) => {
    for (const b of bs || []) {
      switch (b.kind) {
        case "task":
          push(`task #${b.id}${needOf(b)}`, b.line);
          blocks(b.blocks);
          push(`end of task #${b.id}`, b.line);
          break;
        case "para":
          push(`a paragraph${needOf(b)}${targetsOf(b.inlines) ? ` linking to ${targetsOf(b.inlines)}` : ""}`, b.line);
          break;
        case "heading":
          push("a #### heading", b.line);
          break;
        case "note": {
          const t = targetsOf(b.paras.flat());
          push(`a ${b.label || "plain"} note of ${b.paras.length} paragraph(s)${needOf(b)}${t ? ` linking to ${t}` : ""}`, b.line);
          break;
        }
        case "picture":
          push(`picture ${b.shot}${needOf(b)}`, b.line);
          break;
        case "code":
          push(`a code block: ${b.text}`, b.line);
          break;
        case "table":
          push(`a table of ${b.head.length} columns and ${b.rows.length} rows${b.rows.map(needOf).join("")}`, b.line);
          b.rows.forEach((r, i) => {
            const t = targetsOf(r.cells.flat());
            if (t) push(`row ${i + 1} linking to ${t}`, r.line || b.line);
          });
          break;
        case "steps":
        case "list": {
          const what = b.kind === "steps" ? "steps" : "bullets";
          push(`${b.items.length} ${what}`, b.line);
          b.items.forEach((it, i) => {
            const t = targetsOf(it.inlines);
            push(`${what.slice(0, -1)} ${i + 1}${needOf(it)}${t ? ` linking to ${t}` : ""}`, it.line);
            blocks(it.blocks);
          });
          push(`end of the ${what}`, b.line);
          break;
        }
        default:
          push(`a ${b.kind}`, b.line);
      }
    }
  };
  push("the introduction", 1);
  blocks(chapter.intro);
  for (const s of chapter.sections) {
    push(`section #${s.id}${s.screen ? ` screen=${s.screen}` : ""}${needOf(s)}`, s.line);
    blocks(s.blocks);
  }
  return out;
}

/** Every bold name, per section (the introduction is ""). */
function boldsBySection(chapter) {
  const out = new Map();
  const visit = (v, into) => {
    if (Array.isArray(v)) { for (const x of v) visit(x, into); return; }
    if (!v || typeof v !== "object") return;
    if (v.t === "b") into.push(v.v);
    for (const [k, x] of Object.entries(v)) if (k !== "shots" && x && typeof x === "object") visit(x, into);
  };
  const intro = [];
  visit(chapter.intro, intro);
  out.set("", { names: intro, line: 1 });
  for (const s of chapter.sections) {
    const names = [];
    visit(s.blocks, names);
    out.set(s.id, { names, line: s.line });
  }
  return out;
}

/**
 * Is the French in step with its English? Problems carry the FRENCH file's lines.
 * @returns {{line: number, msg: string}[]}
 */
function inStep(en, fr) {
  const problems = [];
  const a = shapeOf(en);
  const b = shapeOf(fr);
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i].key === b[i].key) i++;
  if (i < a.length || i < b.length) {
    const want = a[i] ? `${a[i].key} (English line ${a[i].line})` : "nothing more";
    const got = b[i] ? b[i].key : "nothing more";
    problems.push({
      line: b[i] ? b[i].line : b.length ? b[b.length - 1].line : 1,
      msg: `not in step with the English chapter here: the English has ${want}, the French has ${got}. A French file has the same sections, tasks, steps, bullets, notes, rows, pictures, links and grants as its English, in the same order`,
    });
  }

  // The names on the screen stay English (JBS Praxis, 15/12/2026): a section's
  // bold names are the English section's, the same ones, so a French reader
  // looks for « Save » and finds Save.
  const enB = boldsBySection(en);
  const frB = boldsBySection(fr);
  for (const [id, { names, line }] of frB) {
    const want = enB.get(id);
    if (!want) continue;
    const have = new Set(want.names);
    const missing = [...new Set(want.names)].filter((x) => !names.includes(x));
    const extra = [...new Set(names)].filter((x) => !have.has(x));
    for (const x of extra) {
      problems.push({ line, msg: `**${x}** is not a bold name of the English ${id ? `section #${id}` : "introduction"}: names on the screen stay exactly as the English chapter writes them` });
    }
    for (const x of missing) {
      problems.push({ line, msg: `the English ${id ? `section #${id}` : "introduction"} names **${x}** and the French does not: keep every name on the screen, in English` });
    }
  }

  // Every caption of every picture the chapter shows, in French.
  const legends = fr.legends || {};
  for (const [id, spec] of Object.entries(en.shots)) {
    const lg = legends[id];
    const want = (spec.marks || []).map((m) => m.n);
    if (!want.length) {
      if (lg) problems.push({ line: lg.line, msg: `legend ${id}: the English picture has no marks to caption` });
      continue;
    }
    if (!lg) { problems.push({ line: 1, msg: `picture ${id} has ${want.length} captions and no \`\`\`legend ${id} giving them in French` }); continue; }
    const got = lg.marks.map((m) => m.n);
    if (got.join(",") !== want.join(",")) {
      problems.push({ line: lg.line, msg: `legend ${id} gives captions ${got.join(", ") || "none"}; the picture's marks are ${want.join(", ")}` });
    }
  }
  for (const [id, lg] of Object.entries(legends)) {
    if (!en.shots[id]) problems.push({ line: lg.line, msg: `legend ${id}: the English chapter has no picture ${id}` });
  }
  return problems;
}

/**
 * The French chapter, joined to its English one.
 *
 * @param {object} en      the English chapter, parsed and clean
 * @param {string} source  the French file's Markdown
 * @returns {{chapter: object, problems: {line: number, msg: string}[]}}
 */
function translateChapter(en, source) {
  const r = parseChapter(source, { slug: en.slug, translation: true });
  const problems = [...r.problems];
  if (!problems.length) problems.push(...inStep(en, r.chapter));
  const legends = r.chapter.legends || {};
  const shots = {};
  for (const [id, spec] of Object.entries(en.shots)) {
    const fr = new Map(((legends[id] && legends[id].marks) || []).map((m) => [m.n, m.legend]));
    shots[id] = { ...spec, marks: (spec.marks || []).map((m) => ({ ...m, legend: fr.get(m.n) || m.legend })) };
  }
  const { legends: _unused, ...rest } = r.chapter;
  const chapter = { ...rest, area: en.area, areas: en.areas, order: en.order, covers: en.covers, shots, lang: "fr" };
  return { chapter, problems };
}

module.exports = { translateChapter, inStep, shapeOf };
