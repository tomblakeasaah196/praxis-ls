/**
 * Two databases, the same questions, the same answers expected. This is what
 * finds a total: "12 people" names nobody, but it counts the other company.
 */
"use strict";

const { each } = require("./walk");
const { still, opened, knownIds } = require("./reading");
const { textOf } = require("./answers");

/** Where two texts part, with a little of what stands around it. */
function parting(x, y) {
  let i = 0;
  while (i < x.length && x[i] === y[i]) i += 1;
  const cut = (s) => s.slice(Math.max(0, i - 70), i + 50).replace(/\s+/g, " ");
  return { was: cut(x), is: cut(y) };
}

/** What one text holds more often than the other: { gone, came }, as `name:value` pieces. */
function pieces(x, y) {
  const count = (s) => {
    const m = new Map();
    for (const [k] of s.matchAll(/"[^"]{1,60}":(?:"[^"]*"|-?[\d.]+|true|false|null)|>[^<>]{1,80}</g)) m.set(k, (m.get(k) || 0) + 1);
    return m;
  };
  const [p, q] = [count(x), count(y)];
  if (p.size === 0 && q.size === 0 && x !== y) return { gone: [x.slice(0, 80)], came: [y.slice(0, 80)] };
  const more = (one, two) => [...one].filter(([k, n]) => n > (two.get(k) || 0)).map(([k]) => k);
  return { gone: more(p, q), came: more(q, p) };
}

/**
 * `left` is right by construction. Returns the addresses where `right` says
 * something else, and those whose own answer moves from one minute to the next.
 */
async function compare({ app, left, right, tokensLeft, tokensRight, readers, found, ledger, env = "live", same = (x, y) => x === y }) {
  const headers = env === "sandbox" ? { "x-praxis-env": "sandbox" } : {};
  const jobs = [];
  for (const reader of readers) {
    for (const f of found.plain) { const at = f.a || f.b; if (at.url) jobs.push({ reader, route: f.route, url: at.url }); }
    for (const f of found.withIds) if (opened(f[reader.side])) jobs.push({ reader, route: f.route, url: f[reader.side].url });
  }
  const out = { asked: 0, compared: 0, differ: [], moving: [] };
  const known = knownIds(ledger);
  const words = async (db, tokens, j) => {
    const go = () => app.ask({ host: db.host, path: j.url, token: tokens[j.reader.key], headers });
    let res = await go();
    // Two pages drawing the same signature at the same moment: one is told to ask again.
    if (res.status === 409) res = await go();
    out.asked += 1;
    // A picture has no words, and is drawn anew each time.
    if (/^image\/(?!svg)/.test(res.headers["content-type"] || "")) return `${res.status} a picture`;
    const { text } = await textOf({ ...res, headers: {} });
    return still({ status: res.status, body: Buffer.from(text) }, [left.host, right.host, left.slug, right.slug], known);
  };
  await each(jobs, async (j) => {
    const x = await words(left, tokensLeft, j);
    const y = await words(right, tokensRight, j);
    out.compared += 1;
    if (same(x, y, j)) return;
    const at = { route: j.route.path, reader: j.reader.key, env };
    // Asked again: an answer that differs from itself cannot be compared.
    const again = await words(left, tokensLeft, j);
    const [p, q] = [x, again].map(sorted);
    if (p !== q) { out.moving.push({ ...at, ...parting(x, again) }); return; }
    if (sorted(x) === sorted(y)) return;
    // The same rows in another order: they were written in the same moment.
    const what = pieces(x, y);
    if (!what.gone.length && !what.came.length) return;
    out.differ.push({ ...at, url: j.url, ...parting(x, y), ...what });
  });
  return out;
}

/** Rows written in the same second come in any order: the order alone is no difference. */
const sorted = (s) => s.split(/(?<=[}\],\n])/).sort().join("");

module.exports = { compare, parting, pieces };
