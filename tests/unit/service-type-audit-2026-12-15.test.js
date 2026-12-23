"use strict";
/**
 * Service Types, Master Data services audit of 15/12/2026 (doc/MASTER_DATA_SERVICES_AUDIT_2026-12-15.md).
 *
 * The server half of the Service Types rows:
 *
 *   ST-05  open files opened before a chain can be given the chain (D6), and
 *          only open and in-progress files without one are counted or touched.
 *   ST-06  the per-file Billed TTC is masked for a reader without finance
 *          visibility, and a file billed in two currencies has no single total.
 *   ST-10  a stage's segment is one of the four, refused with a message naming them.
 *   ST-15  the reference-code message carries no dash.
 *   ST-18  the list is ordered by the name it shows.
 *   ST-20  the AI's Commercial block read validates like the route does.
 *   X-06   the Commercial tiles read the company's base currency, not XAF.
 */
const service360 = require("../../src/modules/operations/service_type/service_type_360.service");
const stRepo = require("../../src/modules/operations/service_type/service_type.repo");
const stValidator = require("../../src/modules/operations/service_type/service_type.validator");
const stAi = require("../../src/modules/operations/service_type/service_type.ai");
const commercial = require("../../src/modules/operations/service_type/service_type_commercial.service");
const commercialRepo = require("../../src/modules/operations/service_type/service_type_commercial.repo");
const msService = require("../../src/modules/operations/milestone/milestone.service");
const msRepo = require("../../src/modules/operations/milestone/milestone.repo");
const msValidator = require("../../src/modules/operations/milestone/milestone.validator");
const msAi = require("../../src/modules/operations/milestone/milestone.ai");
const msRoutes = require("../../src/modules/operations/milestone/milestone.routes");

const ST_ID = "11111111-1111-4111-8111-111111111111";

/** A client that records every statement and answers from a router. */
function recordingClient(route = () => []) {
  const sql = [];
  return {
    sql,
    query: (text, params) => {
      sql.push({ text: String(text), params });
      return Promise.resolve({ rows: route(String(text), params) || [], rowCount: 0 });
    },
  };
}

/** Swap named exports on a module object; returns the restore function. */
function stub(mod, replacements) {
  const original = {};
  for (const [k, v] of Object.entries(replacements)) {
    if (typeof mod[k] !== "function") throw new Error(`no ${k} to stub`);
    original[k] = mod[k];
    mod[k] = v;
  }
  return () => Object.assign(mod, original);
}

describe("ST-18 · the list is ordered by the name it shows", () => {
  test("English name first, then French, never name_fr alone", async () => {
    const c = recordingClient();
    await stRepo.list(c, {});
    const q = c.sql[0].text;
    expect(q).toMatch(/ORDER BY st\.is_active DESC, lower\(COALESCE\(NULLIF\(st\.name_en, ''\), st\.name_fr\)\) ASC/);
    expect(q).not.toMatch(/ORDER BY st\.is_active DESC, st\.name_fr ASC/);
  });
});

