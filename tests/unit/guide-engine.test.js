"use strict";
/**
 * The guide engine (packages/shared/guide, doc/HELP_CENTER.md §4, §5.3, §8):
 * one parser, one filter and one words engine for the API, the gate and these
 * tests. The case the build plan names is here by name: a step whose `needs`
 * the reader lacks is not sent, and the steps after it are renumbered, so
 * "Step 4" is the reader's own step 4.
 */

const guide = require("../../packages/shared/guide");
const { parseChapter, cutChapter, passagesOf } = guide;
const { parseNeeds, holds } = require("../../packages/shared/guide/needs");
const { parseInline, parseTime, formatTime, plain } = require("../../packages/shared/guide/inline");
const { stem } = require("../../packages/shared/guide/stem");
const { oneSlip, terms } = require("../../packages/shared/guide/search");

const CHAPTER = `---
title: Finance
area: finance
summary: Journals, invoices, receipts and statements.
covers: client/src/features/accounting
---

Finance is where money is recorded.

## Journals {#finance-journals screen=/accounting/journals}

Every entry of the ledger, newest first.

![The journals list](shot:finance-journals)

| Column | What it shows |
|---|---|
| **Date** | The day the entry belongs to |
| {needs="MOD-55 approve"} **Reverse** | Undoes a validated entry |

### Post an Entry {#finance-post-entry needs="MOD-55 create"}

1. Open [Finance · Journals](/accounting/journals).
2. Press **Post entry**. ![The Post entry form](shot:finance-journals-post)
3. {needs="MOD-55 approve"} To validate it at once, press **Validate**.
4. Press **Save**.

> **Tip:** Press \`?\` on any screen to open help for it.

See [Invoices](#finance-invoices) for the other side.

[Watch: posting a journal](video:fin-1-journals@02:14)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| {needs="MOD-55 approve"} Already validated | Someone validated it first | Reverse it instead |

## Invoices {#finance-invoices screen=/billing/invoices}

Bills to clients. Read [Journals](#finance-journals) first.

\`\`\`shot finance-journals
open: /accounting/journals
as: serge
\`\`\`

\`\`\`shot finance-journals-post
open: /accounting/journals
as: serge
device: desktop
do:
  - click: button "Post entry"
  - wait: dialog
crop: modal
marks:
  1: label "Date" | The day the entry belongs to
  2: button "Add line" | One line per account
\`\`\`
`;

const parsed = () => {
  const r = parseChapter(CHAPTER, { slug: "finance" });
  expect(r.problems).toEqual([]);
  return r.chapter;
};

/** A reader from a module list and grant map, the shape navAccess returns. */
const reader = ({ modules = [], actions = {}, videos = [] } = {}) => ({
  canOpen: (route) => {
    if (route.startsWith("/accounting/journals")) return modules.includes("MOD-55");
    if (route.startsWith("/billing/invoices")) return modules.includes("MOD-51");
    return true;
  },
  canDo: (m, a) => (a === "view" ? modules.includes(m) : (actions[m] || []).includes(a)),
  canSeeVideo: (slug) => videos.includes(slug),
});

const ALL = reader({ modules: ["MOD-55", "MOD-51"], actions: { "MOD-55": ["create", "approve"] }, videos: ["fin-1-journals"] });
const CLERK = reader({ modules: ["MOD-55"], actions: { "MOD-55": ["create"] } });
const VIEWER = reader({ modules: ["MOD-55"] });
const NOBODY = reader();

const task = (cut) => cut.sections[0].blocks.find((b) => b.kind === "task");
const stepsOf = (t) => t.blocks.find((b) => b.kind === "steps").items;

