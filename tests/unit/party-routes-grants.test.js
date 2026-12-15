/**
 * F-11 (parties audit, 14/12/2026): New Client offers the account-manager
 * picker, so a role that may only CREATE a client (Sales) must be able to read
 * its candidates. The route took edit only, and the picker 403'd.
 */
const fs = require("fs");
const path = require("path");

const routes = fs.readFileSync(
  path.join(__dirname, "../../src/modules/master/client_master/client_master.routes.js"),
  "utf8",
);

describe("the account-manager picker opens to the create grant (F-11)", () => {
  it("guards /account-manager-candidates with create, edit or the portal's edit", () => {
    const line = routes.split("\n").find((l) => l.includes('"/account-manager-candidates"'));
    expect(line).toBeTruthy();
    expect(line).toMatch(/\[MODULE, "create"\]/);
    expect(line).toMatch(/\[MODULE, "edit"\]/);
  });
});
