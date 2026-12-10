"use strict";
/**
 * USR-03 (owner, 10/12/2026): Sales, Customer Service and Care Business Partner
 * add clients; everyone else is view only or corrects. A lead's "Make Client"
 * creates a client record, and until now it asked only for the LEAD's `edit`,
 * so a role that was view only on clients still added them from a lead.
 *
 * Both doors now ask for Clients (MOD-03) `create`: the HTTP route, and the
 * Praxis AI action that does the same thing.
 */
const fs = require("fs");
const path = require("path");

const routesSrc = fs.readFileSync(
  path.join(__dirname, "../../src/modules/sales/lead/lead.routes.js"),
  "utf8",
);

describe("Make Client asks for the client grant", () => {
  test("POST /leads/:id/make-client needs lead edit AND Clients create", () => {
    const start = routesSrc.indexOf('"/:id/make-client"');
    expect(start).toBeGreaterThan(-1);
    const chain = routesSrc.slice(start, routesSrc.indexOf(");", start));
    expect(chain).toMatch(/requirePermission\(MODULE, "edit"\)/);
    expect(chain).toMatch(/requirePermission\("MOD-03", "create"\)/);
    // The grant is asked before anything runs.
    expect(chain.indexOf('"MOD-03"')).toBeLessThan(chain.indexOf("controller.makeClient"));
  });

  test("the Praxis AI action is declared on Clients create", () => {
    const manifest = require("../../src/modules/sales/lead/lead.ai");
    const action = manifest.writes.find((w) => w.key === "make_lead_client");
    expect(action).toBeDefined();
    expect(action.permission).toEqual({ module: "MOD-03", action: "create" });
  });
});