describe("parseChapter", () => {
  it("reads front matter, sections, tasks, steps, pictures and shot specs", () => {
    const c = parsed();
    expect(c).toMatchObject({ slug: "finance", title: "Finance", area: "finance", order: null, covers: ["client/src/features/accounting"] });
    expect(c.sections.map((s) => [s.id, s.screen])).toEqual([
      ["finance-journals", "/accounting/journals"],
      ["finance-invoices", "/billing/invoices"],
    ]);
    const t = c.sections[0].blocks.find((b) => b.kind === "task");
    expect(t).toMatchObject({ id: "finance-post-entry", title: "Post an Entry", needs: "MOD-55 create" });
    const steps = t.blocks.find((b) => b.kind === "steps").items;
    expect(steps.map((s) => s.n)).toEqual([1, 2, 3, 4]);
    expect(steps[2].need).toEqual([[{ module: "MOD-55", action: "approve" }]]);
    // A picture on a step's line becomes a picture block under that step.
    expect(steps[1].blocks).toEqual([expect.objectContaining({ kind: "picture", shot: "finance-journals-post" })]);
    expect(c.shots["finance-journals-post"]).toMatchObject({
      open: "/accounting/journals",
      as: "serge",
      device: "desktop",
      crop: "modal",
      marks: [
        { n: 1, target: { role: "label", name: "Date" }, legend: "The day the entry belongs to" },
        { n: 2, target: { role: "button", name: "Add line" }, legend: "One line per account" },
      ],
    });
    expect(c.shots["finance-journals-post"].do.map((d) => d.verb)).toEqual(["click", "wait"]);
  });

  it("reads a signed-out picture's ground, and holds its placeholders to it", () => {
    const spec = (body) => parseChapter(
      `---\ntitle: T\norder: 0\nsummary: S.\n---\n\n## S {#s}\n\n![x](shot:s1)\n\n\`\`\`shot s1\n${body}\n\`\`\`\n`,
      { slug: "t" },
    );
    const ok = spec('open: /login\nground: authenticator carine\ndo:\n  - fill: label "Email" = {email}\n  - fill: label "Code" = {code}');
    expect(ok.problems).toEqual([]);
    expect(ok.chapter.shots.s1.ground).toEqual({ kind: "authenticator", who: "carine" });
    const msgs = (r) => r.problems.map((p) => p.msg).join("\n");
    expect(msgs(spec("open: /login\nground: befriend carine"))).toMatch(/ground is "invite <who>"/);
    expect(msgs(spec("open: /login\nas: serge\nground: invite nadege"))).toMatch(/takes no as/);
    expect(msgs(spec('open: /login\ndo:\n  - fill: label "Email" = {email}'))).toMatch(/\{email\} needs a ground person/);
    expect(msgs(spec('open: /login\nground: person serge\ndo:\n  - fill: label "Code" = {code}'))).toMatch(/\{code\} needs ground: authenticator/);
  });

  it("reads a table row's needs and a note's label", () => {
    const c = parsed();
    const table = c.sections[0].blocks.find((b) => b.kind === "table");
    expect(table.rows[1].needs).toBe("MOD-55 approve");
    const note = task(c).blocks.find((b) => b.kind === "note");
    expect(note.label).toBe("Tip");
  });

  it("names every problem with its line instead of throwing", () => {
    const { problems } = parseChapter(
      [
        "---",
        "title: Broken",
        "colour: red",
        "---",
        "",
        "## Journals {#Bad_Slug screen=finance}",
        "",
        "### A Task {#a-task needs=\"MOD-55 update\"}",
        "",
        "1. Open [it](ftp://x).",
        "",
        "![Nothing](shot:)",
      ].join("\n"),
      { slug: "broken" },
    );
    const text = problems.map((p) => `${p.line}: ${p.msg}`).join("\n");
    expect(text).toMatch(/summary is required/);
    expect(text).toMatch(/unknown front matter key "colour"/);
    expect(text).toMatch(/6: .*Bad_Slug/);
    expect(text).toMatch(/6: screen="finance" is a route starting with \//);
    expect(text).toMatch(/8: .*"edit", never "update"/);
    expect(text).toMatch(/10: .*ftp:\/\/x/);
  });

  it("files a chapter under its area, or a topic under the several it covers, never both", () => {
    const front = (lines) => parseChapter(`---\ntitle: T\n${lines}\nsummary: S.\n---\n\n## S {#s}\n\nText.\n`, { slug: "t" });
    expect(parsed()).toMatchObject({ area: "finance", areas: [] });
    const topic = front("areas: hr, master");
    expect(topic.problems).toEqual([]);
    expect(topic.chapter).toMatchObject({ area: null, areas: ["hr", "master"], order: null });
    const msg = (lines) => front(lines).problems.map((p) => p.msg).join("\n");
    expect(msg("area: hr\nareas: hr, master")).toMatch(/never both/);
    // One module's chapter names its area; naming the same one twice is still one.
    expect(msg("areas: hr")).toMatch(/two or more modules/);
    expect(msg("areas: hr, hr")).toMatch(/two or more modules/);
    expect(msg("covers: src")).toMatch(/an area .* the areas a topic covers, or order/);
  });

  it("refuses a chapter with no front matter or no section", () => {
    expect(parseChapter("Just words.").problems.map((p) => p.msg)).toEqual(
      expect.arrayContaining(["a chapter opens with front matter (---)", "a chapter has at least one ## section"]),
    );
  });

  it("refuses an unknown heading attribute and a step inside a step", () => {
    const { problems } = parseChapter(
      "---\ntitle: T\norder: 1\nsummary: S\n---\n\n## S {#s colour=red}\n\n1. One\n\n   1. Nested\n",
    );
    expect(problems.map((p) => p.msg).join("\n")).toMatch(/colour/);
    expect(problems.map((p) => p.msg).join("\n")).toMatch(/step/i);
  });
});

describe("needs", () => {
  it("reads commas as AND and `or` as OR", () => {
    const r = parseNeeds("MOD-55 create, MOD-51 view or MOD-52 view");
    expect(r.ok).toBe(true);
    const can = (held) => (m, a) => held.includes(`${m} ${a}`);
    expect(holds(r.all, can(["MOD-55 create", "MOD-52 view"]))).toBe(true);
    expect(holds(r.all, can(["MOD-55 create"]))).toBe(false);
    expect(holds(r.all, can(["MOD-51 view", "MOD-52 view"]))).toBe(false);
  });

  it("refuses update, an unknown action and a malformed module", () => {
    expect(parseNeeds("MOD-55 update").error).toMatch(/edit/);
    expect(parseNeeds("MOD-55 publish").ok).toBe(false);
    expect(parseNeeds("Finance view").ok).toBe(false);
    expect(parseNeeds("").ok).toBe(false);
  });
});

describe("inline text", () => {
  it("reads bold, italic, code and the four links", () => {
    const n = parseInline("Press **Post**, type `27/07/2026` for *Patrick*, see [J](/accounting/journals), [T](#t-x), [V](video:v-1@1:02:03), [O](https://ohada.org).");
    expect(n.map((x) => x.t)).toEqual(["text", "b", "text", "code", "text", "i", "text", "link", "text", "ref", "text", "video", "text", "ext", "text"]);
    expect(n.find((x) => x.t === "video").at).toBe(3723);
    expect(plain(n)).toBe("Press Post, type 27/07/2026 for Patrick, see J, T, V, O.");
  });

  it("refuses an http link and a time that is not one", () => {
    const problems = [];
    parseInline("[a](http://x.org) [b](video:v@99:99)", (m) => problems.push(m));
    expect(problems).toHaveLength(2);
  });

  it("reads and writes times", () => {
    expect(parseTime("02:14")).toBe(134);
    expect(parseTime("2:14")).toBe(134);
    expect(parseTime("abc")).toBeNull();
    expect(formatTime(134)).toBe("02:14");
    expect(formatTime(3723)).toBe("1:02:03");
  });
});

describe("cutChapter: what a reader receives", () => {
  it("A STEP WHOSE NEEDS THE READER LACKS IS NOT SENT, and the rest are renumbered", () => {
    const all = stepsOf(task(cutChapter(parsed(), ALL)));
    expect(all.map((s) => [s.n, plain(s.inlines)])).toEqual([
      [1, "Open Finance · Journals."],
      [2, "Press Post entry."],
      [3, "To validate it at once, press Validate."],
      [4, "Press Save."],
    ]);
    const clerk = stepsOf(task(cutChapter(parsed(), CLERK)));
    expect(clerk.map((s) => [s.n, plain(s.inlines)])).toEqual([
      [1, "Open Finance · Journals."],
      [2, "Press Post entry."],
      [3, "Press Save."],
    ]);
    // Nothing of the cut step travels: not its words, not its grant.
    expect(JSON.stringify(cutChapter(parsed(), CLERK))).not.toMatch(/Validate|MOD-55/);
  });

  it("drops a task whose needs the reader lacks, and a table row too", () => {
    const viewer = cutChapter(parsed(), VIEWER);
    expect(viewer.sections[0].blocks.some((b) => b.kind === "task")).toBe(false);
    const table = viewer.sections[0].blocks.find((b) => b.kind === "table");
    expect(table.rows).toHaveLength(1);
    expect(JSON.stringify(viewer)).not.toMatch(/Reverse/);
  });

  it("drops a heading left over nothing", () => {
    // The clerk keeps the task, but its "Messages You May See" table had only
    // a row for approvers.
    const t = task(cutChapter(parsed(), CLERK));
    expect(t.blocks.some((b) => b.kind === "heading")).toBe(false);
    const t2 = task(cutChapter(parsed(), ALL));
    expect(t2.blocks.some((b) => b.kind === "heading" && b.title === "Messages You May See")).toBe(true);
  });

  it("keeps a section only for a reader who can open its screen", () => {
    expect(cutChapter(parsed(), VIEWER).sections.map((s) => s.id)).toEqual(["finance-journals"]);
    expect(cutChapter(parsed(), reader({ modules: ["MOD-51"] })).sections.map((s) => s.id)).toEqual(["finance-invoices"]);
  });

  it("is null for a reader with nothing left", () => {
    expect(cutChapter(parsed(), NOBODY)).toBeNull();
  });

  it("turns a link the reader cannot follow into its words", () => {
    // The clerk cannot open Invoices, so the #ref to it is plain text.
    const p = task(cutChapter(parsed(), CLERK)).blocks.find((b) => b.kind === "para");
    expect(p.inlines).toEqual([{ t: "text", v: "See Invoices for the other side." }]);
    const p2 = task(cutChapter(parsed(), ALL)).blocks.find((b) => b.kind === "para");
    expect(p2.inlines.find((n) => n.t === "ref")).toEqual({ t: "ref", id: "finance-invoices", chapter: "finance", text: [{ t: "text", v: "Invoices" }] });
    // A route link the reader cannot open.
    const blind = reader({ modules: ["MOD-51"], actions: {} });
    const inv = cutChapter(parsed(), { ...blind, canOpen: (r) => r.startsWith("/billing/invoices") });
    expect(inv.sections[0].blocks[0].inlines).toEqual([{ t: "text", v: "Bills to clients. Read Journals first." }]);
  });

  it("does not send a video moment the reader cannot see", () => {
    const clerk = task(cutChapter(parsed(), CLERK));
    expect(JSON.stringify(clerk)).not.toMatch(/fin-1-journals|Watch/);
    const all = task(cutChapter(parsed(), ALL));
    expect(all.blocks.find((b) => b.kind === "para" && b.inlines[0].t === "video").inlines[0]).toMatchObject({ slug: "fin-1-journals", at: 134 });
  });

  it("lists the pictures the reader may fetch, per device, from the parts they keep", () => {
    expect(cutChapter(parsed(), ALL).shots).toEqual(["finance-journals-post.desktop", "finance-journals.desktop", "finance-journals.phone"]);
    expect(cutChapter(parsed(), VIEWER).shots).toEqual(["finance-journals.desktop", "finance-journals.phone"]);
    const pic = stepsOf(task(cutChapter(parsed(), ALL)))[1].blocks[0];
    expect(pic).toEqual({
      kind: "picture",
      shot: "finance-journals-post",
      alt: "The Post entry form",
      devices: ["desktop"],
      marks: [{ n: 1, legend: "The day the entry belongs to" }, { n: 2, legend: "One line per account" }],
    });
  });

  it("strips the parser's bookkeeping: no line numbers, no raw needs", () => {
    const s = JSON.stringify(cutChapter(parsed(), ALL));
    expect(s).not.toMatch(/"line"|"needs"|"need"/);
  });
});

describe("buildGuide and the reader's views", () => {
  const g = () => guide.buildGuide([{ slug: "finance", source: CHAPTER }, { slug: "broken", source: "no front matter" }]);

  it("serves only chapters that parse, and names the others' problems", () => {
    const x = g();
    expect(x.chapters.map((c) => c.slug)).toEqual(["finance"]);
    expect(x.problems.some((p) => p.chapter === "broken")).toBe(true);
  });

  it("orders Getting Started first, then by the areas' order", () => {
    const x = guide.buildGuide(
      [
        { slug: "hr", source: "---\ntitle: People\narea: hr\nsummary: s\n---\n\n## A {#hr-a}\n\nx\n" },
        { slug: "finance", source: CHAPTER },
        { slug: "getting-started", source: "---\ntitle: Getting Started\norder: 0\nsummary: s\n---\n\n## B {#gs-b}\n\nx\n" },
      ],
      { areaOrder: ["finance", "hr"] },
    );
    expect(x.chapters.map((c) => c.slug)).toEqual(["getting-started", "finance", "hr"]);
  });

  it("puts the topics after every module's chapters, and says of each chapter where it is filed", () => {
    const order = (slug, front) => ({ slug, source: `---\ntitle: ${slug}\n${front}\nsummary: S.\n---\n\n## S {#${slug}-s}\n\nText.\n` });
    const g = guide.buildGuide(
      [order("closing", "areas: hr, finance"), order("people", "area: hr"), order("start", "order: 0"), order("bills", "area: finance")],
      { areaOrder: ["finance", "hr"] },
    );
    expect(g.problems).toEqual([]);
    expect(guide.contentsFor(g, ALL).chapters.map((c) => [c.slug, c.area, c.areas])).toEqual([
      ["start", null, []],
      ["bills", "finance", []],
      ["people", "hr", []],
      ["closing", null, ["hr", "finance"]],
    ]);
  });

  it("opens a short chapter whole and a long one a part at a time, by its English words, the same in French", () => {
    const { WHOLE_WORDS, wordCount } = require("../../packages/shared/guide/length");
    const chapter = (n) => `---\ntitle: T\norder: 0\nsummary: S.\n---\n\n## S {#s}\n\n${"word ".repeat(n).trim()}\n`;
    const french = (n) => `---\ntitle: T\nsummary: S.\n---\n\n## S {#s}\n\n${"mot ".repeat(n).trim()}\n`;
    const wholeIn = (lang, en, fr) => guide.contentsFor(guide.buildGuide([{ slug: "t", source: chapter(en), fr: french(fr) }], { lang }), ALL).chapters[0].whole;
    // The section's title is a word of it too.
    expect(wordCount(parseChapter(chapter(10), { slug: "t" }).chapter)).toBe(11);
    expect(wholeIn("en", WHOLE_WORDS - 1, 5)).toBe(true);
    expect(wholeIn("en", WHOLE_WORDS, 5)).toBe(false);
    // French runs longer: it still opens as its English does.
    expect(wholeIn("fr", WHOLE_WORDS - 1, WHOLE_WORDS * 2)).toBe(true);
    expect(wholeIn("fr", WHOLE_WORDS, 5)).toBe(false);
    // Tables, steps and notes are words as well.
    expect(wordCount(parsed())).toBeGreaterThan(60);
  });

  it("contents lists only what the reader may read", () => {
    expect(guide.contentsFor(g(), CLERK).chapters[0].sections).toEqual([
      { id: "finance-journals", title: "Journals", screen: "/accounting/journals", tasks: [{ id: "finance-post-entry", title: "Post an Entry" }] },
    ]);
    expect(guide.contentsFor(g(), NOBODY).chapters).toEqual([]);
  });

  it("chapterFor is null for a reader with nothing in it, and for an unknown slug", () => {
    expect(guide.chapterFor(g(), "finance", NOBODY)).toBeNull();
    expect(guide.chapterFor(g(), "nope", ALL)).toBeNull();
    expect(guide.chapterFor(g(), "finance", ALL)).not.toHaveProperty("shots");
  });

  it("serves a picture only when a kept part shows it, on that device", () => {
    expect(guide.pictureAllowed(g(), "finance", "finance-journals-post.desktop.webp", CLERK)).toBe(true);
    expect(guide.pictureAllowed(g(), "finance", "finance-journals-post.phone.webp", CLERK)).toBe(false);
    expect(guide.pictureAllowed(g(), "finance", "finance-journals-post.desktop.webp", VIEWER)).toBe(false);
    expect(guide.pictureAllowed(g(), "finance", "../../etc/passwd", ALL)).toBe(false);
  });

  it("forScreen finds the section for the screen in view, and for a record under it", () => {
    const here = guide.forScreen(g(), "/accounting/journals", CLERK);
    expect(here.sections.map((s) => s.id)).toEqual(["finance-journals"]);
    expect(here.sections[0].steps.items.map((s) => s.n)).toEqual([1, 2, 3]);
    expect(guide.forScreen(g(), "/accounting/journals/8f2c", CLERK).sections.map((s) => s.id)).toEqual(["finance-journals"]);
    expect(guide.forScreen(g(), "/accounting/journals", NOBODY).sections).toEqual([]);
    expect(guide.forScreen(g(), "/fleet", ALL).sections).toEqual([]);
  });
});

describe("For This Screen follows the tab in view, on the committed guide", () => {
  const { guide: shipped } = require("../../src/modules/help/help.service").load();
  const everything = { canOpen: () => true, canDo: () => true };
  const at = (route) => guide.forScreen(shipped, route, everything).sections.map((s) => s.id);

  it("Employees: Contracts has its own section, Staff the general ones", () => {
    expect(at("/hr/employees?view=contracts")).toEqual(["people-contracts"]);
    expect(at("/hr/employees")).toEqual(["people-employees", "people-papers"]);
    // A person's own tab is no section of the guide.
    expect(at("/hr/employees?tab=Pay")).toEqual(["people-employees", "people-papers"]);
  });

  it("Recruitment: Candidates and Talent Pool have theirs, Board the general one", () => {
    expect(at("/hr/recruitment?view=list")).toEqual(["hiring-candidates"]);
    expect(at("/hr/recruitment?view=pool")).toEqual(["hiring-pool"]);
    expect(at("/hr/recruitment")).toEqual(["hiring-recruitment"]);
    expect(at("/hr/recruitment?view=board")).toEqual(["hiring-recruitment"]);
  });

  it("Training: each tab has its own, and a session's page the general one", () => {
    expect(at("/hr/training?view=procedures")).toEqual(["hiring-procedures"]);
    expect(at("/hr/training?view=onboarding")).toEqual(["hiring-onboarding"]);
    expect(at("/hr/training?view=rules")).toEqual(["time-rules"]);
    expect(at("/hr/training")).toEqual(["hiring-trainings"]);
    expect(at("/hr/training/sessions/8f2c")).toEqual(["hiring-trainings"]);
  });

  it("Appraisals: Succession Plans has its own, Appraisals the general ones", () => {
    expect(at("/hr/appraisals?view=succession")).toEqual(["hiring-succession"]);
    expect(at("/hr/appraisals")).toEqual(["hr-appraisals", "hr-appraisal-templates"]);
  });

  it("puts a sub-tab's section before its tab's", () => {
    expect(at("/workspace/my-hr?tab=leave&view=requests")).toEqual(["ws-my-hr-leave-requests", "ws-my-hr-leave"]);
    expect(at("/workspace/my-hr?tab=leave")).toEqual(["ws-my-hr-leave"]);
  });
});

describe("passages", () => {
  it("cuts each title, paragraph, row, caption, marker and step, with what it needs", () => {
    const ps = passagesOf(parsed());
    const step3 = ps.find((p) => p.kind === "step" && p.text.startsWith("To validate"));
    expect(step3).toMatchObject({ section: "finance-journals", task: "finance-post-entry", screen: "/accounting/journals" });
    expect(step3.needs).toEqual([[[{ module: "MOD-55", action: "create" }]], [[{ module: "MOD-55", action: "approve" }]]]);
    const step4 = ps.find((p) => p.kind === "step" && p.text === "Press Save.");
    expect(step4.step.o).toBe(4);
    expect(guide.stepNumber(step4.step.before, CLERK)).toBe(3);
    expect(guide.stepNumber(step4.step.before, ALL)).toBe(4);
    expect(ps.filter((p) => p.kind === "mark").map((p) => p.text)).toEqual(["The day the entry belongs to", "One line per account"]);
    expect(ps.filter((p) => p.whole).map((p) => p.task || p.section)).toEqual(["finance-journals", "finance-post-entry", "finance-invoices"]);
  });
});

describe("the words engine", () => {
  const g = () => guide.buildGuide([{ slug: "finance", source: CHAPTER }]);

  it("stems with Porter", () => {
    expect(["posting", "posted", "posts"].map(stem)).toEqual(["post", "post", "post"]);
    expect(stem("relational")).toBe("relat");
    expect(terms("How do I post an entry?")).toEqual(["post", "entri"]);
  });

  it("knows a slip", () => {
    expect(oneSlip("journal", "jurnal")).toBe(true);
    expect(oneSlip("journal", "journla")).toBe(true);
    expect(oneSlip("journal", "jornla")).toBe(false);
  });

  it("finds a task by its words, with the reader's own step", () => {
    const r = guide.searchFor(g(), "save", CLERK);
    expect(r.results[0]).toMatchObject({ kind: "task", id: "finance-post-entry", step: 3, text: "Press Save." });
    expect(guide.searchFor(g(), "save", ALL).results[0].step).toBe(4);
  });

  it("never returns what the reader may not receive", () => {
    expect(guide.searchFor(g(), "validate", CLERK).results).toEqual([]);
    expect(guide.searchFor(g(), "validate", ALL).results.length).toBeGreaterThan(0);
    expect(guide.searchFor(g(), "bills clients", CLERK).results).toEqual([]);
  });

  it("finds a word one slip away, a prefix while typing, and a synonym in French", () => {
    expect(guide.searchFor(g(), "jurnals", ALL).results[0].id).toBe("finance-journals");
    expect(guide.searchFor(g(), "post ent", ALL, { prefix: true }).results[0].id).toBe("finance-post-entry");
    // "écritures" is the journal's word in the one synonym list.
    expect(guide.searchFor(g(), "comment voir les écritures", ALL).results[0].id).toBe("finance-journals");
    // "facture" is the invoice's.
    expect(guide.searchFor(g(), "facture", ALL).results[0].id).toBe("finance-invoices");
  });

  it("answers nothing under two letters or with only little words", () => {
    expect(guide.searchFor(g(), "a", ALL).results).toEqual([]);
    expect(guide.searchFor(g(), "how do I", ALL).results).toEqual([]);
  });

  it("pages", () => {
    const one = guide.searchFor(g(), "entry journals", ALL, { limit: 1 });
    expect(one.results).toHaveLength(1);
    expect(one.total).toBeGreaterThan(1);
    const two = guide.searchFor(g(), "entry journals", ALL, { limit: 1, offset: 1 });
    expect(two.results[0].id).not.toBe(one.results[0].id);
  });
});
