"use strict";
/**
 * The searchable units of a chapter (doc/HELP_CENTER.md §8.1): each section's
 * and task's title, each paragraph, note, bullet, table row, picture caption and
 * marker, and each step. One more passage per section and per task stands for
 * the whole of it (`whole: true`), for the meaning index only (PR 3).
 *
 * Each passage carries what a reader needs to receive it, so a search can be
 * scored once over the whole guide and gated per reader afterwards:
 *
 *   screen   the section's route (canOpen)
 *   needs    every `need` above it and its own (all must hold)
 *   video    a passage that is a video moment and nothing else (canSeeVideo)
 *   step     { o, before }: its step's number as written, and the `need` of every
 *            step before it in its list, so the reader's own number is
 *            1 + the ones they hold (filter.stepNumber)
 */

const { plain } = require("./inline");

const trimText = (s) => String(s || "").replace(/\s+/g, " ").trim();

function passagesOf(chapter) {
  const out = [];
  let n = 0;
  const add = (where, p) => {
    const text = trimText(p.text);
    if (!text) return;
    out.push({
      key: `${chapter.slug}#${++n}`,
      chapter: chapter.slug,
      section: where.section.id,
      sectionTitle: where.section.title,
      task: where.task ? where.task.id : null,
      taskTitle: where.task ? where.task.title : null,
      screen: where.section.screen || null,
      needs: where.needs,
      ...(where.step ? { step: where.step } : {}),
      ...p,
      text,
    });
  };
  const withNeed = (where, x) => (x && x.need ? { ...where, needs: [...where.needs, x.need] } : where);

  /** Every word under some blocks, for a `whole` passage. */
  const words = (blocks) => {
    const parts = [];
    const go = (bs) => {
      for (const b of bs || []) {
        if (b.kind === "para") parts.push(plain(b.inlines));
        else if (b.kind === "heading") parts.push(b.title);
        else if (b.kind === "note") b.paras.forEach((p) => parts.push(plain(p)));
        else if (b.kind === "picture") parts.push(b.alt);
        else if (b.kind === "table") b.rows.forEach((r) => parts.push(r.cells.map(plain).join(" ")));
        else if (b.kind === "list" || b.kind === "steps") b.items.forEach((it) => { parts.push(plain(it.inlines)); go(it.blocks); });
        else if (b.kind === "task") { parts.push(b.title); go(b.blocks); }
      }
    };
    go(blocks);
    return parts.join(" ");
  };

  const blocks = (bs, where) => {
    for (const b of bs || []) {
      const w = withNeed(where, b);
      switch (b.kind) {
        case "para": {
          const onlyVideo = b.inlines.some((x) => x.t === "video") && b.inlines.every((x) => x.t === "video" || (x.t === "text" && !x.v.trim()));
          const video = onlyVideo ? b.inlines.find((x) => x.t === "video").slug : null;
          add(w, { kind: "para", text: plain(b.inlines), ...(video ? { video } : {}) });
          break;
        }
        case "heading":
          add(w, { kind: "heading", text: b.title });
          break;
        case "note":
          add(w, { kind: "note", text: b.paras.map(plain).join(" ") });
          break;
        case "picture": {
          add(w, { kind: "caption", text: b.alt, shot: b.shot });
          const spec = chapter.shots[b.shot];
          for (const m of (spec && spec.marks) || []) add(w, { kind: "mark", text: m.legend, shot: b.shot });
          break;
        }
        case "table":
          for (const r of b.rows) add(withNeed(w, r), { kind: "row", text: r.cells.map(plain).join(" · ") });
          break;
        case "list":
          for (const it of b.items) {
            const iw = withNeed(w, it);
            add(iw, { kind: "item", text: plain(it.inlines) });
            blocks(it.blocks, iw);
          }
          break;
        case "steps": {
          const before = [];
          for (const it of b.items) {
            const iw = { ...withNeed(w, it), step: { o: it.n, before: before.slice() } };
            add(iw, { kind: "step", text: plain(it.inlines) });
            blocks(it.blocks, iw);
            before.push(it.need || null);
          }
          break;
        }
        case "task": {
          const tw = { ...w, task: b, step: undefined };
          delete tw.step;
          add(tw, { kind: "title", title: true, text: b.title });
          add(tw, { kind: "whole", whole: true, text: `${b.title}. ${words(b.blocks)}` });
          blocks(b.blocks, tw);
          break;
        }
        default:
          break;
      }
    }
  };

  for (const s of chapter.sections) {
    const where = withNeed({ section: s, task: null, needs: [] }, s);
    add(where, { kind: "title", title: true, text: s.title });
    add(where, { kind: "whole", whole: true, text: `${s.title}. ${words(s.blocks)}` });
    blocks(s.blocks, where);
  }
  return out;
}

exports.passagesOf = passagesOf;
