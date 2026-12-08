"use strict";
/**
 * A hub route (`workspace/:section`) draws another feature's page for some
 * sections. The guide must follow the hub's section map to that page, or a My
 * HR picture never goes stale when My HR changes and its tabs are looked for
 * in the wrong folder (found writing the My Workspace chapter, 08/12/2026).
 */
const { screenSources } = require("../../scripts/guide/sources");

describe("screenSources follows a hub to the page a section draws", () => {
  test.each([
    ["/workspace/my-hr", "client/src/features/hr"],
    ["/workspace/my-signature", "client/src/features/vault"],
    ["/workspace/notifications", "client/src/features/governance"],
    ["/workspace/my-security", "client/src/features/security"],
  ])("%s draws %s", (url, folder) => {
    expect(screenSources(url)).toEqual(expect.arrayContaining(["client/src/features/workspace", folder]));
  });

  test("a section inside the hub's own feature adds nothing else", () => {
    expect(screenSources("/workspace/today")).toEqual(["client/src/features/workspace"]);
  });

  test("a plain route is unchanged", () => {
    expect(screenSources("/")).toEqual(["client/src/features/dashboard"]);
  });
});
