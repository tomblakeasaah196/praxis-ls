"use strict";
/**
 * SIG-04 (year-end review, 26/12/2026): the signing link opens on the company's
 * public website, with no login. It used to carry the staff address, where a
 * browser that had held the staff app covered the page with its sign-in screen.
 */
const mockRegistry = {
  tenantIdOf: jest.fn(() => "t1"),
  publicSurfaceOrigin: jest.fn(async () => null),
  workspaceOrigin: jest.fn(async () => ({ slug: "acme", origin: "https://acme.example" })),
  ENV: Symbol("env"),
};
jest.mock("../../src/services/tenant/registry.service", () => mockRegistry);

const { signUrl } = require("../../src/services/signatures/sign-link");

const client = { query: async () => ({ rows: [] }) };

beforeEach(() => mockRegistry.publicSurfaceOrigin.mockResolvedValue(null));

test("the company's website comes first, before the address the request arrived on", async () => {
  mockRegistry.publicSurfaceOrigin.mockResolvedValue("https://www.acme-site.example/");
  await expect(signUrl(client, "tok", { origin: "https://acme.example" })).resolves.toBe("https://www.acme-site.example/sign/tok");
});

test("a company with no website uses the platform's address for it", async () => {
  await expect(signUrl(client, "tok", { origin: "https://acme.example/" })).resolves.toBe("https://acme.example/sign/tok");
  // ... also from a caller with no request to read an address from.
  await expect(signUrl(client, "tok")).resolves.toBe("https://acme.example/sign/tok");
});

test("a link made in TEST says so, and a LIVE one says nothing", async () => {
  await expect(signUrl(client, "a b/c", { env: "sandbox" })).resolves.toBe("https://acme.example/sign/a%20b%2Fc?e=sandbox");
  await expect(signUrl({ ...client, [mockRegistry.ENV]: "sandbox" }, "tok")).resolves.toMatch(/\?e=sandbox$/);
  await expect(signUrl(client, "tok", { env: "live" })).resolves.not.toMatch(/\?/);
});

test("no other place builds the link by hand", () => {
  const { execFileSync } = require("child_process");
  const path = require("path");
  const files = execFileSync("git", ["grep", "-lE", "/sign/\\$\\{", "--", "src/**/*.js"], { cwd: path.join(__dirname, "../.."), encoding: "utf8" }).trim().split("\n");
  expect(files.sort()).toEqual(["src/services/signatures/sign-link.js", "src/shared/http/public-web-paths.js"]);
});
