"use strict";
/** A place of collection or delivery: which fields ask for one, and what is never offered there. */
const { doorPlace } = require("@praxis/shared");

describe("which fields ask for a door", () => {
  test.each([
    ["the place of receipt", { column_name: "place_receipt" }],
    ["the place of delivery", { column_name: "place_delivery" }],
    ["a road file's destination, which is where it is delivered", { column_name: "place_delivery", facet_role: "DESTINATION" }],
    ["a tenant's own collection field", { facet_role: "COLLECTION" }],
  ])("%s", (_what, field) => expect(doorPlace.isDoorField(field)).toBe(true));

  test.each([
    ["a port of loading", { column_name: "pol", facet_role: "ORIGIN" }],
    ["a field that says which kinds it takes", { column_name: "place_delivery", ref_kind: "INLAND" }],
    ["nothing", null],
  ])("not %s", (_what, field) => expect(doorPlace.isDoorField(field)).toBe(false));
});

describe("what is never offered", () => {
  test.each([
    [{ name: "Douala", kind: "SEAPORT" }],
    [{ name: "Douala", kind: "AIRPORT" }],
    [{ name: "Port Autonome de Douala", kind: "OTHER" }],
    [{ name: "Aéroport International de Douala", kind: "OTHER", result_type: "amenity" }],
    [{ name: "Douala International Airport", kind: "ADDRESS", result_type: "amenity" }],
  ])("%j", (place) => expect(doorPlace.isPort(place)).toBe(true));

  test.each([
    [{ name: "Port-Gentil", kind: "CITY" }],
    [{ name: "Porto-Novo", kind: "OTHER" }],
    [{ name: "Rue du Port", kind: "ADDRESS", result_type: "street" }],
    [{ name: "Bonabéri, Douala", kind: "CITY" }],
    [{ name: "Airport Road", kind: "ADDRESS", result_type: "street" }],
  ])("%j is a place like another", (place) => expect(doorPlace.isPort(place)).toBe(false));
});

test("the driver's details are trimmed, and blank ones are nothing", () => {
  expect(doorPlace.contactOf({ contact_name: " Paul ", contact_phone: "", other: 1 })).toEqual({ contact_name: "Paul", contact_phone: null, gate_note: null });
  expect(doorPlace.hasContact({ contact_name: "  " })).toBe(false);
  expect(doorPlace.sameContact({ gate_note: "Blue gate" }, { gate_note: "Blue gate ", contact_name: "" })).toBe(true);
});
