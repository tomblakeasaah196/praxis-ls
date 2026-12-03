/**
 * Backup encryption (OPS_PLATFORM_PLAN decision 1).
 *
 * Every file in a backup set leaves the database already encrypted, with one
 * key held in three places: the main server (Console → Integrations → Backup
 * encryption key), the ops server (a root-only file) and the owner's Bitwarden.
 * The owner chose "the servers and you" over owner-only encryption, so a
 * restore can run without him.
 *
 * WHY `age`
 *
 *   The key is an age X25519 identity (`AGE-SECRET-KEY-1…`). age is a small,
 *   audited, standard tool with packages on Alpine and Ubuntu, so anybody
 *   holding the key from Bitwarden can open a backup with one command and no
 *   Praxis code:
 *
 *       age -d -i key.txt platform.dump.age > platform.dump
 *
 *   A home-made format would make the backups readable only by the program
 *   that wrote them, which is the wrong property for the one thing you need on
 *   the day that program is gone. Streams go through the `age` binary; nothing
 *   is buffered in the worker's memory.
 *
 * WHAT THIS FILE DOES IN NODE, AND WHY
 *
 *   It derives the PUBLIC half (`age1…`, the "recipient") from the key, and it
 *   can make a new key. Both are X25519 plus bech32, which Node's crypto does
 *   natively, so the console can check a pasted key and show which key is in
 *   force without the binary being installed on the API image. Encryption only
 *   ever needs the recipient; the identity is written to a 0600 temp file only
 *   for the moment a decryption runs, then removed.
 *
 * THE KEY IS NEVER LOGGED. Errors name the key by its recipient, which is
 * public by design.
 */
"use strict";

const crypto = require("crypto");
const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { config } = require("../../config/env");

/* ── bech32 (BIP-173), as age uses it ────────────────────────────────────── */

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values) {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i];
  }
  return chk >>> 0;
}

function hrpExpand(hrp) {
  const out = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

function convertBits(data, from, to, pad) {
  let acc = 0;
  let bits = 0;
  const out = [];
  const maxv = (1 << to) - 1;
  for (const value of data) {
    if (value < 0 || value >> from) throw new Error("bech32: invalid value");
    acc = (acc << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) out.push((acc << (to - bits)) & maxv);
  } else if (bits >= from || ((acc << (to - bits)) & maxv)) {
    throw new Error("bech32: invalid padding");
  }
  return out;
}

function bech32Encode(hrp, bytes) {
  const data = convertBits(Array.from(bytes), 8, 5, true);
  const values = hrpExpand(hrp).concat(data, [0, 0, 0, 0, 0, 0]);
  const mod = polymod(values) ^ 1;
  const checksum = [];
  for (let i = 0; i < 6; i++) checksum.push((mod >> (5 * (5 - i))) & 31);
  return hrp + "1" + data.concat(checksum).map((d) => CHARSET[d]).join("");
}

function bech32Decode(str) {
  const s = String(str).toLowerCase();
  const pos = s.lastIndexOf("1");
  if (pos < 1 || pos + 7 > s.length) throw new Error("bech32: no separator");
  const hrp = s.slice(0, pos);
  const data = [];
  for (const ch of s.slice(pos + 1)) {
    const d = CHARSET.indexOf(ch);
    if (d === -1) throw new Error("bech32: invalid character");
    data.push(d);
  }
  if (polymod(hrpExpand(hrp).concat(data)) !== 1) throw new Error("bech32: bad checksum");
  return { hrp, bytes: Buffer.from(convertBits(data.slice(0, -6), 5, 8, false)) };
}

/* ── keys ────────────────────────────────────────────────────────────────── */

const IDENTITY_RE = /AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}/;
// PKCS#8 wrapper for a raw 32-byte X25519 private key (RFC 8410).
const X25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");

/**
 * Pull the key line out of whatever was pasted: the bare key, or the whole
 * file `age-keygen` writes (two comment lines and the key). Returns null when
 * there is no key in it.
 */
function parseIdentity(text) {
  const m = IDENTITY_RE.exec(String(text || ""));
  if (!m) return null;
  try {
    const { hrp, bytes } = bech32Decode(m[0]);
    if (hrp !== "age-secret-key-" || bytes.length !== 32) return null;
    return m[0];
  } catch {
    // A pasted string that LOOKS like a key but fails its checksum is not a
    // key. Returning null makes the caller say "that is not a backup key",
    // which is the useful message; the bech32 detail is not.
    return null;
  }
}

/** The public half of a key: the `age1…` recipient. Public by design. */
function recipientOf(identity) {
  const id = parseIdentity(identity);
  if (!id) throw new Error("not an age key (expected AGE-SECRET-KEY-1…)");
  const raw = bech32Decode(id).bytes;
  const priv = crypto.createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, raw]),
    format: "der",
    type: "pkcs8",
  });
  const spki = crypto.createPublicKey(priv).export({ format: "der", type: "spki" });
  return bech32Encode("age", spki.subarray(spki.length - 32));
}

