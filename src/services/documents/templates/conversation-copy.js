/**
 * THE CLIENT'S COPY of its conversation with the team, taken from the portal,
 * on the approved design: who wrote, when, about which shipment, and the words.
 *
 * A copy to keep, not a certificate: the certified one, compared with the
 * locked history message by message, is conversation-certificate.js. The words
 * are printed as they were written; what stands around them is in one language.
 */
"use strict";

const s = require("./sheet");
const p = require("./priced-document");
const samples = require("./sample-records");

const { L } = s;

const build = p.paper(L("Copie de la conversation", "Copy of the Conversation"), (d) => [
  s.facts([
    [L("Client", "Client"), d.client, { span: 2 }],
    [L("Messages", "Messages"), d.messages.length],
    [L("Heures affichées en", "Times Shown In"), d.zone],
  ]),
  // Its own line over each message: the day and the time, who wrote, the shipment it is about.
  s.text(null, d.messages.length
    ? d.messages.map((m) => ({ label: [m.when, m.author, m.about].filter(Boolean).join(" · "), typed: m.text, apart: true }))
    : [{ text: d.none }], { grow: true, again: false }),
], {
  number: () => null, provenance: (d) => d.taken,
  // Read like a letter: a long one takes more pages, its type hardly smaller.
  floor: 0.9, style: ".s-tx .k { text-transform: none; letter-spacing: 0; font-weight: 600; }",
});

/** "[Photo: seal.jpg]", "[Voice note, 0:14]", "[File: delivery-order.pdf]". */
function attachmentLine(f, fr) {
  if (f.kind === "VOICE") {
    const secs = Math.round((f.duration_ms || 0) / 1000);
    return `[${fr ? "Note vocale" : "Voice note"}${secs ? `, ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : ""}]`;
  }
  const kind = f.kind === "IMAGE" ? "Photo" : fr ? "Fichier" : "File";
  return `[${kind}${f.file_name ? `${fr ? " : " : ": "}${f.file_name}` : ""}]`;
}

/**
 * When a message was sent, as the client reads a date: dd/mm/yyyy HH:mm, in
 * their own timezone (UTC when none is on file). This used to print
 * `String(date).slice(0, 16)` — "Mon Sep 28 2026", since pg hands back a Date.
 */
function stamp(at, tz) {
  const opts = { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: tz || "UTC" }).format(d).replace(",", "");
  } catch {
    // An unknown zone name on the client record: UTC, and say so.
    return `${new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(d).replace(",", "")} UTC`;
  }
}

/** A message as a paper says it: what was attached, where it was pinned, then its words. */
const messageText = (m, files, fr) => [
  ...(files || []).map((f) => attachmentLine(f, fr)),
  m.location_lat !== null && m.location_lat !== undefined
    ? `[${fr ? "Position : " : "Location: "}${m.location_label ? `${m.location_label}, ` : ""}${Number(m.location_lat).toFixed(5)}, ${Number(m.location_lng).toFixed(5)}]`
    : null,
  m.body || null,
].filter(Boolean).join("\n");

const sampleData = {
  client: samples.CLIENT.name, zone: "Douala time",
  messages: [{ when: "28/09/2026 11:00", author: samples.PERSON, about: "OPS-2026-0001", text: "Seal intact." }],
};

module.exports = { build, sampleData, stamp, messageText };
