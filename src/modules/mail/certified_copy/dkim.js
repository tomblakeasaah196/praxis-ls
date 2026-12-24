/**
 * The digital signature a sender's mail service puts on an email (DKIM,
 * RFC 6376 and 8463), checked again on the original message.
 *
 * ── WHY A CERTIFIED COPY ASKS THIS ──────────────────────────────────────────
 *
 * Our own seal proves an email has not changed since it reached us. It is our
 * word, and in a dispute the other party can say we wrote the email ourselves.
 * The sender's mail service signs what leaves it with a key only it holds and
 * publishes the other half in its own DNS. When that signature is good, the
 * text came from their domain and nobody, us included, has touched it since.
 *
 * ── WHAT COUNTS AS GOOD ─────────────────────────────────────────────────────
 *
 * Stricter than a spam filter, because this is printed as evidence:
 *   · the signature must cover the whole body: an `l=` that stops short lets
 *     anybody add words after it;
 *   · it must cover From, and there must be only one From to cover;
 *   · SHA-1 and RSA keys under 1024 bits are not accepted (RFC 8301);
 *   · a domain in test mode (`t=y`) counts as unsigned, as the RFC asks.
 * An expired signature (`x=`) is still a signature: expiry stops a message
 * being replayed days later, and says nothing about who wrote it.
 *
 * Written here, on node's own crypto, rather than taken from a package: the
 * ones that verify bring twenty others (certificates, XML, an HTTP client) for
 * what is one canonical form and one call to `verify`. The tests check it
 * against signatures made by nodemailer's signer and by the RFC's own example.
 */
"use strict";

const crypto = require("crypto");
const dns = require("dns/promises");

const CRLF = "\r\n";
const DNS_MS = 5000;
/** A message with more signatures than this is not one anybody sends. */
const MAX_SIGNATURES = 8;
const NO_RECORD = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

/** Header fields in order, each with its raw text (folding kept), and the body. */
function split(raw) {
  // latin1 maps every byte to one character and back, so nothing is decoded.
  const text = Buffer.from(raw).toString("latin1").replace(/\r?\n/g, CRLF);
  const at = text.indexOf(CRLF + CRLF);
  const head = at === -1 ? text : text.slice(0, at);
  const body = at === -1 ? "" : text.slice(at + 4);
  const fields = [];
  for (const line of head.split(CRLF)) {
    // A line that is not a header field belongs to the one before it, folded
    // or not: dropping it would pass a message whose headers were interfered
    // with, and two parsers could then read two different senders.
    if (/^[!-9;-~]+[ \t]*:/.test(line)) fields.push({ raw: line });
    else if (fields.length) fields[fields.length - 1].raw += CRLF + line;
  }
  for (const f of fields) {
    const colon = f.raw.indexOf(":");
    f.name = f.raw.slice(0, colon).trim().toLowerCase();
    f.value = f.raw.slice(colon + 1);
  }
  return { fields, body };
}

/** `a=1; b=2` as a map. A repeated tag makes the list invalid (RFC 6376, 3.2). */
function tags(value) {
  const out = new Map();
  for (const part of String(value).split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) {
      if (part.trim()) return null;
      continue;
    }
    const key = part.slice(0, eq).trim();
    if (out.has(key)) return null;
    out.set(key, part.slice(eq + 1).trim());
  }
  return out;
}

const noSpace = (s) => String(s || "").replace(/\s+/g, "");
const unfold = (s) => s.replace(/\r\n/g, "");

function canonHeader(raw, how) {
  if (how === "simple") return raw;
  const colon = raw.indexOf(":");
  return `${raw.slice(0, colon).trim().toLowerCase()}:${unfold(raw.slice(colon + 1)).replace(/[ \t]+/g, " ").trim()}`;
}

/** Drop empty lines at the end by scanning: a pattern anchored there is quadratic. */
function withoutTrailingLines(lines) {
  let end = lines.length;
  while (end > 0 && lines[end - 1] === "") end -= 1;
  return lines.slice(0, end);
}

function canonBody(body, how) {
  let lines = body.split(CRLF);
  if (how === "relaxed") {
    lines = lines.map((l) => {
      const s = l.replace(/[ \t]+/g, " ");
      return s.endsWith(" ") ? s.slice(0, -1) : s;
    });
  }
  const kept = withoutTrailingLines(lines);
  if (!kept.length) return how === "simple" ? CRLF : "";
  return kept.join(CRLF) + CRLF;
}

