"use strict";
/** What the door picker sends: a pin on the map, and who the driver asks for. */
const { z } = require("zod");
const { CONTACT_MAX } = require("../rules/door-place");

const line = (max) => z.string().trim().max(max).optional().nullable();

const contact = {
  contact_name: line(CONTACT_MAX.contact_name),
  contact_phone: line(CONTACT_MAX.contact_phone),
  gate_note: line(CONTACT_MAX.gate_note),
};

/** A spot clicked on the map, and its name. `moves` is the place whose pin is being moved. */
const pin = z.object({
  name: z.string().trim().min(1, "Name this place.").max(120),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  client_id: z.string().guid().optional().nullable(),
  moves: z.string().guid().optional().nullable(),
}).strict();

/** The driver's details of the places on one file. */
const fileContacts = z.object({
  places: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    ...contact,
    // Change what is kept for the client too, not only this file.
    save_for_client: z.boolean().optional(),
  }).strict()).max(20),
}).strict();

/** The place picked from the map search. The server asks the provider again for where it is. */
const confirm = z.object({
  query: z.string().trim().min(3).max(200),
  provider_place_id: z.string().trim().min(1).max(300),
}).strict();

/** Whose places to offer: a client, or a file and its client. */
const knownQuery = z.object({
  client_id: z.string().guid().optional(),
  dossier_id: z.string().guid().optional(),
}).strict();

const searchQuery = z.object({
  q: z.string().trim().min(1).max(200),
  // The map search is asked once the typing rests, never on every letter.
  provider: z.enum(["true", "false"]).optional().transform((v) => v === "true"),
}).strict();

module.exports = { pin, fileContacts, confirm, knownQuery, searchQuery };
