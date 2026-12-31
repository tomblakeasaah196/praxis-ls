/** Signs people in and asks the app for everything it serves. */
"use strict";

const { PEOPLE } = require("./people");
const { PASSWORD } = require("./world");
const { AT_ONCE } = require("./settings");

/** Run `fn` over a list, a few at a time, keeping the order of the answers. */
async function each(list, fn, atOnce = AT_ONCE) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, async () => {
    while (next < list.length) {
      const i = next;
      next += 1;
      out[i] = await fn(list[i], i);
    }
  }));
  return out;
}

async function signIn(app, host, p) {
  const res = await app.ask({ host, method: "POST", path: "/api/tenant/auth/login", body: { email: p.email, password: PASSWORD } });
  const data = res.status === 200 ? JSON.parse(res.body).data : null;
  if (!data || !data.access_token) throw new Error(`wall check: ${p.key} could not sign in (${res.status} ${res.body.toString().slice(0, 200)})`);
  return data;
}

/** key -> access token, for everyone who walks the app. */
async function signInAll(app, host, keys = PEOPLE.filter((p) => p.reader).map((p) => p.key)) {
  const out = {};
  for (const p of PEOPLE.filter((x) => keys.includes(x.key))) out[p.key] = (await signIn(app, host, p)).access_token;
  return out;
}

const readers = () => PEOPLE.filter((p) => p.reader);

module.exports = { each, signIn, signInAll, readers };
