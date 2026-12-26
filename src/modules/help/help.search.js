/**
 * ⌘K's Help group (doc/HELP_CENTER.md §3, §10): sections and tasks of the guide
 * that answer the term, each opening the Help Center at its step, then the
 * video moments that answer it (at most three, after the sections, as on the
 * panel), each opening the player at its second.
 *
 * WORDS ONLY. The palette asks every provider at once and shows the group when
 * all have answered, so this one never waits on an embeddings vendor: the
 * meaning search is the panel's and `/help`'s (§8.3).
 *
 * SELF-GATED. A record provider names one module whose `view` grant gates the
 * whole group. Help has no such module (`/help` is open to every signed-in
 * reader) and filters itself far below one: a section is theirs when its screen
 * opens for them, a step when they hold its grant. So it declares `module: null`
 * and a `gate` that builds this person's reader from navAccess(), and the words
 * engine returns only what that reader may receive (src/services/search/
 * registry.js refuses a provider that declares neither).
 *
 * Typing "help" or "how to" first narrows ⌘K to this group: both are words of
 * the `help` group of the one synonym list, read as a type hint by
 * search.service.
 */
"use strict";
const { help: shared } = require("@praxis/shared");
const service = require("./help.service");
const { accessOf } = require("./help-access");

module.exports = {
  type: "help",
  module: null,
  label: { en: "Help", fr: "Aide" },
  route: "/help",

  async gate(identityClient, user) {
    return service.readerOf(await accessOf(identityClient, user));
  },

  async search(_c, { term, limit, context }) {
    if (!context) return [];
    // ⌘K does not say who is reading in which language, so both guides answer:
    // the English first, then what only the French words found, each with its
    // French title where its chapter is served in French (doc/HELP_CENTER.md §5.4).
    const en = service.searchWords({ q: term, limit }, context, { moments: 3 });
    const fr = service.searchWords({ q: term, limit, lang: "fr" }, context, { moments: 0 });
    const seen = new Set(en.results.map((r) => r.id));
    const inFrench = new Map(fr.results.map((r) => [r.id, r]));
    const second = (r, step) => [r.chapterTitle, r.step ? `${step} ${r.step}` : null, r.text].filter(Boolean).join(" · ");
    const results = [...en.results, ...fr.results.filter((r) => !seen.has(r.id))].slice(0, limit || undefined);
    const { moments } = en;
    const sections = results.map((r) => ({
      id: r.id,
      type: "help",
      ref: null,
      title: service.titleOf(r.id, "en") || r.title,
      title_fr: service.titleOf(r.id, "fr"),
      sub: second(r, "Step"),
      sub_fr: inFrench.has(r.id) ? second(inFrench.get(r.id), "Étape") : service.chapterTitleOf(r.id, "fr"),
      status: null,
      amount: null,
      currency: null,
      date: null,
      url: shared.helpHref(r.id, r.step),
    }));
    // A moment is one row whichever language its words were found in (a carrier's
    // name is the same in both), and carries both, so the palette draws the
    // reader's own.
    const watch = moments.map((m) => ({ m, words: service.momentWords(m.slug, m.at) })).map(({ m, words: { en: e, fr: f } }) => ({
      id: `${m.slug}@${m.at}`,
      type: "help",
      ref: null,
      title: `${e.title} · ${m.time}`,
      title_fr: `${f.title} · ${m.time}`,
      sub: [e.chapter, e.line].join(" · "),
      sub_fr: [f.chapter, f.line].join(" · "),
      status: null,
      amount: null,
      currency: null,
      date: null,
      url: shared.momentHref(m.slug, m.at),
    }));
    return [...sections, ...watch];
  },
};
