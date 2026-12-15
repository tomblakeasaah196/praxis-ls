"use strict";
/**
 * A chapter's French (doc/HELP_CENTER.md §5.4, JBS Praxis 15/12/2026): the same
 * chapter in French words, the names on the screen in English, served to a
 * French reader, held in step with its English by the engine and the gate.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const guide = require("../../packages/shared/guide");
const { parseChapter } = require("../../packages/shared/guide/parse");
const { translateChapter } = require("../../packages/shared/guide/translate");
const { check } = require("../../scripts/check-guide");
const src = require("../../scripts/guide/sources");

const EN = `---
title: Operations
area: operations
summary: Files, from opening to delivery.
---

Every file starts here.

## Files {#ops-files screen=/operations/files}

Every operations file your company handles. ![The Files list](shot:ops-files)

### Open a File {#ops-open-file needs="MOD-29 create"}

1. Open [Operations · Files](/operations/files).
2. Press **Save**.
3. See [Files](#ops-files) for the list.

> **Tip:** Press **Save** often.

[Watch: opening a file](video:ops-1@00:12)

\`\`\`shot ops-files
open: /operations/files
as: brice
marks:
  1: button "Save" | Saves the file
\`\`\`
`;

const FR = `---
title: Opérations
summary: Les dossiers, de l'ouverture à la livraison.
---

Tout dossier commence ici.

## Dossiers {#ops-files screen=/operations/files}

Tous les dossiers d'opérations de votre entreprise. ![La liste des dossiers](shot:ops-files)

### Ouvrir un dossier {#ops-open-file needs="MOD-29 create"}

1. Ouvrez [Operations · Files](/operations/files).
2. Appuyez sur **Save**.
3. Voir [Dossiers](#ops-files) pour la liste.

> **Tip:** Appuyez souvent sur **Save**.

[Voir : ouvrir un dossier](video:ops-1@00:12)

\`\`\`legend ops-files
1: Enregistre le dossier
\`\`\`
`;

const en = () => {
  const r = parseChapter(EN, { slug: "operations" });
  expect(r.problems).toEqual([]);
  return r.chapter;
};
const problemsOf = (fr) => translateChapter(en(), fr).problems.map((p) => p.msg).join("\n");

describe("a chapter's French file", () => {
  it("joins the French words to the English chapter: its area, its pictures, French captions", () => {
    const { chapter, problems } = translateChapter(en(), FR);
    expect(problems).toEqual([]);
    expect(chapter.title).toBe("Opérations");
    expect(chapter.area).toBe("operations");
    expect(chapter.lang).toBe("fr");
    expect(chapter.shots["ops-files"].open).toBe("/operations/files");
    expect(chapter.shots["ops-files"].marks[0].legend).toBe("Enregistre le dossier");
    // The English chapter is left as it was.
    expect(en().shots["ops-files"].marks[0].legend).toBe("Saves the file");
  });

  it("is refused out of step: a step dropped, a paragraph added, a link elsewhere, a grant lost", () => {
    expect(problemsOf(FR.replace("3. Voir [Dossiers](#ops-files) pour la liste.\n", ""))).toMatch(/not in step.*3 steps.*2 steps/);
    expect(problemsOf(FR.replace("Tout dossier commence ici.", "Tout dossier commence ici.\n\nEn plus."))).toMatch(/not in step/);
    expect(problemsOf(FR.replace("(#ops-files) pour", "(#ops-open-file) pour"))).toMatch(/linking to #ops-files/);
    expect(problemsOf(FR.replace(' needs="MOD-29 create"', ""))).toMatch(/task #ops-open-file needs="MOD-29 create"/);
  });

  it("keeps the names on the screen in English, every one of them", () => {
    expect(problemsOf(FR.replace("Appuyez sur **Save**.", "Appuyez sur **Enregistrer**."))).toMatch(/\*\*Enregistrer\*\* is not a bold name/);
    expect(problemsOf(FR.replace("Appuyez souvent sur **Save**.", "Appuyez souvent sur Enregistrer.").replace("Appuyez sur **Save**.", "Appuyez sur Enregistrer."))).toMatch(
      /names \*\*Save\*\* and the French does not/,
    );
  });

  it("gives every picture's captions in French, and specifies no picture of its own", () => {
    expect(problemsOf(FR.replace(/```legend[\s\S]*```\n/, ""))).toMatch(/no ```legend ops-files/);
    expect(problemsOf(FR.replace("1: Enregistre le dossier", "1: Enregistre\n2: De trop"))).toMatch(/captions 1, 2; the picture's marks are 1/);
    expect(problemsOf(`${FR}\n\`\`\`shot ops-other\nopen: /operations/files\n\`\`\`\n`)).toMatch(/specifies no picture/);
    expect(problemsOf(FR.replace("summary:", "area: finance\nsummary:"))).toMatch(/area is the English chapter's/);
  });

  it("does not let an English chapter carry a legend", () => {
    const r = parseChapter(`${EN}\n\`\`\`legend ops-files\n1: x\n\`\`\`\n`, { slug: "operations" });
    expect(r.problems.map((p) => p.msg).join()).toMatch(/belongs in a chapter's French file/);
  });
});

describe("the French guide", () => {
  const files = (fr) => [{ slug: "operations", source: EN, ...(fr === undefined ? {} : { fr }) }];
  const reader = { canOpen: () => true, canDo: () => true, canSeeVideo: () => true };

  it("serves the French chapter to a French reader and the English to everyone else", () => {
    const fr = guide.buildGuide(files(FR), { lang: "fr" });
    const enGuide = guide.buildGuide(files(FR));
    expect(guide.chapterFor(fr, "operations", reader).title).toBe("Opérations");
    expect(guide.chapterFor(fr, "operations", reader).lang).toBe("fr");
    expect(guide.chapterFor(enGuide, "operations", reader).title).toBe("Operations");
    expect(guide.chapterFor(enGuide, "operations", reader).lang).toBe("en");
    expect(guide.contentsFor(fr, reader).chapters[0].sections[0].title).toBe("Dossiers");
  });

  it("falls back to the English chapter when its French is missing or out of step", () => {
    expect(guide.chapterFor(guide.buildGuide(files(), { lang: "fr" }), "operations", reader).title).toBe("Operations");
    const broken = guide.buildGuide(files(FR.replace("2. Appuyez sur **Save**.\n", "")), { lang: "fr" });
    expect(guide.chapterFor(broken, "operations", reader).title).toBe("Operations");
    expect(broken.problems.some((p) => p.chapter === "operations.fr")).toBe(true);
  });

  it("finds French words, stemmed as French, and keeps the passages' keys", () => {
    const fr = guide.buildGuide(files(FR), { lang: "fr" });
    const hit = guide.searchFor(fr, "ouvrir dossier", reader).results[0];
    expect(hit.id).toBe("ops-open-file");
    expect(hit.title).toBe("Ouvrir un dossier");
    // A meaning hit is keyed on the English passages: the same keys find the French.
    expect(fr.passages.map((p) => p.key)).toEqual(guide.buildGuide(files(FR)).passages.map((p) => p.key));
  });
});

describe("check:guide, rule 10", () => {
  let dir;
  const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  const run = (change = { changed: [], messages: "" }) => check({ dir, change, cast: new Set(["brice"]) });
  const msgs = (r) => r.problems.map((p) => `${p.file} ${p.msg}`).join("\n");

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "guide-french-"));
    fs.mkdirSync(path.join(dir, "videos"));
    fs.writeFileSync(path.join(dir, "videos", "ops-1.json"), JSON.stringify({ duration: 60 }));
    write("operations.md", EN);
    write("operations.fr.md", FR);
    const { chapter } = parseChapter(EN, { slug: "operations" });
    const shots = {};
    for (const spec of Object.values(chapter.shots)) {
      fs.mkdirSync(src.imgDir("operations", dir), { recursive: true });
      for (const d of src.devicesOf(spec)) fs.writeFileSync(src.pictureFile("operations", spec.id, d, dir), "webp");
      shots[spec.id] = { spec: src.hashSpec(spec), source: src.hashSources(src.pictureSources(spec)), devices: src.devicesOf(spec) };
    }
    src.writeShots("operations", shots, dir);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("passes a French file in step, and counts it apart from the chapters", () => {
    const r = run();
    expect(r.problems).toEqual([]);
    expect(r.chapters).toBe(1);
    expect(r.french).toBe(1);
  });

  it("names a French file out of step, with no English, or with a dash", () => {
    write("operations.fr.md", FR.replace("Tout dossier commence ici.", "Tout dossier commence ici — vraiment."));
    write("finance.fr.md", FR);
    const m = msgs(run());
    expect(m).toMatch(/operations\.fr\.md an em or en dash/);
    expect(m).toMatch(/finance\.fr\.md a French file with no English chapter/);
    write("operations.fr.md", FR.replace("2. Appuyez sur **Save**.\n", ""));
    expect(msgs(run())).toMatch(/operations\.fr\.md not in step/);
  });

  it("ON A CHANGE: an English chapter does not move without its French", () => {
    const changed = (files, messages = "") => msgs(run({ changed: files.map((f) => path.relative(src.ROOT, path.join(dir, f)).split(path.sep).join("/")), messages }));
    expect(changed(["operations.md"])).toMatch(/changes .*operations\.md and not its French/);
    expect(changed(["operations.md", "operations.fr.md"])).toBe("");
    expect(changed(["operations.md"], "French-unchanged: a typo in the English only")).toBe("");
  });
});
