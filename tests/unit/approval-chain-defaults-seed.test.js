"use strict";

/**
 * A new tenant gets the approval chain defaults (WF-09, APR-02) from a SEED,
 * because provisioning runs the migrations before the seeds: when 15120 runs
 * there, the CEO role, the event types and the sample chains do not exist yet.
 *
 * The seed decides every approvable event it can see, so it must apply AFTER
 * every seed that inserts one. An approvable event seeded later would be left
 * undecided ("No Chain Yet") on every new tenant, with nothing failing.
 * The migrator applies seeds in plain text order (migrator.js `sorted`).
 */

const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "..", "migrations", "seeds");
const SEED = "90992_seed_approval_chain_defaults.sql";

/** Tenant seeds, in the order the migrator applies them. */
const tenantSeeds = () => fs.readdirSync(DIR).filter((f) => f.endsWith(".sql") && /^90/.test(f)).sort();

/** Does this seed insert an event type with is_approvable true? */
function bringsApprovableEvent(sql) {
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  const m = code.match(/INSERT\s+INTO\s+event_type\s*\(([^)]*)\)([\s\S]*?);/gi);
  if (!m) return false;
  return m.some((stmt) => {
    const cols = stmt.match(/\(([^)]*)\)/)[1].split(",").map((c) => c.trim().toLowerCase());
    if (!cols.includes("is_approvable")) return false;
    return /\btrue\b/i.test(stmt.slice(stmt.indexOf(")") + 1));
  });
}

describe("approval chain defaults seed", () => {
  const order = tenantSeeds();

  it("is a tenant seed", () => {
    expect(order).toContain(SEED);
  });

  it("applies after every seed that brings an approvable event", () => {
    const at = order.indexOf(SEED);
    const later = order.slice(at + 1).filter((f) => bringsApprovableEvent(fs.readFileSync(path.join(DIR, f), "utf8")));
    expect(later).toEqual([]);
  });

  it("recognises a seed that brings one, so the check above is not vacuous", () => {
    const earlier = order.slice(0, order.indexOf(SEED));
    const bringing = earlier.filter((f) => bringsApprovableEvent(fs.readFileSync(path.join(DIR, f), "utf8")));
    expect(bringing.length).toBeGreaterThan(0);
  });

  it("runs the LIVE defaults and gives TEST LIVE's chains", () => {
    const sql = fs.readFileSync(path.join(DIR, SEED), "utf8");
    expect(sql).toMatch(/apply_approval_chain_defaults\(\)/);
    expect(sql).toMatch(/live\.copy_live_approval_chains\(NULL\)/);
  });
});
