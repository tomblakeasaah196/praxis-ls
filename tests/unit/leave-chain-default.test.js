"use strict";
/**
 * D5 (owner, 15/12/2026), Control audit A-01: a leave request goes to the
 * requester's line manager, then the CEO. The chain 0467 made (Management with
 * a Signing Authority nobody holds) notified the manager and then refused them.
 *
 * Pinned on the files because the behaviour lives in SQL: the migration changes
 * only a chain still as the product left it, and a new tenant gets the change
 * from a seed that runs after 90992 has made the chains.
 */
const fs = require("fs");
const path = require("path");

const MIG = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15350_leave_chain_line_manager_ceo.sql"), "utf8");
const SEEDS = path.join(__dirname, "../../migrations/seeds");
const SEED = "909997_seed_leave_chain_line_manager.sql";
const code = (sql) => sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

describe("leave chain default", () => {
  test("is Line manager, then CEO, with no Signing Authority", () => {
    const c = code(MIG);
    expect(c).toMatch(/\(v_wf, 1, 'APPROVE', NULL, 'LINE_MANAGER'\),\s*\(v_wf, 2, 'APPROVE', v_ceo, 'ROLE'\)/);
    expect(c).not.toMatch(/'APPROVER'/);
  });

  test("leaves a company's own chain alone", () => {
    const c = code(MIG);
    expect(c).toMatch(/IF v_count <> 1 THEN\s*RETURN NULL;/);
    expect(c).toMatch(/role_code IN \('HR_MANAGER', 'MANAGEMENT'\)/);
    expect(c).toMatch(/min_amount_xaf IS NOT NULL/);
  });

  test("keeps History: a used step is retired, and a version is written", () => {
    const c = code(MIG);
    expect(c).toMatch(/UPDATE workflow_step SET retired_at = now\(\)/);
    expect(c).toMatch(/INSERT INTO workflow_version/);
  });

  test("a new tenant gets it from a seed that runs after the chain defaults", () => {
    const order = fs.readdirSync(SEEDS).filter((f) => f.endsWith(".sql") && /^90/.test(f)).sort();
    expect(order.indexOf(SEED)).toBeGreaterThan(order.indexOf("90992_seed_approval_chain_defaults.sql"));
    const seed = code(fs.readFileSync(path.join(SEEDS, SEED), "utf8"));
    expect(seed).toMatch(/apply_leave_chain_default\(\)/);
    expect(seed).toMatch(/live\.copy_live_approval_chains\(v_wf\)/);
  });
});
