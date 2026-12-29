"use strict";
/** How a reading of a scanned page is judged, joined with a second one, and put into words. */
const words = require("../../src/services/scan-words");

/** A printed line, each word 10 pixels a letter, 40 high. */
const line = (n, text, { x = 0, y = n * 60, sure = 95, para = "1.1" } = {}) => {
  let at = x;
  return text.split(" ").map((t) => {
    const w = { text: t, x: at, y, w: t.length * 10, h: 40, sure, line: n, para };
    at += w.w + 10;
    return w;
  });
};
const said = (list) => list.map((w) => w.text).join(" ");

describe("scan-words", () => {
  it("reads the program's table, a line and a paragraph at a time", () => {
    const row = (block, par, ln, text, sure = 90) => ["5", "1", block, par, ln, "1", "10", "20", "30", "40", sure, text].join("\t");
    const list = words.parse(["level\tpage", row(1, 1, 1, "Le"), row(1, 1, 1, "tarif"), row(1, 1, 2, "extérieur"), row(1, 2, 1, "commun"), row(1, 2, 1, " ", 95), "4\t1\t1"].join("\n"));
    expect(words.textOf(list)).toBe("Le tarif\nextérieur\n\ncommun");
  });

  it("keeps the surer of two readings, word by word, and what only one saw", () => {
    const first = [...line(0, "Le tarlf commun"), ...line(1, "est publié")];
    first[1].sure = 40;
    const second = [...line(0, "Le tarif commun"), ...line(1, "est publié"), ...line(2, "au Journal officiel")];
    const out = words.join(first, second);
    expect(words.textOf(out)).toBe("Le tarif commun\nest publié\nau Journal officiel");
    expect(out.some(words.doubtful)).toBe(false);
  });

  it("notices a figure its two readings disagree on, and not one only spaced differently", () => {
    const apart = (list) => list.filter(words.doubtful).map((w) => w.text);
    const read = (figure) => words.join(line(0, "Montant 4000 francs"), line(0, `Montant ${figure} francs`));
    expect(apart(read("1000"))).toEqual(["4000"]);
    const spaced = [...line(0, "Montant 1 000 francs")];
    const close = [...line(0, "Montant"), { ...line(0, "1000")[0], x: 80, w: 50 }, { ...line(0, "francs")[0], x: 140 }];
    expect(apart(words.join(spaced, close))).toEqual([]);
  });

  it("counts the ink of a line that was not read, whatever the second column holds", () => {
    const left = line(0, "Article premier");
    const right = line(1, "Section first", { x: 400, y: 0 });
    const all = [...left, ...right];
    const under = (list) => (x, y) => list.some((w) => x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h);
    expect(words.holes(all, under(all), 600)).toBe(0);
    const missed = line(0, "disposition", { x: 200 });
    expect(words.holes(all, under([...all, ...missed]), 600)).toBeGreaterThan(0.2);
  });

  it("tells how much of a page is doubtful by the letters of its words", () => {
    const list = line(0, "abcd efgh 1234");
    expect(words.doubt(list)).toBe(0);
    list[2].sure = 30;
    expect(words.doubt(list)).toBeCloseTo(1 / 3);
    expect(list.filter(words.doubtful)).toEqual([list[2]]);
  });

  it("compares figures with Praxis AI's, except the ones we doubted ourselves", () => {
    const ours = line(0, "taux 25 montant 145 625 969");
    expect(words.figuresDiffer("taux 25 montant 145625969", ours)).toBe(false);
    expect(words.figuresDiffer("taux 26 montant 145625969", ours)).toBe(true);
    expect(words.figuresDiffer("taux montant 145625969", ours)).toBe(true);
    ours[1].sure = 20;
    expect(words.figuresDiffer("taux montant 145625969", ours)).toBe(false);
  });

  it("puts what Praxis AI read at the places we know, without its marks for unread words", () => {
    const out = words.placed(`Le tarif ${words.UNREAD} commun\nest publié`, [...line(0, "Le tarlf commun"), ...line(1, "est publié")]);
    expect(said(out)).toBe("Le tarif commun est publié");
    expect(out.find((w) => w.text === "commun")).toMatchObject({ x: line(0, "Le tarlf commun")[2].x, line: 0 });
    expect(out.at(-1)).toMatchObject({ y: 60, line: 1 });
  });
});
