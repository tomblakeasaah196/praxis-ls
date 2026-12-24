"use strict";
/**
 * Sales ask for a costing before any operations file exists, and fill the
 * file's own port fields to do it (CST-05). Seen in the running app: the port
 * search refused them, so a port the client had picked from the library read
 * "No Place Record" and nobody in Sales could correct one.
 */
const express = require("express");
const request = require("supertest");

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => { req.user = { user_id: "u", role_ids: ["r"] }; next(); },
}));
// The caller's grants travel in a header, checked the way rbac.js checks them.
jest.mock("../../src/middleware/rbac", () => {
  const held = (req, m, a) => String(req.headers["x-grants"] || "").split(",").includes(`${m}:${a}`);
  const gate = (specs) => (req, res, next) => (specs.some(([m, a]) => held(req, m, a)) ? next() : res.status(403).end());
  return { requirePermission: (m, a) => gate([[m, a]]), requireAnyPermission: gate };
});
jest.mock("../../src/modules/operations/geo_place/geo_place.controller", () => {
  const ok = (_req, res) => res.status(200).end();
  return { search: ok, starter: ok, list: ok, confirm: ok, create: ok };
});
jest.mock("../../src/modules/operations/geo_place/geo_place.validator", () => {
  const pass = (_req, _res, next) => next();
  return { search: pass, starter: pass, confirm: pass, create: pass };
});

const { router } = require("../../src/modules/operations/geo_place/geo_place.routes");
const app = express().use("/geo-places", router);
const as = (grants, method, path) => request(app)[method](`/geo-places${path}`).set("x-grants", grants).then((r) => r.status);

const SALES = "MOD-20:view,MOD-20:edit";

test("somebody who works requests searches the ports, has the busiest ones at hand, and confirms a place found on the map", async () => {
  expect(await as(SALES, "get", "/search?q=douala")).toBe(200);
  expect(await as(SALES, "get", "/starter?kind=SEAPORT")).toBe(200);
  expect(await as(SALES, "post", "/confirm")).toBe(200);
});

test("the whole list, and a place written by hand, stay with Operations", async () => {
  expect(await as(SALES, "get", "/")).toBe(403);
  expect(await as(SALES, "post", "/")).toBe(403);
  expect(await as("MOD-29:view,MOD-29:create", "post", "/")).toBe(200);
});

test("reading leads without working them opens nothing here", async () => {
  expect(await as("MOD-20:view", "get", "/search?q=douala")).toBe(403);
  expect(await as("MOD-20:view", "post", "/confirm")).toBe(403);
});
