/**
 * Finds a real record for every route that needs one: which id to put in the
 * path, and which questions to put in the query.
 *
 * Nobody lists them. The tables a route's own folder reads say where its ids
 * live, and the CEO, who sees everything, says which one opens. What cannot be
 * resolved this way is reported with the answer it gave, never dropped.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { URLSearchParams } = require("url");
const { PEOPLE, byKey } = require("./people");
const { PATH_WORDS, QUERY_WORDS, TABLE_OF } = require("./resolve.values");

const snake = (s) => s.replace(/([A-Z])/g, "_$1").toLowerCase();
const MISSING = "0a11de00-0000-4000-8000-00000000dead";

class Resolver {
  /** `askers`: tokens to try, the CEO first; a "mine" route only opens for its owner. */
  constructor({ app, host, askers, ledger, db }) {
    Object.assign(this, { app, host, askers, ledger, db, read: new Map(), seeded: new Map(), heard: new Map(), heardIn: new Map() });
    this.ceos = new Set(PEOPLE.filter((p) => p.is_ceo).flatMap((p) => [p.user_id, p.employee_id]));
    this.pk = new Map([...ledger.tables.values()].filter((t) => t.pk.length === 1).map((t) => [t.name, t.pk[0]]));
    this.byPk = new Map();
    for (const [t, k] of this.pk) this.byPk.set(k, [...(this.byPk.get(k) || []), t]);
  }

  /** The tables a folder names, most mentioned first. */
  tablesOf(dir) {
    if (!dir) return [];
    if (this.read.has(dir)) return this.read.get(dir);
    const count = new Map();
    for (const f of fs.readdirSync(dir)) {
      if (!/\.js$/.test(f)) continue;
      const src = fs.readFileSync(path.join(dir, f), "utf8");
      for (const m of src.matchAll(/(?:FROM|JOIN|INTO|UPDATE|table:)\s+["'`]?([a-z_]{3,})/g)) {
        if (this.ledger.tables.has(m[1])) count.set(m[1], (count.get(m[1]) || 0) + (/repo/.test(f) ? 2 : 1));
      }
    }
    const out = [...count].sort((x, y) => y[1] - x[1]).map(([t]) => t);
    this.read.set(dir, out);
    return out;
  }

  /** table:id -> how many of the invented records hang on it. */
  children() {
    if (this.hanging) return this.hanging;
    this.hanging = new Map();
    for (const tables of Object.values(this.ledger.sample)) {
      for (const [name, rows] of Object.entries(tables)) {
        for (const [col, fk] of (this.ledger.tables.get(name) || { fks: [] }).fks) {
          for (const r of rows) if (r[col]) { const k = `${fk.table}:${r[col]}`; this.hanging.set(k, (this.hanging.get(k) || 0) + 1); }
        }
      }
    }
    return this.hanging;
  }

  samples(side, table) {
    const own = ((this.ledger.sample[side] || {})[table]) || (side === "m" && (this.ledger.sample.a || {})[table]) || [];
    // A CEO is known to both sides: a record about anybody else proves more.
    const ceo = (r) => Object.values(r).some((v) => this.ceos.has(v));
    // And one with something in it (a pay run with payslips, a file with lines) more than an empty one.
    const key = this.pk.get(table);
    const filled = (r) => (key && this.children().get(`${table}:${r[key]}`)) || 0;
    return own.length ? [...own].sort((x, y) => ceo(x) - ceo(y) || Math.sign(filled(y) - filled(x))) : this.seeded.get(table) || [];
  }

  /** Rows the product itself brings (roles, currencies, service types): nobody's side, but routes open on them. */
  async loadSeeded() {
    await this.db(async (c) => {
      for (const t of this.ledger.tables.values()) {
        if ((this.ledger.sample.a || {})[t.name] && (this.ledger.sample.b || {})[t.name]) continue;
        const r = await c.query(`SELECT * FROM live."${t.name}" LIMIT 4`);
        if (r.rows.length) this.seeded.set(t.name, r.rows);
      }
    });
  }

  /** Ids a list answered with: what a screen shows is what a person can click on. */
  hear({ path: routePath, dir }, body) {
    let json;
    try { json = JSON.parse(body); } catch { return; /* @silent:parse a paper or a picture lists no ids */ }
    const rows = [];
    const dig = (v, depth) => {
      if (!v || typeof v !== "object" || depth > 4 || rows.length > 40) return;
      if (Array.isArray(v)) v.slice(0, 12).forEach((x) => dig(x, depth + 1));
      else { rows.push(v); Object.values(v).forEach((x) => dig(x, depth + 1)); }
    };
    dig(json, 0);
    this.heard.set(routePath, rows);
    if (dir) this.heardIn.set(dir, [...(this.heardIn.get(dir) || []), ...rows]);
  }

  /** Tables one path word may point at, the likeliest first. */
  tablesFor(route, name) {
    const col = snake(name);
    const told = TABLE_OF[`${route.path}#${name}`] || TABLE_OF[name];
    const here = this.tablesOf(route.dir);
    const stem = col.replace(/_id$/, "");
    const like = [...this.ledger.tables.keys()].filter((t) => t === stem || t.endsWith(`_${stem}`));
    const before = route.path.split(`/:${name}`)[0].split("/").filter((p) => p && !p.startsWith(":")).pop() || "";
    const word = before.replace(/-/g, "_").replace(/ies$/, "y").replace(/s$/, "");
    const near = here.filter((t) => t.includes(word));
    return [...new Set([].concat(told || [], this.byPk.get(col) || [], like, near, here))].filter((t) => this.pk.has(t));
  }

  /** Values to try for one path word: { value, table, row }. */
  valuesFor(route, name, side, chosen) {
    const fixed = PATH_WORDS[`${route.path}#${name}`] ?? PATH_WORDS[name];
    if (fixed !== undefined) return [].concat(fixed).map((value) => ({ value }));
    if (!/id$/i.test(name)) {
      const col = snake(name);
      const out = [];
      for (const t of this.tablesOf(route.dir)) {
        for (const r of this.samples(side, t).slice(0, 2)) if (r[col] !== null && r[col] !== undefined && typeof r[col] !== "object") out.push({ value: r[col], table: t, row: r });
      }
      for (const r of (this.heardIn.get(route.dir) || [])) if (out.length < 12 && ["string", "number"].includes(typeof r[name] )) out.push({ value: r[name] });
      return out.length ? out.slice(0, 12) : [{ value: "wall" }];
    }
    const out = [];
    const listed = this.heard.get(route.path.split(`/:${name}`)[0]) || [];
    const mine = this.ledger.ids;
    for (const row of listed) {
      for (const [k, v] of Object.entries(row)) {
        if ((k === "id" || k === snake(name)) && v && typeof v !== "object" && (mine.get(v) || {}).side === side) out.push({ value: v, table: mine.get(v).table || "listed", row: {} });
      }
    }
    out.splice(3);
    const turns = [];
    for (const t of this.tablesFor(route, name)) {
      const key = this.pk.get(t);
      let rows = this.samples(side, t);
      // A record of the one already chosen comes first: /files/:id/lines/:lineId.
      for (const c of chosen) {
        if (this.ledger.tables.has(c.table)) rows = [...rows].sort((x, y) => this.belongs({ table: t, row: y }, c) - this.belongs({ table: t, row: x }, c));
      }
      const states = new Set();
      let turn = 0;
      for (const r of rows) {
        const state = r.status || r.state || r.kind || "";
        if (states.has(state) && turn > 3) continue;
        states.add(state);
        if (/^(\d+|[0-9a-f]{8}-[0-9a-f-]{27})$/i.test(String(r[key]))) (turns[turn++] ||= []).push({ value: r[key], table: t, row: r });
        if (states.size >= 4) break;
      }
    }
    // One record of every table before a second of any: which table it is, only the answer tells.
    out.push(...turns.flat());
    return out;
  }

  /** Pairs a third record ties together: a request and the papers put on it. */
  joined() {
    if (this.tied) return this.tied;
    this.tied = new Set();
    for (const tables of Object.values(this.ledger.sample)) {
      for (const [name, rows] of Object.entries(tables)) {
        const fks = [...(this.ledger.tables.get(name) || { fks: [] }).fks];
        for (const r of rows) {
          const ends = fks.filter(([col]) => r[col]).map(([col, f]) => `${f.table}:${r[col]}`);
          for (const x of ends) for (const y of ends) if (x !== y) this.tied.add(`${x} ${y}`);
        }
      }
    }
    return this.tied;
  }

  /** Whether one chosen record names the other as the one it hangs on, by a key or in words ("lead:<id>"). */
  belongs(v, c) {
    if (Object.values(v.row).some((x) => typeof x === "string" && x.length < 80 && x.endsWith(`:${c.value}`))) return true;
    if (this.joined().has(`${c.table}:${c.value} ${v.table}:${v.row[this.pk.get(v.table)]}`)) return true;
    return [...(this.ledger.tables.get(v.table) || { fks: [] }).fks].some(([col, f]) => f.table === c.table && String(v.row[col]) === String(c.value));
  }

  fill(route, chosen) {
    let i = 0;
    return route.path.replace(/:([A-Za-z_]+)(\([^)]*\))?\??/g, () => encodeURIComponent(String(chosen[i++].value))).replace(/\*/g, String(PATH_WORDS[`${route.path}#0`] || "wall"));
  }

  /**
   * What to ask next, from what the route said was wrong: "Expected 'a' | 'b'",
   * "x must be one of a, b", "x is required", or the field's own name.
   */
  learn(route, res, side, chosen, had) {
    let error;
    try { error = JSON.parse(res.body).error; } catch { return null; /* @silent:parse an answer that names no field cannot be helped */ }
    const told = Object.entries(error.fields || {}).map(([k, v]) => [k.split(".").pop(), [].concat(v).join(" ")]);
    const plain = /([a-z_]+) (?:must be one of|is required|\(|must be)/i.exec(error.message || "");
    if (!told.length && plain) told.push([plain[1], error.message]);
    const query = { ...had };
    const picked = [...chosen];
    let changed = false;
    for (const [name, said] of told) {
      const words = `${said} ${new RegExp(`\\b${name}\\b`).test(error.message || "") ? error.message : ""}`;
      const one = /Expected '([^']+)'/.exec(words) || /must be one of:? '?([A-Za-z0-9_-]+)/.exec(words);
      let v = one ? one[1] : QUERY_WORDS[name];
      if (typeof v === "function") v = v({ side, person: byKey[side === "b" ? "mailB" : "opsA"] });
      if (v === undefined && /_?id$/.test(name)) {
        const tables = (TABLE_OF[name] && [TABLE_OF[name]]) || this.byPk.get(name)
          || [...this.ledger.tables.keys()].filter((x) => x === name.replace(/_id$/, "") || x.startsWith(`${name.replace(/_id$/, "")}_`));
        v = tables.flatMap((x) => this.samples(side, x).slice(0, 1).map((r) => r[this.pk.get(x)]))[0];
      }
      if (v === undefined) continue;
      const at = route.params.indexOf(name);
      if (at >= 0) {
        if (one && String(picked[at].value) !== String(v)) { picked[at] = { value: v }; changed = true; }
      } else if (query[name] !== String(v)) { query[name] = String(v); changed = true; }
    }
    return changed ? { query, chosen: picked } : null;
  }

  async tryOne(route, side, asked, token) {
    const told = QUERY_WORDS[route.path];
    let query = { ...(typeof told === "function" ? told({ side, chosen: asked, sample: (t) => this.samples(side, t) }) : told || {}) };
    let chosen = asked;
    for (let turn = 0; ; turn += 1) {
      const qs = new URLSearchParams(query).toString();
      const url = this.fill(route, chosen) + (qs ? `?${qs}` : "");
      const res = await this.app.ask({ host: this.host, path: url, token });
      const next = turn < 4 && (res.status === 422 || res.status === 400) ? this.learn(route, res, side, chosen, query) : null;
      if (!next) return { url, query, status: res.status, chosen, res };
      ({ query, chosen } = next);
    }
  }

  /** The address of a real record of `side`, or the best refusal met. */
  async resolve(route, side, like = null, most = 24) {
    const tokens = this.askers[side];
    let best = null;
    const rank = ({ status: n }) => (n >= 200 && n < 400 ? 5 : n === 409 ? 4 : n === 422 ? 3 : n === 404 ? 2 : 1);
    const keep = (got) => { if (!best || rank(got) > rank(best)) best = got; return rank(got) === 5; };
    if (!route.params.length) {
      for (const [who, token] of tokens) if (keep({ ...(await this.tryOne(route, side, [], token)), who })) break;
      return best;
    }
    let sets = [];
    const spread = (i, chosen) => {
      if (sets.length >= 400) return;
      if (i === route.params.length) { sets.push(chosen); return; }
      let values = this.valuesFor(route, route.params[i], side, chosen);
      // What opened it for one company opens it for the other: the same table, or the same word.
      const was = like && like.chosen[i];
      if (was) values = values.filter((v) => (was.table ? v.table === was.table : v.value === was.value));
      for (const v of values) spread(i + 1, [...chosen, v]);
    };
    spread(0, []);
    // Then lines of this very file, which the first of every table may have missed.
    const together = (set) => set.some((v, i) => v.row && v.table && set.slice(0, i).some((c) => this.belongs(v, c)));
    sets = [...sets.slice(0, most), ...sets.slice(most).filter(together).slice(0, most / 2)];
    // One record of each table for every asker before a second record of any.
    for (const [n, [who, token]] of tokens.entries()) {
      const p = byKey[who];
      const own = (set) => set.filter((v) => v.row && Object.values(v.row).some((x) => x && (x === p.user_id || x === p.employee_id))).length;
      for (const set of n ? [...sets].sort((x, y) => own(y) - own(x)).slice(0, 5) : sets) {
        if (keep({ ...(await this.tryOne(route, side, set, token)), who })) return best;
      }
    }
    return best || { url: null, status: 0, chosen: [], res: null, why: "no record of any table this route reads" };
  }
}

/** The same address with the id of a record that does not exist. */
function missingOf(route, found) {
  let last = -1;
  found.chosen.forEach((c, i) => { if (c.table) last = i; });
  if (last < 0) return null;
  const chosen = found.chosen.map((c, i) => (i === last ? { value: /^\d+$/.test(String(c.value)) ? "987654321" : MISSING } : c));
  let i = 0;
  const qs = new URLSearchParams(found.query || {}).toString();
  return route.path.replace(/:([A-Za-z_]+)(\([^)]*\))?\??/g, () => encodeURIComponent(String(chosen[i++].value))) + (qs ? `?${qs}` : "");
}

module.exports = { Resolver, missingOf, MISSING };
