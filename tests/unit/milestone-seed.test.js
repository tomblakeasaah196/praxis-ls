"use strict";
/**
 * Integrity of the seeded milestone chains (9091).
 *
 * The seed itself raises on a bad weight sum, so a broken chain cannot reach a
 * database. But that check only fires when somebody RUNS the seed against
 * Postgres — which, for a file that is applied once at provisioning, can be a
 * long time after the edit that broke it. This reads the SQL statically so an
 * edit that unbalances a chain fails in the fast suite, next to the change.
 *
 * WHY THE WEIGHTS ARE WORTH A TEST AT ALL. They are the duration model: a
 * segment summing to 97 instead of 100 silently shortens every forecast on that
 * service by 3%, on every dossier, forever. It produces no error and no
 * complaint — just dates that are quietly wrong, which is the failure mode this
 * whole engine exists to remove.
 */
const fs = require("fs");
const path = require("path");
const { SEED, shippedStages, shippedDurations } = require("../helpers/shipped-milestones");
const { schemas } = require("../../src/modules/operations/milestone/milestone.validator");
const { stageDays } = require("../../src/modules/operations/milestone/milestone.rules");

/** The 15 system service types 9080 seeds; each must ship a chain. */
const SERVICES = [
  "SEA_FREIGHT_IMPORT",
  "SEA_FREIGHT_EXPORT",
  "AIR_FREIGHT_IMPORT",
  "AIR_FREIGHT_EXPORT",
  "HINTERLAND_TRANSIT",
  "INLAND_TRANSPORTATION",
  "WAREHOUSING",
  "END_TO_END_AIR_FREIGHT",
  "END_TO_END_SEA_FREIGHT",
  "BUSINESS_REPRESENTATION",
  "CUSTOMS_BROKERAGE",
  "PROJECT_CARGO",
  "RAIL_TRANSPORTATION",
  "RAIL_HINTERLAND_TRANSIT",
  "END_TO_END_RAIL_FREIGHT",
];

/**
 * The owner codes 90998 seeds into the `milestone_owner` registry (14400).
 *
 * READ FROM THE SEED, not listed here. These were five hardcoded strings until
 * meeting 7 (1 Oct 2026, 01:57:20) made them a tenant registry, and a copy of
 * them in a test is a copy that goes stale the first time the registry grows: the
 * test would then pass while a stage pointed at an owner no tenant has, which is
 * the exact failure it exists to catch.
 */
