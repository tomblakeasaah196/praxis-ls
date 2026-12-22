"use strict";
/**
 * A chapter of the guide, read from its Markdown (doc/manual/README.md §4).
 *
 * ONE PARSER for the API, the gate and the tests (doc/HELP_CENTER.md §4). It
 * never throws on a chapter: what it cannot read is returned as a problem with
 * its line, so the gate can list every one and the API can refuse to serve a
 * chapter that has any (help.service.js loads only clean chapters).
 *
 * The tree it returns:
 *
 *   chapter  { slug, title, summary, area, areas, order, covers, intro: Block[],
 *              sections: Section[], shots: { [id]: Shot } }
 *   Section  { kind: "section", id, title, screen, needs, need, line, blocks }
 *   Task     { kind: "task", id, title, needs, need, line, blocks }   (a block of its section)
 *   Block    para { inlines } · heading { title } · note { label, paras } ·
 *            list { items } · steps { items: { n, inlines, blocks }[] } ·
 *            picture { shot, alt } · table { head, rows: { cells }[] } · code { text }
 *
 * Any para, note, bullet, step, row or picture may begin with `{needs="…"}`,
 * which narrows it to a grant (§4.4); `need` is the parsed form.
 *
 * A chapter's FRENCH file (`<chapter>.fr.md`, doc/HELP_CENTER.md §5.4) is read
 * with `{ translation: true }`: its front matter is only a title and a summary,
 * it specifies no picture (its pictures are the English chapter's), and it
 * gives their captions in French in ```legend <id>``` blocks instead, one
 * `n: caption` per mark (`chapter.legends`). translate.js joins it to its
 * English chapter and checks the two are in step.
 */
const { parseInline, SLUG_RE } = require("./inline");
const { parseNeeds } = require("./needs");

const FRONT_KEYS = new Set(["title", "area", "areas", "summary", "covers", "order"]);
/** A French file's front matter: the rest is its English chapter's. */
const TRANSLATION_FRONT_KEYS = new Set(["title", "summary"]);
const SECTION_ATTRS = new Set(["screen", "needs"]);
const TASK_ATTRS = new Set(["needs"]);
const NOTE_LABELS = new Set(["Tip", "Important", "Note"]);

const SHOT_KEYS = new Set(["open", "as", "ground", "device", "env", "do", "marks", "crop", "sources", "hide"]);
/**
 * `ground:` what a signed-out picture needs from the filming copy before it is taken (README §4.8):
 *   invite <who>         <who> is invited afresh and the picture opens their invitation's link
 *   authenticator <who>  <who> has the authenticator app on for the picture, off after it
 *   person <who>         nothing changes; the steps type <who>'s {email} and {password}
 * A `fill` value may say {email}, {password} (that person's) and {code} (the app's code now), so
 * no address or secret is ever written in a chapter.
 */
const GROUND_KINDS = new Set(["invite", "authenticator", "person"]);
const PLACEHOLDER = /\{(email|password|code)\}/g;
const SHOT_VERBS = new Set(["click", "fill", "select", "press", "wait", "upload", "hover", "scroll"]);
const TARGET_ROLES = new Set([
  "button", "link", "label", "row", "heading", "tab", "textbox", "dialog", "menuitem", "checkbox",
  "combobox", "region", "navigation", "option", "switch", "img", "cell", "text", "banner", "status", "searchbox",
  "group", "menu", "list", "listitem", "alert", "main", "radio", "toolbar", "tabpanel", "radiogroup",
]);

/** `button "Post"`, `label "Date"`, `dialog`, or a CSS selector. */
function parseTarget(text) {
  const t = String(text || "").trim();
  const m = t.match(/^([a-z]+)(?:\s+"((?:[^"\\]|\\.)*)")?(?:\s+(\d+))?$/);
  if (m && TARGET_ROLES.has(m[1])) {
    const out = { role: m[1] };
    if (m[2] !== undefined) out.name = m[2].replace(/\\"/g, '"');
    if (m[3] !== undefined) out.nth = Number(m[3]);
    return out;
  }
  return { css: t };
}

