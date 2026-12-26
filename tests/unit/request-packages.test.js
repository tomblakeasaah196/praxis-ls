"use strict";
/**
 * The packages of an air request (retest of 22/12/2026, row E2E-19): how many
 * and how big, added up once for the website, the portal, the desk and the
 * paper (packages/shared/rules/packages.js).
 */
const { packageSizes, quoteRequest } = require("@praxis/shared");
const facts = require("../../src/modules/sales/quote_request/quote_request.facts");

const PALLETS = { qty: 2, length_cm: 120, width_cm: 80, height_cm: 100 };
const BOXES = { qty: 3, length_cm: 60, width_cm: 40, height_cm: 40.5 };

describe("what the packages add up to", () => {
  test("the count and the volume of every size", () => {
    expect(packageSizes.countOf([PALLETS, BOXES])).toBe(5);
    expect(packageSizes.volumeOf([PALLETS, BOXES])).toBe(2.2116);
  });

  test("no volume while one size is missing: part of the cargo would be priced as all of it", () => {
    expect(packageSizes.volumeOf([PALLETS, { qty: 3 }])).toBeNull();
    expect(packageSizes.countOf([PALLETS, { qty: 3 }])).toBe(5);
    expect(packageSizes.volumeOf([])).toBeNull();
  });

  test("the sizes win over a typed total, and a typed total stands alone without them", () => {
    expect(packageSizes.figures({ package_sizes: [PALLETS], package_count: 9, volume_cbm: 9 })).toMatchObject({ package_count: 2, volume_cbm: 1.92 });
    expect(packageSizes.figures({ package_count: 4, volume_cbm: 1.5 })).toEqual({ package_sizes: [], package_count: 4, volume_cbm: 1.5 });
    expect(packageSizes.figures({ package_sizes: [{ qty: 4 }], volume_cbm: 1.5 })).toMatchObject({ package_count: 4, volume_cbm: 1.5 });
  });
});

describe("how a person reads them", () => {
  const fr = (n) => String(n).replace(".", ",");
  test("one size is a phrase of its own; several follow the count", () => {
    expect(packageSizes.describe(2, [PALLETS], "en")).toBe("2 of 120 × 80 × 100 cm");
    expect(packageSizes.describe(5, [PALLETS, BOXES], "fr", fr)).toBe("5 (2 de 120 × 80 × 100 cm, 3 de 60 × 40 × 40,5 cm)");
  });

  test("the desk's corrected count is not contradicted by the sizes typed before", () => {
    expect(packageSizes.describe(7, [PALLETS, BOXES], "en")).toBe("7");
  });

  test("nothing at all when nothing was said", () => {
    expect(packageSizes.describe(null, null, "en")).toBe("");
    expect(packageSizes.describe(0, [], "en")).toBe("");
  });

  test("the request's facts say them in the reader's language", () => {
    const row = { packages: "5", volume: "2.2116", package_sizes: [PALLETS, BOXES] };
    expect(facts.values(row, "en").PACKAGES).toBe("5 (2 of 120 × 80 × 100 cm, 3 of 60 × 40 × 40.5 cm)");
    expect(facts.values(row, "fr").PACKAGES).toBe("5 (2 de 120 × 80 × 100 cm, 3 de 60 × 40 × 40,5 cm)");
  });
});

describe("what the two forms may send", () => {
  const web = { requester_name: "A. Client", requester_email: "a@client-example.test", website_service_id: "8d480c96-d730-49bd-a2c9-d40588719e24" };
  const portal = { website_service_id: "8d480c96-d730-49bd-a2c9-d40588719e24", origin_location: "Shanghai", destination_location: "Douala", documents: [{ doc_id: "8d480c96-d730-49bd-a2c9-d40588719e24", document_kind: "PROFORMA" }] };
  const errorsOf = (schema, body) => {
    const r = schema.safeParse(body);
    return r.success ? null : r.error.flatten().fieldErrors;
  };

  test.each([["the website", quoteRequest.publicQuote, web], ["the portal", quoteRequest.portalCreate, portal]])("%s sends sizes, or a volume, or neither", (_name, schema, body) => {
    expect(errorsOf(schema, body)).toBeNull();
    expect(errorsOf(schema, { ...body, package_sizes: [PALLETS, { qty: 3 }] })).toBeNull();
    expect(errorsOf(schema, { ...body, volume_cbm: 2.4 })).toBeNull();
    // Two sides are not a size anybody can price.
    expect(errorsOf(schema, { ...body, package_sizes: [{ qty: 2, length_cm: 120, width_cm: 80 }] })).toHaveProperty("package_sizes");
    expect(errorsOf(schema, { ...body, package_sizes: [{ qty: 0 }] })).toHaveProperty("package_sizes");
  });
});
