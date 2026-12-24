/**
 * Every sentence the server can say to a person, put through lib/server-words.ts
 * as it arrives: with its values filled in. One with no French is shown as it came,
 * never half of it ("Authentication requis"), and one with French is recognised
 * whatever the names in it look like ("Client The Shipping Company is on hold").
 */
import { createRequire } from "node:module";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import i18n from "./i18n";
import { serverWords } from "./server-words";

const ROOT = path.resolve(process.cwd(), "..");
const load = createRequire(path.join(ROOT, "package.json"));
type Sentence = { file: string; text: string };

/** The names, amounts and dates that go into a sentence, as they really look. */
const VALUES = [
  ["CL-001", "3", "Douala"],
  ["The Shipping Company", "12/03/2026", "1,250,000 XAF"],
  ["Société de transport du golfe", "15", "Port Authority of Douala"],
];
/** Gaps the server fills with a number: a count, a limit written in capitals, the days left. */
const IS_NUMBER = /^(n|count|total|days|du|left|hours|minutes|pct|percent|limitMb)\d*$|^[A-Z][A-Z_]+$/;
const filled = (text: string, values: string[]) => {
  let at = 0;
  return text.replace(/\{\{(\w+)\}\}/g, (_, gap: string) => (IS_NUMBER.test(gap) ? "3" : values[at++ % values.length]));
};

describe("what the server can say, in French", () => {
  let translated: string[] = [];
  let left: string[] = [];

  beforeAll(() => {
    const { scanServer, serverSentences } = load("./scripts/french/server.js");
    const { frenchOf, readDictionary } = load("./scripts/french/dictionary.js");
    const sentences: Sentence[] = serverSentences({ root: ROOT });
    left = [...new Set((scanServer({ root: ROOT, french: frenchOf(readDictionary()), sentences }) as Sentence[]).map((s) => s.text))];
    const none = new Set(left);
    translated = [...new Set(sentences.map((s) => s.text))].filter((t) => !none.has(t));
    void i18n.changeLanguage("fr");
  }, 60_000);
  afterAll(() => void i18n.changeLanguage("en"));

  it("shows one that has no French as it came, never half of it", () => {
    const mixed = left.flatMap((text) => VALUES.map((v) => filled(text, v))).filter((english) => serverWords(english) !== english);
    expect(mixed).toEqual([]);
  });

  it("recognises one that has, whatever the names in it are", () => {
    expect(translated.length).toBeGreaterThan(400);
    const lost = translated.filter((t) => t.includes("{{")).flatMap((text) => VALUES.map((v) => filled(text, v))).filter((english) => serverWords(english) === english);
    expect(lost).toEqual([]);
  });
});