const OWNER_SEED = path.join(
  __dirname,
  "..",
  "..",
  "migrations",
  "seeds",
  "90998_seed_milestone_owners.sql",
);
const OWNER_TIERS = new Set(
  [
    ...fs
      .readFileSync(OWNER_SEED, "utf8")
      // Only the INSERT's VALUES rows: ('CODE', 'Name', …
      .matchAll(/^\s*\('([A-Z][A-Z0-9_]*)',\s*'/gm),
  ].map((m) => m[1]),
);

const all = shippedStages();
const forService = (svc) => all.filter((s) => s.svc === svc);

describe("seeded milestone chains", () => {
  it("parses the seed at all", () => {
    // Guards the reader: if the regex stops matching, every assertion below
    // would pass vacuously against an empty list.
    expect(all.length).toBe(210);
  });

  it.each(SERVICES)("%s ships exactly 14 stages", (svc) => {
    expect(forService(svc)).toHaveLength(14);
  });

  it.each(SERVICES)("%s weights sum to 100 per chain segment", (svc) => {
    const bySegment = {};
    for (const s of forService(svc))
      bySegment[s.segment] = (bySegment[s.segment] || 0) + s.weight;
    for (const [segment, total] of Object.entries(bySegment)) {
      // STEADY runs on a cadence and carries no weight — it is not part of any
      // horizon, so its sum must be zero rather than 100.
      expect({ segment, total }).toEqual({
        segment,
        total: segment === "STEADY" ? 0 : 100,
      });
    }
  });

  it.each(SERVICES)(
    "%s has unique stage codes and a contiguous 1..14 sequence",
    (svc) => {
      const rows = forService(svc);
      expect(new Set(rows.map((r) => r.code)).size).toBe(rows.length);
      expect(rows.map((r) => r.seq).sort((a, b) => a - b)).toEqual(
        Array.from({ length: 14 }, (_, i) => i + 1),
      );
    },
  );

  /**
   * One lock and at most one anchor PER SEGMENT, not per chain.
   *
   * A bounded segment is its own promise with its own horizon — warehousing
   * commits separately to the receipt (GRN) and to the release (gate-out), and
   * business representation to going live and to the renewal decision. Two
   * locks in ONE segment would give that segment two contradictory horizons,
   * which is the thing worth forbidding.
   */
  const bounded = (svc) => {
    const segs = new Map();
    for (const s of forService(svc)) {
      if (s.segment === "STEADY") continue;
      if (!segs.has(s.segment)) segs.set(s.segment, []);
      segs.get(s.segment).push(s);
    }
    return segs;
  };

  it.each(SERVICES)(
    "%s declares exactly one target lock per bounded segment",
    (svc) => {
      for (const [segment, rows] of bounded(svc)) {
        expect({ segment, locks: rows.filter((s) => s.lock).length }).toEqual({
          segment,
          locks: 1,
        });
      }
    },
  );

  it.each(SERVICES)(
    "%s declares at most one anchor per bounded segment",
    (svc) => {
      for (const [segment, rows] of bounded(svc)) {
        expect({
          segment,
          anchors: rows.filter((s) => s.anchor).length,
        }).toEqual({ segment, anchors: expect.any(Number) });
        expect(rows.filter((s) => s.anchor).length).toBeLessThanOrEqual(1);
      }
    },
  );

  it.each(SERVICES)("%s can be changed and saved again, and keeps its days", (svc) => {
    // A company could not touch its business representation chain: two of the
    // parts it ships with were not among those the editor accepted.
    const stages = forService(svc).map((s) => ({
      code: s.code, label_fr: s.labelFr, label_en: s.labelEn, weight: s.weight,
      owner_tier: s.owner, chain_segment: s.segment, ...(s.cadence ? { cadence: s.cadence } : {}),
    }));
    const sent = schemas.aiServiceStages.safeParse({ service_type_id: "5b6d1c1e-3f0a-4a52-9a5e-0d6f4a7c2b11", stages });
    expect(sent.error).toBeUndefined();
    const shipped = forService(svc).map((s) => s.offsetDays);
    const before = stages.map((s, i) => ({ ...s, default_offset_days: shipped[i] }));
    expect(stageDays(sent.data.stages, before, { count: shippedDurations()[svc].days, basis: shippedDurations()[svc].basis })).toEqual(shipped);
  });

  it("gives every stage a valid owner tier — attribution depends on it", () => {
    // The registry parse must not be vacuous: an empty set would make the
    // assertion below pass for every stage, including a typo.
    expect(OWNER_TIERS.size).toBeGreaterThanOrEqual(5);
    expect(OWNER_TIERS.has("INTERNAL")).toBe(true);
    const bad = all.filter((s) => !OWNER_TIERS.has(s.owner));
    expect(bad).toEqual([]);
  });

  it("gives every stage both EN and FR labels", () => {
    const missing = all.filter((s) => !s.labelEn.trim() || !s.labelFr.trim());
    expect(missing).toEqual([]);
  });

  it("gives every scheduled stage a compression floor above zero", () => {
    // A stage with no floor can be compressed to nothing when an SLA is locked,
    // which is exactly the impossible schedule guardrail 3 exists to prevent.
    // Cadence-driven STEADY stages are exempt: they are never scheduled.
    const bad = all.filter((s) => s.segment !== "STEADY" && s.minHours <= 0);
    expect(bad).toEqual([]);
  });

  it("keeps money-adjacent stages off the client portal", () => {
    const leaky = all.filter(
      (s) =>
        /INVOICE|BILLING|RETAINER|HANDLING_SETTLED/.test(s.code) && s.visible,
    );
    expect(leaky).toEqual([]);
  });

  it("seeds an assumptions register for every service type", () => {
    const sql = fs.readFileSync(SEED, "utf8");
    for (const svc of SERVICES) {
      // Each service publishes at least one assumption, and every service that
      // can be disrupted publishes its force-majeure exclusions.
      expect(sql).toContain(`('${svc}',1,`);
    }
  });

  test("the step that hands the goods over is one of its service's main steps, before the delivery", () => {
    // 16701: every step up to it is done before a delivery note leaves. A code that is
    // not in the chain would ask for nothing at all, silently.
    const rows = [...fs.readFileSync(SEED, "utf8").split("INSERT INTO _ms_hands_over (svc, code) VALUES")[1].split(";")[0].matchAll(/\('([A-Z_]+)',\s*'([A-Z_]+)'\)/g)];
    expect(rows).toHaveLength(11);
    const none = SERVICES.filter((svc) => !rows.some((r) => r[1] === svc));
    expect(none).toEqual(["SEA_FREIGHT_EXPORT", "AIR_FREIGHT_EXPORT", "BUSINESS_REPRESENTATION", "CUSTOMS_BROKERAGE"]);
    for (const [, svc, code] of rows) {
      const chain = shippedStages().filter((s) => s.svc === svc);
      const last = chain.find((s) => s.code === code);
      expect([svc, Boolean(last)]).toEqual([svc, true]);
      const asked = chain.filter((s) => s.seq <= last.seq);
      // Never the goods' own journey: those steps are done after the note.
      expect(asked.filter((s) => /DELIVERY|^POD$|TERMINAL_EXIT|HAUL|OFFLOADING|GATE_OUT|FILE_CLOSED/.test(s.code))).toEqual([]);
    }
  });
});
