/**
 * ⌘K's Reference Documents: the texts every company reads and the company's
 * own, by name, topic, region or source, in either language.
 *
 * SELF-GATED (`module: null`): everyone who can sign in reads every reference
 * document, so there is no module to ask. What is not on the shelf is not
 * found: the provider reads the same list as a reader's tab, which has no
 * draft, no replaced edition and nothing from the Trash.
 *
 * Compared here and not in SQL: half of the shelf is in the platform's database,
 * and a shelf is a few dozen titles, not a table.
 */
"use strict";
const { reference: shared } = require("@praxis/shared");
const { fold } = require("@praxis/shared/schemas/search");
const service = require("./reference.service");

const folded = (v) => fold(String(v || ""));

module.exports = {
  type: "reference",
  module: null,
  label: { en: "Reference Documents", fr: "Documents de référence" },
  route: "/library/reference",

  gate: async (_identityClient, user) => (user ? { everyone: true } : null),

  async search(c, { term, limit, context }) {
    if (!context) return [];
    const words = folded(term).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const { documents } = await service.list(c, { editor: false });
    return documents
      .map((d) => {
        const titles = [folded(d.title_en), folded(d.title_fr)];
        const facts = ["en", "fr"].flatMap((l) => [shared.topicName(d.topic, l), shared.regionName(d.region, l)]);
        const all = folded([...titles, d.edition.label, ...facts, ...d.edition.files.map((f) => f.source_name)].join(" "));
        if (!words.every((w) => all.includes(w))) return null;
        return { d, rank: titles.some((t) => t.startsWith(words[0])) ? 2 : titles.some((t) => t.includes(words[0])) ? 1 : 0 };
      })
      .filter(Boolean)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit || undefined)
      .map(({ d }) => ({
        id: d.document_id,
        type: "reference",
        ref: null,
        title: d.title_en || d.title_fr,
        title_fr: d.title_fr || d.title_en,
        sub: [shared.topicName(d.topic, "en"), shared.regionName(d.region, "en"), d.edition.label].filter(Boolean).join(" · "),
        sub_fr: [shared.topicName(d.topic, "fr"), shared.regionName(d.region, "fr"), d.edition.label].filter(Boolean).join(" · "),
        status: null, amount: null, currency: null, date: null,
        url: `/library/reference?focus=${encodeURIComponent(d.document_id)}`,
      }));
  },
};