describe("ST-06 · Billed TTC on the Files tab", () => {
  const ROW = { service_type_id: ST_ID, key: "SEA", name_fr: "Mer", is_active: true };
  const FILES = [
    { dossier_id: "d1", ref: "F1", billed_ttc: "1500000", billed_currency: "XAF", billed_mixed: false },
  ];
  let restore;
  beforeEach(() => {
    restore = stub(stRepo, {
      findById: () => Promise.resolve(ROW),
      stats: () => Promise.resolve({}),
      templatesWithStages: () => Promise.resolve([]),
      dictionaryItemsFor: () => Promise.resolve({ scoped: [], generic: [] }),
      dossiersFor: () => Promise.resolve(FILES),
      moneyRollup: () => Promise.resolve({ planned: [], billed: [], actual_total: 0 }),
    });
  });
  afterEach(() => restore());

  test("is nulled on every row for a reader without finance visibility", async () => {
    const out = await service360.dossier(recordingClient(), ST_ID, { canSeeFinancials: false });
    expect(out.money.masked).toBe(true);
    expect(out.dossiers[0].billed_ttc).toBeNull();
    expect(out.dossiers[0].billed_currency).toBeNull();
    // The rest of the row is untouched.
    expect(out.dossiers[0].ref).toBe("F1");
  });

  test("is kept, with its currency, for a reader who can see finance", async () => {
    const out = await service360.dossier(recordingClient(), ST_ID, { canSeeFinancials: true });
    expect(out.dossiers[0].billed_ttc).toBe("1500000");
    expect(out.dossiers[0].billed_currency).toBe("XAF");
  });

  test("the AI's 360 read never carries it (it has no finance context)", async () => {
    const read = stAi.reads.find((r) => r.key === "get_service_type_360");
    const out = await read.service(recordingClient(), { service_type_id: ST_ID });
    expect(out.dossiers[0].billed_ttc).toBeNull();
  });

  test("a file billed in two currencies has no total rather than a sum of both", async () => {
    restore();
    restore = () => {};
    const c = recordingClient();
    await stRepo.dossiersFor(c, ST_ID, { limit: 25 });
    const q = c.sql[0].text;
    expect(q).toMatch(/CASE WHEN b\.n_cur > 1 THEN NULL ELSE b\.total END AS billed_ttc/);
    expect(q).toMatch(/AS billed_currency/);
    expect(q).toMatch(/COUNT\(DISTINCT i\.currency\)/);
  });
});

describe("ST-24 · the Dictionary count is the lines the tab lists", () => {
  test("it counts the tier join, and binds only the service's id", async () => {
    const c = recordingClient();
    await stRepo.stats(c, ST_ID, "SEA");
    const q = c.sql[0].text;
    // service_type_key names one service per line, so a shared line counted
    // for one of them: Sea Freight Import read 1 above a table of 95.
    expect(q).toMatch(/FROM service_type_dictionary_item WHERE service_type_id = \$1\) AS dictionary_items/);
    expect(q).not.toMatch(/service_type_key/);
    // An unused $2 is refused by Postgres ("could not determine data type").
    expect(c.sql[0].params).toEqual([ST_ID]);
  });
});

