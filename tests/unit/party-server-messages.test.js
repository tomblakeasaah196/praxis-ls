/**
 * A-08 (parties audit, 14/12/2026): the refusals a person reads on Clients,
 * Suppliers and Corporate Entities carry plain words. No em dash, no table
 * name, no rule number, no raw status.
 */
const fs = require("fs");
const path = require("path");
const { readableNoun } = require("../../src/modules/master/_shared/nested");

const FILES = [
  "src/modules/master/_shared/nested.js",
  "src/modules/master/_shared/change-request.service.js",
  "src/modules/master/party-lifecycle.service.js",
  "src/modules/master/compliance/compliance.service.js",
];

/** Every message argument of `new AppError(CODE, message, ...)` in a file. */
function messages(file) {
  const src = fs.readFileSync(path.join(__dirname, "../..", file), "utf8");
  const out = [];
  const re = /new AppError\(\s*"[A-Z_]+",\s*([`"])((?:\\.|(?!\1).)*)\1/gs;
  let m;
  while ((m = re.exec(src))) out.push(m[2]);
  return out;
}

describe("party refusals read as plain words (A-08)", () => {
  it("names a nested record by what it is, never by its table", () => {
    expect(readableNoun("client_bank_account")).toBe("Bank account");
    expect(readableNoun("supplier_beneficial_owner")).toBe("Beneficial owner");
    expect(readableNoun("party_registration")).toBe("Registration");
    expect(readableNoun("entity_tax_registration")).toBe("Tax registration");
  });

  it.each(FILES)("%s has no em dash, rule number or table name in a message", (file) => {
    const found = messages(file);
    expect(found.length).toBeGreaterThan(0);
    for (const msg of found) {
      expect(msg).not.toMatch(/—/);
      expect(msg).not.toMatch(/Hard Rule/i);
      expect(msg).not.toMatch(/\$\{label\}/);
      expect(msg).not.toMatch(/\b(client|supplier|entity|party)_[a-z_]+\b/);
    }
  });
});
