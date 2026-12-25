/**
 * What a certified copy of emails says it proved (mail/certified_copy).
 *
 * The other side of a dispute may read it, so a sentence that claims more than
 * was checked is the defect these tests are about: a signature is good only
 * when it is, a seal matches only what was sealed, and what could not be
 * checked is said to be so.
 */
"use strict";

const crypto = require("crypto");
const nodemailer = require("nodemailer");
const chain = require("../../src/modules/mail/triage/archive-chain");
const dkim = require("../../src/modules/mail/certified_copy/dkim");
const seal = require("../../src/modules/mail/certified_copy/seal");
const evidence = require("../../src/modules/mail/certified_copy/evidence");
const wording = require("../../src/modules/mail/certified_copy/wording");

const pair = (bits = 2048) => crypto.generateKeyPairSync("rsa", {
  modulusLength: bits, publicKeyEncoding: { type: "spki", format: "der" }, privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const { publicKey, privateKey } = pair();
const published = (key = publicKey, more = "") => async () => [`v=DKIM1; k=rsa;${more} p=${key.toString("base64")}`];
const gone = async () => { throw Object.assign(new Error("no record"), { code: "ENOTFOUND" }); };

const MAIL = {
  from: "Paul Etoundi <dg@kribi-agro.cm>", to: "ops@littoral-transit.cm", subject: "Préfinancement, dossier LT-2026-118",
  text: "Merci de préfinancer les droits de douane : 4 850 000 XAF.\n\nPaul", date: new Date("2026-11-03T08:12:00Z"),
};
async function sent({ domainName = "kribi-agro.cm", key = privateKey, ...more } = {}) {
  const signer = nodemailer.createTransport({
    streamTransport: true, buffer: true, newline: "windows", dkim: { domainName, keySelector: "s1", privateKey: key },
  });
  return (await signer.sendMail({ ...MAIL, ...more })).message;
}
const swap = (raw, was, is) => {
  const text = raw.toString("latin1");
  expect(text).toContain(was);
  return Buffer.from(text.replace(was, is), "latin1");
};
const verify = (raw, lookup = published()) => dkim.verify(raw, "kribi-agro.cm", { lookup });

describe("the sender's signature", () => {
  let raw;
  beforeAll(async () => { raw = await sent(); });

  it("is good on the message as it left, and names the sender's own domain", async () => {
    await expect(verify(raw)).resolves.toMatchObject({ state: "SENDER", domain: "kribi-agro.cm", subject: true });
  });

  it("survives what a mail server does on the way: a header on top, and bare line endings", async () => {
    const relayed = Buffer.concat([Buffer.from("Received: from a by b; Tue, 3 Nov 2026 09:12:04 +0100\r\n"), raw]);
    await expect(verify(relayed)).resolves.toMatchObject({ state: "SENDER" });
    await expect(verify(Buffer.from(raw.toString("latin1").replace(/\r\n/g, "\n"), "latin1"))).resolves.toMatchObject({ state: "SENDER" });
  });

  it.each([
    ["one figure of the body", "4 850 000", "4 350 000"],
    ["the sender's address", "dg@kribi-agro.cm", "da@kribi-agro.cm"],
    ["the date", "03 Nov 2026", "04 Nov 2026"],
  ])("is broken by changing %s", async (_what, was, is) => {
    // The body is quoted-printable: the figure is written as it reads.
    await expect(verify(swap(raw, was, is))).resolves.toMatchObject({ state: "BROKEN" });
  });

  it("does not cover a second From, or words added after the signed length", async () => {
    const twice = Buffer.concat([Buffer.from("From: someone@else.cm\r\n"), raw]);
    await expect(verify(twice)).resolves.toEqual({ state: "NONE" });
    const cut = Buffer.concat([swap(raw, " v=1;", " v=1; l=10;"), Buffer.from("Added later.\r\n")]);
    expect((await verify(cut)).state).not.toBe("SENDER");
  });

  it("is not accepted from a short key, or from a domain still testing", async () => {
    const weak = pair(512);
    await expect(verify(await sent({ key: weak.privateKey }), published(weak.publicKey))).resolves.toEqual({ state: "NONE" });
    await expect(verify(raw, published(publicKey, " t=y;"))).resolves.toEqual({ state: "NONE" });
  });

  it("by another domain is that service's, not the sender's", async () => {
    await expect(verify(await sent({ domainName: "mail-service.example" }))).resolves.toMatchObject({ state: "SERVICE", domain: "mail-service.example" });
    expect(dkim.sameOwner("mail.acme.cm", "acme.cm")).toBe(true);
    expect(dkim.sameOwner("notacme.cm", "acme.cm")).toBe(false);
    expect(dkim.sameOwner("cm", "acme.cm")).toBe(false);
  });

  it("whose key is retired is good only on the word of the service that received it", async () => {
    await expect(verify(raw, gone)).resolves.toEqual({ state: "KEY_GONE", domain: "kribi-agro.cm" });
    const result = "Authentication-Results: mx.littoral.cm; dkim=pass header.d=kribi-agro.cm\r\n";
    const received = "Received: from x by mx.littoral.cm; Tue, 3 Nov 2026 09:12:04 +0100\r\n";
    await expect(verify(Buffer.concat([Buffer.from(received + result), raw]), gone)).resolves
      .toEqual({ state: "ARRIVAL", domain: "kribi-agro.cm", service: "mx.littoral.cm" });
    // Written by the sender, below the line our service added: it proves nothing.
    await expect(verify(Buffer.concat([Buffer.from(result + received), raw]), gone)).resolves.toMatchObject({ state: "KEY_GONE" });
  });

  it("that cannot be looked up is not called good or bad", async () => {
    const down = async () => { throw Object.assign(new Error("timeout"), { code: "ETIMEOUT" }); };
    await expect(verify(raw, down)).resolves.toMatchObject({ state: "UNREACHABLE" });
  });

  it("checks the RFC 8463 example, RSA and Ed25519", async () => {
    const RFC = [
      "DKIM-Signature: v=1; a=ed25519-sha256; c=relaxed/relaxed;",
      " d=football.example.com; i=@football.example.com;",
      " q=dns/txt; s=brisbane; t=1528637909; h=from : to :",
      " subject : date : message-id : from : subject : date;",
      " bh=2jUSOH9NhtVGCQWNr9BrIAPreKQjO6Sn7XIkfJVOzv8=;",
      " b=/gCrinpcQOoIfuHNQIbq4pgh9kyIK3AQUdt9OdqQehSwhEIug4D11Bus",
      " Fa3bT3FY5OsU7ZbnKELq+eXdp1Q1Dw==",
      "From: Joe SixPack <joe@football.example.com>",
      "To: Suzie Q <suzie@shopping.example.net>",
      "Subject: Is dinner ready?",
      "Date: Fri, 11 Jul 2003 21:00:37 -0700 (PDT)",
      "Message-ID: <20030712040037.46341.5F8J@football.example.com>",
      "",
      "Hi.",
      "",
      "We lost the game.  Are you hungry yet?",
      "",
      "Joe.",
      "",
    ].join("\r\n");
    const lookup = async (name) => {
      expect(name).toBe("brisbane._domainkey.football.example.com");
      return ["v=DKIM1; k=ed25519; p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo="];
    };
    await expect(dkim.verify(Buffer.from(RFC), "football.example.com", { lookup })).resolves.toMatchObject({ state: "SENDER" });
    await expect(dkim.verify(Buffer.from(RFC.replace("lost", "won")), "football.example.com", { lookup })).resolves.toMatchObject({ state: "BROKEN" });
  });

  it("counts for the copy only when the original says what the copy prints", async () => {
    const row = { email_message_id: "m1", from_address: "dg@kribi-agro.cm", subject: MAIL.subject, body_html: null, body_text: MAIL.text };
    const check = (m) => evidence.senderSignature(m, raw, { lookup: published() });
    await expect(check(row)).resolves.toMatchObject({ state: "SENDER", matches: true });
    await expect(check({ ...row, body_text: MAIL.text.replace("4 850", "4 350") })).resolves.toMatchObject({ state: "SENDER", matches: false });
    await expect(check({ ...row, subject: "Autre chose" })).resolves.toMatchObject({ matches: false });
    await expect(evidence.senderSignature(row, null)).resolves.toEqual({ state: "UNAVAILABLE" });
  });
});

describe("the seal Praxis put on it", () => {
  const m = {
    message_id_header: "<a@kribi>", external_message_id: "x1", from_address: "dg@kribi-agro.cm", to_address: ["ops@littoral-transit.cm"],
    subject: "Préfinancement", received_at: new Date("2026-11-03T08:12:00Z"), body_html: "<p>Merci</p>", body_html_original: "<p onclick>Merci</p>", body_text: "Merci",
  };
  const sealed = (row, over = {}) => {
    const content = chain.contentHash({
      headers: { message_id: row.message_id_header, from: row.from_address, to: row.to_address, subject: row.subject, date: row.received_at },
      body: `${row.body_html_original || row.body_html || ""}\n${row.body_text || ""}`, attachments: ["f1"],
    });
    return { content_hash: content, prev_hash: "p", chain_hash: chain.chainHash("p", content), attachment_hashes: ["f1"], archived_at: "2026-11-03T08:13:00Z", ...over };
  };

  it("matches the email as it was sealed", () => {
    expect(seal.check(m, sealed(m))).toEqual({ state: "UNCHANGED", at: "2026-11-03T08:13:00Z" });
  });

  it.each(["subject", "body_text", "from_address", "body_html_original"])("does not match once the %s is changed", (field) => {
    expect(seal.check({ ...m, [field]: "something else" }, sealed(m)).state).toBe("MISMATCH");
  });

  it("still matches when only the provider's Message-ID took the place of ours", () => {
    expect(seal.check({ ...m, message_id_header: "<provider@id>" }, sealed(m), { sentAs: ["<a@kribi>"] }).state).toBe("UNCHANGED");
  });

  it("does not hold when its own link in the chain is broken", () => {
    expect(seal.check(m, sealed(m, { chain_hash: "other" })).state).toBe("MISMATCH");
    expect(seal.check(m, sealed(m, { follows: false })).state).toBe("MISMATCH");
  });

  it("says there is none, or that it covers the date alone", () => {
    expect(seal.check(m, null)).toEqual({ state: "NONE", at: null });
    const old = chain.contentHash({ headers: { message_id: null, from: null, to: [], subject: null, date: m.received_at }, body: "\n", attachments: [] });
    expect(seal.check(m, { content_hash: old, prev_hash: null, chain_hash: chain.chainHash(null, old), attachment_hashes: [] }).state).toBe("PARTIAL");
  });
});

describe("the words", () => {
  it("carry the company's own name only: a client never reads the name of the software", () => {
    const fs = require("fs");
    const path = require("path");
    for (const file of ["modules/mail/certified_copy/wording.js", "services/documents/templates/mail-copy.js"]) {
      expect(fs.readFileSync(path.join(__dirname, "../../src", file), "utf8")).not.toContain("Praxis LS");
    }
  });

  const email = (over) => ({ n: 1, place: 1, direction: "IN", seal: { state: "UNCHANGED", at: "2026-11-03T08:13:00Z" }, sender: { state: "SENDER", domain: "kribi-agro.cm", matches: true }, answered: null, warned: false, ...over });
  const said = (e, lang) => wording.checks(e, lang, "Africa/Douala");

  it("call a check good only when it is", () => {
    expect(said(email(), "en").map((c) => c.state)).toEqual(["ok", "ok"]);
    expect(said(email({ sender: { state: "SENDER", domain: "kribi-agro.cm", matches: false } }), "en")[1].state).toBe("warn");
    expect(said(email({ sender: { state: "BROKEN", domain: "kribi-agro.cm" } }), "en")[1].state).toBe("warn");
    expect(said(email({ sender: { state: "NONE" } }), "en")[1]).toMatchObject({ state: "info", text: expect.stringContaining("no proof from the sender") });
    expect(said(email({ seal: { state: "MISMATCH", at: "2026-11-03T08:13:00Z" } }), "en")[0].state).toBe("warn");
  });

  it("say which emails were left out", () => {
    const facts = { emails: [{ place: 1 }, { place: 2 }, { place: 4 }], total: 4 };
    expect(wording.extent(facts, "en")).toContain("3 of the 4 emails");
    expect(wording.extent(facts, "en")).toContain("Number 3 is left out");
    expect(wording.extent(facts, "fr")).toContain("3 des 4 e-mails");
  });

  it("answer about a file in both languages, with nothing left unfilled and no dash", () => {
    const about = { company: "Littoral Transit SARL", at: "24 Dec 2026", code: "HJ4M-7KN7-QYD1" };
    const found = [
      ...["EXACT", "SAME_WORDS", "SAME_WORDS_ONLY", "SAME_LOOK", "NO_TEXT", "OTHER", "LOCKED", "UNREADABLE"].map((verdict) => ({ verdict })),
      { verdict: "LOOKS_CHANGED", pages: [1, 3] }, { verdict: "INCOMPLETE", missing: [2] },
      { verdict: "CHANGED", changed: [2], missing: [3], around: true },
    ];
    for (const lang of ["en", "fr"]) {
      for (const f of found) {
        const a = wording.answer(f, about, lang);
        expect(["ok", "warn", "bad"]).toContain(a.state);
        expect(`${a.title} ${a.text}`).not.toMatch(/undefined|\{|\u2013|\u2014|--/);
      }
    }
    expect(wording.answer({ verdict: "EXACT" }, about, "en").state).toBe("ok");
    expect(wording.answer({ verdict: "CHANGED", changed: [2] }, about, "en")).toMatchObject({ state: "bad", text: expect.stringContaining("email 2") });
    // Looks right, but the words could not be read: never a plain yes.
    expect(wording.answer({ verdict: "SAME_LOOK" }, about, "en").state).toBe("warn");
  });
});
