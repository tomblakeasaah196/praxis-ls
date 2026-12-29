"use strict";
/** Tenant numbering (BUILD_CONVENTIONS §3/§6): pure format + allocation + scheme. */
const {
  formatNumber,
  allocate,
  schemeFor,
} = require("../../src/services/documents/numbering.service");

describe("formatNumber", () => {
  it("prefix-code-year-padded", () => {
    expect(
      formatNumber(
        { prefix: "SMLS", code: "INV", padding: 4 },
        { year: 2026, seq: 7 },
      ),
    ).toBe("SMLS-INV-2026-0007");
  });
  it("reset=never drops the year segment", () => {
    expect(
      formatNumber(
        { prefix: "DOC", reset: "never", padding: 4 },
        { year: 0, seq: 42 },
      ),
    ).toBe("DOC-0042");
  });
  it("honours a tenant separator + padding", () => {
    expect(
      formatNumber(
        { prefix: "P", code: "JE", separator: "/", padding: 6 },
        { year: 2026, seq: 3 },
      ),
    ).toBe("P/JE/2026/000003");
  });
});

describe("schemeFor", () => {
  /**
   * `code` used to be the raw module number ("51"), so a document read
   * `DOC-51-2026-0001`. It now defaults to a readable token from MODULE_TOKENS
   * ("INV"), which is the shape this file's own formatNumber cases have always
   * assumed — the difference is that a tenant no longer has to configure it by
   * hand to get it. Unmapped modules still fall back to the number, so the old
   * guarantee holds where there's nothing better to use.
   */
  it("merges tenant override over defaults; code defaults to the module token", async () => {
    const c = {
      query: async () => ({
        rows: [{ value: { padding: 5 } }],
      }),
    };
    const cfg = await schemeFor(c, "MOD-51");
    expect(cfg.prefix).toBe("DOC");
    expect(cfg.padding).toBe(5);
    expect(cfg.code).toBe("INV");
  });
  it("falls back to defaults when no setting row", async () => {
    const c = { query: async () => ({ rows: [] }) };
    const cfg = await schemeFor(c, "MOD-55");
    expect(cfg.prefix).toBe("DOC");
    expect(cfg.code).toBe("JE");
  });
  it("uses the raw module number for an unmapped module", async () => {
    const c = { query: async () => ({ rows: [] }) };
    const cfg = await schemeFor(c, "MOD-99");
    expect(cfg.code).toBe("99");
  });

  /**
   * 10720 — the procurement numbering fixes (analysis doc §6.2): a purchase
   * request is MOD-62 and must read PR, not fall back to the numeric code;
   * financial statements (MOD-59) keep their own token so the two never share;
   * a goods-received note allocates under MOD-33 (GRN) so it never shares the
   * SIN counter with supplier invoices (MOD-61).
   */
  it("purchase requests number as PR (MOD-62, not the old MOD-59 mapping)", async () => {
    const c = { query: async () => ({ rows: [] }) };
    const cfg = await schemeFor(c, "MOD-62");
    expect(cfg.code).toBe("PR");
  });
  it("financial statements and purchase requests have distinct tokens", async () => {
    const c = { query: async () => ({ rows: [] }) };
    expect((await schemeFor(c, "MOD-59")).code).toBe("FS");
    expect((await schemeFor(c, "MOD-62")).code).toBe("PR");
  });
  it("goods received (MOD-33) and supplier invoice (MOD-61) never share a token", async () => {
    const c = { query: async () => ({ rows: [] }) };
    expect((await schemeFor(c, "MOD-33")).code).toBe("GRN");
    expect((await schemeFor(c, "MOD-61")).code).toBe("SIN");
    expect((await schemeFor(c, "MOD-33")).code).not.toBe((await schemeFor(c, "MOD-61")).code);
  });

  it("has useful defaults for entity, client and supplier document numbers", async () => {
    const c = { query: async () => ({ rows: [] }) };
    // Distinct codes since D4: behind one company prefix, three families
    // reading "DOC" printed the same number from three counters.
    expect(await schemeFor(c, "MOD-01-DOC")).toMatchObject({
      prefix: "ENT",
      code: "EDOC",
    });
    expect(await schemeFor(c, "MOD-03-DOC")).toMatchObject({
      prefix: "CLI",
      code: "CDOC",
    });
    expect(await schemeFor(c, "MOD-04-DOC")).toMatchObject({
      prefix: "SUP",
      code: "SDOC",
    });
  });

  /**
   * The entity's doc_prefix was captured on the corporate-entity form and never
   * read, so every document came out with the generic "DOC" (fixed 2026-08-01).
   * Since D4 (15/12/2026) the entity prefix ALWAYS leads; the tenant setting
   * decides code, padding, reset and separator.
   */
  it("takes the prefix from the entity when one is given", async () => {
    const c = {
      query: async (sql) => {
        if (/FROM corporate_entity/.test(sql))
          return { rows: [{ doc_prefix: "SLAS" }] };
        return { rows: [] };
      },
    };
    const cfg = await schemeFor(c, "MOD-29", "entity-1");
    expect(cfg.prefix).toBe("SLAS");
    expect(cfg.code).toBe("OPS");
  });
  it("a stored tenant prefix no longer replaces the entity's (D4, DN-02)", async () => {
    const c = {
      query: async (sql) => {
        if (/FROM corporate_entity/.test(sql))
          return { rows: [{ doc_prefix: "SLAS" }] };
        return { rows: [{ value: { prefix: "OVERRIDE" } }] };
      },
    };
    const cfg = await schemeFor(c, "MOD-29", "entity-1");
    expect(cfg.prefix).toBe("SLAS");
    // The company's prefix stands where the stored one stood (E2E-24): one prefix, never two.
    expect(cfg.code).toBe("OPS");
  });
  it("survives an entity lookup failure rather than breaking allocation", async () => {
    const c = {
      query: async (sql) => {
        if (/FROM corporate_entity/.test(sql))
          throw new Error("relation does not exist");
        return { rows: [] };
      },
    };
    const cfg = await schemeFor(c, "MOD-29", "entity-1");
    expect(cfg.prefix).toBe("DOC");
  });
});

