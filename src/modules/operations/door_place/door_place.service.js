"use strict";
/**
 * Places of collection and delivery: a supplier's warehouse, a client's yard.
 *
 * They used the port picker, whose catalogue answers first and, once it holds an
 * exact match, alone. "Bonabéri" is another name of the seaport of Douala there,
 * so the one place searched for most could not be found at all. Here:
 *
 *   · the places already used for the client come first (`known`);
 *   · the map search is always asked, whatever the catalogue holds (`search`);
 *   · a port or an airport is never offered (@praxis/shared rules/door-place);
 *   · a place the map does not know is pinned by hand (`pin`), or kept as typed.
 *
 * What the driver needs at the door is kept twice, on purpose: on the file, where
 * it may be changed for that file alone, and for the client, to fill in the next.
 */
const { doorPlace } = require("@praxis/shared");
const repo = require("./door_place.repo");
const events = require("./door_place.events");
const geoRepo = require("../geo_place/geo_place.repo");
const geoPlace = require("../geo_place/geo_place.service");
const geoapify = require("../../../services/geoapify.service");
const mapTiles = require("../../../services/map-tiles.service");
const { assertOpenFile } = require("../operations_file/operations_file.rules");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");

const { DOOR_KINDS, contactOf, hasContact, isPort } = doorPlace;
const keyOf = geoRepo.normalise;

/** What a picker shows of a place on the map. */
const pointOf = (row) => (row && !isPort(row)
  ? {
    geo_place_id: row.geo_place_id, formatted: row.formatted || null, region: row.region || null, country: row.country || null,
    kind: row.kind, source: row.source, latitude: Number(row.latitude), longitude: Number(row.longitude),
  }
  : null);

/**
 * The client's own places, the latest used first.
 *
 * Read from their files and requests as well as from what was kept, so a client
 * we have worked with for years has their places on the first day.
 */
async function placesOf(client, clientId) {
  const used = await repo.usedBy(client, clientId);
  const kept = new Map();
  for (const row of await repo.kept(client, clientId)) {
    const at = kept.get(row.place_key);
    if (!at || (!hasContact(at) && hasContact(row))) kept.set(row.place_key, row);
  }
  const byKey = new Map();
  for (const row of used) {
    const key = keyOf(row.name);
    if (!key) continue;
    const at = byKey.get(key);
    if (at) at.kept = at.kept || row.kept;
    else byKey.set(key, { ...row, name: row.name.trim() });
  }
  const points = new Map((await geoRepo.findByKeys(client, [...byKey.keys()])).map((r) => [r.query_key, r]));
  const out = [];
  for (const [key, row] of byKey) {
    const point = points.get(key);
    // Files opened before this picker hold ports here. Nobody is sent to one again.
    if (!row.kept && isPort(point || { name: row.name })) continue;
    out.push({ key, name: row.name, last_used_at: row.last_used_at, point: pointOf(point), contact: contactOf(kept.get(key)) });
  }
  return out;
}

/** What the picker holds before anything is typed: the client's places, and the file's own answers for the driver. */
async function known(client, { client_id: clientId = null, dossier_id: dossierId = null } = {}) {
  const file = dossierId ? await repo.file(client, dossierId) : null;
  const whose = clientId || (file && file.client_id) || null;
  return {
    client_id: whose,
    places: whose ? await placesOf(client, whose) : [],
    file_contacts: (file && file.place_contacts) || {},
    tile_url: await mapTiles.tileTemplate(),
  };
}

/** The driver's details of one place: the file's own, or what is kept for the client. */
async function contactAt(client, { dossierId, clientId, name }) {
  const key = keyOf(name);
  if (!key) return null;
  const file = dossierId ? await repo.file(client, dossierId) : null;
  const onFile = file && file.place_contacts && file.place_contacts[key];
  if (onFile) return hasContact(onFile) ? contactOf(onFile) : null;
  const whose = clientId || (file && file.client_id);
  if (!whose) return null;
  const row = (await repo.kept(client, whose)).find((r) => r.place_key === key && hasContact(r));
  return row ? contactOf(row) : null;
}

/** What a client may see of their own places in the portal: the names, and where they are. Never who we call there. */
async function namesFor(client, clientId, limit = 30) {
  return (await placesOf(client, clientId)).slice(0, limit)
    .map(({ name, point }) => ({ name, formatted: (point && point.formatted) || null }));
}

/** The point of one of this client's own places, by its name, or null. */
async function ownPoint(client, { clientId, name }) {
  const key = keyOf(name);
  if (!key) return null;
  const place = (await placesOf(client, clientId)).find((p) => p.key === key);
  return (place && place.point && place.point.geo_place_id) || null;
}

/**
 * What matches the words typed: places held already, then the map.
 *
 * The map is asked even when a place held here matches exactly, which is what the
 * port picker does not do: a district and a warehouse in it share their words.
 */