const NEEDS_PREFIX = /^\{needs="([^"]*)"\}\s*/;

/** A leading `{needs="…"}` taken off a block's text. */
function takeNeeds(text, problem) {
  const m = String(text).match(NEEDS_PREFIX);
  if (!m) return { text, needs: null, need: null };
  const parsed = parseNeeds(m[1]);
  if (!parsed.ok) problem(`needs="${m[1]}": ${parsed.error}`);
  return { text: text.slice(m[0].length), needs: m[1], need: parsed.ok ? parsed.all : null };
}

const withNeeds = (block, n) => (n.needs ? { ...block, needs: n.needs, need: n.need } : block);

/* ── shot specs ─────────────────────────────────────────────────────────────── */

/** The fenced ```shot <id>``` block: a tiny, fixed YAML (README §4.8). */
function parseShot(id, body, line, problem) {
  const spec = { id, line, open: null, as: null, ground: null, device: "both", env: "test", do: [], marks: [], crop: "page", sources: [], hide: [] };
  let key = null;
  const say = (msg, at) => problem(`shot ${id}: ${msg}`, at);
  body.forEach(({ text, n }) => {
    if (!text.trim()) return;
    const top = text.match(/^([a-z]+):\s*(.*)$/);
    if (top && !/^\s/.test(text)) {
      key = top[1];
      const value = top[2].trim();
      if (!SHOT_KEYS.has(key)) { say(`unknown key "${key}"`, n); return; }
      if (key === "do" || key === "marks") { if (value) say(`${key} is a list, one per line`, n); return; }
      if (key === "sources" || key === "hide") {
        if (value) spec[key].push(...value.split(",").map((v) => v.trim()).filter(Boolean));
        return;
      }
      spec[key] = value;
      return;
    }
    const item = text.trim();
    if (key === "do") {
      const m = item.match(/^-\s+(?:(phone|desktop)\s+)?([a-z]+):\s*(.*)$/);
      if (!m || !SHOT_VERBS.has(m[2])) { say(`"${item}" is not a step (${[...SHOT_VERBS].join(", ")})`, n); return; }
      const [, device, verb, rest] = m;
      const step = { verb, line: n };
      if (device) step.device = device;
      if (verb === "fill" || verb === "select" || verb === "upload") {
        const at = rest.lastIndexOf(" = ");
        if (at < 0) { say(`${verb} needs "<target> = <value>"`, n); return; }
        step.target = parseTarget(rest.slice(0, at));
        step.value = rest.slice(at + 3);
      } else if (verb === "press") {
        step.value = rest.trim();
      } else if (verb === "wait" && /^\d+$/.test(rest.trim())) {
        step.ms = Number(rest.trim());
      } else {
        step.target = parseTarget(rest);
      }
      spec.do.push(step);
      return;
    }
    if (key === "marks") {
      const m = item.match(/^(\d+):\s*(.+?)\s*\|\s*(.+)$/);
      if (!m) { say(`"${item}" is not "n: <target> | <what it is>"`, n); return; }
      spec.marks.push({ n: Number(m[1]), target: parseTarget(m[2]), legend: m[3].trim(), line: n });
      return;
    }
    if (key === "sources" || key === "hide") {
      const m = item.match(/^-\s+(.+)$/);
      if (m) spec[key].push(m[1].trim());
      else say(`"${item}" is not a list item`, n);
      return;
    }
    say(`"${item}" belongs to no key`, n);
  });
  if (!spec.open || !spec.open.startsWith("/")) say("open is required, a route starting with /", line);
  if (spec.ground !== null) {
    const g = String(spec.ground).match(/^([a-z]+)\s+([a-z]+)$/);
    if (!g || !GROUND_KINDS.has(g[1])) say(`ground is "invite <who>", "authenticator <who>" or "person <who>", not "${spec.ground}"`, line);
    else {
      spec.ground = { kind: g[1], who: g[2] };
      if (spec.as) say(`ground ${g[1]} is for a signed-out picture: it takes no as`, line);
    }
  }
  for (const st of spec.do) {
    for (const [, name] of String(st.value || "").matchAll(PLACEHOLDER)) {
      const kind = spec.ground && spec.ground.kind;
      if (!kind) say(`{${name}} needs a ground person (ground: person <who>)`, st.line);
      else if (name === "code" && kind !== "authenticator") say("{code} needs ground: authenticator <who>", st.line);
    }
  }
  if (!["both", "desktop", "phone"].includes(spec.device)) say(`device is both, desktop or phone, not "${spec.device}"`, line);
  if (!["test", "live"].includes(spec.env)) say(`env is test or live, not "${spec.env}"`, line);
  if (!["page", "viewport", "modal"].includes(spec.crop) && !/^[.#[a-z]/i.test(spec.crop)) say(`crop "${spec.crop}" is not page, viewport, modal or a selector`, line);
  const seen = new Set();
  spec.marks.forEach((m, i) => {
    if (m.n !== i + 1) say(`marks are numbered 1, 2, 3 in order (found ${m.n})`, m.line);
    if (seen.has(m.n)) say(`mark ${m.n} twice`, m.line);
    seen.add(m.n);
  });
  return spec;
}

/* ── blocks ─────────────────────────────────────────────────────────────────── */

const isBlank = (l) => !l.text.trim();
const indentOf = (l) => l.text.match(/^ */)[0].length;
const ORDERED = /^(\d+)\.\s+(.*)$/;
const BULLET = /^[-*]\s+(.*)$/;
const IMAGE_LINE = /^(\{needs="[^"]*"\}\s*)?!\[[^\]]*\]\(shot:[^)]*\)\s*$/;

function dedent(lines, by) {
  return lines.map((l) => ({ ...l, text: isBlank(l) ? "" : l.text.slice(Math.min(by, indentOf(l))) }));
}

/** Split a table row into cells on unescaped pipes outside code spans. */
function cells(text) {
  let s = text.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const out = [];
  let cur = "";
  let code = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") { cur += "|"; i++; continue; }
    if (ch === "`") code = !code;
    if (ch === "|" && !code) { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/**
 * A paragraph's inlines, with any picture taken out into its own block after it:
 * `2. Press **Post entry**. ![The form](shot:x)` is a step and a picture.
 */
function paragraph(text, ctx, line) {
  const n = takeNeeds(text, (m) => ctx.problem(m, line));
  const inlines = parseInline(n.text, (m) => ctx.problem(m, line));
  const pictures = inlines.filter((x) => x.t === "img").map((x) => ({ kind: "picture", shot: x.shot, alt: x.alt, line }));
  const words = inlines.filter((x) => x.t !== "img");
  // Trailing spaces left where a picture was.
  if (words.length && words[words.length - 1].t === "text") words[words.length - 1].v = words[words.length - 1].v.replace(/\s+$/, "");
  const empty = !words.some((x) => x.t !== "text" || x.v.trim());
  const out = [];
  if (!empty) out.push(withNeeds({ kind: "para", inlines: words, line }, n));
  // A picture alone on its line takes the line's needs.
  for (const p of pictures) out.push(empty ? withNeeds(p, n) : p);
  return out;
}

/**
 * The items of a list starting at `i`: each item's own lines, dedented.
 * @returns {{items: {lines: object[], marker: RegExpMatchArray, line: number}[], next: number}}
 */
function listItems(lines, i, re) {
  const items = [];
  let cur = null;
  while (i < lines.length) {
    const l = lines[i];
    const m = indentOf(l) === 0 ? l.text.match(re) : null;
    if (m) {
      cur = { marker: m, line: l.n, lines: [{ ...l, text: m[m.length - 1] }] };
      items.push(cur);
      i++;
      continue;
    }
    if (isBlank(l)) {
      // A blank line inside a list: it continues if what follows is indented
      // under the item or is the next item.
      let j = i + 1;
      while (j < lines.length && isBlank(lines[j])) j++;
      if (j < lines.length && (indentOf(lines[j]) >= 2 || (indentOf(lines[j]) === 0 && re.test(lines[j].text)))) {
        cur.lines.push(l);
        i++;
        continue;
      }
      break;
    }
    if (indentOf(l) >= 2) {
      cur.lines.push(l);
      i++;
      continue;
    }
    break;
  }
  for (const it of items) {
    const rest = it.lines.slice(1);
    const nonBlank = rest.filter((l) => !isBlank(l));
    const by = nonBlank.length ? Math.min(...nonBlank.map(indentOf)) : 0;
    it.lines = [it.lines[0], ...dedent(rest, by)];
    while (it.lines.length && isBlank(it.lines[it.lines.length - 1])) it.lines.pop();
  }
  return { items, next: i };
}

/** An item's first paragraph is its text; the rest are blocks under it. */
function itemOf(itemLines, ctx, line) {
  const n = takeNeeds(itemLines[0].text, (m) => ctx.problem(m, line));
  const body = [{ ...itemLines[0], text: n.text }, ...itemLines.slice(1)];
  const blocks = parseBlocks(body, ctx);
  let inlines = [];
  if (blocks[0] && blocks[0].kind === "para" && !blocks[0].needs) inlines = blocks.shift().inlines;
  return withNeeds({ inlines, blocks, line }, n);
}

/**
 * @param {{text: string, n: number}[]} lines
 * @param {{problem: (msg: string, line: number) => void, shots: object, nested?: boolean}} ctx
 */
function parseBlocks(lines, ctx) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const text = l.text;
    if (isBlank(l)) { i++; continue; }
    const trimmed = text.trim();

    if (/^```/.test(trimmed)) {
      const info = trimmed.slice(3).trim();
      const body = [];
      let j = i + 1;
      while (j < lines.length && !/^\s*```\s*$/.test(lines[j].text)) body.push(lines[j++]);
      if (j >= lines.length) ctx.problem("a fenced block is never closed", l.n);
      const shot = info.match(/^shot\s+(\S+)$/);
      const legend = info.match(/^legend\s+(\S+)$/);
      if (legend) {
        if (!ctx.legends) ctx.problem("a ```legend block belongs in a chapter's French file: an English chapter's captions are its ```shot marks", l.n);
        else if (ctx.legends[legend[1]]) ctx.problem(`legend ${legend[1]} is given twice`, l.n);
        else {
          const marks = [];
          for (const b of body) {
            if (!b.text.trim()) continue;
            const m = b.text.trim().match(/^(\d+):\s*(.+)$/);
            if (!m) ctx.problem(`legend ${legend[1]}: "${b.text.trim()}" is not "n: caption"`, b.n);
            else marks.push({ n: Number(m[1]), legend: m[2].trim(), line: b.n });
          }
          ctx.legends[legend[1]] = { id: legend[1], line: l.n, marks };
        }
      } else if (shot && ctx.legends) {
        ctx.problem(`a French file specifies no picture: shot ${shot[1]} is the English chapter's. Give its captions in \`\`\`legend ${shot[1]}`, l.n);
      } else if (shot) {
        if (!SLUG_RE.test(shot[1])) ctx.problem(`shot id "${shot[1]}" is lowercase letters, digits and dashes`, l.n);
        if (ctx.shots[shot[1]]) ctx.problem(`shot ${shot[1]} is specified twice`, l.n);
        ctx.shots[shot[1]] = parseShot(shot[1], body, l.n, ctx.problem);
      } else if (/^shot\b/.test(info)) {
        ctx.problem("a picture's spec opens with ```shot <id>", l.n);
      } else {
        out.push({ kind: "code", text: body.map((b) => b.text).join("\n"), line: l.n });
      }
      i = j + 1;
      continue;
    }

    const h = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      if (h[1].length === 4 && indentOf(l) === 0) {
        if (/\{[^}]*\}\s*$/.test(h[2])) ctx.problem("a #### heading takes no {#slug} or attributes: it belongs to the section or task above it", l.n);
        out.push({ kind: "heading", title: h[2].replace(/\s*\{[^}]*\}\s*$/, "").trim(), line: l.n });
      } else {
        ctx.problem(`a ${h[1]} heading cannot sit here (## a section, ### a task, #### a sub-heading)`, l.n);
      }
      i++;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const raw = [];
      while (i < lines.length && lines[i].text.trim().startsWith(">")) raw.push(lines[i++].text.trim().replace(/^>\s?/, ""));
      const paras = [];
      let cur = [];
      for (const r of raw) {
        if (!r.trim()) { if (cur.length) paras.push(cur.join(" ")); cur = []; } else cur.push(r.trim());
      }
      if (cur.length) paras.push(cur.join(" "));
      let first = paras[0] || "";
      const n = takeNeeds(first, (m) => ctx.problem(m, l.n));
      first = n.text;
      let label = null;
      const lm = first.match(/^\*\*([A-Za-z]+):\*\*\s*/);
      if (lm) {
        if (NOTE_LABELS.has(lm[1])) { label = lm[1]; first = first.slice(lm[0].length); }
        else ctx.problem(`a note is labelled Tip, Important or Note, not "${lm[1]}"`, l.n);
      }
      const all = [first, ...paras.slice(1)].map((p) => parseInline(p, (m) => ctx.problem(m, l.n)));
      out.push(withNeeds({ kind: "note", label, paras: all, line: l.n }, n));
      continue;
    }

    if (trimmed.startsWith("|")) {
      const rows = [];
      const start = l.n;
      while (i < lines.length && lines[i].text.trim().startsWith("|")) rows.push(lines[i++]);
      if (rows.length < 2 || !/^\|?\s*:?-{3,}/.test(rows[1].text.trim())) {
        ctx.problem("a table needs a header row and a |---| row under it", start);
        continue;
      }
      const head = cells(rows[0].text).map((c) => parseInline(c, (m) => ctx.problem(m, start)));
      const body = rows.slice(2).map((r) => {
        const cs = cells(r.text);
        const n = takeNeeds(cs[0] || "", (m) => ctx.problem(m, r.n));
        cs[0] = n.text;
        if (cs.length !== head.length) ctx.problem(`this row has ${cs.length} cells and the header ${head.length}`, r.n);
        return withNeeds({ cells: cs.map((c) => parseInline(c, (m) => ctx.problem(m, r.n))), line: r.n }, n);
      });
      out.push({ kind: "table", head, rows: body, line: start });
      continue;
    }

    if (indentOf(l) === 0 && ORDERED.test(text)) {
      const { items, next } = listItems(lines, i, ORDERED);
      if (ctx.inStep) ctx.problem("steps cannot hold steps: make it a task of its own", l.n);
      out.push({
        kind: "steps",
        line: l.n,
        items: items.map((it, k) => ({ n: k + 1, ...itemOf(it.lines, { ...ctx, inStep: true }, it.line) })),
      });
      i = next;
      continue;
    }

    if (indentOf(l) === 0 && BULLET.test(text)) {
      const { items, next } = listItems(lines, i, BULLET);
      out.push({ kind: "list", line: l.n, items: items.map((it) => itemOf(it.lines, ctx, it.line)) });
      i = next;
      continue;
    }

    if (IMAGE_LINE.test(trimmed)) {
      out.push(...paragraph(trimmed, ctx, l.n));
      i++;
      continue;
    }

    // A paragraph: lines until a blank or the start of another block.
    const para = [];
    const start = l.n;
    while (i < lines.length) {
      const t = lines[i].text;
      if (isBlank(lines[i])) break;
      const tt = t.trim();
      if (para.length && (/^```/.test(tt) || /^#{1,6}\s/.test(tt) || tt.startsWith(">") || tt.startsWith("|") ||
          (indentOf(lines[i]) === 0 && (ORDERED.test(t) || BULLET.test(t))) || IMAGE_LINE.test(tt))) break;
      para.push(tt);
      i++;
    }
    out.push(...paragraph(para.join(" "), ctx, start));
  }
  return out;
}

/* ── the chapter ────────────────────────────────────────────────────────────── */

/** `## Title {#slug screen=/route needs="…"}` */
function heading(text, allowed, ctx, line) {
  const m = text.match(/^(.*?)\s*\{([^}]*)\}\s*$/);
  const title = (m ? m[1] : text).trim();
  const attrs = {};
  let id = null;
  if (m) {
    const re = /#([^\s}]+)|([a-z]+)=(?:"([^"]*)"|(\S+))|(\S+)/g;
    let a;
    while ((a = re.exec(m[2]))) {
      if (a[1] !== undefined) {
        if (id) ctx.problem("a heading has one {#slug}", line);
        id = a[1];
      } else if (a[2] !== undefined) {
        if (!allowed.has(a[2])) ctx.problem(`unknown attribute "${a[2]}" (known: ${[...allowed].join(", ") || "none"})`, line);
        attrs[a[2]] = a[3] !== undefined ? a[3] : a[4];
      } else {
        ctx.problem(`"${a[5]}" is not {#slug} or key=value`, line);
      }
    }
  }
  if (!id) ctx.problem(`"${title}" has no {#slug}`, line);
  else if (!SLUG_RE.test(id)) ctx.problem(`"#${id}" is lowercase letters, digits and dashes`, line);
  if (!title) ctx.problem("a heading needs a title", line);
  let need = null;
  if (attrs.needs !== undefined) {
    const parsed = parseNeeds(attrs.needs);
    if (!parsed.ok) ctx.problem(`needs="${attrs.needs}": ${parsed.error}`, line);
    else need = parsed.all;
  }
  return { id, title, attrs, need };
}

/**
 * @param {string} source  the chapter's Markdown
 * @param {{slug?: string, translation?: boolean}} [opts]  the file's name without
 *        `.md`; `translation` for a chapter's French file (see the top of this file)
 * @returns {{chapter: object, problems: {line: number, msg: string}[]}}
 */
function parseChapter(source, opts = {}) {
  const problems = [];
  const problem = (msg, line) => problems.push({ line: line || 0, msg });
  const all = String(source || "").replace(/\r\n?/g, "\n").split("\n").map((text, k) => ({ text: text.replace(/\t/g, "    "), n: k + 1 }));

  // Front matter.
  const front = {};
  let body = all;
  if (all[0] && all[0].text.trim() === "---") {
    const end = all.findIndex((l, k) => k > 0 && l.text.trim() === "---");
    if (end < 0) problem("the front matter is never closed with ---", 1);
    else {
      for (const l of all.slice(1, end)) {
        if (!l.text.trim()) continue;
        const m = l.text.match(/^([a-z_]+):\s*(.*)$/);
        if (!m) { problem(`"${l.text}" is not "key: value"`, l.n); continue; }
        if (opts.translation && FRONT_KEYS.has(m[1]) && !TRANSLATION_FRONT_KEYS.has(m[1])) {
          problem(`a French file's front matter is its title and summary: ${m[1]} is the English chapter's`, l.n);
        } else if (!FRONT_KEYS.has(m[1])) problem(`unknown front matter key "${m[1]}"`, l.n);
        front[m[1]] = m[2].trim();
      }
      body = all.slice(end + 1);
    }
  } else {
    problem("a chapter opens with front matter (---)", 1);
  }
  if (!front.title) problem("front matter: title is required", 1);
  if (!front.summary) problem("front matter: summary is required", 1);
  // Where it is filed (doc/HELP_CENTER.md §5.5): one module's chapter names its `area`, a topic that
  // covers several names its `areas`, and Getting Started, which is about none, has an `order`.
  const list = (text) => String(text || "").split(",").map((s) => s.trim()).filter(Boolean);
  const areas = [...new Set(list(front.areas))];
  if (!opts.translation) {
    if (!front.area && front.areas === undefined && front.order === undefined) {
      problem("front matter: an area (an areas.ts key), the areas a topic covers, or order for a chapter with neither", 1);
    }
    if (front.areas !== undefined && front.area) problem("front matter: area or areas, never both: a chapter about one module names its area, a topic that covers several names its areas", 1);
    if (front.areas !== undefined && areas.length < 2) problem("front matter: areas names the two or more modules a topic covers. A chapter about one module names its area", 1);
  }
  if (front.order !== undefined && !/^\d+$/.test(front.order)) problem("front matter: order is a whole number", 1);

  const ctx = { problem, shots: {}, legends: opts.translation ? {} : null };
  const chapter = {
    slug: opts.slug || null,
    title: front.title || "",
    summary: front.summary || "",
    area: front.area || null,
    areas,
    order: front.order !== undefined ? Number(front.order) : null,
    covers: list(front.covers),
    intro: [],
    sections: [],
    shots: ctx.shots,
  };
  if (opts.translation) chapter.legends = ctx.legends;

  // Cut at ## and ### outside fences.
  const parts = [];
  let cur = { kind: "intro", lines: [] };
  let fence = false;
  for (const l of body) {
    if (/^\s*```/.test(l.text)) fence = !fence;
    const h = !fence && l.text.match(/^(##|###)\s+(.*)$/);
    if (h) {
      parts.push(cur);
      cur = { kind: h[1] === "##" ? "section" : "task", head: h[2], line: l.n, lines: [] };
    } else {
      if (!fence && /^#\s/.test(l.text)) problem("no # heading: the chapter's title is its front matter's title", l.n);
      cur.lines.push(l);
    }
  }
  parts.push(cur);

  let section = null;
  for (const p of parts) {
    if (p.kind === "intro") { chapter.intro = parseBlocks(p.lines, ctx); continue; }
    if (p.kind === "section") {
      const hd = heading(p.head, SECTION_ATTRS, ctx, p.line);
      section = { kind: "section", id: hd.id, title: hd.title, screen: hd.attrs.screen || null, line: p.line, blocks: parseBlocks(p.lines, ctx) };
      if (hd.attrs.screen !== undefined && !String(hd.attrs.screen).startsWith("/")) problem(`screen="${hd.attrs.screen}" is a route starting with /`, p.line);
      if (hd.attrs.needs !== undefined) { section.needs = hd.attrs.needs; section.need = hd.need; }
      chapter.sections.push(section);
      continue;
    }
    const hd = heading(p.head, TASK_ATTRS, ctx, p.line);
    const task = { kind: "task", id: hd.id, title: hd.title, line: p.line, blocks: parseBlocks(p.lines, ctx) };
    if (hd.attrs.needs !== undefined) { task.needs = hd.attrs.needs; task.need = hd.need; }
    if (!section) problem(`task "${hd.title}" sits before any ## section`, p.line);
    else section.blocks.push(task);
  }
  if (!chapter.sections.length) problem("a chapter has at least one ## section", 1);
  return { chapter, problems };
}

/** Every block in a tree, depth first, with the section and task it sits in. */
function walk(chapter, visit) {
  const go = (blocks, where) => {
    for (const b of blocks || []) {
      visit(b, where);
      if (b.kind === "task") go(b.blocks, { ...where, task: b });
      else if (b.kind === "steps" || b.kind === "list") for (const it of b.items) go(it.blocks, { ...where, item: it, list: b });
    }
  };
  go(chapter.intro, { section: null, task: null });
  for (const s of chapter.sections) {
    visit(s, { section: s, task: null });
    go(s.blocks, { section: s, task: null });
  }
}

exports.parseChapter = parseChapter;
exports.parseBlocks = parseBlocks;
exports.parseShot = parseShot;
exports.parseTarget = parseTarget;
exports.walk = walk;
