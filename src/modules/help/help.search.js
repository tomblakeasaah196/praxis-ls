/**
 * ⌘K's Help group (doc/HELP_CENTER.md §3, §10): sections and tasks of the guide
 * that answer the term, each opening the Help Center at its step.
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
const permission = require("../security/permission/permission.service");

module.exports = {
  type: "help",
  module: null,
  label: { en: "Help", fr: "Aide" },
  route: "/help",

  async gate(identityClient, user) {
    return service.readerFor(await permission.navAccess(identityClient, user));
  },

  async search(_c, { term, limit, context }) {
    if (!context) return [];
    const { results } = service.search({ q: term, limit }, context);
    return results.map((r) => ({
      id: r.id,
      type: "help",
      ref: null,
      title: r.title,
      title_fr: null,
      sub: [r.chapterTitle, r.step ? `Step ${r.step}` : null, r.text].filter(Boolean).join(" · "),
      status: null,
      amount: null,
      currency: null,
      date: null,
      url: shared.helpHref(r.id, r.step),
    }));
  },
};
