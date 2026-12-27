/**
 * Every sentence the server can say to a person, put through lib/server-words.ts
 * as it arrives: with its values filled in. One with no French is shown as it came,
 * never half of it ("Authentication requis"), and one with French is recognised
 * whatever the names in it look like ("Client The Shipping Company is on hold").
 *
 * scripts/french/server.js tells the two apart with rules of its own. They must
 * agree with the ones the screens use, or the check passes a sentence that a
 * French reader still meets in English.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "./i18n";
import { fr } from "./i18n-dict";
import { serverWords } from "./server-words";

vi.mock("./i18n-dict", async (original) => (await import("@/test/lean-dictionary")).lean(await original()));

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
/** Gaps of the dictionary that only take the app's own words, or anything at all. */
const OURS: Record<string, string> = {
  record: "Invoice FA-2026-0012, Acme",
  event: "Role changed",
  field: "Legal name",
  list: "Legal Name, NIU and 2 more",
  fields: "Commodity, Our own field and 2 more",
  charges: "Commodity, Our own charge and Handling",
  paper: "Driving licence 1234 · Paul Ndongo",
  holder: "the CEO / Executive",
  typed: "The price is wrong. Ask Paul.",
  task: "Price SQ-0042 for Acme",
  elapsed: "2d 3h",
  onday: "Tue 1 Dec, 14:00",
  amount: "250,000 XAF",
  problem: "Unverified bank account",
  problems: "Missing Taxpayer Card, Unverified bank account",
  differences: '"Storage" states no price; "Handling" is billed for 42, and 40 were quoted',
  cells: "BANK, MOBILE_MONEY",
  module: "Billing: Invoices",
  doc_type: "FINAL_INVOICE",
  missing: "role and scope",
  held: "3 people, 1 department under it",
};
const filled = (text: string, values: string[], ours: Record<string, string> = {}) => {
  let at = 0;
  return text.replace(/\{\{(\w+)\}\}/g, (_, gap: string) => ours[gap.replace(/\d+$/, "")] ?? (IS_NUMBER.test(gap) ? "3" : values[at++ % values.length]));
};

describe("what the server can say, in French", () => {
  /** The dictionary's entries that say one of them. */
  let translated: string[] = [];
  let whole: string[] = [];
  let left: string[] = [];

  beforeAll(() => {
    const { readerOf, serverSentences } = load("./scripts/french/server.js");
    const { frenchOf, readDictionary } = load("./scripts/french/dictionary.js");
    const find: (text: string) => string[] | null = readerOf(frenchOf(readDictionary()));
    const said = [...new Set((serverSentences({ root: ROOT }) as Sentence[]).map((s) => s.text))];
    left = said.filter((text) => !find(text));
    translated = [...new Set(said.flatMap((text) => find(text) ?? []))];
    whole = said.filter((text) => !text.includes("{{") && find(text));
    void i18n.changeLanguage("fr");
  }, 60_000);
  afterAll(() => void i18n.changeLanguage("en"));

  it("shows one that has no French as it came, never half of it", () => {
    const mixed = left.flatMap((text) => VALUES.map((v) => filled(text, v))).filter((english) => serverWords(english) !== english);
    expect(mixed).toEqual([]);
  });

  it("says in French every one the check takes for translated", () => {
    expect(whole.length).toBeGreaterThan(400);
    const same = new Set(Object.values(fr.strings) as string[]);
    expect(whole.filter((text) => serverWords(text) === text && !same.has(text))).toEqual([]);
  });

  it("recognises one that has, whatever the names in it are", () => {
    expect(translated.length).toBeGreaterThan(400);
    const lost = translated.filter((t) => t.includes("{{")).flatMap((text) => VALUES.map((v) => filled(text, v, OURS))).filter((english) => serverWords(english) === english);
    expect(lost).toEqual([]);
  });
});
