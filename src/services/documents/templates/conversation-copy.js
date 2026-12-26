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

const sampleData = {
  client: samples.CLIENT.name, zone: "Africa/Douala",
  messages: [{ when: "28/09/2026 11:00", author: samples.PERSON, about: "OPS-2026-0001", text: "Seal intact." }],
};

module.exports = { build, sampleData };
