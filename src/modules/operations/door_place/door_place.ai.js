/**
 * AI action manifest (AI_ARCHITECTURE §2) for places of collection and delivery (MOD-29).
 *
 * "Where do we usually deliver for this client" and "the driver should ask for
 * Paul at the blue gate" are both said in words. Pinning a spot is not: it is a
 * click on a map, so it stays on the screen.
 */
"use strict";

const service = require("./door_place.service");
const validator = require("./door_place.validator");
const { asks, idFrom, withLists, word } = require("../../../services/ai/read-facts");

const MOD = "MOD-29";

module.exports = {
  entity: "door_place",
  module_key: MOD,
  screens: [],
  reads: [
    { key: "list_client_places", service: async (c, p) => { const { places, file_contacts } = await service.known(c, p); return { places, file_contacts }; }, schema: asks({ client_id: idFrom("list_clients").optional(), dossier_id: idFrom("list_dossiers").optional() }), permission: { module: MOD, action: "view" }, describe: "The places where a client's goods are collected and delivered, with the contact, phone and gate kept for the driver. By client, or by file." },
    { key: "search_door_places", service: (c, p) => service.search(c, { q: p.q, provider: true }), schema: asks({ q: word("A street, a district, a town or a company") }), permission: { module: MOD, action: "view" }, describe: "Search the map for a place of collection or delivery. Never answers with a port or an airport." },
  ],
  writes: [
    {
      key: "save_delivery_contacts",
      service: (c, p, actor) => service.saveContacts(c, { dossierId: p.dossier_id, places: p.places, actor }),
      schema: withLists(validator.schemas.aiFileContacts, { dossier_id: "list_dossiers" }),
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Save who the driver asks for at a place of collection or delivery of a file: contact, phone, gate or landmark. Printed on the delivery note. `save_for_client` also changes what is kept for the client's next file.",
    },
  ],
};
