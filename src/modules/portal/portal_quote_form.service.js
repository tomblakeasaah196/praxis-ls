/**
 * New Quote in the client portal (POR-01): the website's own form, filled with
 * what the sign-in says.
 *
 * `form` is what the page draws it from, `send` is what a sent one becomes. The
 * request lands where a website request does, by the same two steps: the quote
 * engine decides the service, the Incoterm and the scope from the answers
 * (public_intake.routeQuote), and quote_request.create files it, gives the team
 * its task and announces it. What differs is who is asking and what they are
 * offered:
 *
 *   WHO    the grant and the signed-in login, never the page. The schema refuses
 *          a client, a company, a name or an address in the body; the phone is
 *          the one line a client may correct.
 *   WHAT   every ACTIVE service. The website sells what the tenant markets; an
 *          existing client may need one it does not.
 *   WHERE  which of the company's offices should answer, by region, when it has
 *          active companies in more than one (owner decision, 27/12/2026). Asked
 *          of a signed-in client only, never on the website, and never
 *          answered with a company, a town or a country. Left to the team, the
 *          request goes where every request went before.
 */
"use strict";

const intake = require("../sales/public_intake/public_intake.service");
const { portMustBePicked } = require("../sales/public_intake/website-messages.settings");
const quoteRequest = require("../sales/quote_request/quote_request.service");
const { STAGED_REF } = require("../sales/quote_request/quote_request.repo");
const requestPorts = require("../sales/quote_request/quote_request.ports");
const webRepo = require("../operations/service_type_web/service_type_web.repo");
const websiteService = require("../operations/service_type_web/website-service");
const { groupServices } = require("../operations/service_type_web_public/service_type_web_public.service");
const entities = require("../master/corporate_entity/corporate_entity.repo");
const doorPlaces = require("../operations/door_place/door_place.service");
const repo = require("./portal.repo");
const { incoterms, officeRegion, quotePorts } = require("@praxis/shared");
const { atomically } = require("../../shared/db/tx");
const { AppError } = require("../../utils/errors");

const requireClient = (clientId) => {
  if (!clientId) throw new AppError("CLIENT_REQUIRED", "client_id required", 422);
};

/** Who is asking, as the request will say it. The form shows exactly this. */
async function requesterOf(client, { clientId, user = {} }) {
  const known = (await repo.quoteRequester(client, { clientId, email: user.email || null })) || {};
  return {
    company: known.company || null,
    name: user.full_name || known.contact_name || user.email || null,
    email: user.email || null,
    phone: known.phone || null,
  };
}

/** Every service a client may ask for: the website's, as the website lists them, then the others. */
async function services(client) {
  const rows = await webRepo.publicList(client);
  const quote = await websiteService.descriptorsFor(client, rows);
  const { groups } = groupServices(rows, (row) => websiteService.formCard(row, quote));
  return [...groups, ...(await websiteService.unlistedGroups(client))];
}

/** The same list for the AI: names and headings, without the engine's rules. */
async function offered(client) {
  return (await services(client)).map((g) => ({
    heading_en: g.name_en,
    heading_fr: g.name_fr,
    services: g.services.map((s) => ({ name_en: s.name_en, name_fr: s.name_fr, card: s.card, enquiry_shape: s.enquiry_shape })),
  }));
}

/** The offices a client may choose from: none when the company is in one region only. */
const offices = async (client) => officeRegion.officesOf(await entities.activeInOrder(client));

async function form(client, { clientId, user = {} }) {
  requireClient(clientId);
  return {
    groups: await services(client),
    requester: await requesterOf(client, { clientId, user }),
    port_must_pick: await portMustBePicked(client),
    // The region and its name. Which company that is stays with us.
    offices: (await offices(client)).map(({ region, name_en, name_fr }) => ({ region, name_en, name_fr })),
    // Where their goods were collected and delivered before, by name alone.
    places: await doorPlaces.namesFor(client, clientId),
  };
}