/** The signature field as it was when it was signed: its own `b=` emptied. */
const withoutSignature = (raw) => raw.replace(/((?:^|;|:)\s*b\s*=)[^;]*/, "$1");

/** The headers the signature names, taken from the bottom up (RFC 6376, 5.4.2). */
function signedHeaders(fields, names, how) {
  const left = new Map();
  for (const f of fields) {
    if (!left.has(f.name)) left.set(f.name, []);
    left.get(f.name).push(f.raw);
  }
  let out = "";
  for (const name of names) {
    const raw = (left.get(name) || []).pop();
    if (raw !== undefined) out += canonHeader(raw, how) + CRLF;
  }
  return out;
}

function readKey(record) {
  const t = tags(record);
  if (!t || (t.has("v") && t.get("v") !== "DKIM1") || !t.has("p")) return null;
  const flags = noSpace(t.get("t")).split(":");
  return {
    type: noSpace(t.get("k")).toLowerCase() || "rsa",
    hashes: t.has("h") ? noSpace(t.get("h")).toLowerCase().split(":") : null,
    p: noSpace(t.get("p")),
    testing: flags.includes("y"),
    strict: flags.includes("s"),
  };
}

function keyObject(key) {
  const der = Buffer.from(key.p, "base64");
  if (key.type === "ed25519") {
    if (der.length !== 32) return null;
    const prefix = Buffer.from("302a300506032b6570032100", "hex");
    return crypto.createPublicKey({ key: Buffer.concat([prefix, der]), format: "der", type: "spki" });
  }
  // The key is published as SubjectPublicKeyInfo, and by some as bare PKCS#1.
  for (const type of ["spki", "pkcs1"]) {
    try {
      const k = crypto.createPublicKey({ key: der, format: "der", type });
      return k.asymmetricKeyType === "rsa" && k.asymmetricKeyDetails.modulusLength >= 1024 ? k : null;
    } catch { /* @silent:parse the other encoding is tried next */ }
  }
  return null;
}

async function resolveTxt(name) {
  const resolver = new dns.Resolver({ timeout: DNS_MS, tries: 2 });
  return resolver.resolveTxt(name);
}

/** The published key: `found`, `gone` (nothing there now) or `unreachable`. */
async function publishedKey(selector, domain, lookup) {
  try {
    const rows = await lookup(`${selector}._domainkey.${domain}`);
    const keys = (rows || []).map((r) => readKey([].concat(r).join(""))).filter(Boolean);
    const key = keys[0];
    return key && key.p ? { state: "found", key } : { state: "gone" };
  } catch (err) {
    return { state: NO_RECORD.has(err && err.code) ? "gone" : "unreachable" };
  }
}

const NAME = /^[a-z0-9_](?:[a-z0-9_.-]{0,251}[a-z0-9_])?$/;

/** One signature: { domain, selector, result }, with result pass, fail, gone, unreachable or unusable. */
async function checkOne({ fields, body }, field, lookup) {
  const t = tags(unfold(field.value));
  if (!t) return null;
  const domain = noSpace(t.get("d")).toLowerCase().replace(/\.$/, "");
  const selector = noSpace(t.get("s")).toLowerCase();
  if (!NAME.test(domain) || !NAME.test(selector)) return null;
  const said = (result) => ({ domain, selector, result });

  const names = noSpace(t.get("h")).toLowerCase().split(":").filter(Boolean);
  const [algorithm, digest] = noSpace(t.get("a")).toLowerCase().split("-");
  if (noSpace(t.get("v")) !== "1" || digest !== "sha256" || !["rsa", "ed25519"].includes(algorithm)) return said("unusable");
  if (!names.includes("from") || fields.filter((f) => f.name === "from").length !== 1) return said("unusable");

  const [headHow = "simple", bodyHow = "simple"] = (noSpace(t.get("c")).toLowerCase() || "simple/simple").split("/");
  if (![headHow, bodyHow].every((h) => h === "simple" || h === "relaxed")) return said("unusable");
  const text = Buffer.from(canonBody(body, bodyHow), "latin1");
  if (t.has("l") && Number(noSpace(t.get("l"))) !== text.length) return said("unusable");
  if (crypto.createHash("sha256").update(text).digest("base64") !== noSpace(t.get("bh"))) return said("fail");

  const found = await publishedKey(selector, domain, lookup);
  if (found.state !== "found") return said(found.state);
  const { key } = found;
  if (key.testing) return said("unusable");
  if (key.type !== algorithm || (key.hashes && !key.hashes.includes("sha256"))) return said("fail");
  const agent = noSpace(t.get("i")).toLowerCase().split("@").pop();
  if (agent && agent !== domain && (key.strict || !agent.endsWith(`.${domain}`))) return said("fail");

  const signed = Buffer.from(
    signedHeaders(fields.filter((f) => f !== field), names, headHow) + canonHeader(withoutSignature(field.raw), headHow), "latin1");
  try {
    const pub = keyObject(key);
    if (!pub) return said("unusable");
    // Ed25519 signs the SHA-256 of the headers, not the headers (RFC 8463, 3).
    const good = algorithm === "ed25519"
      ? crypto.verify(null, crypto.createHash("sha256").update(signed).digest(), pub, Buffer.from(noSpace(t.get("b")), "base64"))
      : crypto.verify("sha256", signed, pub, Buffer.from(noSpace(t.get("b")), "base64"));
    return { ...said(good ? "pass" : "fail"), subject: names.includes("subject") };
  } catch {
    /* @silent:parse a key or signature that cannot be read is one that does not verify */
    return said("fail");
  }
}

