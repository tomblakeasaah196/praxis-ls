/**
 * scripts/check-one-exit.js, layer 2 of the one-exit rule (BUILD_CONVENTIONS
 * §1.1). Layer 1 is the ledger trigger, proven in
 * tests/integration/one-exit-for-money.test.js.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { check, ALLOW } = require("../../scripts/check-one-exit");

const ROOT = path.resolve(__dirname, "../..");

function scan(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "one-exit-"));
  const file = path.join(dir, "fixture.service.js");
  fs.writeFileSync(file, code);
  try {
    return check(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("check-one-exit", () => {
  test("refuses the treasury role lookup every side door used", () => {
    const found = scan('const t = await accountFor(client, "treasury", coa);\n');
    expect(found).toHaveLength(1);
    expect(found[0].rule).toBe("treasury-role");
    expect(scan("const c = await accountFor(client, 'cash');\n")[0].rule).toBe("treasury-role");
  });

  test("refuses a journal line that credits a treasury account", () => {
    const found = scan(
      "const lines = [\n  { account_code: expense, debit: amt, credit: 0 },\n  { account_code: treasuryAccount, debit: 0, credit: amt },\n];\n",
    );
    expect(found.map((f) => f.rule)).toEqual(["class-5-credit"]);
    expect(scan('const l = { account_code: "5211", debit: 0, credit: total };\n')).toHaveLength(1);
  });

  test("lets a debit to a treasury account through: money coming in is not an exit", () => {
    expect(scan("const l = { account_code: bankAccount, debit: amt, credit: 0 };\n")).toEqual([]);
  });

  test("lets an expense credit through: only treasury accounts are exits", () => {
    expect(scan('const l = { account_code: "4011", debit: 0, credit: amt };\n')).toEqual([]);
  });

  test("honours a line exemption that names its reason", () => {
    const code =
      "const l = [\n  // @one-exit:allow a draft the trigger refuses at validation\n  { account_code: account.coa_code, debit: 0, credit: x },\n];\n";
    expect(scan(code)).toEqual([]);
  });

  test("every allowed file says why", () => {
    for (const [file, why] of Object.entries(ALLOW)) {
      expect(fs.existsSync(path.join(ROOT, file))).toBe(true);
      expect(why.length).toBeGreaterThan(20);
    }
  });

  test("the repository is clean", () => {
    const out = execFileSync(process.execPath, [path.join(ROOT, "scripts/check-one-exit.js")], { encoding: "utf8" });
    expect(out).toMatch(/check-one-exit clean/);
  });
});
