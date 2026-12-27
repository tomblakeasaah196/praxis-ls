"use strict";
/**
 * New Quote in the client portal (POR-01): the website's own form, sent by
 * somebody who has signed in.
 *
 * What has to hold:
 *   1. WHO is asking comes from the sign-in. A body that names a client, a
 *      company, a person or an address is refused, and what is filed carries
 *      the grant's client whatever the page did.
 *   2. An auditor's login cannot open the form or send it.
 *   3. EVERY active service can be asked for, each with its own fields: a route,
 *      a warehouse, or neither.
 *   4. It is filed by the same door as a website request: the engine decides the
 *      service, the Incoterm and the scope, and the team and client are told by
 *      quote_request.create.
 *   5. WHICH OFFICE answers is asked, by region, only of a company with active
 *      companies in several; left empty, the request goes where it always went.
 */
jest.mock("../../src/modules/sales/quote_request/quote_request.service", () => ({ create: jest.fn(), resolveEntityId: jest.fn() }));
jest.mock("../../src/modules/operations/service_type_web/service_type_web.repo", () => ({
  publicList: jest.fn(),
  membersOf: jest.fn(),
  routeRules: jest.fn(),
  unlistedTypes: jest.fn(),
  activeType: jest.fn(),
}));
jest.mock("../../src/modules/portal/portal.repo", () => ({ quoteRequester: jest.fn() }));
jest.mock("../../src/modules/sales/quote_request/quote_request.ports", () => ({ assertPicked: jest.fn() }));
jest.mock("../../src/shared/db/tx", () => ({ atomically: (_c, fn) => fn() }));

const quoteRequestService = require("../../src/modules/sales/quote_request/quote_request.service");
const webRepo = require("../../src/modules/operations/service_type_web/service_type_web.repo");
const portalRepo = require("../../src/modules/portal/portal.repo");
const requestPorts = require("../../src/modules/sales/quote_request/quote_request.ports");
const { STAGED_REF } = require("../../src/modules/sales/quote_request/quote_request.repo");
const quoteForm = require("../../src/modules/portal/portal_quote_form.service");
const { router } = require("../../src/modules/portal_auth/portal_auth.routes");
const { quoteRequest } = require("@praxis/shared");
const { DEFAULT_RULES } = require("@praxis/shared/rules/quote-engine");

const CLIENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const SEA = "33333333-3333-4333-8333-333333333333";
const STORE = "44444444-4444-4444-8444-444444444444";
const AGENT = "55555555-5555-4555-8555-555555555555";
const PLACE = "66666666-6666-4666-8666-666666666666";
const ENTITY = "77777777-7777-4777-8777-777777777777";
const user = { email: "ada@client.test", full_name: "Ada Buyer" };

const type = (over) => ({ territory: "INTERNATIONAL_IMPORT", transport_mode: "SEA", enquiry_shape: "ROUTE", incoterms: ["FOB", "CIF"], service_key: "X", ...over });
const TYPES = {
  [SEA]: type({ service_type_id: SEA, name_en: "Sea Freight Import", name_fr: "Import maritime", service_key: "SEA_FREIGHT_IMPORT" }),
  [STORE]: type({ service_type_id: STORE, name_en: "Warehousing", name_fr: "Entreposage", transport_mode: "STORAGE", territory: null, enquiry_shape: "STORAGE", incoterms: [], service_key: "WAREHOUSING" }),
  [AGENT]: type({ service_type_id: AGENT, name_en: "Business Representation", name_fr: "Représentation", transport_mode: "OTHER", territory: null, enquiry_shape: "NONE", incoterms: [], service_key: "BUSINESS_REPRESENTATION" }),
};

/** A database that knows no published website service, one place, and one entity unless told otherwise. */
const db = (companies = [{ entity_id: ENTITY, code: "MAIN" }]) => {
  const c = {
    calls: [],
    query: jest.fn(async (sql, params) => {
      c.calls.push({ sql, params });
      if (/FROM corporate_entity/.test(sql)) return { rows: companies };
      if (/FROM geo_place/.test(sql)) return { rows: params && params.includes(PLACE) ? [{ geo_place_id: PLACE, kind: "SEAPORT" }] : [] };
      return { rows: [] };
    }),
  };
  return c;
};

