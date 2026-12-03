import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { PIN_LENGTH, pinDigits, weakPinReason } from "./quick-pin";

/**
 * The console's PIN rule is a COPY of packages/shared/rules/quick-pin.js, the
 * rule the API refuses a PIN with (the console does not build against
 * @praxis/shared). Held to the original here for every possible PIN, so the
 * screen and the server can never disagree about one.
 */
const require = createRequire(import.meta.url);
const shared = require("../../../packages/shared/rules/quick-pin.js") as {
  PIN_LENGTH: number;
  weakPinReason: (pin: unknown) => string | null;
};

describe("the console's Quick PIN rule is the API's", () => {
  it("has the same length", () => {
    expect(PIN_LENGTH).toBe(shared.PIN_LENGTH);
    expect(PIN_LENGTH).toBe(4);
  });

  it("gives the same answer for all 10,000 PINs", () => {
    const differ: string[] = [];
    for (let n = 0; n < 10_000; n += 1) {
      const pin = String(n).padStart(4, "0");
      if (weakPinReason(pin) !== shared.weakPinReason(pin)) differ.push(pin);
    }
    expect(differ).toEqual([]);
  });

  it("gives the same answer for what is not a PIN at all", () => {
    for (const v of ["", "123", "12345", "12a4", " 1234", null, undefined]) {
      expect(weakPinReason(v)).toBe(shared.weakPinReason(v));
    }
  });

  it("refuses the PINs people reach for first", () => {
    for (const pin of ["1234", "0000", "1212", "1122", "9876", "2000"]) {
      expect(weakPinReason(pin)).toMatch(/Pick something less guessable/);
    }
    expect(weakPinReason("4826")).toBeNull();
  });
});

describe("a PIN box keeps only digits", () => {
  it("drops everything else and stops at four", () => {
    expect(pinDigits("4a8-2 6")).toBe("4826");
    expect(pinDigits("482619")).toBe("4826");
    expect(pinDigits("abc")).toBe("");
  });
});