describe("a series nobody configured", () => {
  const none = { query: async () => ({ rows: [] }) };
  it("starts a deposit invoice at three digits, and every other at four", async () => {
    const at = { year: 2026, seq: 1 };
    expect(formatNumber({ ...(await schemeFor(none, "MOD-50-DI")), prefix: "SMLS" }, at)).toBe("SMLS-DI-2026-001");
    expect(formatNumber({ ...(await schemeFor(none, "MOD-51")), prefix: "SMLS" }, at)).toBe("SMLS-INV-2026-0001");
  });

  it("keeps the digits a company chose", async () => {
    const chosen = { query: async () => ({ rows: [{ value: { padding: 5 } }] }) };
    expect((await schemeFor(chosen, "MOD-50-DI")).padding).toBe(5);
  });
});

describe("allocate", () => {
  it("atomically increments and formats using the scheme", async () => {
    const calls = [];
    const c = {
      query: async (sql, _) => {
        calls.push(sql);
        if (/FROM corporate_entity/.test(sql))
          return { rows: [{ doc_prefix: "SMLS" }] };
        if (/FROM setting/.test(sql))
          return { rows: [{ value: { code: "INV" } }] };
        if (/INSERT INTO doc_sequence/.test(sql))
          return { rows: [{ seq: 12 }] };
        return { rows: [] };
      },
    };
    const r = await allocate(c, {
      moduleKey: "MOD-51",
      entityId: "e1",
      date: "2026-02-05",
    });
    expect(r.seq).toBe(12);
    expect(r.year).toBe(2026);
    expect(r.number).toBe("SMLS-INV-2026-0012");
    expect(calls.some((s) => /ON CONFLICT/.test(s))).toBe(true);
  });
  it("requires an entity", async () => {
    const c = { query: async () => ({ rows: [] }) };
    await expect(
      allocate(c, { moduleKey: "MOD-51", date: "2026-02-05" }),
    ).rejects.toThrow(/entity/i);
  });
});

