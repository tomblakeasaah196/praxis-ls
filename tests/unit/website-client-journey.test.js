"use strict";
/**
 * The website and the client's journey (E2E rows 04, 15, 16, 19, 25, 36, 37).
 *
 *   04  a missing signing secret is said plainly and checked by Monitor;
 *   15  Finance is told what a draft client still needs;
 *   16  the client's emails are in their language, never both, with no dash;
 *   19  an airport field reads the catalogue, and a pick by id is checked;
 *   25  the signing code names the quotation number and the company;
 *   36  the file's departure reads the place it links to;
 *   37  the shipment answers are checked, saved and put on the file.
 */
jest.mock("../../src/modules/notification/notification.service", () => ({
  notifyMany: jest.fn(async () => undefined),
  notify: jest.fn(async () => undefined),
}));
jest.mock("../../src/modules/notification/notification.repo", () => ({
  recipientsWithPermission: jest.fn(async () => []),
  namesOf: jest.fn(async (_c, ids) => ids.map((u) => `Name of ${u}`)),
}));
jest.mock("../../src/modules/operations/operations_file/operations_file.repo", () => ({
  update: jest.fn(async (_c, id, patch) => ({ dossier_id: id, ...patch })),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => undefined),
  audit: jest.fn(async () => undefined),
  resolveActorId: async (_c, id) => id || null,
}));
jest.mock("../../src/modules/operations/geo_place/geo_place.repo", () => ({ search: jest.fn() }));

const { shipmentStart } = require("@praxis/shared");
const tokens = require("../../src/services/signatures/tokens");
const { CHECKS } = require("../../src/services/platform/monitoring-checks.service");
const { notifyMany } = require("../../src/modules/notification/notification.service");
const fileRepo = require("../../src/modules/operations/operations_file/operations_file.repo");
const geoRepo = require("../../src/modules/operations/geo_place/geo_place.repo");
const notificationRepo = require("../../src/modules/notification/notification.repo");
const { remindToCompleteDraft } = require("../../src/modules/master/party-lifecycle.service");
const { alignPlaces, routeOf } = require("../../src/modules/sales/quote_request/quote_request.win");
const shipment = require("../../src/modules/sales/quote_request/quote_request.shipment-start");
const clientMail = require("../../src/modules/commercial/quotation_public/client-mail");
const sigMail = require("../../src/modules/vault/signature_request/signature_request.mail");
const geoPublic = require("../../src/modules/operations/geo_place_public/geo_place_public.service");
const { resolvePlace } = require("../../src/modules/sales/public_intake/public_intake.service");

const DASH = /[–—]|--/;
const fakeClient = (answer = () => ({ rows: [] })) => {
  const calls = [];
  return { calls, query: jest.fn(async (sql, params) => { calls.push({ sql: String(sql), params }); return answer(String(sql), params); }) };
};

beforeEach(() => jest.clearAllMocks());

describe("E2E-04: the signing secret", () => {
  const saved = process.env.SIGNATURE_TOKEN_PEPPER;
  afterEach(() => { if (saved === undefined) delete process.env.SIGNATURE_TOKEN_PEPPER; else process.env.SIGNATURE_TOKEN_PEPPER = saved; });

  test("ready only with a secret of 32 characters or more, and never throws", () => {
    delete process.env.SIGNATURE_TOKEN_PEPPER;
    expect(tokens.signingReady()).toBe(false);
    process.env.SIGNATURE_TOKEN_PEPPER = "short";
    expect(tokens.signingReady()).toBe(false);
    process.env.SIGNATURE_TOKEN_PEPPER = "x".repeat(32);
    expect(tokens.signingReady()).toBe(true);
  });

  test("Monitor's Online Signing check is down without it, up with it", async () => {
    const check = CHECKS.find((c) => c.key === "signing");
    expect(check).toBeTruthy();
    delete process.env.SIGNATURE_TOKEN_PEPPER;
    expect(await check.run()).toMatchObject({ state: "down" });
    process.env.SIGNATURE_TOKEN_PEPPER = "y".repeat(40);
    expect(await check.run()).toMatchObject({ state: "up" });
  });

  test("the signing kit refuses up front with a sentence the client can act on", async () => {
    delete process.env.SIGNATURE_TOKEN_PEPPER;
    const kit = require("../../src/modules/portal/portal_signing");
    const err = kit.signingUnavailable();
    expect(err).toMatchObject({ code: "SIGNING_UNAVAILABLE", status: 503 });
    expect(err.message).toMatch(/Reply to the email/);
    expect(err.message).not.toMatch(DASH);
  });
});