async function search(client, { q, provider = false }) {
  const held = (await geoRepo.search(client, { q, kinds: [...DOOR_KINDS], limit: 6 })).filter((p) => !isPort(p));
  const places = held.map((p) => ({ key: p.query_key, name: p.name, point: pointOf(p) }));
  // With the answer, for a form that has no client and so never asks for `known`.
  const tileUrl = await mapTiles.tileTemplate();
  if (!provider) return { places, tile_url: tileUrl, map: { status: "NOT_REQUESTED", message: null, results: [] } };

  const found = await geoapify.searchPlaces(q, { limit: 8, bias: geoPlace.DEFAULT_BIAS });
  const keys = new Set(held.map((p) => p.query_key));
  const results = [];
  for (const c of found.results) {
    const label = geoPlace.labelFor(c);
    const key = keyOf(label);
    if (isPort(c) || keys.has(key)) continue;
    keys.add(key);
    results.push({
      provider_place_id: c.provider_place_id, name: label, formatted: c.formatted,
      country: c.country, latitude: c.latitude, longitude: c.longitude,
    });
  }
  return {
    places,
    tile_url: tileUrl,
    map: {
      status: found.status,
      message: found.status === "OK" ? null : geoPlace.PROVIDER_MESSAGES[found.status] || geoPlace.PROVIDER_MESSAGES.PROVIDER_ERROR,
      results,
    },
  };
}

/** A place picked from the map. The provider is asked again for where it is: the browser never says. */
async function confirm(client, { query, providerPlaceId, actor = {} }) {
  const row = await geoPlace.confirmSuggestion(client, { query, providerPlaceId, door: true, actor });
  return { key: row.query_key, name: row.name, point: pointOf(row) };
}

/**
 * A spot somebody clicked, or a pin they moved to the exact gate.
 *
 * A name belongs to one point, and files, routes and the map all read it. So only
 * a place that was itself put there by hand is moved; over any other, a place of
 * its own is made, named after the quarter or the client where the name is taken.
 */
async function pin(client, { name, latitude, longitude, clientId = null, moves = null, actor = {} }) {
  const at = await geoapify.describePoint(latitude, longitude);
  const provenance = "Put on the map by hand";
  return atomically(client, async () => {
    const remembered = async (row) => {
      if (clientId) await repo.remember(client, { clientId, key: row.query_key, name: row.name, userId: await resolveActorId(client, actor.user_id) });
      return { key: row.query_key, name: row.name, point: pointOf(row) };
    };
    const [held] = moves ? await geoRepo.findByIds(client, [moves]) : [];
    if (held && held.source === "MANUAL" && !held.is_reference_point && !isPort(held) && held.query_key === keyOf(name)) {
      const moved = await geoRepo.movePin(client, held.geo_place_id, { latitude, longitude, formatted: at && at.formatted, provenance });
      await audit(client, {
        actorUserId: actor.user_id || null, action: events.PIN_MOVED, moduleKey: events.MODULE,
        entityRef: "geo_place:" + held.geo_place_id, before: held, after: moved,
      });
      return remembered(moved);
    }
    const area = at && at.area && !keyOf(name).includes(keyOf(at.area)) ? at.area : null;
    const owner = clientId ? await repo.clientName(client, clientId) : null;
    const { row, created } = await geoPlace.insertDistinct(client, {
      name, latitude, longitude, kind: "ADDRESS", source: "MANUAL",
      country: at && at.country, region: at && at.region, formatted: at && at.formatted,
      verified: true, provenance,
    }, { suffixes: [area, owner, "2", "3", "4"], door: true, exact: true });
    if (!row) {
      throw new AppError("PLACE_NAME_TAKEN", "Another place is already saved under this name. Add the town to the name.", 409);
    }
    if (created) {
      await audit(client, {
        actorUserId: actor.user_id || null, action: "geo_place.created", moduleKey: events.MODULE,
        entityRef: "geo_place:" + row.geo_place_id, after: row,
      });
    }
    return remembered(row);
  });
}

/** Keep what a paper of this file says about a place, when nothing was kept of it for the client. */
async function learn(client, { dossierId, name, contact, actor = {} }) {
  const key = keyOf(name);
  if (!dossierId || !key || !hasContact(contact)) return;
  const file = await repo.file(client, dossierId);
  if (!file || !file.client_id) return;
  if ((await repo.kept(client, file.client_id)).some((r) => r.place_key === key && hasContact(r))) return;
  await repo.keep(client, {
    clientId: file.client_id, key, name: String(name).trim(), contact: contactOf(contact), userId: await resolveActorId(client, actor.user_id),
  });
}

/**
 * Who the driver asks for at the places of one file.
 *
 * The file always takes what was given. The client's own record is filled when it
 * says nothing yet, and changed only when the person asked for that
 * (`save_for_client`): one delivery met by somebody else must not rename the
 * foreman for good.
 */
async function saveContacts(client, { dossierId, places, actor = {} }) {
  return atomically(client, async () => {
    const file = await repo.file(client, dossierId, { lock: true });
    if (!file) throw new AppError("NOT_FOUND", "Operations file not found", 404);
    assertOpenFile(file.status);
    const contacts = { ...(file.place_contacts || {}) };
    const userId = await resolveActorId(client, actor.user_id);
    const kept = file.client_id ? await repo.kept(client, file.client_id) : [];
    for (const place of places) {
      const key = keyOf(place.name);
      if (!key) continue;
      const contact = contactOf(place);
      contacts[key] = contact;
      if (!file.client_id || !hasContact(contact)) continue;
      const saysSomething = kept.some((r) => r.place_key === key && hasContact(r));
      if (!saysSomething || place.save_for_client === true) {
        await repo.keep(client, { clientId: file.client_id, key, name: place.name, contact, userId });
      }
    }
    await repo.writeContacts(client, dossierId, contacts);
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.CONTACTS_SAVED, moduleKey: events.MODULE,
      entityRef: "dossier:" + dossierId, before: { place_contacts: file.place_contacts }, after: { place_contacts: contacts },
    });
    return { file_contacts: contacts };
  });
}

module.exports = { known, placesOf, namesFor, ownPoint, contactAt, search, confirm, pin, learn, saveContacts };
