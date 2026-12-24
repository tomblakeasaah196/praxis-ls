"use strict";
/**
 * Which kind of port a quote request names, and which of them is still to
 * confirm (tracker PRT-05). Worked out from the request, never stored.
 */
const quotePorts = require("../../src/modules/sales/quote_request/quote_request.port-rules");

const sea = {
  stage: "NEW", service_type_id: "st", service_mode: "SEA",
  origin_location: "Port of Somewhere", destination_location: "Douala",
  origin_place_id: null, destination_place_id: "p-dla",
};

describe("quotePorts.kindOf", () => {
  test("a sea service names seaports and an air service airports", () => {
    expect(quotePorts.kindOf(sea)).toBe("SEAPORT");
    expect(quotePorts.kindOf({ ...sea, service_mode: "AIR" })).toBe("AIRPORT");
  });

  test.each(["RAIL", "ROAD", "STORAGE", "CUSTOMS", "OTHER", null])("%s names no port", (mode) => {
    expect(quotePorts.kindOf({ ...sea, service_mode: mode })).toBeNull();
    expect(quotePorts.toConfirm({ ...sea, service_mode: mode })).toEqual([]);
  });

  test("a website request with no service type yet says the card it came through", () => {
    const desk = { ...sea, service_type_id: null, service_mode: null, quote_routing: { card: "AIR" } };
    expect(quotePorts.kindOf(desk)).toBe("AIRPORT");
    expect(quotePorts.toConfirm(desk)).toEqual(["origin"]);
  });

  test("a request that says neither names no port", () => {
    expect(quotePorts.kindOf({ ...sea, service_type_id: null, service_mode: null })).toBeNull();
    expect(quotePorts.kindOf(null)).toBeNull();
  });
});

describe("quotePorts.toConfirm", () => {
  test("words with no place behind them are to confirm, a linked port is not", () => {
    expect(quotePorts.toConfirm(sea)).toEqual(["origin"]);
    expect(quotePorts.toConfirm({ ...sea, origin_place_id: "p" })).toEqual([]);
    expect(quotePorts.toConfirm({ ...sea, destination_place_id: null })).toEqual(["origin", "destination"]);
  });

  test("an empty end is not to confirm: nothing was said about it", () => {
    expect(quotePorts.toConfirm({ ...sea, origin_location: "  " })).toEqual([]);
  });

  test("a won or lost request has none: its ports are the operations file's", () => {
    expect(quotePorts.toConfirm({ ...sea, stage: "WON" })).toEqual([]);
    expect(quotePorts.toConfirm({ ...sea, stage: "LOST" })).toEqual([]);
  });
});
