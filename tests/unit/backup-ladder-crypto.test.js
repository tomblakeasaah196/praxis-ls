/**
 * Backup sets (doc/OPS_PLATFORM_PLAN.md, PR 1): the ladder rules and the key
 * handling, both pure.
 *
 * The ladder is the promise made to the owner (every 6-hour copy for 7 days,
 * one a day for 90 days, one a month forever), and the same file runs on the
 * ops server, so these tests are the promise's only guard.
 */
"use strict";

const ladder = require("../../src/services/platform/backup-ladder");
const keys = require("../../src/services/platform/backup-crypto.service");

const at = (iso) => new Date(iso);

describe("set ids", () => {
  test("a set id is the UTC minute and round-trips", () => {
    const id = ladder.setIdFor(at("2026-12-03T01:00:42.123Z"));
    expect(id).toBe("20261203T0100Z");
    expect(ladder.setIdToDate(id).toISOString()).toBe("2026-12-03T01:00:00.000Z");
    expect(ladder.isSetId(id)).toBe(true);
    expect(ladder.isSetId("../../etc")).toBe(false);
  });

  test("Lagos days and months are UTC+1", () => {
    // 23:30 UTC on the 31st is 00:30 on the 1st in Lagos.
    expect(ladder.lagosDay(at("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    expect(ladder.lagosMonth(at("2026-12-31T23:30:00Z"))).toBe("2027-01");
  });
});

describe("tierFor", () => {
  test("the first good set of a month is monthly, of a day daily, the rest 6h", () => {
    expect(ladder.tierFor(at("2026-12-01T01:00:00Z"), [])).toBe("monthly");
    expect(ladder.tierFor(at("2026-12-02T01:00:00Z"), ["20261201T0100Z"])).toBe("daily");
    expect(ladder.tierFor(at("2026-12-02T07:00:00Z"), ["20261201T0100Z", "20261202T0100Z"])).toBe("6h");
  });

  test("when the 02:00 set failed, the 08:00 one becomes the day's daily", () => {
    // Only GOOD sets are passed in: a failed 02:00 set is simply absent.
    expect(ladder.tierFor(at("2026-12-02T07:00:00Z"), ["20261201T0100Z"])).toBe("daily");
  });

  test("a later set never counts as earlier", () => {
    expect(ladder.tierFor(at("2026-12-02T01:00:00Z"), ["20261202T0700Z"])).toBe("monthly");
  });
});

describe("applyLadder", () => {
  const now = at("2027-06-01T12:00:00Z");
  const item = (iso, tier) => ({ id: ladder.setIdFor(at(iso)), tier });

  test("6h kept 7 days, daily 90 days, monthly forever", () => {
    const items = [
      item("2027-05-30T07:00:00Z", "6h"), // 2 days: keep
      item("2027-05-20T07:00:00Z", "6h"), // 12 days: remove
      item("2027-04-01T01:00:00Z", "daily"), // 61 days: keep
      item("2027-02-01T01:00:00Z", "daily"), // 120 days: remove
      item("2025-01-01T01:00:00Z", "monthly"), // years: keep
    ];
    const { keep, remove } = ladder.applyLadder(items, { now });
    expect(keep.map((i) => i.id)).toEqual(["20270530T0700Z", "20270401T0100Z", "20250101T0100Z"]);
    expect(remove.map((i) => i.id)).toEqual(["20270520T0700Z", "20270201T0100Z"]);
  });

  test("anything it cannot read is kept, never removed", () => {
    const { keep, remove } = ladder.applyLadder(
      [{ id: "not-a-set", tier: "6h" }, { id: "20200101T0100Z", tier: "weekly?" }],
      { now },
    );
    expect(remove).toEqual([]);
    expect(keep).toHaveLength(2);
  });

  test("the main server keeps a flat window (2 nights)", () => {
    const { keep, remove } = ladder.applyLadder(
      [item("2027-06-01T01:00:00Z", "monthly"), item("2027-05-29T01:00:00Z", "daily")],
      { now, keepHours: 48 },
    );
    expect(keep.map((i) => i.id)).toEqual(["20270601T0100Z"]);
    expect(remove.map((i) => i.id)).toEqual(["20270529T0100Z"]);
  });

  test("the cloud prefix carries the tier", () => {
    expect(ladder.cloudSetPrefix("20261203T0100Z", "daily")).toBe("sets/daily/20261203T0100Z/");
  });
});

describe("backup key", () => {
  // A TEST-ONLY key made for this file and checked against `age-keygen -y`
  // (age 1.2) on 3 Dec 2026. It protects nothing. Split so secret scanners do
  // not mistake it for a live key.
  const TEST_IDENTITY = "AGE-SECRET-KEY-1" + "GZXDDNTT6X9CXNMEMVJKUEK98NF64Y2WL04YNGXGV7ET2R6JJP6S9NV94K";
  const TEST_RECIPIENT = "age1g7kukqt2e6ky9pxy2lcv70763fvph7wshrrz6gjmnrkwl6p83emsv7ch4n";

  test("the public half matches what age-keygen derives", () => {
    expect(keys.recipientOf(TEST_IDENTITY)).toBe(TEST_RECIPIENT);
  });

  test("a pasted age-keygen file is accepted; anything else is not a key", () => {
    const file = `# created: 2026-12-03T00:00:00Z\n# public key: ${TEST_RECIPIENT}\n${TEST_IDENTITY}\n`;
    expect(keys.parseIdentity(file)).toBe(TEST_IDENTITY);
    expect(keys.parseIdentity("hello")).toBeNull();
    // One character changed: the checksum fails, so it is not a key.
    const broken = TEST_IDENTITY.slice(0, -1) + (TEST_IDENTITY.endsWith("K") ? "Q" : "K");
    expect(keys.parseIdentity(broken)).toBeNull();
  });

  test("a new key is a valid age key whose file names its public half", () => {
    const k = keys.generateIdentity(new Date("2026-12-03T00:00:00Z"));
    expect(keys.parseIdentity(k.identity)).toBe(k.identity);
    expect(keys.recipientOf(k.identity)).toBe(k.recipient);
    expect(k.file).toContain(`# public key: ${k.recipient}`);
    expect(k.recipient).toMatch(/^age1[0-9a-z]{58}$/);
  });

  test("the agent token is stable, key-specific and not the key", () => {
    const a = keys.agentToken(TEST_IDENTITY);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(keys.agentToken(TEST_IDENTITY)).toBe(a);
    expect(keys.agentToken(keys.generateIdentity().identity)).not.toBe(a);
    expect(a).not.toContain("AGE");
  });

  test("the ops agent derives the same token", () => {
    const agent = require("../../ops-server/backup-agent/agent.js");
    expect(agent.agentToken(TEST_IDENTITY)).toBe(keys.agentToken(TEST_IDENTITY));
  });

  test("encryption refuses anything that is not a recipient", () => {
    expect(() => keys.encryptStream("not-a-recipient")).toThrow(/recipient/);
  });
});
