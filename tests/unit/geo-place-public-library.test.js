"use strict";

/**
 * The website's and the portal's port and airport fields, over HTTP (PRT-02, PRT-03).
 *
 * What is held: a port field reads the library and never the paid map search,
 * even when it finds nothing; it has its own allowance; what goes out is public
 * geography only; and it reads LIVE.
 */

jest.mock("../../src/services/geoapify.service");
jest.mock("../../src/config/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
const mockLimiters = [];
jest.mock("../../src/shared/http/rate-limit", () => ({
  makeLimiter: (o) => {
    mockLimiters.push(o);
    return (req, _res, next) => {
      req.limitedBy = o.name;
      next();
    };
  },
}));

const express = require("express");
const request = require("supertest");
const geoapify = require("../../src/services/geoapify.service");
const {
  router,
} = require("../../src/modules/operations/geo_place_public/geo_place_public.routes");

const row = (over = {}) => ({
  geo_place_id: "11111111-1111-4111-8111-111111111111",
  name: "Douala",
  official_name: "Port Autonome de Douala",
  city: "Douala",
  country: "CM",
  kind: "SEAPORT",
  unlocode: "CMDLA",
  iata: null,
  icao: null,
  other_names: ["Duala", "Port of Douala"],
  traffic_rank: "40",
  latitude: "4.0500",
  longitude: "9.7000",
  formatted: null,
  provenance: "added by a colleague",
  verified_by: "someone",
  query_key: "douala",
  ...over,
});

const seen = { schemas: [], sql: [], limitedBy: null };
function app(rows) {
  const a = express();
  a.use((req, _res, next) => {
    req.tenantDbIn = (schema, fn) => {
      seen.schemas.push(schema);
      seen.limitedBy = req.limitedBy;
      return fn({
        query: async (sql, params) => (seen.sql.push([sql, params]), { rows }),
      });
    };
    next();
  });
  a.use("/public/places", router);
  a.use((err, _req, res, _next) =>
    res
      .status(err.status || err.statusCode || 500)
      .json({ error: err.message }),
  );
  return a;
}

beforeEach(() => {
  jest.clearAllMocks();
  seen.schemas = [];
  seen.sql = [];
});

describe("a port field", () => {
  test("answers from the library, in LIVE, with what a port field shows and nothing about the desk", async () => {
    const res = await request(app([row()]))
      .get("/public/places")
      .query({ q: "duala", kind: "SEAPORT" });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("OK");
    expect(res.body.data.results).toEqual([
      {
        geo_place_id: "11111111-1111-4111-8111-111111111111",
        provider_place_id: null,
        name: "Douala",
        official_name: "Port Autonome de Douala",
        city: "Douala",
        country: "CM",
        kind: "SEAPORT",
        unlocode: "CMDLA",
        iata: null,
        icao: null,
        other_names: ["Duala", "Port of Douala"],
        traffic_rank: 40,
        formatted: "Douala",
        latitude: 4.05,
        longitude: 9.7,
      },
    ]);
    expect(seen.schemas).toEqual(["live"]);
    const [sql, params] = seen.sql[0];
    expect(sql).toMatch(/verified_at IS NOT NULL AND NOT is_reference_point/);
    expect(params).toContainEqual(["SEAPORT"]);
  });

  test.each(["SEAPORT", "AIRPORT"])(
    "a %s it does not hold is said to be missing, never swapped for a street",
    async (kind) => {
      const res = await request(app([]))
        .get("/public/places")
        .query({ q: "atlantis", kind });
      expect(res.body.data).toEqual({ status: "OK", results: [] });
      expect(geoapify.searchPlaces).not.toHaveBeenCalled();
    },
  );

  test("one letter is too short, two are enough", async () => {
    const one = await request(app([row()]))
      .get("/public/places")
      .query({ q: "d", kind: "SEAPORT" });
    expect(one.body.data).toEqual({ status: "TOO_SHORT", results: [] });
    const two = await request(app([row()]))
      .get("/public/places")
      .query({ q: "do", kind: "SEAPORT" });
    expect(two.body.data.results).toHaveLength(1);
  });

  test("has its own, larger allowance than the paid map search", async () => {
    await request(app([row()]))
      .get("/public/places")
      .query({ q: "duala", kind: "SEAPORT" });
    expect(seen.limitedBy).toBe("places-library-public");
    const by = Object.fromEntries(mockLimiters.map((l) => [l.name, l.max]));
    const map = Object.keys(by).find((n) => n !== "places-library-public");
    expect(by["places-library-public"]).toBeGreaterThan(by[map]);
  });
});

describe("the list a field holds before anything is typed", () => {
  test("the busiest of one kind, which the browser may keep", async () => {
    const res = await request(app([row()]))
      .get("/public/places/starter")
      .query({ kind: "SEAPORT" });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("public, max-age=3600");
    expect(res.body.data[0]).toMatchObject({
      name: "Douala",
      unlocode: "CMDLA",
    });
    expect(res.body.data[0]).not.toHaveProperty("provenance");
    expect(seen.schemas).toEqual(["live"]);
  });

  test("a kind is needed, and only a port or an airport", async () => {
    expect(
      (await request(app([])).get("/public/places/starter")).status,
    ).toBeGreaterThanOrEqual(400);
    expect(
      (
        await request(app([]))
          .get("/public/places/starter")
          .query({ kind: "ADDRESS" })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    expect(seen.sql).toEqual([]);
  });
});