/**
 * Is the signing domain the sender's own? The same name, or one inside the
 * other (`mail.acme.cm` for `acme.cm`). Two names that merely share a parent
 * are not matched: telling `co.uk` from `acme.uk` needs a list we do not keep,
 * and the copy prints the domain either way.
 */
function sameOwner(signing, from) {
  if (!signing || !from) return false;
  if (signing === from) return true;
  const inside = (a, b) => a.endsWith(`.${b}`) && b.includes(".");
  return inside(from, signing) || inside(signing, from);
}

/**
 * What the receiving service itself wrote down when the message arrived, for a
 * signature whose key has since been retired. Believed only when the service
 * naming itself is the one that says it received the message, on a line above:
 * a sender can write this header too, but only below where ours begins.
 */
function notedOnArrival(fields, domain) {
  const hosts = [];
  for (const f of fields) {
    const value = unfold(f.value);
    if (f.name === "received") {
      const by = /\bby\s+([a-z0-9.-]+)/i.exec(value);
      if (by) hosts.push(by[1].toLowerCase());
    } else if (f.name === "authentication-results") {
      const service = value.split(";")[0].trim().split(/\s+/)[0].toLowerCase();
      if (!hosts.includes(service)) return null;
      const passed = value.split(";").slice(1).some((part) => /^\s*dkim=pass\b/i.test(part)
        && [...part.matchAll(/header\.(?:d|i)=@?([a-z0-9.@_-]+)/gi)].some((m) => m[1].toLowerCase().split("@").pop() === domain));
      return passed ? { service } : null;
    }
  }
  return null;
}

/** Best first: what a reader is told is the strongest thing that is true. */
const RANK = ["pass", "unreachable", "gone", "fail", "unusable"];

/**
 * Check a message's signatures.
 *
 * @param {Buffer} raw          the message as the mail server holds it
 * @param {string} fromDomain   the domain of the address it is from
 * @returns {Promise<{state: string, domain?: string, service?: string, subject?: boolean}>}
 *   state: SENDER, SERVICE, ARRIVAL, KEY_GONE, UNREACHABLE, BROKEN or NONE
 */
async function verify(raw, fromDomain, { lookup = resolveTxt } = {}) {
  const message = split(raw);
  const from = String(fromDomain || "").toLowerCase();
  const wanted = message.fields.filter((f) => f.name === "dkim-signature").slice(0, MAX_SIGNATURES);
  const checked = (await Promise.all(wanted.map((f) => checkOne(message, f, lookup)))).filter(Boolean);
  if (!checked.length) return { state: "NONE" };

  checked.sort((a, b) => RANK.indexOf(a.result) - RANK.indexOf(b.result)
    || Number(sameOwner(b.domain, from)) - Number(sameOwner(a.domain, from)));
  const best = checked[0];
  if (best.result === "pass") return { state: sameOwner(best.domain, from) ? "SENDER" : "SERVICE", domain: best.domain, subject: best.subject };
  if (best.result === "unreachable") return { state: "UNREACHABLE", domain: best.domain };
  if (best.result === "gone") {
    const own = checked.find((c) => c.result === "gone" && sameOwner(c.domain, from)) || best;
    const noted = notedOnArrival(message.fields, own.domain);
    return noted ? { state: "ARRIVAL", domain: own.domain, service: noted.service } : { state: "KEY_GONE", domain: own.domain };
  }
  return best.result === "fail" ? { state: "BROKEN", domain: best.domain } : { state: "NONE" };
}

module.exports = { verify, sameOwner, split };