beforeEach(() => {
  jest.clearAllMocks();
  webRepo.publicList.mockResolvedValue([]);
  webRepo.membersOf.mockResolvedValue([]);
  webRepo.routeRules.mockResolvedValue(DEFAULT_RULES);
  webRepo.unlistedTypes.mockResolvedValue(Object.values(TYPES));
  webRepo.activeType.mockImplementation(async (_c, id) => TYPES[id] || null);
  portalRepo.quoteRequester.mockResolvedValue({ company: "Client A", contact_name: "Ada B.", phone: "+1 555 0111" });
  quoteRequestService.resolveEntityId.mockResolvedValue(ENTITY);
  quoteRequestService.create.mockResolvedValue({ quote_request_id: "q1", public_ref: "RQ-1" });
});

const send = (data, over = {}) => quoteForm.send(db(), { clientId: CLIENT, data, user, language: "fr", ...over });
const filed = () => quoteRequestService.create.mock.calls[0][1];
const seaBody = {
  website_service_id: SEA,
  quote_answers: { knows: "YES", incoterm: "CIF" },
  origin_location: "Shanghai",
  destination_location: "Douala",
};

describe("who is asking comes from the sign-in, never from the page", () => {
  test.each([
    ["a client", { client_id: OTHER }],
    ["a company", { requester_company: "Somebody Else" }],
    ["a name", { requester_name: "Somebody Else" }],
    ["an address", { requester_email: "other@client.test" }],
    ["one of our companies", { entity_id: ENTITY }],
    ["a channel", { intake_channel: "WEBSITE" }],
    ["a stage", { stage: "WON" }],
  ])("a body that carries %s is refused, not ignored", (_what, extra) => {
    expect(quoteRequest.portalCreate.safeParse(seaBody).success).toBe(true);
    expect(quoteRequest.portalCreate.safeParse({ ...seaBody, ...extra }).success).toBe(false);
  });

  test("what is filed names the grant's client even if a body got through with another", async () => {
    await send({ ...seaBody, client_id: OTHER, requester_name: "X", requester_email: "x@x.test", intake_channel: "WEBSITE", entity_id: OTHER });
    expect(filed().data).toMatchObject({
      client_id: CLIENT,
      intake_channel: "PORTAL",
      entity_id: ENTITY,
      requester_name: "Ada Buyer",
      requester_email: user.email,
      requester_phone: "+1 555 0111",
    });
  });

  test("the phone is the one line they may correct", async () => {
    await send({ ...seaBody, requester_phone: "+1 555 0199" });
    expect(filed().data.requester_phone).toBe("+1 555 0199");
  });

  test("the form shows the same details, and the contact's name when the login has none", async () => {
    expect((await quoteForm.form(db(), { clientId: CLIENT, user })).requester).toEqual({
      company: "Client A", name: "Ada Buyer", email: user.email, phone: "+1 555 0111",
    });
    const nameless = await quoteForm.form(db(), { clientId: CLIENT, user: { email: user.email, full_name: null } });
    expect(nameless.requester.name).toBe("Ada B.");
    expect(portalRepo.quoteRequester).toHaveBeenLastCalledWith(expect.anything(), { clientId: CLIENT, email: user.email });
  });

  test("without a client there is no form and no request", async () => {
    await expect(quoteForm.form(db(), { clientId: null, user })).rejects.toMatchObject({ code: "CLIENT_REQUIRED" });
    await expect(send(seaBody, { clientId: null })).rejects.toMatchObject({ code: "CLIENT_REQUIRED" });
    expect(quoteRequestService.create).not.toHaveBeenCalled();
  });

  test("a document is linked only as one this client put up", async () => {
    const documents = [{ doc_id: PLACE, document_kind: "PROFORMA" }];
    await send({ ...seaBody, documents });
    // quote_request.create refuses any id that is not this client's own upload.
    expect(filed().options).toEqual({ documents: { docs: documents, fromRef: STAGED_REF, clientId: CLIENT } });
  });
});

describe("only a client's login reaches it", () => {
  const gate = (method, path, name = "portalAuthCheck") => {
    const layer = router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
    return layer.route.stack.find((s) => s.handle.name === name).handle;
  };
  const ROUTES = [
    ["get", "/client/quote-form"],
    ["post", "/client/quote-requests"],
    ["post", "/client/quote-requests/documents"],
  ];
  test.each(ROUTES)("%s %s asks for a CLIENT grant, which an auditor's login does not have", (method, path) => {
    expect(gate(method, path).portal).toBe("CLIENT");
  });

  test.each(ROUTES)("%s %s is for a colleague who sees shipments, as the portal's own menu has it", (method, path) => {
    const pass = (scope) => {
      const next = jest.fn();
      gate(method, path, "portalScopeCheck")({ portal: { scope } }, {}, next);
      return next.mock.calls.length;
    };
    expect(pass("ALL")).toBe(1);
    expect(pass("OPERATIONS")).toBe(1);
    expect(() => pass("BILLING")).toThrow(expect.objectContaining({ code: "PORTAL_SCOPE", status: 403 }));
  });

  test("the old form's three routes are gone", () => {
    const paths = router.stack.filter((l) => l.route).map((l) => l.route.path);
    expect(paths).not.toEqual(expect.arrayContaining(["/client/quote-services"]));
    expect(paths).not.toEqual(expect.arrayContaining(["/client/quote-requests/fill"]));
    expect(paths).not.toEqual(expect.arrayContaining(["/client/places"]));
  });
});

