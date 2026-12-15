"use strict";
/**
 * Control audit P-04 (15/12/2026): the client portal is a feature, off on a
 * new company. Portal Access asks which portals are on, so it offers client
 * logins only when they can be used. A missing row reads as off, the way the
 * feature gate reads it.
 */
const service = require("../../src/modules/portal/portal.service");

const clientWith = (rows) => ({ query: jest.fn(async () => ({ rows })) });

describe("which portals are on (P-04)", () => {
  it("the client portal follows its feature switch", async () => {
    expect(await service.portalsOn(clientWith([{ state: "on" }]))).toEqual({ client: true, auditor: true });
    expect(await service.portalsOn(clientWith([{ state: "off" }]))).toEqual({ client: false, auditor: true });
  });

  it("no switch at all reads as off", async () => {
    expect((await service.portalsOn(clientWith([]))).client).toBe(false);
  });

  it("is read by whoever may see Portal Access", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../../src/modules/portal/portal.routes.js"), "utf8");
    expect(src).toMatch(/router\.get\("\/access\/portals", requirePermission\("MOD-67", "view"\), controller\.portals\)/);
  });
});
