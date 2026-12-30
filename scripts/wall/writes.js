/**
 * Every address that changes something, used the way a person uses a form: send
 * it, read what the refusal asks for, fill that in, send it again.
 *
 * Nobody writes the bodies. A refusal of this app names each field and says
 * what it wanted, and that is enough for most of them. What still cannot be
 * sent is counted by the reason the app gave.
 */
"use strict";

const { listRoutes, tenantRoutes } = require("./routes");
const { byKey } = require("./people");
const { QUERY_WORDS, BODY_WORDS } = require("./resolve.values");
const { NOT_WRITTEN } = require("./exceptions");
const { MISSING, Resolver } = require("./resolve");

/** Changes to rights and settings come last: a person who just lost a right proves nothing after it. */
const LAST = /^\/api\/tenant\/(roles|permissions|users|scopes|capabilities|field-visibility|settings|site-settings|workflows|entities|employees|smartcomm\/calls\/erase)/;

const isId = (n) => /(^id$|_id$|Id$|_ids$|_by$)/.test(n);

class Writer {
  constructor({ app, db, ledger, found }) {
    Object.assign(this, { app, db, ledger });
    this.pk = new Map([...ledger.tables.values()].filter((t) => t.pk.length === 1).map((t) => [t.name, t.pk[0]]));
    this.at = { a: new Map(), b: new Map(), m: new Map() };
    // `/leads/:id` opened with this lead: the same lead is the one to change.
    for (const f of found.withIds) {
      for (const side of ["a", "b", "m"]) {
        if (!f[side] || !(f[side].status >= 200 && f[side].status < 400)) continue;
        f.route.params.forEach((p, i) => {
          const key = f.route.path.split(`/:${p}`)[0].replace(/:[A-Za-z]+/g, ":");
          if (!this.at[side].has(key)) this.at[side].set(key, f[side].chosen[i]);
        });
      }
    }
    this.routes = tenantRoutes(listRoutes()).filter((r) => r.method !== "GET" && !NOT_WRITTEN.some((x) => x.path.test(r.path)));
    const order = { POST: 0, PUT: 1, PATCH: 2, DELETE: 3 };
    this.routes.sort((x, y) => LAST.test(x.path) - LAST.test(y.path) || order[x.method] - order[y.method]);
    this.names = new Resolver({ app, host: db.host, askers: {}, ledger });
  }

  /** The record in the path for this side; null when none is known. */
  target(route, side) {
    const out = [];
    for (const p of route.params) {
      const v = this.at[side].get(route.path.split(`/:${p}`)[0].replace(/:[A-Za-z]+/g, ":")) || this.names.valuesFor(route, p, side, out)[0];
      if (!v) return null;
      out.push(v);
    }
    return out;
  }

  url(route, chosen, missing) {
    let i = 0;
    let last = -1;
    chosen.forEach((c, k) => { if (c.table) last = k; });
    return route.path.replace(/:([A-Za-z_]+)(\([^)]*\))?\??/g, () => {
      const k = i;
      i += 1;
      const v = missing && k === last ? (/^\d+$/.test(String(chosen[k].value)) ? "987654321" : MISSING) : chosen[k].value;
      return encodeURIComponent(String(v));
    });
  }

  one(side, table) {
    const rows = ((this.ledger.sample[side] || {})[table]) || ((this.ledger.sample.a || {})[table]) || [];
    return rows.length ? rows[0][this.pk.get(table)] : undefined;
  }

  /** A value for one field, from its name and from what the refusal said. */
  value(name, said, side, person) {
    const words = String(said);
    const one = /Expected '([^']+)'/.exec(words) || /must be one of:? '?([A-Za-z0-9_-]+)/i.exec(words) || /one of:? ([A-Za-z0-9_-]+)[,|]/i.exec(words);
    if (one) return one[1];
    const leaf = name.split(".").pop();
    if (BODY_WORDS[leaf] !== undefined) return typeof BODY_WORDS[leaf] === "function" ? BODY_WORDS[leaf](person) : BODY_WORDS[leaf];
    if (/expected array/i.test(words) || /_ids$/.test(leaf)) {
      if (!/_ids$/.test(leaf)) return [];
      const v = this.value(leaf.replace(/s$/, ""), "", side, person);
      return v ? [v] : [];
    }
    if (/expected object/i.test(words)) return {};
    if (/expected boolean/i.test(words)) return true;
    if (/expected number/i.test(words)) return 1000;
    if (isId(leaf)) {
      if (/(user|assignee|approver|owner|reviewer|manager|_by)/.test(leaf) && !/employee/.test(leaf)) return person.user_id;
      if (/employee/.test(leaf)) return person.employee_id;
      if (leaf === "entity_id") return this.one(side, "corporate_entity");
      const stem = leaf.replace(/_?id$/i, "");
      const table = [...this.pk].find(([, k]) => k === leaf)?.[0] || (this.pk.has(stem) ? stem : [...this.pk.keys()].find((t) => t.endsWith(`_${stem}`)));
      return table ? this.one(side, table) : undefined;
    }
    const q = QUERY_WORDS[leaf];
    if (q !== undefined && typeof q !== "object") return typeof q === "function" ? q({ side, person }) : q;
    if (/(_on|_at|date|_from|_until|_to)$/.test(leaf)) return new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    if (/(amount|price|total|qty|quantity|salary|days|hours|rate)/.test(leaf)) return 10;
    if (/email/.test(leaf)) return person.email;
    if (/phone|whatsapp/.test(leaf)) return "+237690000001";
    if (/boolean|^is_|^can_|enabled|active/.test(leaf)) return true;
    return `Wall check ${leaf} ${Date.now() % 100000}`;
  }

  fill(body, name, v) {
    const parts = name.split(".");
    let at = body;
    parts.slice(0, -1).forEach((p, i) => {
      const next = /^\d+$/.test(parts[i + 1]);
      if (at[p] === undefined || typeof at[p] !== "object" || at[p] === null) at[p] = next ? [] : {};
      at = at[p];
    });
    if (at && typeof at === "object") at[parts[parts.length - 1]] = v;
  }

  /** Send, learn, send again. `lesson` replays what another try already learned; `start` is known from the beginning. */
  async attempt(route, { side, token, person, missing = false, lesson = null, start = {}, headers = {} }) {
    const chosen = this.target(route, side);
    if (!chosen) return { status: 0, why: "no record known for this address" };
    const url = this.url(route, chosen, missing);
    const body = lesson ? global.structuredClone(lesson) : { ...start };
    let res;
    for (let turn = 0; turn < (lesson ? 1 : 7); turn += 1) {
      res = await this.app.ask({ host: this.db.host, method: route.method, path: url, token, body: route.method === "DELETE" && !Object.keys(body).length ? undefined : body, headers });
      if (res.status !== 422 && res.status !== 400) break;
      let error = {};
      try { error = JSON.parse(res.body).error || {}; } catch { /* @silent:parse nothing to learn from it */ }
      const fields = Object.entries(error.fields || {}).filter(([k]) => k !== "_");
      const plain = !fields.length && /^"?([a-z_]+)"? (is required|must)/.exec(error.message || "");
      if (plain) fields.push([plain[1], error.message]);
      const before = JSON.stringify(body);
      for (const [k, said] of fields) {
        const v = this.value(k, `${[].concat(said).join(" ")} ${error.message}`, side, person);
        if (v !== undefined) this.fill(body, k, v);
      }
      if (JSON.stringify(body) === before) break;
    }
    return { status: res.status, body, url, said: res.body.toString().slice(0, 220), res };
  }
}

module.exports = { Writer, byKey };
