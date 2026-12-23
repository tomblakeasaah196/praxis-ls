"use strict";
/**
 * The year in two digits, joined to the code (launch review, NUM-01): a client
 * code may read SLAS-CL26-001, restarting every year. A scheme that says
 * nothing about the year prints exactly what it printed before.
 */
const { numbering: shared } = require("@praxis/shared");
const numbering = require("../../src/services/documents/numbering.service");
const { printAlike } = require("../../src/modules/security/numbering_setting/numbering_setting.service");

const CLIENT = { prefix: "SLAS", code: "CL", padding: 3, reset: "yearly", separator: "-", year_digits: 2, year_joined: true };

describe("how a number reads", () => {
  it("CL26-001 is the first of 2026 and CL27-001 the first of 2027", () => {
    expect(shared.formatNumber(CLIENT, { year: 2026, seq: 1 })).toBe("SLAS-CL26-001");
    expect(shared.formatNumber(CLIENT, { year: 2027, seq: 1 })).toBe("SLAS-CL27-001");
  });

  it.each([
    [{}, "SLAS-CL-2026-001"],
    [{ year_digits: 4, year_joined: false }, "SLAS-CL-2026-001"],
    [{ year_digits: 2 }, "SLAS-CL-26-001"],
    [{ year_joined: true }, "SLAS-CL2026-001"],
    [{ year_digits: 2, year_joined: true, separator: "/" }, "SLAS/CL26/001"],
    [{ year_digits: 2, year_joined: true, separator: "" }, "SLASCL26001"],
    [{ year_digits: 2, year_joined: true, code: "" }, "SLAS-26-001"],
    [{ year_digits: 2, year_joined: true, reset: "never" }, "SLAS-CL-001"],
  ])("%j prints %s", (over, expected) => {
    const base = { prefix: "SLAS", code: "CL", padding: 3, reset: "yearly", separator: "-" };
    expect(shared.formatNumber({ ...base, ...over }, { year: 2026, seq: 1 })).toBe(expected);
  });

  it("the turn of a century still prints two digits", () => {
    expect(shared.yearPart({ year_digits: 2 }, 2105)).toBe("05");
  });
});

describe("every format that exists today prints what it printed", () => {
  // Each series the product numbers, under its default scheme and under the
  // shapes a tenant could have stored before this change.
  const stored = [null, { padding: 5 }, { code: "ZZ", separator: "/" }, { reset: "never" }, { prefix: "INV", code: "" }];
  const before = (cfg, { year, seq }) => {
    const c = { prefix: "DOC", padding: 4, reset: "yearly", separator: "-", ...cfg };
    return [c.prefix, c.code, c.reset === "yearly" && year ? String(year) : "", String(seq).padStart(Number(c.padding), "0")]
      .filter(Boolean).join(c.separator);
  };
  it.each(Object.keys(numbering.MODULE_TOKENS))("%s", (key) => {
    for (const s of stored) {
      const cfg = { prefix: "SLAS", ...numbering.tenantScheme(key, s) };
      expect(numbering.formatNumber(cfg, { year: 2026, seq: 42 })).toBe(before(cfg, { year: 2026, seq: 42 }));
    }
  });
});

describe("what may be saved", () => {
  const ok = (s) => shared.scheme.safeParse(s).success;
  it("four or two digits, joined or not", () => {
    expect(ok({ year_digits: 2, year_joined: true })).toBe(true);
    expect(ok({ year_digits: 4, year_joined: false })).toBe(true);
  });
  it("nothing else", () => {
    for (const bad of [{ year_digits: 3 }, { year_digits: "2" }, { year_joined: "yes" }]) expect(ok(bad)).toBe(false);
  });
  it("is kept when it is read back", () => {
    expect(numbering.foldStored("MOD-03", { code: "CL", year_digits: 2, year_joined: true }))
      .toEqual({ code: "CL", year_digits: 2, year_joined: true });
  });
});

describe("two series never print the same number (DN-08)", () => {
  const s = (over) => ({ code: "CL", reset: "yearly", year_digits: 4, year_joined: false, ...over });
  it("a joined year does not read like another series' code", () => {
    const joined = s({ year_digits: 2, year_joined: true });
    expect(printAlike(joined, s({ code: "CL26" }))).toBe(true);
    expect(printAlike(s({ code: "cl26" }), joined)).toBe(true);
    expect(printAlike(joined, s({ code: "CL2026" }))).toBe(false);
    expect(printAlike(s({ year_joined: true }), s({ code: "CL2026" }))).toBe(true);
  });
  it("codes that merely start alike are free", () => {
    expect(printAlike(s({ year_digits: 2, year_joined: true }), s({ code: "CLX" }))).toBe(false);
    expect(printAlike(s({ year_joined: false }), s({ code: "CL26" }))).toBe(false);
    expect(printAlike(s({ reset: "never", year_digits: 2, year_joined: true }), s({ code: "CL26" }))).toBe(false);
  });
});
