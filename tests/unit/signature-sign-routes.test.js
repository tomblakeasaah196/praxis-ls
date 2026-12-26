"use strict";
/**
 * The signing link's own requests (SIG-04), through the real router: which
 * environment is read, and the pages of the file on record.
 */
const express = require("express");
const request = require("supertest");

const service = require("../../src/modules/vault/signature_public/signature_public.service");
const cache = require("../../src/services/pdf-cache");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const router = require("../../src/modules/vault/signature_public/signature_public.routes");

const TOKEN = "k".repeat(30);
let asked;
function app() {
  const a = express();
  a.use((req, _res, next) => {
    req.env = "sandbox"; // what a stranger's X-Praxis-Env header would have set
    req.tenant = { name: "Example", slug: "example" };
    req.tenantDbIn = async (env, fn) => { asked.push(env); return fn({}); };
    next();
  });
  a.use(router.router || router);
  a.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ error: { code: err.code } }));
  return a;
}

beforeEach(() => { asked = []; });
afterEach(() => jest.restoreAllMocks());

test("the link says LIVE or TEST, and nothing else the visitor sends does", async () => {
  const read = jest.spyOn(service, "resolve").mockResolvedValue({ ok: true });
  await request(app()).get(`/${TOKEN}`).set("X-Praxis-Env", "sandbox").expect(200);
  await request(app()).get(`/${TOKEN}?e=sandbox&lang=fr`).expect(200);
  await request(app()).get(`/${TOKEN}?e=other`).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
  expect(asked).toEqual(["live", "sandbox"]);
  expect(read.mock.calls.map(([, o]) => o.env)).toEqual(["live", "sandbox"]);
});

test("the pages are those of the file on record", async () => {
  const bytes = Buffer.from("%PDF on record");
  jest.spyOn(service, "resolveToken").mockResolvedValue({ request: { doc_type: "TRANSIT_ORDER" }, party: { language: "en" } });
  const file = jest.spyOn(service, "documentFor").mockResolvedValue("v1");
  jest.spyOn(vault, "fetchBytes").mockResolvedValue({ buffer: bytes });
  const draw = jest.spyOn(cache, "picturesOfFile");
  const res = await request(app()).get(`/${TOKEN}/document`).expect(200).expect("Content-Type", /pdf/);
  expect(Buffer.from(res.body).equals(bytes)).toBe(true);
  expect(file).toHaveBeenCalled();
  expect(draw).not.toHaveBeenCalled();
  file.mockResolvedValue(null);
  await request(app()).get(`/${TOKEN}/pages`).expect(409);
});

test("no copy to print is a plain not found", async () => {
  jest.spyOn(service, "resolveToken").mockResolvedValue({ request: { doc_type: "TRANSIT_ORDER" }, party: {} });
  jest.spyOn(service, "printCopy").mockResolvedValue(null);
  await request(app()).get(`/${TOKEN}/print`).expect(404);
});
