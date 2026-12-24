"use strict";
/**
 * The two rules for a sea or air request's ports (tracker PRT-05): typed ports
 * are kept for Sales to confirm (the default), or must be picked from the list,
 * decided by `website_messages.quote_ports`. And how the desk confirms one.
 */
const mockFindByIds = jest.fn();
jest.mock("../../src/modules/operations/geo_place/geo_place.repo", () => ({ findByIds: mockFindByIds }));
const mockMustPick = jest.fn();
jest.mock("../../src/modules/sales/public_intake/website-messages.settings", () => ({ portMustBePicked: mockMustPick }));

const ports = require("../../src/modules/sales/quote_request/quote_request.ports");
const { quoteRequest, websiteMessages } = require("@praxis/shared");

const ID = "0f0e1d2c-3b4a-4958-8776-655443322110";
const DOUALA = { geo_place_id: ID, name: "Douala", kind: "SEAPORT", is_active: true, verified_at: "2026-12-23" };
const client = {};

beforeEach(() => {
  mockFindByIds.mockReset().mockResolvedValue([DOUALA]);
  mockMustPick.mockReset().mockResolvedValue(false);
});

describe("must the ports be picked?", () => {
  const typed = { origin_location: "Port of Somewhere", destination_location: "Douala" };
  const picked = { origin_place: { geo_place_id: ID }, destination_place: { geo_place_id: ID } };

  test("A, the default: a typed port is accepted", async () => {
    await expect(ports.assertPicked(client, { kind: "SEAPORT", data: typed })).resolves.toBeUndefined();
  });

  test("B: a typed port is refused, naming each field", async () => {
    mockMustPick.mockResolvedValue(true);
    await expect(ports.assertPicked(client, { kind: "SEAPORT", data: { ...typed, destination_place: { geo_place_id: ID } } })).rejects.toMatchObject({
      code: "PORT_NOT_PICKED", status: 422, details: { origin_location: ["choose the port from the list"] },
    });
    await expect(ports.assertPicked(client, { kind: "AIRPORT", data: typed })).rejects.toMatchObject({
      details: { origin_location: ["choose the airport from the list"], destination_location: ["choose the airport from the list"] },
    });
  });

  test("B: two picked ports pass, and the setting is not even read", async () => {
    mockMustPick.mockResolvedValue(true);
    await ports.assertPicked(client, { kind: "SEAPORT", data: picked });
    expect(mockMustPick).not.toHaveBeenCalled();
  });

  test("a route that is neither sea nor air is never asked for a port", async () => {
    mockMustPick.mockResolvedValue(true);
    await ports.assertPicked(client, { kind: null, data: typed });
  });

  test("the setting is one yes or no, and nothing else", () => {
    expect(websiteMessages.quotePortsSetting.safeParse({ must_pick: true }).success).toBe(true);
    expect(websiteMessages.quotePortsSetting.safeParse({ must_pick: "yes" }).success).toBe(false);
    expect(websiteMessages.quotePortsSetting.safeParse({ must_pick: true, other: 1 }).success).toBe(false);
  });
});

describe("Sales confirm a port", () => {
  const before = { origin_location: "Duala port", origin_place_id: null, destination_location: "Shanghai", destination_place_id: "p-sha" };

  test("a pick links the place, and the request reads its name", async () => {
    expect(await ports.endFields(client, { origin_place: { geo_place_id: ID } }, before)).toEqual({ origin_place_id: ID, origin_location: "Douala" });
  });

  test("a place nobody verified, or a retired one, is refused by field", async () => {
    for (const row of [{ ...DOUALA, verified_at: null }, { ...DOUALA, is_active: false }, undefined]) {
      mockFindByIds.mockResolvedValue(row ? [row] : []);
      await expect(ports.endFields(client, { origin_place: { geo_place_id: ID } }, before)).rejects.toMatchObject({
        code: "PORT_NOT_VERIFIED", status: 422, details: { origin_place: expect.any(Array) },
      });
    }
  });

  test("other words unlink the port they no longer name; the same words keep it", async () => {
    expect(await ports.endFields(client, { destination_location: "Ningbo" }, before)).toEqual({ destination_place_id: null });
    expect(await ports.endFields(client, { destination_location: "Shanghai" }, before)).toEqual({});
    expect(await ports.endFields(client, { destination_place: null }, before)).toEqual({ destination_place_id: null });
  });

  test("an edit that touches neither end writes neither", async () => {
    expect(await ports.endFields(client, { title: "x" }, before)).toEqual({});
  });

  test("the desk sends an id, never a coordinate, and may clear it", () => {
    const ok = (v) => quoteRequest.staffUpdate.safeParse({ origin_place: v }).success;
    expect(ok({ geo_place_id: ID })).toBe(true);
    expect(ok(null)).toBe(true);
    expect(ok({ geo_place_id: ID, latitude: 1 })).toBe(false);
    expect(ok("Douala")).toBe(false);
  });
});