describe("every active service can be asked for", () => {
  test("those the website does not offer are listed after its own, under a heading each", async () => {
    const { groups } = await quoteForm.form(db(), { clientId: CLIENT, user });
    expect(groups.map((g) => [g.name_en, g.name_fr, g.services.map((s) => s.name_en)])).toEqual([
      ["Sea", "Maritime", ["Sea Freight Import"]],
      ["Storage", "Entreposage", ["Warehousing"]],
      ["Other Services", "Autres services", ["Business Representation"]],
    ]);
    // Each carries what the shared form reads: its fields and the engine's view.
    expect(groups.flatMap((g) => g.services).map((s) => [s.enquiry_shape, s.quote.asks])).toEqual([["ROUTE", true], ["STORAGE", false], ["NONE", false]]);
  });

  test("a service the website does not offer is filed as itself, and under no website service", async () => {
    await send(seaBody);
    expect(filed().data).toMatchObject({ service_type_id: SEA, incoterm: "CIF", website_service_id: null });
    expect(filed().data.quote_routing).toMatchObject({ website_service_name: null, card: "SEA" });
    expect(filed().data.quote_answers).toBeUndefined();
  });

  test("where the scope is for a person to look at, the service they named goes with it in words", async () => {
    // Collected from the supplier and left at the port: no rule decides it.
    await send({ ...seaBody, quote_answers: { knows: "NO", start: "SUPPLIER_PREMISES", end: "ORIGIN_PORT" } });
    expect(filed().data).toMatchObject({ service_type_id: undefined, service_category: "Sea Freight Import", quote_routing: { outcome: "DESK" } });
  });

  test("storage asks for a place to store it, and nothing of a route", async () => {
    await expect(send({ website_service_id: STORE })).rejects.toMatchObject({ code: "VALIDATION_ERROR", details: { warehouse_location: expect.anything() } });
    await send({ website_service_id: STORE, warehouse_location: "Douala" });
    expect(filed().data).toMatchObject({ service_type_id: STORE, warehouse_location: "Douala", incoterm: "N/A" });
  });

  test("a service with no movement asks for neither", async () => {
    await send({ website_service_id: AGENT, cargo_description: "An agent in town" });
    expect(filed().data).toMatchObject({ service_type_id: AGENT, incoterm: "N/A" });
  });

  test("a route needs both its ends", async () => {
    await expect(send({ ...seaBody, destination_location: undefined })).rejects.toMatchObject({ status: 422, details: { destination_location: expect.anything() } });
    expect(quoteRequestService.create).not.toHaveBeenCalled();
  });

  test("an inactive or unknown service, and an answer nobody offered, are refused", async () => {
    await expect(send({ ...seaBody, website_service_id: OTHER })).rejects.toMatchObject({ code: "SERVICE_TYPE_INVALID" });
    await expect(send({ ...seaBody, quote_answers: { knows: "YES", incoterm: "EXW" } })).rejects.toMatchObject({ status: 422 });
    await expect(send({ ...seaBody, quote_answers: {} })).rejects.toMatchObject({ status: 422 });
    expect(quoteRequestService.create).not.toHaveBeenCalled();
  });

  test("a company with no active service yet takes it in words", async () => {
    await send({ service_category: "Moving house", origin_location: "Kribi", destination_location: "Douala" });
    expect(filed().data).toMatchObject({ client_id: CLIENT, service_category: "Moving house", incoterm: "TBD" });
  });
});

