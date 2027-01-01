// search:none — places of collection and delivery are picked inside forms; they are not records anyone opens.
"use strict";
const { asyncHandler } = require("../../../utils/errors");
const service = require("./door_place.service");

const actor = (req) => req.user || { user_id: null };

module.exports = {
  /** GET /door-places?client_id=&dossier_id= : the client's places, and the file's answers for the driver. */
  known: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.known(c, req.query)) });
  }),
  /** GET /door-places/search?q=&provider=true : never a port, never an airport. */
  search: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.search(c, { q: req.query.q, provider: req.query.provider === true })) });
  }),
  confirm: asyncHandler(async (req, res) => {
    const { query, provider_place_id: providerPlaceId } = req.body;
    res.status(201).json({ data: await req.tenantDb((c) => service.confirm(c, { query, providerPlaceId, actor: actor(req) })) });
  }),
  pin: asyncHandler(async (req, res) => {
    const { name, latitude, longitude, client_id: clientId, moves } = req.body;
    res.status(201).json({ data: await req.tenantDb((c) => service.pin(c, { name, latitude, longitude, clientId, moves, actor: actor(req) })) });
  }),
  saveContacts: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.saveContacts(c, { dossierId: req.params.dossierId, places: req.body.places, actor: actor(req) })) });
  }),
};