/**
 * The company a request goes to, and what the client said about it: the region
 * they chose, TEAM when they were asked and left it to us, null when they were
 * not asked. A region is only ever one the form offers now: a company closed
 * since the page was opened is said, not replaced by another in silence.
 */
async function officeFor(client, region) {
  const offered = await offices(client);
  if (region) {
    const office = offered.find((o) => o.region === region);
    if (!office) {
      throw new AppError("OFFICE_NOT_OFFERED", "That office cannot be chosen any more. Choose another one, or let the team decide.", 422, {
        office_region: ["not an office on offer"],
      });
    }
    return { entity_id: office.entity_id, office_choice: region };
  }
  return { entity_id: await intake.websiteEntityId(client, {}), office_choice: offered.length ? officeRegion.TEAM : null };
}

/** The ends the form asked for and the body does not carry. */
function missingEnds(shape, data) {
  const given = (end) => Boolean(String(data[`${end}_location`] || "").trim());
  const out = {};
  if (shape === "ROUTE") {
    if (!given("origin")) out.origin_location = ["where it starts"];
    if (!given("destination")) out.destination_location = ["where it goes"];
  }
  if (shape === "STORAGE" && !given("warehouse")) out.warehouse_location = ["where it is stored"];
  return out;
}

async function send(client, { clientId, data, user = {}, language = null }) {
  requireClient(clientId);
  const routed = data.website_service_id ? await intake.routeQuote(client, data, { everyActive: true }) : null;
  // The form's own reading: what it asked for is what is owed. In words only
  // (no active service yet), a warehouse is storage and anything else a route.
  const shape = routed ? routed.asked.enquiry_shape : data.warehouse_location ? "STORAGE" : "ROUTE";
  const missing = missingEnds(shape, data);
  if (Object.keys(missing).length) throw new AppError("VALIDATION_ERROR", "Say where the goods go", 422, missing);
  const office = await officeFor(client, data.office_region);

  // Both before the transaction opens: a worldwide pick is a provider call. A
  // pick that does not resolve costs the pin, never the request.
  const isRoute = shape === "ROUTE";
  const portKind = isRoute && routed ? quotePorts.kindOfCard(routed.asked.card) : null;
  await requestPorts.assertPicked(client, { kind: portKind, data });
  const pin = async (end, kind = null) => {
    const named = isRoute && data[`${end}_location`];
    if (!named) return null;
    const picked = await intake.resolvePlace(client, data[`${end}_place`], end, kind);
    // One of their own places is sent by its name, and looked up among theirs only.
    return picked || (kind ? null : doorPlaces.ownPoint(client, { clientId, name: named }));
  };
  const originPlaceId = await pin("origin", portKind);
  const destinationPlaceId = await pin("destination", portKind);
  const deliveryPlaceId = await pin("delivery");
  const who = await requesterOf(client, { clientId, user });

  return atomically(client, async () => {
    const row = await quoteRequest.create(client, {
      data: {
        incoterm: isRoute ? incoterms.NOT_SURE : incoterms.NOT_APPLICABLE,
        ...data,
        ...(routed ? routed.fields : {}),
        origin_place_id: originPlaceId,
        destination_place_id: destinationPlaceId,
        delivery_place_id: deliveryPlaceId,
        // The picks and the answers are not columns; what they led to is above.
        origin_place: undefined,
        destination_place: undefined,
        delivery_place: undefined,
        quote_answers: undefined,
        documents: undefined,
        office_region: undefined,
        ...office,
        client_id: clientId,
        intake_channel: "PORTAL",
        requester_name: who.name,
        requester_email: who.email,
        requester_phone: data.requester_phone || who.phone,
      },
      actor: {},
      options: { documents: { docs: data.documents || [], fromRef: STAGED_REF, clientId } },
    });
    await intake.keepLanguage(client, row.quote_request_id, language);
    return { quote_request_id: row.quote_request_id, public_ref: row.public_ref };
  });
}

module.exports = { form, send, offered };