describe("which office answers (owner decision, 27/12/2026)", () => {
  // As the database gives them: the group's parent first, then the oldest.
  const COMPANIES = [
    { entity_id: ENTITY, country_code: "CM" },
    { entity_id: OTHER, country_code: "FR" },
    { entity_id: STORE, country_code: "DE" },
  ];
  const ask = (data, companies = COMPANIES) => quoteForm.send(db(companies), { clientId: CLIENT, data, user, language: "en" });
  const refused = async (companies, region) => {
    await expect(ask({ ...seaBody, office_region: region }, companies)).rejects.toMatchObject({
      code: "OFFICE_NOT_OFFERED", status: 422, details: { office_region: expect.anything() },
    });
    expect(quoteRequestService.create).not.toHaveBeenCalled();
  };

  test("the form offers one per region, by the region's name and nothing else", async () => {
    const { offices } = await quoteForm.form(db(COMPANIES), { clientId: CLIENT, user });
    expect(offices).toEqual([
      { region: "CEMAC", name_en: "CEMAC Office", name_fr: "Bureau CEMAC" },
      { region: "EUROPE", name_en: "European Office", name_fr: "Bureau européen" },
    ]);
  });

  test("the form asks nothing when every company is in one region", async () => {
    for (const companies of [[{ entity_id: ENTITY, country_code: "CM" }], [{ entity_id: ENTITY, country_code: "CM" }, { entity_id: OTHER, country_code: "GA" }]]) {
      expect((await quoteForm.form(db(companies), { clientId: CLIENT, user })).offices).toEqual([]);
    }
  });

  test("only an active company is an office, the group's parent before the oldest", async () => {
    const c = db(COMPANIES);
    await quoteForm.form(c, { clientId: CLIENT, user });
    const { sql } = c.calls.find((x) => /country_code FROM corporate_entity/.test(x.sql));
    expect(sql).toMatch(/WHERE is_active IS NOT false/);
    expect(sql).toMatch(/ORDER BY is_group_parent DESC NULLS LAST, created_at ASC/);
  });

  test("a region chosen files the request under the first company of it, and keeps what was said", async () => {
    await ask({ ...seaBody, office_region: "EUROPE" });
    expect(filed().data).toMatchObject({ entity_id: OTHER, office_choice: "EUROPE" });
    expect(filed().data.office_region).toBeUndefined();
  });

  test("left empty, the team decides: the company is today's, and the request says so", async () => {
    await ask(seaBody);
    expect(filed().data).toMatchObject({ entity_id: ENTITY, office_choice: "TEAM" });
  });

  test("a client who was not asked is not said to have left it to us", async () => {
    await send(seaBody);
    expect(filed().data).toMatchObject({ entity_id: ENTITY, office_choice: null });
  });

  test("a region with no active company of ours is refused, not answered by another", () => refused(COMPANIES, "ASIA"));

  test("a region is refused when there is no choice to make", () => refused([{ entity_id: ENTITY, country_code: "CM" }], "CEMAC"));

  test("a body names a region, and nothing that is not one", () => {
    const parse = (office_region) => quoteRequest.portalCreate.safeParse({ ...seaBody, office_region }).success;
    expect(parse("EUROPE")).toBe(true);
    for (const wrong of ["TEAM", "FR", "France", "", OTHER]) expect(parse(wrong)).toBe(false);
  });

  test("the website's form does not ask, and staff cannot write what a client said", () => {
    expect(quoteRequest.publicQuote.safeParse({ incoterm: "FOB" }).success).toBe(true);
    expect(quoteRequest.publicQuote.safeParse({ incoterm: "FOB", office_region: "EUROPE" }).success).toBe(false);
    expect(quoteRequest.staffUpdate.parse({ office_choice: "EUROPE" })).toEqual({});
    expect(quoteRequest.staffCreate.parse({ office_choice: "EUROPE" })).toEqual({});
    expect(jest.requireActual("../../src/modules/sales/quote_request/quote_request.repo").WRITABLE).not.toContain("office_choice");
  });
});

describe("the ports and the language", () => {
  test("a sea route is asked for its ports by the company's own rule, before anything is written", async () => {
    requestPorts.assertPicked.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "PORT_NOT_PICKED" }));
    await expect(send(seaBody)).rejects.toMatchObject({ code: "PORT_NOT_PICKED" });
    expect(requestPorts.assertPicked).toHaveBeenCalledWith(expect.anything(), { kind: "SEAPORT", data: expect.objectContaining({ origin_location: "Shanghai" }) });
    expect(quoteRequestService.create).not.toHaveBeenCalled();
  });

  test("a place that is not on the shared list costs its pin, never the request", async () => {
    await send({ ...seaBody, origin_place: { geo_place_id: PLACE, query: "Shanghai" }, destination_place: { geo_place_id: OTHER, query: "Douala" } });
    expect(filed().data).toMatchObject({ origin_place_id: PLACE, destination_place_id: null, destination_location: "Douala" });
  });

  test("the language it was written in is kept for what is sent back", async () => {
    const c = db();
    await quoteForm.send(c, { clientId: CLIENT, data: seaBody, user, language: "fr" });
    const kept = c.calls.find((x) => /SET requester_language/.test(x.sql));
    expect(kept.params).toEqual(["q1", "FR"]);
  });
});