describe("allocatePartyDocument", () => {
  it("allocates a client document without a corporate-entity link", async () => {
    const {
      allocatePartyDocument,
    } = require("../../src/services/documents/numbering.service");
    const calls = [];
    const c = {
      query: async (sql) => {
        calls.push(sql);
        if (/FROM setting/.test(sql)) return { rows: [] };
        if (/INSERT INTO party_document_sequence/.test(sql))
          return { rows: [{ seq: 3 }] };
        return { rows: [] };
      },
    };
    const r = await allocatePartyDocument(c, {
      moduleKey: "MOD-03-DOC",
      partyKind: "client",
      date: "2026-08-13",
    });
    expect(r.number).toBe("CLI-CDOC-2026-0003");
    expect(
      calls.some((sql) => /ON CONFLICT \(party_kind, year\)/.test(sql)),
    ).toBe(true);
  });

  it("rejects an unsupported party kind", async () => {
    const {
      allocatePartyDocument,
    } = require("../../src/services/documents/numbering.service");
    await expect(
      allocatePartyDocument(
        { query: async () => ({ rows: [] }) },
        {
          moduleKey: "MOD-03-DOC",
          partyKind: "entity",
          date: "2026-08-13",
        },
      ),
    ).rejects.toThrow(/client or supplier/i);
  });
});

/* ── Settings & Admin audit, 15/12/2026 (D4, DN-01, DN-02, DN-03, DN-06, DN-07) ── */

const {
  foldStored,
  MODULE_TOKENS,
} = require("../../src/services/documents/numbering.service");

/** A client with one or more entities and a stored scheme per module. */
function db({ entities = {}, settings = {}, seq = 1, tz = null } = {}) {
  const calls = [];
  return {
    calls,
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (/FROM corporate_entity/.test(sql)) {
        const e = entities[params[0]];
        return { rows: e ? [e] : [] };
      }
      if (/FROM setting/.test(sql)) {
        if (params[0] === "hr" && params[1] === "timezone") return { rows: tz ? [{ value: tz }] : [] };
        const key = params[1] !== undefined ? params[1] : params[0];
        return { rows: settings[key] ? [{ value: settings[key] }] : [] };
      }
      if (/INSERT INTO doc_sequence/.test(sql)) return { rows: [{ seq }] };
      return { rows: [] };
    },
  };
}

