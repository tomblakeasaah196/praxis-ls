/**
 * Moving praxisls.com between the two servers (doc/STANDBY_RUNBOOK.md).
 *
 * Every address users reach goes through Cloudflare's proxy (the orange cloud),
 * so a switch is changing the origin address of those records: Cloudflare's
 * edge follows within seconds, whatever the record's TTL, and users keep the
 * same addresses. The key can only edit praxisls.com's DNS (owner, 4 Dec 2026).
 *
 * ONLY PROXIED A RECORDS POINTING AT THE SERVER BEING LEFT ARE MOVED. Records
 * that are DNS only (admin on the ops server, the two call relays, mail,
 * webmail) are never touched, and the switch back moves exactly the records
 * the switch over moved, by id.
 */
"use strict";

const API = "https://api.cloudflare.com/client/v4";

async function call(token, method, route, body) {
  const res = await fetch(`${API}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    const why = (json.errors || []).map((e) => `${e.code} ${e.message}`).join("; ") || `HTTP ${res.status}`;
    throw new Error(`Cloudflare ${method} ${route.split("?")[0]}: ${why}`);
  }
  return json.result;
}

async function zoneId(token, name) {
  const zones = await call(token, "GET", `/zones?name=${encodeURIComponent(name)}`);
  if (!zones || !zones.length) throw new Error(`the key cannot see the ${name} zone`);
  return zones[0].id;
}

async function records(token, zone) {
  return call(token, "GET", `/zones/${zone}/dns_records?type=A&per_page=500`);
}

/** Proxied A records pointing at `from`: the ones a switch moves. */
function movable(list, from) {
  return list.filter((r) => r.type === "A" && r.proxied === true && r.content === from);
}

/**
 * Is automatic switching armed? The key works, and the zone's main records
 * (the apex and the wildcard) go through the proxy to one of the two servers.
 */
async function armed(token, zoneName, ips) {
  const zone = await zoneId(token, zoneName);
  const list = await records(token, zone);
  const named = (n) => list.find((r) => r.type === "A" && r.name === n);
  const apex = named(zoneName);
  const wild = named(`*.${zoneName}`);
  const ok = (r) => r && r.proxied === true && (r.content === ips.main || r.content === ips.standby);
  return {
    zone,
    armed: ok(apex) && ok(wild),
    pointsAt: apex ? (apex.content === ips.standby ? "standby" : apex.content === ips.main ? "main" : "elsewhere") : "missing",
    why: !apex || !wild ? "the apex or wildcard record is missing" : !apex.proxied || !wild.proxied ? "the addresses do not go through Cloudflare's proxy yet" : null,
  };
}

/** Point every movable record at `to`. Returns the ids moved (for the way back). */
async function move(token, zone, { from, to, only = null }) {
  const list = await records(token, zone);
  const targets = only ? list.filter((r) => only.includes(r.id) && r.type === "A" && r.proxied === true) : movable(list, from);
  const moved = [];
  for (const r of targets) {
    if (r.content === to) {
      moved.push(r.id);
      continue;
    }
    await call(token, "PATCH", `/zones/${zone}/dns_records/${r.id}`, { content: to, proxied: true });
    moved.push(r.id);
  }
  return { moved, names: targets.map((r) => r.name) };
}

/**
 * The cutover, once (doc/STANDBY_RUNBOOK.md section 9): the apex and the
 * wildcard record through Cloudflare's proxy, or back to DNS only. Only those
 * two names, and only while they point at one of the two servers; every other
 * record keeps its setting.
 */
async function setProxied(token, zoneName, ips, on) {
  const zone = await zoneId(token, zoneName);
  const list = await records(token, zone);
  const names = [zoneName, `*.${zoneName}`];
  const targets = list.filter((x) => x.type === "A" && names.includes(x.name));
  // Every check before any change, so a refusal never leaves one record moved.
  if (targets.length !== 2) throw new Error(`expected the apex and the wildcard A record, found ${targets.map((r) => r.name).join(", ") || "neither"}; nothing changed`);
  const stray = targets.find((r) => r.content !== ips.main && r.content !== ips.standby);
  if (stray) throw new Error(`${stray.name} points at neither server; nothing changed`);
  const changed = [];
  for (const r of targets) {
    if (r.proxied === on) continue;
    await call(token, "PATCH", `/zones/${zone}/dns_records/${r.id}`, { proxied: on });
    changed.push(r.name);
  }
  return { proxied: on, changed, names };
}

module.exports = { zoneId, records, movable, armed, move, setProxied, call };