describe("E2E-15, E2E-44: a draft client made by a website win", () => {
  /** Who holds what: `{ "MOD-51:create": [...], "MOD-03:edit": [...] }`. */
  const holding = (held) => notificationRepo.recipientsWithPermission.mockImplementation(async (_c, mod, action) => held[`${mod}:${action}`] || []);
  const c = fakeClient();

  test("Finance is found by what a person may DO, whatever the tenant calls the role, and named back", async () => {
    // CEO1 may edit clients but not invoice; F3 invoices but may not edit a client.
    holding({ "MOD-51:create": ["F1", "F2", "F3"], "MOD-03:edit": ["CEO1", "F2", "F1"] });
    const out = await remindToCompleteDraft(c, { clientId: "C1", clientName: "Sahel Traders", stillRequired: ["NIU", "RCCM", "Phone"], fileRef: "IMP-2026-0007" });
    expect(out).toEqual({ told: ["F1", "F2"], names: ["Name of F1", "Name of F2"], finance: true });
    const [, people, msg] = notifyMany.mock.calls[0];
    expect(people).toEqual(["F1", "F2"]);
    expect(msg).toMatchObject({ entityRef: "client:C1", url: "/master/clients?focus=C1", priority: "HIGH", confirmCommitted: true });
    expect(msg.title).toBe("Sahel Traders: complete before the first invoice");
    expect(msg.body).toBe("Still required: NIU, RCCM, Phone. Operations file IMP-2026-0007 is open.");
    // No list of role codes is read any more: nobody at the tenant held one.
    expect(c.query).not.toHaveBeenCalled();
  });

  test("when nobody holds both, whoever may invoice is asked: the missing details stop them", async () => {
    holding({ "MOD-51:create": ["F3"], "MOD-03:edit": ["CEO1"] });
    expect((await remindToCompleteDraft(c, { clientId: "C1", stillRequired: ["NIU"], fallbackUserIds: ["U9"] })).told).toEqual(["F3"]);
  });

  test("with no one in Finance the deal's owner is told, and the answer says it was not Finance", async () => {
    holding({});
    expect(await remindToCompleteDraft(c, { clientId: "C1", stillRequired: ["NIU"], fallbackUserIds: [null, "U9", "U8"] }))
      .toEqual({ told: ["U9"], names: ["Name of U9"], finance: false });
    expect(notifyMany.mock.calls[0][1]).toEqual(["U9"]);
  });

  test("nothing is sent when nothing is missing, or when there is nobody to tell", async () => {
    holding({});
    const nobody = { told: [], names: [], finance: false };
    expect(await remindToCompleteDraft(c, { clientId: "C1", stillRequired: [], fallbackUserIds: ["U9"] })).toEqual(nobody);
    expect(await remindToCompleteDraft(c, { clientId: "C1", stillRequired: ["NIU"] })).toEqual(nobody);
    expect(notifyMany).not.toHaveBeenCalled();
  });

  test("a failure is swallowed: the win and the file stand, and nobody is said to have been told", async () => {
    notificationRepo.recipientsWithPermission.mockImplementation(async () => { throw new Error("db down"); });
    await expect(remindToCompleteDraft(c, { clientId: "C1", stillRequired: ["NIU"], fallbackUserIds: ["U9"] })).resolves.toEqual({ told: [], names: [], finance: false });
  });
});

describe("E2E-36: the file's departure reads the place it links to", () => {
  test("the route carries the request's places to the file", () => {
    expect(routeOf({ origin_location: "shanghai pudong", destination_location: "DLA", origin_place_id: "P1", destination_place_id: "P2" }))
      .toMatchObject({ pol: "shanghai pudong", pod: "DLA", pol_place_id: "P1", pod_place_id: "P2" });
  });

  test("text that differs from its linked place is rewritten to the place's name", async () => {
    const c = fakeClient(() => ({ rows: [{ geo_place_id: "P1", name: "Shanghai Pudong" }, { geo_place_id: "P2", name: "Douala" }] }));
    const out = await alignPlaces(c, { dossier_id: "D1", pol: "shanghai", pod: "Douala", pol_place_id: "P1", pod_place_id: "P2" });
    expect(fileRepo.update).toHaveBeenCalledWith(c, "D1", { pol: "Shanghai Pudong" });
    expect(out.pol).toBe("Shanghai Pudong");
  });

  test("a file with no linked place is left as it is", async () => {
    const c = fakeClient();
    const file = { dossier_id: "D1", pol: "Antwerp", pod: "Douala" };
    expect(await alignPlaces(c, file)).toBe(file);
    expect(c.query).not.toHaveBeenCalled();
  });
});