describe("D4: the company's Document Prefix always leads", () => {
  it("DN-01: a padding-only save cannot double the code (INV-INV-2026-00044)", async () => {
    // What the screen stored on TEST: the Code dropped because it was empty.
    const c = db({
      entities: { e1: { doc_prefix: "SLAS" } },
      settings: { "MOD-51": { prefix: "INV", padding: 5, reset: "yearly", separator: "-" } },
      seq: 44,
    });
    const r = await allocate(c, { moduleKey: "MOD-51", entityId: "e1", date: "2026-12-15" });
    expect(r.number).toBe("SLAS-INV-2026-00044");
  });

  it("the 9050 seed's { prefix: INV, code: '' } keeps its shape behind the company prefix", async () => {
    const c = db({
      entities: { e1: { doc_prefix: "SLAS" } },
      settings: { "MOD-51": { prefix: "INV", code: "", padding: 5, reset: "yearly", separator: "-" } },
      seq: 7,
    });
    expect((await allocate(c, { moduleKey: "MOD-51", entityId: "e1", date: "2026-03-01" })).number).toBe("SLAS-INV-2026-00007");
  });

  it("E2E-24: a legacy stored prefix no longer doubles the company's (SLAS-COS-CST-0001)", async () => {
    // What LIVE costing printed: a pre-D4 { prefix: COS } in front of the token.
    expect(foldStored("MOD-46", { prefix: "COS", reset: "never" })).toEqual({ code: "CST", reset: "never" });
    expect(foldStored("MOD-46", { prefix: "COS", code: "CST" })).toEqual({ code: "CST" });
    expect(foldStored("MOD-04-DOC", { prefix: "CLI", code: "DOC" })).toEqual({ code: "DOC" });
    const c = db({ entities: { e1: { doc_prefix: "SLAS" } }, settings: { "MOD-46": { prefix: "COS" } }, seq: 1 });
    expect((await allocate(c, { moduleKey: "MOD-46", entityId: "e1", date: "2026-12-17" })).number).toBe("SLAS-CST-2026-0001");
  });

  it("DN-02: the generic DOC prefix saved back by the old screen is not a choice", () => {
    expect(foldStored("MOD-51", { prefix: "DOC", code: "INV" })).toEqual({ code: "INV" });
  });

  it("DN-03: with a stored prefix, two companies still issue different numbers", async () => {
    const settings = { "MOD-51": { prefix: "INV", code: "" } };
    const entities = { a: { doc_prefix: "SLAS" }, b: { doc_prefix: "SLTR" } };
    const one = await allocate(db({ entities, settings }), { moduleKey: "MOD-51", entityId: "a", date: "2026-01-02" });
    const two = await allocate(db({ entities, settings }), { moduleKey: "MOD-51", entityId: "b", date: "2026-01-02" });
    expect(one.number).toBe("SLAS-INV-2026-0001");
    expect(two.number).toBe("SLTR-INV-2026-0001");
  });

  it("an empty code or separator is honoured: the part is left out (DN-01)", async () => {
    const c = db({ entities: { e1: { doc_prefix: "SLAS" } }, settings: { "MOD-52": { code: "", separator: "" } }, seq: 3 });
    expect((await allocate(c, { moduleKey: "MOD-52", entityId: "e1", date: "2026-05-05" })).number).toBe("SLAS20260003");
  });

  it("every series has its own code, so no two print the same number", () => {
    const tokens = Object.values(MODULE_TOKENS);
    expect(new Set(tokens).size).toBe(tokens.length);
    expect(MODULE_TOKENS["MOD-51-CN"]).toBe("CN");
  });

  it("DN-07: a stored monthly reset is read as yearly (the counter never restarted monthly)", () => {
    expect(foldStored("MOD-51", { reset: "monthly" }).reset).toBe("yearly");
  });
});

describe("DN-06: the year is the company's, not UTC's", () => {
  afterEach(() => jest.useRealTimers());

  it("00:30 in Douala on 1 January numbers in the new year", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-31T23:30:00Z") });
    const c = db({ entities: { e1: { doc_prefix: "SLAS", timezone: null } } });
    const r = await allocate(c, { moduleKey: "MOD-51", entityId: "e1" });
    expect(r.year).toBe(2027);
    expect(r.number).toBe("SLAS-INV-2027-0001");
  });

  it("an entity's own time zone wins over the tenant's", async () => {
    jest.useFakeTimers({ now: new Date("2027-01-01T03:00:00Z") });
    const c = db({ entities: { e1: { doc_prefix: "SLAS", timezone: "America/New_York" } } });
    expect((await allocate(c, { moduleKey: "MOD-51", entityId: "e1" })).year).toBe(2026);
  });

  it("the tenant's hr.timezone applies when the entity has none", async () => {
    jest.useFakeTimers({ now: new Date("2027-01-01T03:00:00Z") });
    const c = db({ entities: { e1: { doc_prefix: "SLAS" } }, tz: "America/Los_Angeles" });
    expect((await allocate(c, { moduleKey: "MOD-51", entityId: "e1" })).year).toBe(2026);
  });
});
