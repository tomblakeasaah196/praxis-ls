import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { fold, fuzzyMatches, similarity, FUZZY_THRESHOLD } from "./fuzzy-match";

/**
 * The console's forgiving search is a COPY of packages/shared/text/fuzzy-match.js
 * (the console does not build against @praxis/shared). Held to the original
 * here, so Help Videos finds a video with the same words as the app's Help Center.
 */
const require = createRequire(import.meta.url);
const shared = require("../../../packages/shared/text/fuzzy-match.js") as {
  fuzzyMatches: (q: string, t: Array<string | null | undefined>) => boolean;
  similarity: (a: string, b: string) => number;
  FUZZY_THRESHOLD: number;
};
const search = require("../../../packages/shared/schemas/search.js") as { fold: (s: string) => string; FOLD_FROM: string };

const TEXTS = [
  "Monitor",
  "Control Tower",
  "Support & Feedback",
  "Getting Started",
  "Premiers pas",
  "Se connecter en toute sécurité",
  "Trésorerie, devises et taxes",
  "Vos clients et vos fournisseurs",
  "Customer Accounts",
  "Paramètres et administration",
];
const QUERIES = ["", "mon", "control towr", "suport", "premeirs", "securite", "tresorerie", "custmer", "custmo", "cxstmo", "feedback monitor", "ibx", "warehuose", "paramtres", "l'équipe"];

describe("the console's forgiving search is the app's", () => {
  it("folds as ⌘K folds", () => {
    for (const t of [...TEXTS, search.FOLD_FROM, "L’Équipe  d'été"]) expect(fold(t)).toBe(search.fold(t));
  });

  it("measures likeness and draws the line where the original does", () => {
    expect(FUZZY_THRESHOLD).toBe(shared.FUZZY_THRESHOLD);
    for (const [a, b] of [["chat", "chat"], ["leads", "leeds"], ["clinet", "client"], ["", "x"], ["warehuose", "warehouse"]]) {
      expect(similarity(a, b)).toBe(shared.similarity(a, b));
    }
  });

  it("answers every query over every text as the original does", () => {
    for (const q of QUERIES) {
      for (const t of TEXTS) expect([q, t, fuzzyMatches(q, [t])]).toEqual([q, t, shared.fuzzyMatches(q, [t])]);
      expect(fuzzyMatches(q, TEXTS)).toBe(shared.fuzzyMatches(q, TEXTS));
    }
  });
});