describe("E2E-37: the client's shipment answers", () => {
  test("every answer is optional; blanks are dropped; nonsense is refused", () => {
    expect(shipmentStart.answers.parse({})).toEqual({});
    expect(shipmentStart.answers.parse({ pickup_contact_name: "  ", cargo_ready_date: "2026-12-20" })).toEqual({ cargo_ready_date: "2026-12-20" });
    expect(shipmentStart.answers.safeParse({ cargo_ready_date: "20/12/2026" }).success).toBe(false);
    expect(shipmentStart.answers.safeParse({ pickup_contact_phone: "call me" }).success).toBe(false);
    expect(shipmentStart.answers.safeParse({ anything: "else" }).success).toBe(false);
  });

  test("saved on the request, and put on the file when it is already open", async () => {
    const c = fakeClient((sql) => (/UPDATE quote_request/.test(sql) ? { rows: [{ dossier_id: "D1" }] } : { rows: [] }));
    await shipment.save(c, { quoteRequestId: "Q1", answers: { cargo_ready_date: "2026-12-20", delivery_contact_name: "Paul Ewane" } });
    expect(c.calls[0].sql).toMatch(/shipment_start/);
    expect(fileRepo.update).toHaveBeenCalledWith(c, "D1", expect.objectContaining({ cargo_ready_date: "2026-12-20", delivery_contact_name: "Paul Ewane" }));
  });
});

describe("E2E-16: the client's emails", () => {
  test("one language each, never both, and no dash a client reads", () => {
    const en = clientMail.composeAck({ name: "Ada", reference: "SQ-2026-0042", company: "Acme Logistics", language: "EN" });
    const fr = clientMail.composeAck({ name: "Ada", reference: "SQ-2026-0042", company: "Acme Logistics", language: "FR" });
    expect(en.subject).toBe("We received your request SQ-2026-0042");
    expect(fr.subject).toBe("Nous avons bien reçu votre demande SQ-2026-0042");
    expect(en.lines.join(" ")).not.toMatch(/Bonjour|Merci/);
    expect(fr.lines.join(" ")).not.toMatch(/Hello|Thank you/);
    const conf = clientMail.composeConfirmation({ name: "Ada", number: "SLAS-QTE-2026-0009", company: "Acme Logistics", language: "EN" });
    expect(conf.subject).toMatch(/SLAS-QTE-2026-0009/);
    for (const m of [en, fr, conf]) expect([m.subject, ...m.lines].join(" ")).not.toMatch(DASH);
  });
});

describe("E2E-25: the signing code email", () => {
  test("names the quotation number and the company", () => {
    const mail = sigMail.otpEmail({
      party: { full_name: "Marie Nguema" }, request: { entity_ref: "quotation:Q1", title: "Quotation" },
      code: "123456", tenantName: "Tenant", language: "en", docNumber: "SLAS-QTE-2026-0009", company: "Acme Logistics",
    });
    expect(mail.subject).toMatch(/SLAS-QTE-2026-0009/);
    expect(mail.text).toMatch(/SLAS-QTE-2026-0009/);
    expect(mail.text).toMatch(/for Acme Logistics/);
  });
});

describe("E2E-19: airports from the catalogue", () => {
  test("an airport search returns catalogue rows by id, confirmed ones only", async () => {
    geoRepo.search.mockResolvedValue([{ geo_place_id: "A1", name: "Shanghai Pudong", formatted: "PVG · Shanghai Pudong airport, Shanghai", country: "CN", latitude: "31.14", longitude: "121.8", kind: "AIRPORT" }]);
    const out = await geoPublic.searchCatalogue({}, "PVG", { kind: "AIRPORT", limit: 5 });
    expect(geoRepo.search).toHaveBeenCalledWith({}, expect.objectContaining({ q: "PVG", kinds: ["AIRPORT"], confirmedOnly: true }));
    expect(out).toMatchObject({ status: "OK", results: [{ geo_place_id: "A1", provider_place_id: null, latitude: 31.14 }] });
    expect(await geoPublic.searchCatalogue({}, "P", { kind: "AIRPORT" })).toMatchObject({ status: "TOO_SHORT", results: [] });
  });

  test("a pick by id is kept only when it is an active, confirmed public port", async () => {
    const ok = fakeClient(() => ({ rows: [{ geo_place_id: "A1" }] }));
    expect(await resolvePlace(ok, { geo_place_id: "A1" }, "origin")).toBe("A1");
    expect(ok.calls[0].params[1]).toEqual(["AIRPORT", "SEAPORT"]);
    const no = fakeClient();
    expect(await resolvePlace(no, { geo_place_id: "DOOR" }, "origin")).toBeNull();
  });
});