describe("ST-05 · open files without a chain (D6)", () => {
  test("the 360 counts only open and in-progress files with no milestone instance", async () => {
    const c = recordingClient();
    await stRepo.stats(c, ST_ID, "SEA");
    const q = c.sql[0].text;
    expect(q).toMatch(/AS files_without_chain/);
    expect(q).toMatch(/dv\.status IN \('OPEN','IN_PROGRESS'\)/);
    expect(q).toMatch(/NOT EXISTS \(SELECT 1 FROM milestone_instance mi WHERE mi\.dossier_id = dv\.dossier_id\)/);
  });

  test("a brand-new service type reads zero, not undefined", async () => {
    const restore = stub(stRepo, {
      findById: () => Promise.resolve({ service_type_id: ST_ID, key: "SEA" }),
      stats: () => Promise.resolve({}),
      templatesWithStages: () => Promise.resolve([]),
      dictionaryItemsFor: () => Promise.resolve({ scoped: [], generic: [] }),
      dossiersFor: () => Promise.resolve([]),
      moneyRollup: () => Promise.resolve({ planned: [], billed: [], actual_total: 0 }),
    });
    try {
      const out = await service360.dossier(recordingClient(), ST_ID, { canSeeFinancials: true });
      expect(out.stats.files_without_chain).toBe(0);
    } finally {
      restore();
    }
  });

  test("the files query leaves completed, cancelled and chained files out", async () => {
    const c = recordingClient();
    await msRepo.filesWithoutChain(c, ST_ID);
    const q = c.sql[0].text;
    expect(q).toMatch(/FROM dossier_visible d/);
    expect(q).toMatch(/d\.status IN \('OPEN','IN_PROGRESS'\)/);
    expect(q).toMatch(/NOT EXISTS \(SELECT 1 FROM milestone_instance/);
  });

  test("applies the active chain to each file, skips one raced to it, and reports a failure by reference", async () => {
    const inserted = [];
    const restore = stub(msRepo, {
      activeTemplate: () => Promise.resolve({ milestone_template_id: "tpl-2", version: 2 }),
      filesWithoutChain: () =>
        Promise.resolve([
          { dossier_id: "d-open", ref: "OPEN-1" },
          { dossier_id: "d-raced", ref: "RACED-1" },
          { dossier_id: "d-bad", ref: "BAD-1" },
        ]),
      existingInstances: (_c, id) => Promise.resolve(id === "d-raced" ? 3 : 0),
      stages: () =>
        Promise.resolve([
          { stage_id: "s1", stage_seq: 1, code: "A", label_fr: "A", weight: 50, chain_segment: "MAIN" },
          { stage_id: "s2", stage_seq: 2, code: "B", label_fr: "B", weight: 50, chain_segment: "MAIN", is_target_lock: true },
        ]),
      scheduleContext: (_c, id) => {
        if (id === "d-bad") return Promise.reject(new Error("The file could not be read"));
        return Promise.resolve({ created_at: "2026-11-02T08:00:00Z", entity_id: null });
      },
      workingCalendar: () => Promise.resolve(null),
      insertInstance: (_c, row) => {
        inserted.push(row);
        return Promise.resolve(row);
      },
    });
    try {
      const out = await msService.applyToOpenFiles(recordingClient(), { serviceTypeId: ST_ID, actor: {} });
      expect(out.applied).toBe(1);
      expect(out.version).toBe(2);
      expect(out.failed).toEqual([
        expect.objectContaining({ dossier_id: "d-bad", ref: "BAD-1", message: "The file could not be read" }),
      ]);
      // Only the open file got stages, scheduled from the day it was opened.
      expect(new Set(inserted.map((r) => r.dossier_id))).toEqual(new Set(["d-open"]));
      expect(inserted).toHaveLength(2);
    } finally {
      restore();
    }
  });

  test("refuses a service with no published chain", async () => {
    const restore = stub(msRepo, { activeTemplate: () => Promise.resolve(null) });
    try {
      await expect(msService.applyToOpenFiles(recordingClient(), { serviceTypeId: ST_ID })).rejects.toMatchObject({
        code: "NO_TEMPLATE",
        status: 422,
      });
    } finally {
      restore();
    }
  });

  test("the route asks MOD-31 create, the grant that publishes a chain, and validates its body", () => {
    const layer = msRoutes.router.stack.find((l) => l.route && l.route.path === "/apply-to-open-files");
    expect(layer).toBeTruthy();
    expect(layer.route.methods.post).toBe(true);
    expect(msValidator.schemas.applyToOpenFiles.safeParse({ service_type_id: ST_ID }).success).toBe(true);
    expect(msValidator.schemas.applyToOpenFiles.safeParse({ service_type_id: "nope" }).success).toBe(false);
  });

  test("the AI can do it too, through the write contract and with a confirmation", () => {
    const w = msAi.writes.find((x) => x.key === "apply_chain_to_open_files");
    expect(w).toBeTruthy();
    expect(w.permission).toEqual({ module: "MOD-31", action: "create" });
    expect(w.confirm).toBe(true);
    expect(w.service.length).toBe(3);
  });
});

describe("ST-10 · a stage's segment is one of those there are", () => {
  const stages = (seg) => [
    { code: "A", label_fr: "A", chain_segment: seg },
    { code: "B", label_fr: "B" },
    { code: "C", label_fr: "C" },
  ];
  test.each(["MAIN", "INBOUND", "MANDATE", "STEADY", "OUTBOUND", "RENEWAL"])("%s is accepted", (seg) => {
    expect(msValidator.schemas.publishTemplate.safeParse({ service_type_id: ST_ID, stages: stages(seg) }).success).toBe(true);
  });
  test("a typo is refused with a message that names them", () => {
    const r = msValidator.schemas.publishTemplate.safeParse({ service_type_id: ST_ID, stages: stages("MIAN") });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error.flatten())).toContain("MAIN, INBOUND, MANDATE, STEADY, OUTBOUND, RENEWAL");
  });
});