/**
 * Make a new key, in the exact text `age-keygen` writes, so the owner's
 * Bitwarden copy and the server files look the same as any age key would.
 */
function generateIdentity(now = new Date()) {
  const { privateKey } = crypto.generateKeyPairSync("x25519");
  const der = privateKey.export({ format: "der", type: "pkcs8" });
  const identity = bech32Encode("age-secret-key-", der.subarray(der.length - 32)).toUpperCase();
  const recipient = recipientOf(identity);
  return {
    identity,
    recipient,
    file: `# created: ${now.toISOString()}\n# public key: ${recipient}\n${identity}\n`,
  };
}

/**
 * The key in force, vault first and then env, the same order as every other
 * platform credential. Returns `{ identity, recipient, source }`, or null when
 * no key is set. Never throws on a missing key: a backup without a key is a
 * FAILED set with that reason, not a crash.
 */
async function resolveKey() {
  let fromVault = null;
  try {
    const settings = require("./settings.service");
    const row = await settings.resolve("backup", "encryption");
    fromVault = row && row.secret ? String(row.secret) : null;
  } catch {
    /* @silent:storage — the vault being unreachable falls through to env, the
       same as every other runtime-config read. The set that follows reports
       "no key" if env has none either, so nothing is hidden. */
  }
  const raw = fromVault || config.BACKUP_ENCRYPTION_KEY || "";
  const identity = parseIdentity(raw);
  if (!identity) return null;
  return { identity, recipient: recipientOf(identity), source: fromVault ? "vault" : "env" };
}

/* ── streams through the age binary ──────────────────────────────────────── */

function ageBin() {
  return config.AGE_BIN || "age";
}

function spawnAge(args, { stdin = "pipe" } = {}) {
  const child = spawn(ageBin(), args, { stdio: [stdin, "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr = (stderr + d.toString()).slice(-2000);
  });
  const exited = new Promise((resolve, reject) => {
    child.on("error", (err) => {
      if (err.code === "ENOENT") {
        return reject(
          new Error(`age not found (tried "${ageBin()}"). Install the age package in the image, or set AGE_BIN.`),
        );
      }
      reject(err);
    });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`age exited ${code}: ${stderr.trim() || "no stderr"}`));
    });
  });
  return { child, exited };
}

/**
 * Encrypt a stream to a recipient. Returns `{ input, output, exited }`: write
 * plaintext into `input`, read ciphertext from `output`, and await `exited`
 * alongside, because a stream can end cleanly while the process failed.
 */
function encryptStream(recipient) {
  if (!/^age1[0-9a-z]{58}$/.test(String(recipient || ""))) {
    throw new Error("encryptStream needs an age1… recipient");
  }
  const { child, exited } = spawnAge(["--encrypt", "--recipient", recipient]);
  return { input: child.stdin, output: child.stdout, exited };
}

/**
 * Decrypt a stream with the identity. The identity is written to a 0600 temp
 * file for the life of the process (age reads identities from files only) and
 * removed when it exits, success or not.
 */
async function decryptStream(identity) {
  const id = parseIdentity(identity);
  if (!id) throw new Error("decryptStream needs an AGE-SECRET-KEY-1… identity");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "praxis-age-"));
  const file = path.join(dir, "key.txt");
  await fs.writeFile(file, id + "\n", { mode: 0o600 });
  const cleanup = () => fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  let spawned;
  try {
    spawned = spawnAge(["--decrypt", "--identity", file]);
  } catch (err) {
    await cleanup();
    throw err;
  }
  const exited = spawned.exited.finally(cleanup);
  // Swallow here so an unawaited rejection never crashes the process; callers
  // await `exited` themselves and see the same error.
  exited.catch(() => {});
  return { input: spawned.child.stdin, output: spawned.child.stdout, exited };
}

/**
 * The token the ops server uses to pull backups and report back.
 *
 * Derived from the backup key rather than being a second secret. Both servers
 * already hold the key, so there is nothing else to copy between them, and the
 * token grants nothing the key does not already grant: it downloads files that
 * only the key can open, and it reports on them.
 */
function agentToken(identity) {
  const id = parseIdentity(identity);
  if (!id) return null;
  return crypto.createHmac("sha256", id).update("praxis-backup-agent:v1").digest("hex");
}

module.exports = {
  parseIdentity,
  recipientOf,
  generateIdentity,
  resolveKey,
  encryptStream,
  decryptStream,
  agentToken,
  // exported for tests
  _bech32: { encode: bech32Encode, decode: bech32Decode },
};