describe("ST-15 · the reference-code message carries no dash", () => {
  test("says it in plain words", () => {
    const r = stValidator.schemas.update.safeParse({ ops_reference_code: "S" });
    expect(r.success).toBe(false);
    const msg = r.error.flatten().fieldErrors.ops_reference_code[0];
    expect(msg).toBe("Two characters, letters or digits, like SM");
    expect(msg).not.toMatch(/[–—]/);
  });
});

describe("ST-20 · the AI's Commercial block read validates like the route", () => {
  const read = stAi.reads.find((r) => r.key === "list_service_type_commercial_block");

  test("an unknown block is a 404 that names the blocks, not a plain 500", async () => {
    await expect(read.service(recordingClient(), { service_type_id: ST_ID, block: "nonsense" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
  });

  test("a limit over 100 is refused", async () => {
    await expect(
      read.service(recordingClient(), { service_type_id: ST_ID, block: "invoices", limit: 5000 }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
  });

  test("a valid call reaches the page with the parsed window", async () => {
    const restoreFind = stub(stRepo, { findById: () => Promise.resolve({ service_type_id: ST_ID }) });
    const seen = [];
    const restoreRepo = stub(commercialRepo, {
      blockPage: (_c, id, block, q) => {
        seen.push({ id, block, q });
        return Promise.resolve({ rows: [], total: 0 });
      },
    });
    try {
      const out = await read.service(recordingClient(), { service_type_id: ST_ID, block: "invoices", limit: "25" });
      expect(out).toEqual({ rows: [], total: 0 });
      expect(seen[0]).toEqual({ id: ST_ID, block: "invoices", q: { limit: 25 } });
    } finally {
      restoreFind();
      restoreRepo();
    }
  });
});

describe("X-06 · Commercial tiles read the company's base currency", () => {
  const SUMMARY = {
    quotations: [
      { currency: "XAF", doc_count: 1, total_ttc: 100, won: 0, decided: 0 },
      { currency: "XOF", doc_count: 2, total_ttc: 900, won: 1, decided: 2 },
    ],
    costings: [{ currency: "XOF", planned_total: 400 }],
    invoices: [{ currency: "XOF", billed_ttc: 1000, revenue_ht: 800, invoice_count: 1 }],
    credit_notes: [],
    actual_xaf: 300,
  };
  const ALL = Object.fromEntries(commercial.BLOCKS.map((b) => [b, true]));

  test("a company on XOF reads its XOF row on every tile", () => {
    const k = commercial.kpis(SUMMARY, ALL, "XOF");
    expect(k.quoted.xaf).toBe(900);
    expect(k.planned.xaf).toBe(400);
    expect(k.billed_net.xaf).toBe(1000);
  });

  test("the overview names the base currency it read", async () => {
    const restoreFind = stub(stRepo, { findById: () => Promise.resolve({ service_type_id: ST_ID }) });
    const restoreSummary = stub(commercialRepo, { summary: () => Promise.resolve(SUMMARY) });
    try {
      const c = recordingClient((text) => (/FROM currency WHERE is_base/.test(text) ? [{ code: "XOF" }] : []));
      const out = await commercial.overview(c, ST_ID, { allowed: ALL, finance: true });
      expect(out.base_currency).toBe("XOF");
      expect(out.kpis.quoted.xaf).toBe(900);
    } finally {
      restoreFind();
      restoreSummary();
    }
  });
});

// ST-27: the chain's refusals reach the person as written, so they are sentences.
describe("ST-27 · a milestone chain refuses in sentences", () => {
  test("every chain refusal starts with a capital and ends with a full stop", () => {
    const src = require("fs").readFileSync(
      require("path").join(__dirname, "../../src/modules/operations/milestone/milestone.service.js"),
      "utf8",
    );
    const msgs = [...src.matchAll(/AppError\("(?:TOO_FEW_STAGES|TOO_MANY_STAGES)",\s*`([^`]*)`/g)].map((m) => m[1]);
    msgs.push(/AppError\("VALIDATION_ERROR",\s*"([^"]*French[^"]*)"/.exec(src)[1]);
    expect(msgs.length).toBe(4);
    for (const m of msgs) expect(m).toMatch(/^[A-Z].*\.$/);
  });
});
